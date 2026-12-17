import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildCashmaalCheckoutFields,
  mapCashmaalStatusCode,
  processCashmaalIpn,
  renderCashmaalCheckoutRedirectHtml,
  resolveCashmaalConfig,
  verifyCashmaalByCmTid,
} from '../server/cashmaal.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, '..');

function makeSampleOrder(overrides = {}) {
  return {
    gateway: 'cashmaal',
    orderId: `QDWC-${Date.now()}-TEST`,
    tracker: `trk_cm_${crypto.randomBytes(4).toString('hex')}`,
    currency: 'PKR',
    amountPkr: 1000,
    status: 'pending',
    safepayState: 'CASHMAAL_CHECKOUT_CREATED',
    failureReason: '',
    purpose: 'wallet_topup',
    userEmail: 'customer@example.com',
    prizeTitle: 'Wallet Recharge (PKR 1,000)',
    verifiedByWebhook: false,
    verifiedByReporter: false,
    webhookEventId: '',
    gatewayTransactionId: '',
    webhookSignatureValid: false,
    lastCheckedAt: '',
    updatedAt: '',
    verifiedAt: '',
    ...overrides,
  };
}

function makeTestConfig(overrides = {}) {
  const webId = `web_${crypto.randomBytes(4).toString('hex')}`;
  const ipnKey = `ipn_${crypto.randomBytes(8).toString('hex')}`;
  return resolveCashmaalConfig({
    CASHMAAL_WEB_ID: webId,
    CASHMAAL_IPN_KEY: ipnKey,
    ...overrides,
  });
}

test('resolveCashmaalConfig reads CASHMAAL_WEB_ID and CASHMAAL_IPN_KEY securely and rejects missing/placeholder secrets', () => {
  const empty = resolveCashmaalConfig({});
  assert.equal(empty.webIdConfigured, false);
  assert.equal(empty.ipnKeyConfigured, false);
  assert.equal(empty.configured, false);
  assert.equal(empty.checkoutEnabled, false);

  const partial = resolveCashmaalConfig({
    CASHMAAL_WEB_ID: '12345',
    CASHMAAL_IPN_KEY: '',
  });
  assert.equal(partial.webIdConfigured, true);
  assert.equal(partial.ipnKeyConfigured, false);
  assert.equal(partial.configured, false);
  assert.equal(partial.checkoutEnabled, false);

  const placeholder = resolveCashmaalConfig({
    CASHMAAL_WEB_ID: 'MY_WEB_ID',
    CASHMAAL_IPN_KEY: 'MY_IPN_KEY',
  });
  assert.equal(placeholder.configured, false);
  assert.equal(placeholder.checkoutEnabled, false);

  const active = makeTestConfig();
  assert.equal(active.webIdConfigured, true);
  assert.equal(active.ipnKeyConfigured, true);
  assert.equal(active.configured, true);
  assert.equal(active.enabled, true);
  assert.equal(active.checkoutEnabled, true);

  const disabled = makeTestConfig({ CASHMAAL_ENABLED: 'false' });
  assert.equal(disabled.configured, true);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.checkoutEnabled, false);
});

test('CashMaal checkout fields and redirect HTML follow official CashMaal API parameters', () => {
  const fields = buildCashmaalCheckoutFields({
    webId: 'web_9988',
    orderId: 'QDWC-1001-ABC',
    tracker: 'trk_cm_xyz',
    amountPkr: 1500,
    clientEmail: 'buyer@qismatdraw.pk',
    description: 'Wallet Recharge "PKR 1,500"',
    successUrl: 'https://qismatdraw.example/payment-return?safepay_status=success',
    cancelUrl: 'https://qismatdraw.example/payment-return?safepay_status=cancelled',
    ipnUrl: 'https://qismatdraw.example/api/payments/cashmaal/ipn',
  });

  assert.equal(fields.cmd, '_xclick');
  assert.equal(fields.pay_method, '');
  assert.equal(fields.web_id, 'web_9988');
  assert.equal(fields.amount, '1500');
  assert.equal(fields.currency, 'PKR');
  assert.equal(fields.order_id, 'QDWC-1001-ABC');
  assert.equal(fields.client_email, 'buyer@qismatdraw.pk');
  assert.ok(fields.succes_url.includes('safepay_status=success'));
  assert.ok(fields.cancel_url.includes('safepay_status=cancelled'));
  assert.equal(fields.ipn_url, 'https://qismatdraw.example/api/payments/cashmaal/ipn');
  assert.equal(fields.custom, 'trk_cm_xyz');

  const html = renderCashmaalCheckoutRedirectHtml({
    actionUrl: 'https://www.cashmaal.com/Pay/',
    fields,
  });
  assert.ok(html.includes('action="https://www.cashmaal.com/Pay/"'));
  assert.ok(html.includes('name="succes_url"'));
  assert.ok(html.includes('name="client_email"'));
  assert.ok(html.includes('&quot;PKR 1,500&quot;'));
});

test('mapCashmaalStatusCode accurately maps official status codes 1 (paid), 2 (pending), 3 (failed), and 0 (cancelled)', () => {
  assert.equal(mapCashmaalStatusCode('1'), 'paid');
  assert.equal(mapCashmaalStatusCode(1), 'paid');
  assert.equal(mapCashmaalStatusCode('2'), 'pending');
  assert.equal(mapCashmaalStatusCode(2), 'pending');
  assert.equal(mapCashmaalStatusCode('3'), 'failed');
  assert.equal(mapCashmaalStatusCode(3), 'failed');
  assert.equal(mapCashmaalStatusCode('0'), 'cancelled');
  assert.equal(mapCashmaalStatusCode(0), 'cancelled');
  assert.equal(mapCashmaalStatusCode('99'), 'unknown');
});

test('CashMaal IPN handles pending -> successful, failed, and cancelled payments plus duplicate replay protection via real Express HTTP calls', async () => {
  const cfg = makeTestConfig();
  const orderSuccess = makeSampleOrder({ orderId: 'QDWC-SUCCESS-1', amountPkr: 1000 });
  const orderFail = makeSampleOrder({ orderId: 'QDC-FAIL-2', purpose: 'ticket', amountPkr: 500 });
  const orderCancel = makeSampleOrder({ orderId: 'QDC-CANCEL-3', purpose: 'ticket', amountPkr: 750 });
  const orderSecond = makeSampleOrder({ orderId: 'QDWC-OTHER-4', amountPkr: 1000 });
  const orders = [orderSuccess, orderFail, orderCancel, orderSecond];
  const processedWebhookEvents = [];
  const holdReleases = [];
  let walletCreditNotifications = 0;

  const app = express();
  app.use(express.json());
  app.post('/api/payments/cashmaal/ipn', express.urlencoded({ extended: false }), (req, res) => {
    const data = {
      ...(req.query || {}),
      ...(req.body && typeof req.body === 'object' ? req.body : {}),
    };
    const outcome = processCashmaalIpn({
      payload: data,
      config: cfg,
      orders,
      processedWebhookEvents,
      releaseHolds: (orderId, tracker, targetStatus) => {
        holdReleases.push({ orderId, tracker, targetStatus });
      },
      defaultFailureReason: (status) =>
        status === 'cancelled' ? 'Cancelled by customer' : 'Rejected by CashMaal',
    });
    if (outcome.didTransitionToPaid) {
      walletCreditNotifications += 1;
    }
    res.status(outcome.httpStatus).type('text/plain; charset=utf-8').send(outcome.body);
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const postIpn = async (params) => {
    const resp = await fetch(`${baseUrl}/api/payments/cashmaal/ipn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    return { status: resp.status, text: await resp.text() };
  };

  try {
    // 1. Invalid ipn_key -> 401
    const badKey = await postIpn({
      ipn_key: 'wrong_key',
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(badKey.status, 401);
    assert.equal(orderSuccess.status, 'pending');

    // 2. Invalid web_id -> 401
    const badWeb = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: 'wrong_web_id',
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(badWeb.status, 401);

    // 3. Mismatched currency -> 400
    const badCurr = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'USD',
      order_id: orderSuccess.orderId,
    });
    assert.equal(badCurr.status, 400);

    // 4. Mismatched amount -> 400
    const badAmt = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '100',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(badAmt.status, 400);

    // 5. Pending IPN (status=2) keeps order pending and must NOT credit wallet
    const pendingIpn = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '2',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(pendingIpn.status, 200);
    assert.equal(pendingIpn.text, '**OK**');
    assert.equal(orderSuccess.status, 'pending');
    assert.equal(orderSuccess.safepayState, 'CASHMAAL_IPN_PENDING');
    assert.equal(walletCreditNotifications, 0);

    // 6. Successful IPN (status=1) after pending transitions to paid once & returns **OK**
    const paidIpn = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(paidIpn.status, 200);
    assert.equal(paidIpn.text, '**OK**');
    assert.equal(orderSuccess.status, 'paid');
    assert.equal(orderSuccess.gatewayTransactionId, 'CM10001');
    assert.equal(walletCreditNotifications, 1);

    // 7. Duplicate callback for same paid order must NOT double credit
    const dupPaidIpn = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSuccess.orderId,
    });
    assert.equal(dupPaidIpn.status, 200);
    assert.equal(dupPaidIpn.text, '**OK**');
    assert.equal(walletCreditNotifications, 1, 'Duplicate callback must never increment wallet credits');

    // 8. Cross-order CM_TID replay against another order -> 409
    const crossReplay = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM10001',
      Amount: '1000',
      currency: 'PKR',
      order_id: orderSecond.orderId,
    });
    assert.equal(crossReplay.status, 409);
    assert.equal(orderSecond.status, 'pending');

    // 9. Failed/Rejected payment (status=3) marks failed and releases holds
    const failIpn = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '3',
      CM_TID: 'CM20002',
      Amount: '500',
      currency: 'PKR',
      order_id: orderFail.orderId,
    });
    assert.equal(failIpn.status, 200);
    assert.equal(failIpn.text, '**OK**');
    assert.equal(orderFail.status, 'failed');
    assert.ok(holdReleases.some((h) => h.orderId === orderFail.orderId));

    // 10. Cancelled payment (status=0) marks cancelled and releases holds
    const cancelIpn = await postIpn({
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '0',
      CM_TID: 'CM30003',
      Amount: '750',
      currency: 'PKR',
      order_id: orderCancel.orderId,
    });
    assert.equal(cancelIpn.status, 200);
    assert.equal(cancelIpn.text, '**OK**');
    assert.equal(orderCancel.status, 'cancelled');
    assert.ok(holdReleases.some((h) => h.orderId === orderCancel.orderId));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('CashMaal IPN rejects unconfigured secrets (503) and accepts fee-adjusted matching Amount', () => {
  const unconfigured = resolveCashmaalConfig({});
  const resMissing = processCashmaalIpn({
    payload: { order_id: 'QDWC-1', status: '1' },
    config: unconfigured,
    orders: [makeSampleOrder({ orderId: 'QDWC-1' })],
    processedWebhookEvents: [],
    releaseHolds: () => {},
    defaultFailureReason: () => '',
  });
  assert.equal(resMissing.httpStatus, 503);

  const cfg = makeTestConfig();
  const order = makeSampleOrder({ orderId: 'QDWC-FEE-1', amountPkr: 1000 });
  const resFee = processCashmaalIpn({
    payload: {
      ipn_key: cfg.ipnKey,
      web_id: cfg.webId,
      status: '1',
      CM_TID: 'CM-FEE-99',
      Amount: '985',
      fee: '15',
      currency: 'PKR',
      order_id: order.orderId,
    },
    config: cfg,
    orders: [order],
    processedWebhookEvents: [],
    releaseHolds: () => {},
    defaultFailureReason: () => '',
  });
  assert.equal(resFee.httpStatus, 200);
  assert.equal(resFee.body, '**OK**');
  assert.equal(order.status, 'paid');
});

test('verifyCashmaalByCmTid rejects mismatched amount or currency even if CashMaal API responds 200', async () => {
  const cfg = makeTestConfig();
  const order = makeSampleOrder({ orderId: 'QDWC-VERIFY-1', amountPkr: 1200 });
  const prevFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        status: 1,
        CM_TID: 'CM-V-1',
        Amount: 100, // tampered / mismatched amount
        currency: 'PKR',
        order_id: order.orderId,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    const out = await verifyCashmaalByCmTid({
      cmTid: 'CM-V-1',
      config: cfg,
      order,
      releaseHolds: () => {},
      defaultFailureReason: () => 'Failed',
    });
    assert.equal(out.changed, false);
    assert.equal(order.status, 'pending');
    assert.ok(String(out.error || '').includes('amount mismatch'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Frontend source never exposes CASHMAAL_IPN_KEY or CASHMAAL_IPN_SECRET secrets', () => {
  const srcRoot = path.join(rootDir, 'src');
  const stack = [srcRoot];
  const violations = [];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (/\.(ts|tsx|js|jsx)$/i.test(entry.name)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        if (/CASHMAAL_IPN_KEY|CASHMAAL_IPN_SECRET|CASHMAAL_SECRET_KEY/i.test(content)) {
          violations.push(path.relative(rootDir, fullPath));
        }
      }
    }
  }
  assert.deepEqual(violations, [], 'Frontend code must never reference CashMaal secret or IPN keys');
});

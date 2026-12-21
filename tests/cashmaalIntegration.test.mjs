import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildCashmaalCheckoutFields,
  isQismatDrawCashmaalOrderId,
  mapCashmaalStatusCode,
  normalizeCashmaalPayMethod,
  processCashmaalIpn,
  processForwardedCashmaalConfirmation,
  renderCashmaalCheckoutRedirectHtml,
  resolveCashmaalConfig,
  verifyCashmaalByCmTid,
} from '../server/cashmaal.ts';
import {
  getGharKaDastarkhwanInboundAuthConfig,
  signGharKaDastarkhwanPayload,
  verifyGharKaDastarkhwanApiKey,
  verifyGharKaDastarkhwanWebhookSignature,
} from '../server/gharKaDastarkhwanWebhook.ts';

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
  assert.equal(fields.addi_info, 'trk_cm_xyz');

  const html = renderCashmaalCheckoutRedirectHtml({
    actionUrl: 'https://www.cashmaal.com/Pay/',
    fields,
  });
  assert.ok(html.includes('action="https://www.cashmaal.com/Pay/"'));
  assert.ok(html.includes('name="succes_url"'));
  assert.ok(html.includes('name="client_email"'));
  assert.ok(html.includes('name="addi_info" value="trk_cm_xyz"'));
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

test('getGharKaDastarkhwanInboundAuthConfig and verifyGharKaDastarkhwanApiKey enforce required API key and HMAC secret cleanly', () => {
  const missingBoth = getGharKaDastarkhwanInboundAuthConfig({});
  assert.equal(missingBoth.configured, false);
  assert.equal(missingBoth.secretConfigured, false);
  assert.equal(missingBoth.apiKeyConfigured, false);

  const missingApiKey = getGharKaDastarkhwanInboundAuthConfig({
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'a_very_secure_secret_12345',
  });
  assert.equal(missingApiKey.secretConfigured, true);
  assert.equal(missingApiKey.apiKeyConfigured, false);
  assert.equal(missingApiKey.configured, false);

  const placeholderKey = getGharKaDastarkhwanInboundAuthConfig({
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'a_very_secure_secret_12345',
    GHAR_KA_DASTARKHWAN_API_KEY: 'MY_GKD_API_KEY',
  });
  assert.equal(placeholderKey.configured, false);

  const validCfg = getGharKaDastarkhwanInboundAuthConfig({
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'a_very_secure_secret_12345',
    GHAR_KA_DASTARKHWAN_API_KEY: 'gkd_live_key_987654321',
  });
  assert.equal(validCfg.configured, true);

  assert.equal(
    verifyGharKaDastarkhwanApiKey({
      apiKeyHeader: 'gkd_live_key_987654321',
      expectedApiKey: validCfg.apiKey,
    }).valid,
    true
  );
  assert.equal(
    verifyGharKaDastarkhwanApiKey({
      authorizationHeader: 'Bearer gkd_live_key_987654321',
      expectedApiKey: validCfg.apiKey,
    }).valid,
    true
  );
  assert.equal(
    verifyGharKaDastarkhwanApiKey({
      apiKeyHeader: 'wrong_key',
      expectedApiKey: validCfg.apiKey,
    }).valid,
    false
  );
  assert.equal(
    verifyGharKaDastarkhwanApiKey({
      expectedApiKey: validCfg.apiKey,
    }).valid,
    false
  );
});

test('isQismatDrawCashmaalOrderId accepts QD- and legacy CashMaal order prefixes while rejecting restaurant IDs', () => {
  assert.equal(isQismatDrawCashmaalOrderId('QD-CM-1760000000-ABC123'), true);
  assert.equal(isQismatDrawCashmaalOrderId('QD-WCM-1760000000-XYZ999'), true);
  assert.equal(isQismatDrawCashmaalOrderId('QD-1001'), true);
  assert.equal(isQismatDrawCashmaalOrderId('QDC-1001'), true);
  assert.equal(isQismatDrawCashmaalOrderId('QDWC-1001'), true);

  assert.equal(isQismatDrawCashmaalOrderId('GKD-1001'), false);
  assert.equal(isQismatDrawCashmaalOrderId('ORD-98765'), false);
  assert.equal(isQismatDrawCashmaalOrderId('QD'), false);
  assert.equal(isQismatDrawCashmaalOrderId('QD-'), false);
  assert.equal(isQismatDrawCashmaalOrderId('QDV-1001'), false);
});

test('Forwarded Ghar Ka Dastarkhwan CashMaal confirmation endpoint enforces HMAC raw-body signature, API key, 300s window, QD- prefix, and shared CM_TID uniqueness', async () => {
  const cmCfg = makeTestConfig();
  const inboundSecret = 'gkd_hmac_shared_secret_0123456789';
  const inboundApiKey = 'gkd_inbound_api_key_abcdef123456';
  const authCfg = getGharKaDastarkhwanInboundAuthConfig({
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: inboundSecret,
    GHAR_KA_DASTARKHWAN_API_KEY: inboundApiKey,
  });

  const ticketOrder = makeSampleOrder({
    orderId: 'QD-CM-TICKET-101',
    purpose: 'ticket',
    amountPkr: 1500,
    prizeTitle: 'iPhone 17 Pro Max Draw',
  });
  const walletOrder = makeSampleOrder({
    orderId: 'QD-WCM-WALLET-202',
    purpose: 'wallet_topup',
    amountPkr: 2000,
  });
  const directOrder = makeSampleOrder({
    orderId: 'QD-CM-DIRECT-303',
    purpose: 'ticket',
    amountPkr: 1000,
  });
  const otherOrder = makeSampleOrder({
    orderId: 'QD-CM-OTHER-404',
    purpose: 'ticket',
    amountPkr: 1500,
  });
  const orders = [ticketOrder, walletOrder, directOrder, otherOrder];
  const processedWebhookEvents = [];
  let paidTransitions = 0;

  const app = express();
  app.post(
    '/api/integrations/gharkadastarkhwan/cashmaal-confirmed',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req, res) => {
      if (!authCfg.configured) {
        res.status(503).json({ ok: false, code: 'GKD_INBOUND_AUTH_UNCONFIGURED' });
        return;
      }
      const apiKeyCheck = verifyGharKaDastarkhwanApiKey({
        apiKeyHeader: String(req.headers['x-api-key'] || ''),
        authorizationHeader: String(req.headers.authorization || ''),
        expectedApiKey: authCfg.apiKey,
      });
      if (!apiKeyCheck.valid) {
        res.status(401).json({ ok: false, code: 'INVALID_API_KEY', error: apiKeyCheck.reason });
        return;
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      const sigCheck = verifyGharKaDastarkhwanWebhookSignature({
        rawBody,
        timestampHeader: String(req.headers['x-webhook-timestamp'] || ''),
        signatureHeader: String(
          req.headers['x-webhook-signature'] || req.headers['x-qismatdraw-signature'] || ''
        ),
        secret: authCfg.webhookSecret,
        maxAgeSeconds: 300,
      });
      if (!sigCheck.valid) {
        res.status(401).json({ ok: false, code: 'INVALID_SIGNATURE', error: sigCheck.reason });
        return;
      }
      const payload = JSON.parse(rawBody);
      const outcome = processForwardedCashmaalConfirmation({
        payload,
        eventId: String(req.headers['x-webhook-event-id'] || '').trim() || undefined,
        config: cmCfg,
        orders,
        processedWebhookEvents,
        releaseHolds: () => {},
        defaultFailureReason: (status) => `CashMaal ${status}`,
      });
      if (outcome.didTransitionToPaid) {
        paidTransitions += 1;
      }
      res.status(outcome.httpStatus).json(outcome.body);
    }
  );
  app.use(express.json());
  app.post('/api/payments/cashmaal/ipn', express.urlencoded({ extended: false }), (req, res) => {
    const outcome = processCashmaalIpn({
      payload: req.body || {},
      config: cmCfg,
      orders,
      processedWebhookEvents,
      releaseHolds: () => {},
      defaultFailureReason: (status) => `CashMaal ${status}`,
    });
    if (outcome.didTransitionToPaid) {
      paidTransitions += 1;
    }
    res.status(outcome.httpStatus).type('text/plain; charset=utf-8').send(outcome.body);
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const postForwarded = async (bodyObj, opts = {}) => {
    const rawBody = opts.rawBody ?? JSON.stringify(bodyObj);
    const ts = opts.timestampSec ?? String(Math.floor(Date.now() / 1000));
    const sig =
      opts.signature ??
      signGharKaDastarkhwanPayload({
        rawBody,
        timestampSec: ts,
        secret: inboundSecret,
      });
    const headers = {
      'Content-Type': 'application/json',
      'X-Webhook-Timestamp': ts,
      'X-Webhook-Signature': sig,
      ...(opts.eventId ? { 'X-Webhook-Event-Id': opts.eventId } : {}),
      ...(opts.omitApiKey ? {} : { 'X-API-Key': opts.apiKey ?? inboundApiKey }),
    };
    const resp = await fetch(`${baseUrl}/api/integrations/gharkadastarkhwan/cashmaal-confirmed`, {
      method: 'POST',
      headers,
      body: rawBody,
    });
    return { status: resp.status, json: await resp.json() };
  };

  try {
    // 1. Missing or wrong API key -> 401
    const noKey = await postForwarded({ order_id: ticketOrder.orderId }, { omitApiKey: true });
    assert.equal(noKey.status, 401);
    assert.equal(noKey.json.code, 'INVALID_API_KEY');

    const badKey = await postForwarded({ order_id: ticketOrder.orderId }, { apiKey: 'wrong_key' });
    assert.equal(badKey.status, 401);

    // 2. Expired timestamp (>300s) -> 401
    const expiredTs = String(Math.floor(Date.now() / 1000) - 305);
    const expiredRes = await postForwarded(
      {
        order_id: ticketOrder.orderId,
        status: '1',
        currency: 'PKR',
        Amount: 1500,
        CM_TID: 'CM-EXP-1',
      },
      { timestampSec: expiredTs }
    );
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.json.code, 'INVALID_SIGNATURE');

    // 3. Raw-body tampering after signing (even extra whitespace) -> 401
    const signedRaw = JSON.stringify({
      order_id: ticketOrder.orderId,
      status: '1',
      currency: 'PKR',
      Amount: 1500,
      CM_TID: 'CM-TAMP-1',
    });
    const tsNow = String(Math.floor(Date.now() / 1000));
    const validSig = signGharKaDastarkhwanPayload({
      rawBody: signedRaw,
      timestampSec: tsNow,
      secret: inboundSecret,
    });
    const tamperedRes = await postForwarded(null, {
      rawBody: `${signedRaw} `,
      timestampSec: tsNow,
      signature: validSig,
    });
    assert.equal(tamperedRes.status, 401);

    // 4. Non-QD restaurant order ID -> 400
    const nonQdRes = await postForwarded({
      order_id: 'GKD-REST-7788',
      status: '1',
      currency: 'PKR',
      Amount: 1500,
      CM_TID: 'CM-REST-1',
    });
    assert.equal(nonQdRes.status, 400);
    assert.equal(nonQdRes.json.code, 'NON_QISMATDRAW_ORDER_ID');

    // 5. Unknown QD- order -> 404
    const unknownRes = await postForwarded({
      order_id: 'QD-CM-UNKNOWN-999',
      status: '1',
      currency: 'PKR',
      Amount: 1500,
      CM_TID: 'CM-UNK-1',
    });
    assert.equal(unknownRes.status, 404);

    // 6. Amount & currency mismatch -> 400
    const badAmtRes = await postForwarded({
      order_id: ticketOrder.orderId,
      status: '1',
      currency: 'PKR',
      Amount: 999,
      CM_TID: 'CM-AMT-1',
    });
    assert.equal(badAmtRes.status, 400);
    assert.equal(badAmtRes.json.code, 'AMOUNT_MISMATCH');

    const badCurrRes = await postForwarded({
      order_id: ticketOrder.orderId,
      status: '1',
      currency: 'USD',
      Amount: 1500,
      CM_TID: 'CM-CUR-1',
    });
    assert.equal(badCurrRes.status, 400);
    assert.equal(badCurrRes.json.code, 'CURRENCY_MISMATCH');

    // 7. Valid signed ticket confirmation -> 200 & marks paid once
    const paidTicket = await postForwarded(
      {
        order_id: ticketOrder.orderId,
        custom: ticketOrder.tracker,
        web_id: cmCfg.webId,
        status: '1',
        currency: 'PKR',
        Amount: '1500',
        CM_TID: 'CM-GKD-111',
      },
      { eventId: 'evt_gkd_111' }
    );
    assert.equal(paidTicket.status, 200);
    assert.equal(paidTicket.json.ok, true);
    assert.equal(paidTicket.json.alreadyProcessed, false);
    assert.equal(paidTicket.json.didTransitionToPaid, true);
    assert.equal(ticketOrder.status, 'paid');
    assert.equal(ticketOrder.gatewayTransactionId, 'CM-GKD-111');
    assert.equal(paidTransitions, 1);

    // 8. Duplicate event / CM_TID retry -> 200 alreadyProcessed without double crediting
    const dupRetry = await postForwarded(
      {
        order_id: ticketOrder.orderId,
        custom: ticketOrder.tracker,
        status: '1',
        currency: 'PKR',
        Amount: '1500',
        CM_TID: 'CM-GKD-111',
      },
      { eventId: 'evt_gkd_111' }
    );
    assert.equal(dupRetry.status, 200);
    assert.equal(dupRetry.json.alreadyProcessed, true);
    assert.equal(dupRetry.json.didTransitionToPaid, false);
    assert.equal(paidTransitions, 1);

    // 9. Valid signed wallet top-up confirmation -> 200 & marks paid once
    const paidWallet = await postForwarded(
      {
        order_id: walletOrder.orderId,
        custom: walletOrder.tracker,
        status: '1',
        currency: 'PKR',
        Amount: '1970',
        fee: '30',
        CM_TID: 'CM-GKD-222',
      },
      { eventId: 'evt_gkd_222' }
    );
    assert.equal(paidWallet.status, 200);
    assert.equal(paidWallet.json.didTransitionToPaid, true);
    assert.equal(walletOrder.status, 'paid');
    assert.equal(paidTransitions, 2);

    // 10. Cross-order CM_TID replay from forwarded endpoint to direct IPN -> 409
    const directReplayResp = await fetch(`${baseUrl}/api/payments/cashmaal/ipn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ipn_key: cmCfg.ipnKey,
        web_id: cmCfg.webId,
        status: '1',
        CM_TID: 'CM-GKD-111',
        Amount: '1500',
        currency: 'PKR',
        order_id: otherOrder.orderId,
      }).toString(),
    });
    assert.equal(directReplayResp.status, 409);
    assert.equal(otherOrder.status, 'pending');

    // 11. Direct CashMaal IPN confirmation followed by cross-order forwarded replay -> 409
    const directPaidResp = await fetch(`${baseUrl}/api/payments/cashmaal/ipn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        ipn_key: cmCfg.ipnKey,
        web_id: cmCfg.webId,
        status: '1',
        CM_TID: 'CM-DIRECT-333',
        Amount: '1000',
        currency: 'PKR',
        order_id: directOrder.orderId,
      }).toString(),
    });
    assert.equal(directPaidResp.status, 200);
    assert.equal(directOrder.status, 'paid');
    assert.equal(paidTransitions, 3);

    const forwardedCrossReplay = await postForwarded(
      {
        order_id: otherOrder.orderId,
        status: '1',
        currency: 'PKR',
        Amount: '1500',
        CM_TID: 'CM-DIRECT-333',
      },
      { eventId: 'evt_gkd_cross_333' }
    );
    assert.equal(forwardedCrossReplay.status, 409);
    assert.equal(forwardedCrossReplay.json.code, 'DUPLICATE_CM_TID');
    assert.equal(otherOrder.status, 'pending');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('verifyCashmaalByCmTid rejects CM_TID already applied to another order', async () => {
  const cfg = makeTestConfig();
  const existingPaid = makeSampleOrder({
    orderId: 'QD-CM-FIRST-1',
    status: 'paid',
    gatewayTransactionId: 'CM-SHARED-777',
    webhookEventId: 'CM-SHARED-777',
  });
  const secondOrder = makeSampleOrder({
    orderId: 'QD-CM-SECOND-2',
    amountPkr: 1000,
    status: 'pending',
  });
  const out = await verifyCashmaalByCmTid({
    cmTid: 'CM-SHARED-777',
    config: cfg,
    order: secondOrder,
    orders: [existingPaid, secondOrder],
    processedWebhookEvents: ['cashmaal_tid_bound:CM-SHARED-777:QD-CM-FIRST-1'],
    releaseHolds: () => {},
    defaultFailureReason: () => 'Failed',
  });
  assert.equal(out.changed, false);
  assert.equal(secondOrder.status, 'pending');
  assert.ok(String(out.error || '').includes('Duplicate CashMaal CM_TID'));
});

test('Frontend source never exposes CASHMAAL secrets or reads GHAR_KA_DASTARKHWAN credentials', () => {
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
        if (
          /CASHMAAL_IPN_KEY|CASHMAAL_IPN_SECRET|CASHMAAL_SECRET_KEY/i.test(content) ||
          /(?:process\.env|import\.meta\.env)[^;\n]*(?:GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET|GHAR_KA_DASTARKHWAN_API_KEY)/i.test(
            content
          )
        ) {
          violations.push(path.relative(rootDir, fullPath));
        }
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    'Frontend code must never reference CashMaal secrets or read Ghar Ka Dastarkhwan credentials'
  );
});

test('normalizeCashmaalPayMethod maps official CashMaal codes and rejects unsupported card code', () => {
  assert.equal(normalizeCashmaalPayMethod('epa'), 'epa');
  assert.equal(normalizeCashmaalPayMethod('easypaisa'), 'epa');
  assert.equal(normalizeCashmaalPayMethod('jca'), 'jca');
  assert.equal(normalizeCashmaalPayMethod('jazzcash'), 'jca');
  assert.equal(normalizeCashmaalPayMethod('cm'), 'cm');
  assert.equal(normalizeCashmaalPayMethod('cashmaal'), 'cm');
  assert.equal(normalizeCashmaalPayMethod('pm'), 'pm');
  assert.equal(normalizeCashmaalPayMethod('btc'), 'btc');
  assert.equal(normalizeCashmaalPayMethod('card'), '');
  assert.equal(normalizeCashmaalPayMethod('visa'), '');
  assert.equal(normalizeCashmaalPayMethod(''), '');

  const epaFields = buildCashmaalCheckoutFields({
    webId: '12345',
    orderId: 'QD-CM-EPA-1',
    tracker: 'trk_cm_epa',
    amountPkr: 500,
    clientEmail: 'test@qismatdraw.pk',
    successUrl: 'https://qismatdraw.ai.studio/payment-return?safepay_status=success',
    cancelUrl: 'https://qismatdraw.ai.studio/payment-return?safepay_status=cancelled',
    ipnUrl: 'https://ghar-ka-dastarkhwan.ai.studio/api/payments/cashmaal/ipn',
    payMethod: 'easypaisa',
  });
  assert.equal(epaFields.pay_method, 'epa');
  const html = renderCashmaalCheckoutRedirectHtml({
    actionUrl: 'https://www.cashmaal.com/Pay/',
    fields: epaFields,
  });
  assert.ok(html.includes('name="pay_method" value="epa"'));
});

test('verifyCashmaalByCmTid uses official api.cmaal.com/verify_v2 and does not cancel orders on status=0 API errors', async () => {
  const cfg = makeTestConfig();
  const order = makeSampleOrder({ orderId: 'QD-CM-ERR-1', amountPkr: 500 });
  let releaseCalled = false;
  let calledUrl = '';
  const prevFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    calledUrl = String(url);
    return new Response(
      JSON.stringify({ status: '0', error: 'Error! Web Id (0) is invalid.' }),
      { status: 200, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }
    );
  };

  try {
    const out = await verifyCashmaalByCmTid({
      cmTid: 'TESTPROBE000',
      config: cfg,
      order,
      releaseHolds: () => {
        releaseCalled = true;
      },
      defaultFailureReason: () => 'Cancelled',
    });
    assert.ok(calledUrl.startsWith('https://api.cmaal.com/verify_v2?'));
    assert.equal(out.checked, true);
    assert.equal(out.changed, false);
    assert.equal(releaseCalled, false);
    assert.equal(order.status, 'pending');
    assert.ok(String(out.error || '').includes('Web Id (0) is invalid'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

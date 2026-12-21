import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  SHARED_GKD_CASHMAAL_IPN_URL,
  buildCashmaalCheckoutFields,
  resolveCashmaalConfig,
  resolveSharedCashmaalIpnUrl,
} from '../server/cashmaal.ts';
import {
  PaymentWebhookLedger,
  processGkdCashmaalWebhook,
  registerCashmaalIntentWithGkd,
  resolveGkdRouterConfig,
  signGkdRawHex,
  validateGatewayPayloadAmountAndCurrency,
  verifyGkdInboundRequest,
  verifyVolzixOrderStatusFromApi,
} from '../server/paymentWebhookRouter.ts';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qd-webhook-test-'));
}

function makeOrder(overrides = {}) {
  return {
    gateway: 'cashmaal',
    orderId: 'QD-CM-1700000000001-ABC123',
    tracker: 'trk_cm_test_001',
    environment: 'sandbox',
    currency: 'PKR',
    amountPkr: 100,
    amountPaisa: 10000,
    status: 'pending',
    safepayState: 'CASHMAAL_CHECKOUT_CREATED',
    failureReason: '',
    purpose: 'ticket',
    ticketId: 'TKT-QD-CM-1700000000001-ABC123',
    ticketNumbers: [],
    ticketIssued: false,
    verifiedByWebhook: false,
    verifiedByReporter: false,
    webhookEventId: '',
    webhookSignatureValid: false,
    updatedAt: new Date().toISOString(),
    verifiedAt: '',
    ...overrides,
  };
}

function makeSignedHeaders({ rawBody, apiKey, secret, timestampSec, eventId }) {
  const ts = String(timestampSec ?? Math.floor(Date.now() / 1000));
  const sig = signGkdRawHex({ rawBody, timestampSec: ts, secret });
  return {
    'content-type': 'application/json',
    'x-gkd-api-key': apiKey,
    'x-gkd-timestamp': ts,
    'x-gkd-signature': sig,
    'x-gkd-event-id': eventId || `evt_${crypto.randomBytes(4).toString('hex')}`,
  };
}

test('1. CashMaal intent registration sends exact headers/body and checkout fields set order_id + addi_info', async () => {
  const dir = makeTempDir();
  const ledger = new PaymentWebhookLedger(dir);
  const apiKey = 'gkd_test_api_key_value';
  const secret = 'gkd_test_webhook_secret_value';
  const cfg = resolveGkdRouterConfig({
    GHAR_KA_DASTARKHWAN_BASE_URL: 'https://gkd.example.com',
    GHAR_KA_DASTARKHWAN_API_KEY: apiKey,
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: secret,
  });

  let capturedUrl = '';
  let capturedHeaders = {};
  let capturedRawBody = '';

  const result = await registerCashmaalIntentWithGkd({
    config: cfg,
    environment: 'sandbox',
    txRef: 'QD-CM-1001-AABBCC',
    tracker: 'trk_cm_reg_1',
    ticketId: 'TKT-QD-CM-1001-AABBCC',
    externalOrderId: 'QD-CM-1001-AABBCC',
    amountPkr: 100,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+923001234567',
    metadata: { prizeId: 'prize_1' },
    ledger,
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init.headers;
      capturedRawBody = String(init.body);
      return new Response(JSON.stringify({ intent_id: 'int_123' }), { status: 201 });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.httpStatus, 201);
  assert.equal(capturedUrl, 'https://gkd.example.com/api/integrations/qismat-draw/payments/register');
  assert.equal(capturedHeaders['X-GKD-Api-Key'], apiKey);
  const expectedSig = signGkdRawHex({
    rawBody: capturedRawBody,
    timestampSec: capturedHeaders['X-GKD-Timestamp'],
    secret,
  });
  assert.equal(capturedHeaders['X-GKD-Signature'], expectedSig);

  const sentBody = JSON.parse(capturedRawBody);
  assert.equal(sentBody.gateway, 'cashmaal');
  assert.equal(sentBody.environment, 'sandbox');
  assert.equal(sentBody.tx_ref, 'QD-CM-1001-AABBCC');
  assert.equal(sentBody.tracker, 'trk_cm_reg_1');
  assert.equal(sentBody.currency, 'PKR');
  assert.equal(sentBody.amount_pkr, 100);

  // Verify redirect checkout fields map order_id = tx_ref and addi_info = tracker
  const checkoutFields = buildCashmaalCheckoutFields({
    webId: '12345',
    orderId: 'QD-CM-1001-AABBCC',
    tracker: 'trk_cm_reg_1',
    amountPkr: 100,
    clientEmail: 'test@example.com',
    description: 'Prize Ticket',
    successUrl: 'https://qd.example.com/payment-return?safepay_status=success',
    cancelUrl: 'https://qd.example.com/payment-return?safepay_status=cancelled',
    ipnUrl: cfg.sandboxCashmaalIpnUrl,
  });
  assert.equal(checkoutFields.order_id, 'QD-CM-1001-AABBCC');
  assert.equal(checkoutFields.addi_info, 'trk_cm_reg_1');
  assert.equal(checkoutFields.custom, 'trk_cm_reg_1');

  // Registration returning non-200/201 MUST fail closed (no redirect allowed)
  const failedReg = await registerCashmaalIntentWithGkd({
    config: cfg,
    environment: 'sandbox',
    txRef: 'QD-CM-1002-DDEEFF',
    tracker: 'trk_cm_reg_2',
    ticketId: 'TKT-QD-CM-1002-DDEEFF',
    externalOrderId: 'QD-CM-1002-DDEEFF',
    amountPkr: 100,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+923001234567',
    ledger,
    fetchImpl: async () => new Response(JSON.stringify({ error: 'Rejected' }), { status: 400 }),
  });
  assert.equal(failedReg.ok, false);
  assert.equal(failedReg.httpStatus, 400);

  // Admin summary must never leak secrets
  const summaryJson = JSON.stringify(
    ledger.getAdminSummary({
      GHAR_KA_DASTARKHWAN_BASE_URL: 'https://gkd.example.com',
      GHAR_KA_DASTARKHWAN_API_KEY: apiKey,
      GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: secret,
    })
  );
  assert.equal(summaryJson.includes(apiKey), false);
  assert.equal(summaryJson.includes(secret), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('2. Successful sandbox payment issues ticket exactly once; duplicate event returns HTTP 200 without re-issuing', () => {
  const dir = makeTempDir();
  const ledger = new PaymentWebhookLedger(dir);
  const order = makeOrder();
  const holds = [];

  const paidPayload = {
    event_id: 'evt_paid_1',
    event_type: 'payment.paid',
    source_app: 'ghar_ka_dastarkhwan',
    origin_app: 'qismat_draw',
    gateway: 'cashmaal',
    environment: 'sandbox',
    tx_ref: order.orderId,
    tracker: order.tracker,
    ticket_id: order.ticketId,
    payment_status: 'paid',
    gateway_reference: 'CM-REF-9001',
    amount_pkr: 100,
    currency: 'PKR',
    verified_by_server_ipn: true,
    issue_ticket_allowed: true,
  };

  const first = processGkdCashmaalWebhook({
    payload: paidPayload,
    headerEventId: 'evt_paid_1',
    orders: [order],
    ledger,
    releaseHolds: (id) => holds.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(first.httpStatus, 200);
  assert.equal(first.didIssueTicket, true);
  assert.equal(first.body.ticket_issued, true);
  assert.equal(order.status, 'paid');
  assert.equal(holds.length, 0);

  // Exact same event_id replay
  const dupEvent = processGkdCashmaalWebhook({
    payload: paidPayload,
    headerEventId: 'evt_paid_1',
    orders: [order],
    ledger,
    releaseHolds: (id) => holds.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(dupEvent.httpStatus, 200);
  assert.equal(dupEvent.didIssueTicket, false);
  assert.equal(dupEvent.body.duplicate, true);

  // Different event_id for the same already-paid tx_ref still issues ZERO additional tickets
  const dupOrder = processGkdCashmaalWebhook({
    payload: { ...paidPayload, event_id: 'evt_paid_2' },
    headerEventId: 'evt_paid_2',
    orders: [order],
    ledger,
    releaseHolds: (id) => holds.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(dupOrder.httpStatus, 200);
  assert.equal(dupOrder.didIssueTicket, false);
  assert.equal(dupOrder.body.already_issued, true);

  // Reusing same CM gateway_reference on a different order is rejected with HTTP 409
  const secondOrder = makeOrder({
    orderId: 'QD-CM-1700000000002-XYZ789',
    tracker: 'trk_cm_test_002',
    ticketId: 'TKT-QD-CM-1700000000002-XYZ789',
  });
  const refConflict = processGkdCashmaalWebhook({
    payload: {
      ...paidPayload,
      event_id: 'evt_paid_3',
      tx_ref: secondOrder.orderId,
      tracker: secondOrder.tracker,
      ticket_id: secondOrder.ticketId,
    },
    headerEventId: 'evt_paid_3',
    orders: [order, secondOrder],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(refConflict.httpStatus, 409);
  assert.equal(refConflict.didIssueTicket, false);
  assert.equal(secondOrder.status, 'pending');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('3. Pending, failed, and cancelled payments return HTTP 200 and never issue tickets', () => {
  const dir = makeTempDir();
  const ledger = new PaymentWebhookLedger(dir);
  const released = [];
  const basePayload = {
    source_app: 'ghar_ka_dastarkhwan',
    origin_app: 'qismat_draw',
    gateway: 'cashmaal',
    environment: 'sandbox',
    amount_pkr: 100,
    currency: 'PKR',
    verified_by_server_ipn: true,
    issue_ticket_allowed: false,
  };

  const pendingOrder = makeOrder({ orderId: 'QD-CM-PEND-1', tracker: 'trk_cm_pend_1', ticketId: 'TKT-PEND-1' });
  const rPending = processGkdCashmaalWebhook({
    payload: { ...basePayload, event_id: 'evt_p', tx_ref: pendingOrder.orderId, tracker: pendingOrder.tracker, ticket_id: pendingOrder.ticketId, payment_status: 'pending' },
    headerEventId: 'evt_p',
    orders: [pendingOrder],
    ledger,
    releaseHolds: (id) => released.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(rPending.httpStatus, 200);
  assert.equal(rPending.didIssueTicket, false);
  assert.equal(pendingOrder.status, 'pending');
  assert.equal(released.length, 0);

  const failedOrder = makeOrder({ orderId: 'QD-CM-FAIL-1', tracker: 'trk_cm_fail_1', ticketId: 'TKT-FAIL-1' });
  const rFailed = processGkdCashmaalWebhook({
    payload: { ...basePayload, event_id: 'evt_f', tx_ref: failedOrder.orderId, tracker: failedOrder.tracker, ticket_id: failedOrder.ticketId, payment_status: 'failed' },
    headerEventId: 'evt_f',
    orders: [failedOrder],
    ledger,
    releaseHolds: (id) => released.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(rFailed.httpStatus, 200);
  assert.equal(rFailed.didIssueTicket, false);
  assert.equal(failedOrder.status, 'failed');
  assert.ok(released.includes(failedOrder.orderId));

  const cancelledOrder = makeOrder({ orderId: 'QD-CM-CANC-1', tracker: 'trk_cm_canc_1', ticketId: 'TKT-CANC-1' });
  const rCancel = processGkdCashmaalWebhook({
    payload: { ...basePayload, event_id: 'evt_c', tx_ref: cancelledOrder.orderId, tracker: cancelledOrder.tracker, ticket_id: cancelledOrder.ticketId, payment_status: 'cancelled' },
    headerEventId: 'evt_c',
    orders: [cancelledOrder],
    ledger,
    releaseHolds: (id) => released.push(id),
    defaultFailureReason: (s) => `Payment ${s}`,
  });
  assert.equal(rCancel.httpStatus, 200);
  assert.equal(rCancel.didIssueTicket, false);
  assert.equal(cancelledOrder.status, 'cancelled');
  assert.ok(released.includes(cancelledOrder.orderId));

  fs.rmSync(dir, { recursive: true, force: true });
});

test('4. Rejects invalid signature, invalid API key, and expired timestamp (>300s)', () => {
  const apiKey = 'test_api_key_abc';
  const secret = 'test_hmac_secret_xyz';
  const cfg = resolveGkdRouterConfig({
    GHAR_KA_DASTARKHWAN_API_KEY: apiKey,
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: secret,
  });
  const rawBody = JSON.stringify({ tx_ref: 'QD-CM-1', payment_status: 'paid' });
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  // Valid request passes
  const validHeaders = makeSignedHeaders({ rawBody, apiKey, secret, timestampSec: nowSec });
  assert.equal(verifyGkdInboundRequest({ rawBody, headers: validHeaders, config: cfg, nowMs }).ok, true);

  // Authorization: Bearer also passes
  const bearerHeaders = { ...validHeaders };
  delete bearerHeaders['x-gkd-api-key'];
  bearerHeaders.authorization = `Bearer ${apiKey}`;
  assert.equal(verifyGkdInboundRequest({ rawBody, headers: bearerHeaders, config: cfg, nowMs }).ok, true);

  // Bad signature rejected
  const badSig = verifyGkdInboundRequest({
    rawBody,
    headers: { ...validHeaders, 'x-gkd-signature': '0'.repeat(64) },
    config: cfg,
    nowMs,
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.httpStatus, 401);

  // Tampered raw body fails HMAC verification
  const tampered = verifyGkdInboundRequest({
    rawBody: rawBody.replace('paid', 'paid '),
    headers: validHeaders,
    config: cfg,
    nowMs,
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.httpStatus, 401);

  // Invalid API key rejected
  const badKey = verifyGkdInboundRequest({
    rawBody,
    headers: { ...validHeaders, 'x-gkd-api-key': 'wrong_key' },
    config: cfg,
    nowMs,
  });
  assert.equal(badKey.ok, false);
  assert.equal(badKey.httpStatus, 401);

  // Expired timestamp (>300s) rejected
  const oldHeaders = makeSignedHeaders({ rawBody, apiKey, secret, timestampSec: nowSec - 301 });
  const expired = verifyGkdInboundRequest({ rawBody, headers: oldHeaders, config: cfg, nowMs });
  assert.equal(expired.ok, false);
  assert.equal(expired.httpStatus, 401);
  assert.equal(expired.code, 'TIMESTAMP_EXPIRED');

  // Unconfigured server fails closed with 503
  const emptyCfg = resolveGkdRouterConfig({});
  const unconf = verifyGkdInboundRequest({ rawBody, headers: validHeaders, config: emptyCfg, nowMs });
  assert.equal(unconf.ok, false);
  assert.equal(unconf.httpStatus, 503);
});

test('5. Rejects incorrect amount, currency, environment mismatch, and non-authoritative paid flags', () => {
  const dir = makeTempDir();
  const ledger = new PaymentWebhookLedger(dir);
  const order = makeOrder({ environment: 'sandbox', amountPkr: 100, currency: 'PKR' });
  const validBase = {
    event_id: 'evt_chk',
    source_app: 'ghar_ka_dastarkhwan',
    origin_app: 'qismat_draw',
    gateway: 'cashmaal',
    environment: 'sandbox',
    tx_ref: order.orderId,
    tracker: order.tracker,
    ticket_id: order.ticketId,
    payment_status: 'paid',
    amount_pkr: 100,
    currency: 'PKR',
    verified_by_server_ipn: true,
    issue_ticket_allowed: true,
  };

  // Wrong amount
  const badAmt = processGkdCashmaalWebhook({
    payload: { ...validBase, event_id: 'evt_amt', amount_pkr: 50 },
    headerEventId: 'evt_amt',
    orders: [order],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => s,
  });
  assert.equal(badAmt.httpStatus, 400);
  assert.equal(badAmt.didIssueTicket, false);

  // Wrong currency
  const badCurr = processGkdCashmaalWebhook({
    payload: { ...validBase, event_id: 'evt_curr', currency: 'USD' },
    headerEventId: 'evt_curr',
    orders: [order],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => s,
  });
  assert.equal(badCurr.httpStatus, 400);
  assert.equal(badCurr.didIssueTicket, false);

  // Cross-environment (production webhook against sandbox order)
  const badEnv = processGkdCashmaalWebhook({
    payload: { ...validBase, event_id: 'evt_env', environment: 'production' },
    headerEventId: 'evt_env',
    orders: [order],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => s,
  });
  assert.equal(badEnv.httpStatus, 409);
  assert.equal(badEnv.didIssueTicket, false);

  // Paid but verified_by_server_ipn === false
  const notVerified = processGkdCashmaalWebhook({
    payload: { ...validBase, event_id: 'evt_nv', verified_by_server_ipn: false },
    headerEventId: 'evt_nv',
    orders: [order],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => s,
  });
  assert.equal(notVerified.httpStatus, 400);
  assert.equal(notVerified.didIssueTicket, false);

  // Paid but issue_ticket_allowed === false
  const notAllowed = processGkdCashmaalWebhook({
    payload: { ...validBase, event_id: 'evt_na', issue_ticket_allowed: false },
    headerEventId: 'evt_na',
    orders: [order],
    ledger,
    releaseHolds: () => {},
    defaultFailureReason: (s) => s,
  });
  assert.equal(notAllowed.httpStatus, 400);
  assert.equal(notAllowed.didIssueTicket, false);

  assert.equal(order.status, 'pending');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('6. Independent SafePay & Volzix amount/currency/environment verification', async () => {
  assert.equal(
    validateGatewayPayloadAmountAndCurrency({
      expectedAmountPkr: 100,
      expectedCurrency: 'PKR',
      incomingAmount: 100,
      incomingCurrency: 'PKR',
    }).ok,
    true
  );
  assert.equal(
    validateGatewayPayloadAmountAndCurrency({
      expectedAmountPkr: 100,
      expectedCurrency: 'PKR',
      incomingAmount: 10000, // paisa
      incomingCurrency: 'PKR',
    }).ok,
    true
  );
  assert.equal(
    validateGatewayPayloadAmountAndCurrency({
      expectedAmountPkr: 100,
      expectedCurrency: 'PKR',
      incomingAmount: 99,
      incomingCurrency: 'PKR',
    }).ok,
    false
  );
  assert.equal(
    validateGatewayPayloadAmountAndCurrency({
      expectedAmountPkr: 100,
      expectedCurrency: 'PKR',
      incomingAmount: 100,
      incomingCurrency: 'USD',
    }).ok,
    false
  );

  // Volzix direct API check enforces environment isolation and exact amount
  const envMismatch = await verifyVolzixOrderStatusFromApi({
    baseUrl: 'https://api.volzix.test',
    apiKey: 'vz_key',
    secretKey: 'vz_sec',
    environment: 'sandbox',
    orderId: 'QDV-1',
    tracker: 'trk_vz_1',
    expectedAmountPkr: 100,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ status: 'PAID', environment: 'production', amount: 100, currency: 'PKR' }),
        { status: 200 }
      ),
  });
  assert.equal(envMismatch.ok, false);
  assert.equal(envMismatch.status, 'failed');

  const okVolzix = await verifyVolzixOrderStatusFromApi({
    baseUrl: 'https://api.volzix.test',
    apiKey: 'vz_key',
    secretKey: 'vz_sec',
    environment: 'sandbox',
    orderId: 'QDV-1',
    tracker: 'trk_vz_1',
    expectedAmountPkr: 100,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ status: 'PAID', environment: 'sandbox', amount: 100, currency: 'PKR' }),
        { status: 200 }
      ),
  });
  assert.equal(okVolzix.ok, true);
  assert.equal(okVolzix.status, 'paid');
});

test('7. CashMaal uses shared Ghar Ka Dastarkhwan IPN URL and sandbox mode by default', () => {
  const defaultCfg = resolveCashmaalConfig({});
  assert.equal(defaultCfg.envMode, 'sandbox');
  assert.equal(resolveCashmaalConfig({ CASHMAAL_ENV: 'sandbox' }).envMode, 'sandbox');
  assert.equal(resolveCashmaalConfig({ CASHMAAL_ENV: 'production' }).envMode, 'production');

  const expectedSharedIpn =
    'https://ghar-ka-dastarkhwan.ai.studio/api/payments/cashmaal/ipn';
  assert.equal(SHARED_GKD_CASHMAAL_IPN_URL, expectedSharedIpn);
  assert.equal(resolveSharedCashmaalIpnUrl({}), expectedSharedIpn);
  assert.equal(
    resolveSharedCashmaalIpnUrl({ CASHMAAL_IPN_URL: 'https://gkd.example.com/api/payments/cashmaal/ipn' }),
    'https://gkd.example.com/api/payments/cashmaal/ipn'
  );
  assert.equal(
    resolveSharedCashmaalIpnUrl({ GHAR_KA_DASTARKHWAN_BASE_URL: 'https://gkd.example.com/' }),
    'https://gkd.example.com/api/payments/cashmaal/ipn'
  );
  // Invalid/insecure override falls back safely to shared GKD IPN URL
  assert.equal(
    resolveSharedCashmaalIpnUrl({ CASHMAAL_IPN_URL: 'http://insecure.example.com/ipn' }),
    expectedSharedIpn
  );

  // Checkout fields carry shared GKD IPN URL, not Qismat Draw's origin
  const fields = buildCashmaalCheckoutFields({
    webId: '12345',
    orderId: 'QD-CM-SANDBOX-1',
    tracker: 'trk_cm_sbx_1',
    amountPkr: 100,
    clientEmail: 'sbx@example.com',
    successUrl: 'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app/payment-return?safepay_status=success',
    cancelUrl: 'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app/payment-return?safepay_status=cancelled',
    ipnUrl: resolveSharedCashmaalIpnUrl({}),
  });
  assert.equal(fields.ipn_url, expectedSharedIpn);
  assert.equal(fields.ipn_url.includes('bzkt5hn5bllnv6w2g5hnkt'), false);
  assert.equal(fields.order_id, 'QD-CM-SANDBOX-1');
  assert.equal(fields.addi_info, 'trk_cm_sbx_1');
});

test('10. Registration detects AI Studio 302 cookie gate, rejects 200 HTML, normalizes URLs, skips MY_* placeholders, and retries transient 503', async () => {
  const dir = makeTempDir();
  const ledger = new PaymentWebhookLedger(dir);

  // Full path accidentally pasted into BASE_URL is stripped cleanly
  const fullPathCfg = resolveGkdRouterConfig({
    GHAR_KA_DASTARKHWAN_BASE_URL:
      'https://gkd.example.com/api/integrations/qismat-draw/payments/register/',
    GHAR_KA_DASTARKHWAN_API_KEY: 'real_api_key',
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'real_webhook_secret',
  });
  assert.equal(fullPathCfg.baseUrl, 'https://gkd.example.com');
  assert.equal(fullPathCfg.baseUrlIsPreviewProxy, false);
  assert.equal(fullPathCfg.sandboxCashmaalIpnUrl, 'https://gkd.example.com/api/payments/cashmaal/ipn');

  // MY_* placeholder credentials must not count as configured
  const placeholderCfg = resolveGkdRouterConfig({
    GHAR_KA_DASTARKHWAN_BASE_URL: 'https://gkd.example.com',
    GHAR_KA_DASTARKHWAN_API_KEY: 'MY_GKD_API_KEY',
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'MY_GKD_SECRET',
  });
  assert.equal(placeholderCfg.registrationConfigured, false);

  // AI Studio ais-pre-* 302 cookie gate fails closed with explicit diagnostic code
  const previewCfg = resolveGkdRouterConfig({
    GHAR_KA_DASTARKHWAN_BASE_URL:
      'https://ais-pre-bk24azf6bmivvee5dl2rsm-1011207640664.europe-west2.run.app',
    GHAR_KA_DASTARKHWAN_API_KEY: 'real_api_key',
    GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET: 'real_webhook_secret',
  });
  assert.equal(previewCfg.baseUrlIsPreviewProxy, true);
  let redirectAttempts = 0;
  const cookieGateRes = await registerCashmaalIntentWithGkd({
    config: previewCfg,
    environment: 'sandbox',
    txRef: 'QD-CM-2001-COOKIE',
    tracker: 'trk_cm_cookie_1',
    ticketId: 'TKT-QD-CM-2001-COOKIE',
    externalOrderId: 'QD-CM-2001-COOKIE',
    amountPkr: 100,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+923001234567',
    ledger,
    fetchImpl: async () => {
      redirectAttempts += 1;
      return new Response('', {
        status: 302,
        headers: { Location: '/__cookie_check.html?return_url=test' },
      });
    },
  });
  assert.equal(cookieGateRes.ok, false);
  assert.equal(cookieGateRes.code, 'GKD_PREVIEW_COOKIE_GATE');
  assert.equal(cookieGateRes.httpStatus, 302);
  assert.equal(redirectAttempts, 1);

  // HTTP 200 HTML SPA fallback MUST fail closed (never treated as registered)
  const htmlRes = await registerCashmaalIntentWithGkd({
    config: fullPathCfg,
    environment: 'sandbox',
    txRef: 'QD-CM-2002-HTML',
    tracker: 'trk_cm_html_1',
    ticketId: 'TKT-QD-CM-2002-HTML',
    externalOrderId: 'QD-CM-2002-HTML',
    amountPkr: 100,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+923001234567',
    ledger,
    fetchImpl: async () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  });
  assert.equal(htmlRes.ok, false);
  assert.equal(htmlRes.code, 'GKD_INVALID_RESPONSE');
  assert.equal(htmlRes.httpStatus, 502);

  // Transient 503 retries once and succeeds; outbound body contains origin_app='qismat_draw'
  let retryCalls = 0;
  let capturedBody = {};
  const retryRes = await registerCashmaalIntentWithGkd({
    config: fullPathCfg,
    environment: 'sandbox',
    txRef: 'QD-CM-2003-RETRY',
    tracker: 'trk_cm_retry_1',
    ticketId: 'TKT-QD-CM-2003-RETRY',
    externalOrderId: 'QD-CM-2003-RETRY',
    amountPkr: 100,
    customerName: 'Test User',
    customerEmail: 'test@example.com',
    customerPhone: '+923001234567',
    ledger,
    fetchImpl: async (_url, init) => {
      retryCalls += 1;
      capturedBody = JSON.parse(String(init.body));
      if (retryCalls === 1) {
        return new Response(JSON.stringify({ error: 'Temporarily busy' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, intent_id: 'int_retry_ok' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.equal(retryRes.ok, true);
  assert.equal(retryCalls, 2);
  assert.equal(retryRes.attempts, 2);
  assert.equal(retryRes.responseId, 'int_retry_ok');
  assert.equal(capturedBody.origin_app, 'qismat_draw');

  fs.rmSync(dir, { recursive: true, force: true });
});

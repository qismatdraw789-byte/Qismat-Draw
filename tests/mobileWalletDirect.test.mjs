import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MobileWalletDirectService,
  MAX_OTP_REQUESTS_PER_WINDOW,
  MAX_VERIFY_ATTEMPTS,
  OTP_TTL_MS,
  RESEND_COOLDOWN_MS,
  buildEasypaisaInitiateMaRequest,
  buildEasypaisaInquireTransactionRequest,
  buildJazzCashMWalletV2Payload,
  computeJazzCashSecureHash,
  normalizeCnicLast6,
  normalizePakistanMobileE164,
  validateExternalHttpsUrl,
  verifyEasypaisaStatusResponse,
  verifyJazzCashCallback,
} from '../server/mobileWalletDirect.ts';

const MOCK_TWILIO_ENV = {
  TWILIO_ACCOUNT_SID: 'AC_TEST_ONLY_0000',
  TWILIO_AUTH_TOKEN: 'TEST_AUTH_TOKEN_ONLY',
  TWILIO_SMS_FROM: '+15555550100',
  OTP_SIGNING_SECRET: 'test-signing-secret-32-chars-minimum-1234',
};

const MOCK_MERCHANT_ENV = {
  ...MOCK_TWILIO_ENV,
  JAZZCASH_ENABLED: 'true',
  JAZZCASH_MERCHANT_ID: 'MC_TEST',
  JAZZCASH_PASSWORD: 'PW_TEST',
  JAZZCASH_INTEGRITY_SALT: 'SALT_TEST_INTEGRITY',
  JAZZCASH_BASE_URL: 'https://payments.example.com/jazzcash',
  EASYPAISA_ENABLED: 'true',
  EASYPAISA_STORE_ID: '12345',
  EASYPAISA_ACCOUNT_NUM: '987654321',
  EASYPAISA_USERNAME: 'ep_user',
  EASYPAISA_PASSWORD: 'ep_password',
  EASYPAISA_BASE_URL: 'https://payments.example.com/easypaisa/rest/v4',
  EASYPAISA_INQUIRE_URL: 'https://payments.example.com/easypaisa/rest/v4/inquire-transaction',
  EASYPAISA_POSTBACK_URL: 'https://qismatdraw.ai.studio/api/payments/mobile-wallet-direct/easypaisa/postback',
};

test('normalizePakistanMobileE164 and normalizeCnicLast6 validate strictly', () => {
  assert.deepEqual(normalizePakistanMobileE164('+92 300 1234567'), {
    ok: true,
    e164: '+923001234567',
    local: '03001234567',
    masked: '+92 300•••••67',
  });
  assert.equal(normalizePakistanMobileE164('04212345678').ok, false);
  assert.equal(normalizePakistanMobileE164('+14155550100').ok, false);

  assert.deepEqual(normalizeCnicLast6('123456'), { ok: true, last6: '123456' });
  assert.equal(normalizeCnicLast6('4210112345671').ok, false); // reject full 13-digit CNIC
  assert.equal(normalizeCnicLast6('12345').ok, false);
  assert.equal(normalizeCnicLast6('12345a').ok, false);
});

test('validateExternalHttpsUrl blocks http, loopback, private IPs, and metadata endpoints', () => {
  assert.equal(validateExternalHttpsUrl('http://payments.example.com'), null);
  assert.equal(validateExternalHttpsUrl('https://localhost/api'), null);
  assert.equal(validateExternalHttpsUrl('https://127.0.0.1/api'), null);
  assert.equal(validateExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateExternalHttpsUrl('https://10.0.0.1/api'), null);
  assert.ok(validateExternalHttpsUrl('https://payments.example.com/api'));
});

test('status reports standaloneWalletOtpSupported=false and fails closed when disabled/unconfigured', async () => {
  const svc = new MobileWalletDirectService({ getEnv: () => ({}) });
  const status = svc.getPublicStatus();
  assert.equal(status.providers.jazzcash.standaloneWalletOtpSupported, false);
  assert.equal(status.providers.easypaisa.standaloneWalletOtpSupported, false);
  assert.equal(status.providers.jazzcash.requiresCnicLast6, true);
  assert.equal(status.providers.easypaisa.requiresCnicLast6, false);
  assert.equal(status.providers.jazzcash.enabled, false);
  assert.equal(status.providers.easypaisa.enabled, false);
  assert.equal(status.providers.jazzcash.readyForPayment, false);
  assert.equal(status.providers.easypaisa.readyForPayment, false);

  const reqOtp = await svc.requestOtp({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001234567',
  });
  assert.equal(reqOtp.httpStatus, 503);
  assert.equal(reqOtp.body.code, 'SMS_OTP_PROVIDER_NOT_CONFIGURED');

  // JazzCash requires last 6 CNIC digits
  const missingCnic = svc.initiatePayment({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001234567',
    amountPkr: 500,
    purpose: 'ticket',
    idempotencyKey: 'idem_jc_missing_cnic_01',
  });
  assert.equal(missingCnic.httpStatus, 400);
  assert.equal(missingCnic.body.code, 'INVALID_CNIC_LAST6');

  // Disabled pending approval returns 503 without marking paid or issuing tickets
  const disabledJc = svc.initiatePayment({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001234567',
    cnicLast6: '123456',
    amountPkr: 500,
    purpose: 'ticket',
    idempotencyKey: 'idem_jc_disabled_001',
  });
  assert.equal(disabledJc.httpStatus, 503);
  assert.equal(disabledJc.body.code, 'GATEWAY_DISABLED_PENDING_APPROVAL');
  assert.equal(disabledJc.body.paid, false);
  assert.equal(disabledJc.body.ticketsIssued, false);

  // Disabled callbacks fail closed with 503
  assert.equal(svc.handleJazzCashCallback({}).httpStatus, 503);
  assert.equal(svc.handleEasypaisaPostBack({}).httpStatus, 503);
});

test('JazzCash MWallet v2.0 payload signing and callback verification enforce HMAC-SHA256, amount, and 000 code', () => {
  const payload = buildJazzCashMWalletV2Payload({
    merchantId: 'MC_TEST',
    password: 'PW_TEST',
    integritySalt: 'SALT_TEST_INTEGRITY',
    txnRefNo: 'MWDJC001122334455',
    billReference: 'BILL001',
    description: 'QismatDraw Ticket',
    amountPkr: 250,
    mobileLocal: '03001234567',
    cnicLast6: '123456',
    now: new Date('2026-12-20T08:00:00Z'),
  });

  assert.equal(payload.pp_Version, '2.0');
  assert.equal(payload.pp_TxnType, 'MWALLET');
  assert.equal(payload.pp_Amount, '25000'); // paisas x100
  assert.equal(payload.pp_MobileNumber, '03001234567');
  assert.equal(payload.pp_CNIC, '123456');
  assert.match(payload.pp_SecureHash, /^[A-F0-9]{64}$/);
  assert.equal('pp_MPIN' in payload, false);

  const validCallbackFields = {
    pp_TxnRefNo: 'MWDJC001122334455',
    pp_TxnCurrency: 'PKR',
    pp_Amount: '25000',
    pp_ResponseCode: '000',
    pp_ResponseMessage: 'Thank you for using JazzCash',
    pp_AuthCode: 'AUTH123',
  };
  const sig = computeJazzCashSecureHash(validCallbackFields, 'SALT_TEST_INTEGRITY');

  // Valid signed paid callback
  const ok = verifyJazzCashCallback({
    payload: { ...validCallbackFields, pp_SecureHash: sig },
    integritySalt: 'SALT_TEST_INTEGRITY',
    expectedTxnRefNo: 'MWDJC001122334455',
    expectedAmountPkr: 250,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.paid, true);
  assert.equal(ok.authCode, 'AUTH123');

  // Tampered amount rejected
  const tampered = verifyJazzCashCallback({
    payload: { ...validCallbackFields, pp_Amount: '100', pp_SecureHash: sig },
    integritySalt: 'SALT_TEST_INTEGRITY',
    expectedTxnRefNo: 'MWDJC001122334455',
    expectedAmountPkr: 250,
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.paid, false);
  assert.equal(tampered.code, 'INVALID_SIGNATURE');

  // Valid signature but non-000 code is NOT paid
  const declinedFields = { ...validCallbackFields, pp_ResponseCode: '124' };
  const declinedSig = computeJazzCashSecureHash(declinedFields, 'SALT_TEST_INTEGRITY');
  const declined = verifyJazzCashCallback({
    payload: { ...declinedFields, pp_SecureHash: declinedSig },
    integritySalt: 'SALT_TEST_INTEGRITY',
    expectedTxnRefNo: 'MWDJC001122334455',
    expectedAmountPkr: 250,
  });
  assert.equal(declined.ok, true);
  assert.equal(declined.paid, false);
});

test('Easypaisa MA REST v4 request builders and inquire-transaction verifier work strictly', () => {
  const initReq = buildEasypaisaInitiateMaRequest({
    baseUrl: 'https://payments.example.com/easypaisa/rest/v4',
    username: 'ep_user',
    password: 'ep_password',
    orderId: 'MWDEP001122',
    storeId: '12345',
    amountPkr: 500,
    mobileLocal: '03451234567',
    postBackUrl: 'https://qismatdraw.ai.studio/api/payments/mobile-wallet-direct/easypaisa/postback',
  });
  assert.equal(initReq.url, 'https://payments.example.com/easypaisa/rest/v4/initiate-ma-transaction');
  assert.equal(initReq.body.transactionType, 'MA');
  assert.equal(initReq.body.transactionAmount, '500.00');
  assert.equal(initReq.body.mobileAccountNo, '03451234567');
  assert.equal(initReq.headers.Credentials, Buffer.from('ep_user:ep_password').toString('base64'));
  assert.equal('mpin' in initReq.body, false);

  const inqReq = buildEasypaisaInquireTransactionRequest({
    inquireUrl: 'https://payments.example.com/easypaisa/rest/v4/inquire-transaction',
    username: 'ep_user',
    password: 'ep_password',
    orderId: 'MWDEP001122',
    storeId: '12345',
    accountNum: '987654321',
  });
  assert.equal(inqReq.body.accountNum, '987654321');
  assert.equal(inqReq.body.storeId, '12345');

  const paidResp = verifyEasypaisaStatusResponse({
    payload: {
      orderId: 'MWDEP001122',
      transactionAmount: '500.00',
      responseCode: '0000',
      transactionStatus: 'PAID',
      transactionId: 'EP_TX_999',
    },
    expectedOrderId: 'MWDEP001122',
    expectedAmountPkr: 500,
  });
  assert.equal(paidResp.ok, true);
  assert.equal(paidResp.paid, true);
  assert.equal(paidResp.transactionId, 'EP_TX_999');

  const pendingResp = verifyEasypaisaStatusResponse({
    payload: {
      orderId: 'MWDEP001122',
      transactionAmount: '500.00',
      responseCode: '0000',
      transactionStatus: 'PENDING',
    },
    expectedOrderId: 'MWDEP001122',
    expectedAmountPkr: 500,
  });
  assert.equal(pendingResp.paid, false);

  const wrongAmount = verifyEasypaisaStatusResponse({
    payload: {
      orderId: 'MWDEP001122',
      transactionAmount: '10.00',
      responseCode: '0000',
      transactionStatus: 'PAID',
    },
    expectedOrderId: 'MWDEP001122',
    expectedAmountPkr: 500,
  });
  assert.equal(wrongAmount.ok, false);
  assert.equal(wrongAmount.paid, false);
});

test('staged authorization keeps paid=false, blocks duplicate idempotency keys, and enforces SMS OTP security', async () => {
  let nowMs = 1_700_000_000_000;
  let lastCode = '';
  const svc = new MobileWalletDirectService({
    getEnv: () => MOCK_MERCHANT_ENV,
    nowFn: () => nowMs,
    dispatcher: async ({ code }) => {
      lastCode = code;
      return { ok: true };
    },
  });

  // Optional SMS OTP lifecycle
  const req1 = await svc.requestOtp({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001112233',
  });
  assert.equal(req1.httpStatus, 200);
  assert.equal(req1.body.paymentVerified, false);
  assert.equal(JSON.stringify(req1.body).includes(lastCode), false);

  const cooldown = await svc.requestOtp({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001112233',
  });
  assert.equal(cooldown.httpStatus, 429);

  // Max attempts lockout
  const wrongCode = lastCode === '000000' ? '111111' : '000000';
  for (let i = 1; i < MAX_VERIFY_ATTEMPTS; i++) {
    assert.equal(
      svc.verifyOtp({ userId: 'u1', challengeId: req1.body.challengeId, provider: 'jazzcash', phone: '+923001112233', code: wrongCode }).httpStatus,
      400
    );
  }
  assert.equal(
    svc.verifyOtp({ userId: 'u1', challengeId: req1.body.challengeId, provider: 'jazzcash', phone: '+923001112233', code: wrongCode }).httpStatus,
    429
  );

  // Rate limit + expiry
  for (let i = 1; i < MAX_OTP_REQUESTS_PER_WINDOW; i++) {
    nowMs += RESEND_COOLDOWN_MS + 1000;
    const r = await svc.requestOtp({ userId: 'u1', provider: 'jazzcash', phone: '+923001112233' });
    assert.equal(r.httpStatus, 200);
  }
  nowMs += RESEND_COOLDOWN_MS + 1000;
  assert.equal((await svc.requestOtp({ userId: 'u1', provider: 'jazzcash', phone: '+923001112233' })).httpStatus, 429);

  // Initiate JazzCash MWallet v2.0 stays staged (paid=false, ticketsIssued=false)
  const jcInit = svc.initiatePayment({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001112233',
    cnicLast6: '123456',
    amountPkr: 500,
    purpose: 'ticket',
    idempotencyKey: 'idem_jc_staged_001',
  });
  assert.equal(jcInit.httpStatus, 503);
  assert.equal(jcInit.body.code, 'MERCHANT_AUTHORIZATION_ADAPTER_STAGED');
  assert.equal(jcInit.body.paid, false);
  assert.equal(jcInit.body.ticketsIssued, false);

  // Duplicate idempotency key blocked with 409
  const jcDup = svc.initiatePayment({
    userId: 'u1',
    provider: 'jazzcash',
    phone: '+923001112233',
    cnicLast6: '123456',
    amountPkr: 500,
    purpose: 'ticket',
    idempotencyKey: 'idem_jc_staged_001',
  });
  assert.equal(jcDup.httpStatus, 409);
  assert.equal(jcDup.body.code, 'DUPLICATE_PAYMENT_INTENT');

  // Easypaisa postBack requires server-side inquire-transaction
  const epInit = svc.initiatePayment({
    userId: 'u1',
    provider: 'easypaisa',
    phone: '+923451112233',
    amountPkr: 500,
    purpose: 'ticket',
    idempotencyKey: 'idem_ep_staged_001',
  });
  assert.equal(epInit.httpStatus, 503);
  const postBack = svc.handleEasypaisaPostBack({ orderId: epInit.body.intentId });
  assert.equal(postBack.httpStatus, 503);
  assert.equal(postBack.body.code, 'EASYPAISA_INQUIRE_REQUIRED');
  assert.equal(postBack.body.paid, false);
  assert.equal(postBack.body.ticketsIssued, false);

  // Signed JazzCash callback transitions intent to paid without issuing tickets inline
  const cbFields = {
    pp_TxnRefNo: String(jcInit.body.intentId),
    pp_TxnCurrency: 'PKR',
    pp_Amount: '50000',
    pp_ResponseCode: '000',
    pp_AuthCode: 'JC_AUTH_42',
  };
  const cbSig = computeJazzCashSecureHash(cbFields, MOCK_MERCHANT_ENV.JAZZCASH_INTEGRITY_SALT);
  const cbRes = svc.handleJazzCashCallback({ ...cbFields, pp_SecureHash: cbSig });
  assert.equal(cbRes.httpStatus, 200);
  assert.equal(cbRes.body.paid, true);
  assert.equal(cbRes.body.ticketsIssued, false);

  // Replay of paid callback returns alreadyProcessed: true
  const cbReplay = svc.handleJazzCashCallback({ ...cbFields, pp_SecureHash: cbSig });
  assert.equal(cbReplay.httpStatus, 200);
  assert.equal(cbReplay.body.alreadyProcessed, true);
  assert.ok(OTP_TTL_MS === 300000);
});

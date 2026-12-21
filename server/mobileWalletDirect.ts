import crypto from 'node:crypto';

export type DirectWalletProvider = 'jazzcash' | 'easypaisa';
export type DirectOtpProviderId = 'twilio_sms' | 'twilio_whatsapp' | 'whatsapp_cloud';

export interface ProviderConfigStatus {
  provider: DirectWalletProvider;
  label: string;
  apiVersion: string;
  authorizationModel: string;
  requiresCnicLast6: boolean;
  standaloneWalletOtpSupported: false;
  enabled: boolean;
  merchantConfigured: boolean;
  missingMerchantCredentials: string[];
  smsVerificationConfigured: boolean;
  smsVerificationProvider: DirectOtpProviderId | null;
  missingSmsCredentials: string[];
  readyForPayment: boolean;
  pendingConfiguration: boolean;
}

export interface MobileWalletDirectPublicStatus {
  ok: true;
  providers: {
    jazzcash: ProviderConfigStatus;
    easypaisa: ProviderConfigStatus;
  };
  otpExpirySeconds: number;
  resendCooldownSeconds: number;
  maxVerifyAttempts: number;
  note: string;
}

export interface ResolvedDirectConfig {
  jazzcash: {
    enabledFlag: boolean;
    merchantId: string;
    password: string;
    integritySalt: string;
    baseUrl: string;
    returnUrl: string;
    missingMerchantCredentials: string[];
  };
  easypaisa: {
    enabledFlag: boolean;
    storeId: string;
    accountNum: string;
    username: string;
    password: string;
    hashKey: string;
    baseUrl: string;
    inquireUrl: string;
    postBackUrl: string;
    missingMerchantCredentials: string[];
  };
  twilio: {
    accountSid: string;
    authToken: string;
    smsFrom: string;
    whatsappFrom: string;
  };
  whatsappCloud: {
    accessToken: string;
    phoneNumberId: string;
  };
  signingSecret: string;
}

export interface JazzCashMWalletV2Payload {
  pp_Version: '2.0';
  pp_TxnType: 'MWALLET';
  pp_Language: 'EN';
  pp_MerchantID: string;
  pp_Password: string;
  pp_TxnRefNo: string;
  pp_Amount: string;
  pp_TxnCurrency: 'PKR';
  pp_TxnDateTime: string;
  pp_TxnExpiryDateTime: string;
  pp_BillReference: string;
  pp_Description: string;
  pp_MobileNumber: string;
  pp_CNIC: string;
  pp_ReturnURL?: string;
  pp_SecureHash: string;
}

export interface EasypaisaInitiateMaRequest {
  url: string;
  headers: {
    'Content-Type': 'application/json';
    Accept: 'application/json';
    Credentials: string;
  };
  body: {
    orderId: string;
    storeId: string;
    transactionAmount: string;
    transactionType: 'MA';
    mobileAccountNo: string;
    emailAddress?: string;
    postBackURL?: string;
  };
}

export interface EasypaisaInquireRequest {
  url: string;
  headers: {
    'Content-Type': 'application/json';
    Accept: 'application/json';
    Credentials: string;
  };
  body: {
    orderId: string;
    storeId: string;
    accountNum: string;
  };
}

interface StoredOtpChallenge {
  challengeId: string;
  userId: string;
  provider: DirectWalletProvider;
  phoneE164: string;
  saltHex: string;
  otpHashHex: string;
  attempts: number;
  maxAttempts: number;
  createdAtMs: number;
  expiresAtMs: number;
  consumed: boolean;
  otpProvider: DirectOtpProviderId;
}

interface VerificationTokenPayload {
  sub: string;
  provider: DirectWalletProvider;
  phoneE164: string;
  jti: string;
  purpose: 'mobile_verification_only';
  paymentVerified: false;
  iat: number;
  exp: number;
}

interface StoredPaymentIntent {
  idempotencyKey: string;
  intentId: string;
  userId: string;
  provider: DirectWalletProvider;
  phoneE164: string;
  phoneLocal: string;
  cnicLast6?: string;
  amountPkr: number;
  purpose: 'ticket' | 'wallet_topup';
  status: 'pending_authorization' | 'paid' | 'failed' | 'cancelled';
  createdAtMs: number;
  gatewayRef?: string;
  verifiedAtMs?: number;
}

export interface NormalizedPakistanMobile {
  ok: true;
  e164: string;
  local: string;
  masked: string;
}

export interface InvalidPakistanMobile {
  ok: false;
  error: string;
}

export const OTP_TTL_MS = 5 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const MAX_OTP_REQUESTS_PER_WINDOW = 5;
export const MAX_VERIFY_ATTEMPTS = 5;
export const VERIFICATION_TOKEN_TTL_MS = 15 * 60 * 1000;

const MISSING_SMS_OTP_ENV_LIST = [
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_SMS_FROM',
];

function cleanRealEnvValue(val: string | undefined): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || trimmed.startsWith('MY_')) return '';
  return trimmed;
}

function parseTrueFlag(val: string | undefined): boolean {
  const norm = String(val || '').trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on';
}

export function isDirectWalletProvider(raw: unknown): raw is DirectWalletProvider {
  return raw === 'jazzcash' || raw === 'easypaisa';
}

export function validateExternalHttpsUrl(rawUrl: string): URL | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return null;
  }
  return parsed;
}

/**
 * Validates and normalizes Pakistani mobile numbers strictly to E.164 (+923XXXXXXXXX)
 * and local merchant API format (03XXXXXXXXX).
 */
export function normalizePakistanMobileE164(
  rawInput: unknown
): NormalizedPakistanMobile | InvalidPakistanMobile {
  const cleaned = String(rawInput ?? '')
    .trim()
    .replace(/[\s()-]+/g, '');
  if (!cleaned) {
    return { ok: false, error: 'Please enter your Pakistani mobile number (+92 3XX XXXXXXX).' };
  }
  if (!/^\+?\d{10,14}$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Invalid mobile number format. Use a valid Pakistani mobile number (+92 3XX XXXXXXX).',
    };
  }
  let national = '';
  if (/^\+923\d{9}$/.test(cleaned)) national = cleaned.slice(3);
  else if (/^923\d{9}$/.test(cleaned)) national = cleaned.slice(2);
  else if (/^00923\d{9}$/.test(cleaned)) national = cleaned.slice(4);
  else if (/^03\d{9}$/.test(cleaned)) national = cleaned.slice(1);
  else if (/^3\d{9}$/.test(cleaned)) national = cleaned;
  else {
    return {
      ok: false,
      error: 'Only valid Pakistani mobile numbers starting with +92 3XX are supported.',
    };
  }

  return {
    ok: true,
    e164: `+92${national}`,
    local: `0${national}`,
    masked: `+92 ${national.slice(0, 3)}•••••${national.slice(-2)}`,
  };
}

/**
 * Validates the last 6 digits of CNIC required by official JazzCash MWallet REST API v2.0.
 * Never accepts or stores a full 13-digit CNIC.
 */
export function normalizeCnicLast6(
  rawInput: unknown
): { ok: true; last6: string } | { ok: false; error: string } {
  const clean = String(rawInput ?? '').trim();
  if (!/^\d{6}$/.test(clean)) {
    return {
      ok: false,
      error:
        'Enter only the last 6 digits of your CNIC (required by JazzCash MWallet v2.0; do not enter your full 13-digit CNIC).',
    };
  }
  return { ok: true, last6: clean };
}

function formatJazzCashDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

function timingSafeStrEq(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Computes the official JazzCash HMAC-SHA256 `pp_SecureHash` over sorted non-empty
 * `pp_*` parameter values joined by `&` and prefixed with `${integritySalt}&`.
 */
export function computeJazzCashSecureHash(
  fields: Record<string, string | undefined>,
  integritySalt: string
): string {
  const sortedKeys = Object.keys(fields)
    .filter((k) => k !== 'pp_SecureHash' && fields[k] !== undefined && String(fields[k]).trim() !== '')
    .sort((a, b) => a.localeCompare(b));
  const valueChain = sortedKeys.map((k) => String(fields[k]).trim()).join('&');
  const message = `${integritySalt}&${valueChain}`;
  return crypto.createHmac('sha256', integritySalt).update(message, 'utf8').digest('hex').toUpperCase();
}

/**
 * Builds an official JazzCash MWallet REST API v2.0 `DoMWalletTransaction` payload
 * signed with HMAC-SHA256. Never includes customer MPIN or password.
 */
export function buildJazzCashMWalletV2Payload(params: {
  merchantId: string;
  password: string;
  integritySalt: string;
  txnRefNo: string;
  billReference: string;
  description: string;
  amountPkr: number;
  mobileLocal: string;
  cnicLast6: string;
  returnUrl?: string;
  now?: Date;
  expiryMinutes?: number;
}): JazzCashMWalletV2Payload {
  const now = params.now || new Date();
  const expiry = new Date(now.getTime() + (params.expiryMinutes ?? 15) * 60 * 1000);
  const amountPaisas = Math.round(params.amountPkr * 100);
  const baseFields: Record<string, string | undefined> = {
    pp_Version: '2.0',
    pp_TxnType: 'MWALLET',
    pp_Language: 'EN',
    pp_MerchantID: params.merchantId,
    pp_Password: params.password,
    pp_TxnRefNo: params.txnRefNo.slice(0, 20),
    pp_Amount: String(amountPaisas),
    pp_TxnCurrency: 'PKR',
    pp_TxnDateTime: formatJazzCashDateTime(now),
    pp_TxnExpiryDateTime: formatJazzCashDateTime(expiry),
    pp_BillReference: params.billReference.slice(0, 20),
    pp_Description: params.description.slice(0, 120),
    pp_MobileNumber: params.mobileLocal,
    pp_CNIC: params.cnicLast6,
    ...(params.returnUrl ? { pp_ReturnURL: params.returnUrl } : {}),
  };
  const pp_SecureHash = computeJazzCashSecureHash(baseFields, params.integritySalt);
  return {
    ...(baseFields as unknown as Omit<JazzCashMWalletV2Payload, 'pp_SecureHash'>),
    pp_SecureHash,
  };
}

/**
 * Strictly verifies an incoming JazzCash MWallet v2.0 callback payload.
 * Requires valid HMAC-SHA256 `pp_SecureHash`, exact PKR paisa amount, matching ref/order,
 * and official response code `000`.
 */
export function verifyJazzCashCallback(params: {
  payload: Record<string, unknown>;
  integritySalt: string;
  expectedTxnRefNo: string;
  expectedAmountPkr: number;
}): { ok: boolean; paid: boolean; code: string; error?: string; authCode?: string } {
  const rawHash = String(params.payload.pp_SecureHash ?? '').trim().toUpperCase();
  if (!rawHash || !params.integritySalt) {
    return { ok: false, paid: false, code: 'MISSING_SIGNATURE', error: 'Missing JazzCash secure hash.' };
  }
  const fieldsForHash: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(params.payload)) {
    if (k === 'pp_SecureHash' || !k.startsWith('pp')) continue;
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      fieldsForHash[k] = String(v).trim();
    }
  }
  const expectedHash = computeJazzCashSecureHash(fieldsForHash, params.integritySalt);
  if (!timingSafeStrEq(rawHash, expectedHash)) {
    return { ok: false, paid: false, code: 'INVALID_SIGNATURE', error: 'Invalid JazzCash HMAC-SHA256 signature.' };
  }

  const refNo = String(params.payload.pp_TxnRefNo ?? '').trim();
  if (!refNo || refNo !== params.expectedTxnRefNo) {
    return { ok: false, paid: false, code: 'REF_MISMATCH', error: 'JazzCash transaction reference mismatch.' };
  }
  const currency = String(params.payload.pp_TxnCurrency ?? '').trim().toUpperCase();
  if (currency !== 'PKR') {
    return { ok: false, paid: false, code: 'CURRENCY_MISMATCH', error: 'JazzCash currency must be PKR.' };
  }
  const expectedPaisas = Math.round(params.expectedAmountPkr * 100);
  const incomingPaisas = Number(String(params.payload.pp_Amount ?? '').trim());
  if (!Number.isFinite(incomingPaisas) || incomingPaisas !== expectedPaisas) {
    return { ok: false, paid: false, code: 'AMOUNT_MISMATCH', error: 'JazzCash transaction amount mismatch.' };
  }

  const responseCode = String(params.payload.pp_ResponseCode ?? '').trim();
  const authCode = String(params.payload.pp_AuthCode ?? '').trim() || undefined;
  if (responseCode === '000') {
    return { ok: true, paid: true, code: 'PAID', authCode };
  }
  return {
    ok: true,
    paid: false,
    code: responseCode || 'NOT_PAID',
    error: String(params.payload.pp_ResponseMessage ?? 'Payment was not approved by JazzCash.'),
  };
}

function encodeEasypaisaCredentialsHeader(username: string, password: string): string {
  return Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
}

/**
 * Builds an official Easypaisa MA REST API v4 `initiate-ma-transaction` request.
 * Never includes customer MPIN or password.
 */
export function buildEasypaisaInitiateMaRequest(params: {
  baseUrl: string;
  username: string;
  password: string;
  orderId: string;
  storeId: string;
  amountPkr: number;
  mobileLocal: string;
  emailAddress?: string;
  postBackUrl?: string;
}): EasypaisaInitiateMaRequest {
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  return {
    url: cleanBase.endsWith('/initiate-ma-transaction')
      ? cleanBase
      : `${cleanBase}/initiate-ma-transaction`,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Credentials: encodeEasypaisaCredentialsHeader(params.username, params.password),
    },
    body: {
      orderId: params.orderId,
      storeId: params.storeId,
      transactionAmount: params.amountPkr.toFixed(2),
      transactionType: 'MA',
      mobileAccountNo: params.mobileLocal,
      ...(params.emailAddress ? { emailAddress: params.emailAddress.trim().slice(0, 160) } : {}),
      ...(params.postBackUrl ? { postBackURL: params.postBackUrl } : {}),
    },
  };
}

/**
 * Builds an official Easypaisa MA REST API v4 `inquire-transaction` request
 * for authoritative server-side payment status verification.
 */
export function buildEasypaisaInquireTransactionRequest(params: {
  inquireUrl: string;
  username: string;
  password: string;
  orderId: string;
  storeId: string;
  accountNum: string;
}): EasypaisaInquireRequest {
  return {
    url: params.inquireUrl,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Credentials: encodeEasypaisaCredentialsHeader(params.username, params.password),
    },
    body: {
      orderId: params.orderId,
      storeId: params.storeId,
      accountNum: params.accountNum,
    },
  };
}

/**
 * Strictly verifies an Easypaisa server-side `inquire-transaction` response.
 * Requires matching orderId, exact amount within 0.01 PKR, responseCode "0000",
 * and transactionStatus "PAID".
 */
export function verifyEasypaisaStatusResponse(params: {
  payload: Record<string, unknown>;
  expectedOrderId: string;
  expectedAmountPkr: number;
}): { ok: boolean; paid: boolean; code: string; error?: string; transactionId?: string } {
  const orderId = String(params.payload.orderId ?? '').trim();
  if (!orderId || orderId !== params.expectedOrderId) {
    return { ok: false, paid: false, code: 'ORDER_ID_MISMATCH', error: 'Easypaisa orderId mismatch.' };
  }
  const incomingAmount = Number(String(params.payload.transactionAmount ?? params.payload.amount ?? '').trim());
  if (!Number.isFinite(incomingAmount) || Math.abs(incomingAmount - params.expectedAmountPkr) > 0.01) {
    return { ok: false, paid: false, code: 'AMOUNT_MISMATCH', error: 'Easypaisa transactionAmount mismatch.' };
  }
  const responseCode = String(params.payload.responseCode ?? '').trim();
  const txStatus = String(params.payload.transactionStatus ?? '').trim().toUpperCase();
  const txId = String(params.payload.transactionId ?? params.payload.paymentToken ?? '').trim() || undefined;
  if (responseCode === '0000' && txStatus === 'PAID') {
    return { ok: true, paid: true, code: 'PAID', transactionId: txId };
  }
  return {
    ok: true,
    paid: false,
    code: txStatus || responseCode || 'NOT_PAID',
    error: String(params.payload.responseDesc ?? 'Payment not yet confirmed as PAID by Easypaisa.'),
  };
}

export function resolveMobileWalletDirectConfig(
  env: Record<string, string | undefined> = process.env,
  fallbackSecret?: string
): ResolvedDirectConfig {
  const jcMerchantId = cleanRealEnvValue(env.JAZZCASH_MERCHANT_ID);
  const jcPassword = cleanRealEnvValue(env.JAZZCASH_PASSWORD);
  const jcIntegritySalt = cleanRealEnvValue(env.JAZZCASH_INTEGRITY_SALT);
  const jcBaseUrl = cleanRealEnvValue(env.JAZZCASH_BASE_URL);
  const jcReturnUrl = cleanRealEnvValue(env.JAZZCASH_RETURN_URL);

  const jcMissing: string[] = [];
  if (!jcMerchantId) jcMissing.push('JAZZCASH_MERCHANT_ID');
  if (!jcPassword) jcMissing.push('JAZZCASH_PASSWORD');
  if (!jcIntegritySalt) jcMissing.push('JAZZCASH_INTEGRITY_SALT');
  if (!jcBaseUrl || !validateExternalHttpsUrl(jcBaseUrl)) jcMissing.push('JAZZCASH_BASE_URL');

  const epStoreId = cleanRealEnvValue(env.EASYPAISA_STORE_ID);
  const epAccountNum = cleanRealEnvValue(env.EASYPAISA_ACCOUNT_NUM);
  const epUsername = cleanRealEnvValue(env.EASYPAISA_USERNAME);
  const epPassword = cleanRealEnvValue(env.EASYPAISA_PASSWORD);
  const epHashKey = cleanRealEnvValue(env.EASYPAISA_HASH_KEY);
  const epBaseUrl = cleanRealEnvValue(env.EASYPAISA_BASE_URL);
  const epInquireUrl = cleanRealEnvValue(env.EASYPAISA_INQUIRE_URL);
  const epPostBackUrl = cleanRealEnvValue(env.EASYPAISA_POSTBACK_URL);

  const epMissing: string[] = [];
  if (!epStoreId) epMissing.push('EASYPAISA_STORE_ID');
  if (!epAccountNum) epMissing.push('EASYPAISA_ACCOUNT_NUM');
  if (!epUsername) epMissing.push('EASYPAISA_USERNAME');
  if (!epPassword) epMissing.push('EASYPAISA_PASSWORD');
  if (!epBaseUrl || !validateExternalHttpsUrl(epBaseUrl)) epMissing.push('EASYPAISA_BASE_URL');
  if (!epInquireUrl || !validateExternalHttpsUrl(epInquireUrl)) epMissing.push('EASYPAISA_INQUIRE_URL');

  const signingSecret =
    cleanRealEnvValue(env.OTP_SIGNING_SECRET) ||
    fallbackSecret ||
    crypto.randomBytes(32).toString('hex');

  return {
    jazzcash: {
      enabledFlag: parseTrueFlag(env.JAZZCASH_ENABLED),
      merchantId: jcMerchantId,
      password: jcPassword,
      integritySalt: jcIntegritySalt,
      baseUrl: jcBaseUrl,
      returnUrl: jcReturnUrl,
      missingMerchantCredentials: jcMissing,
    },
    easypaisa: {
      enabledFlag: parseTrueFlag(env.EASYPAISA_ENABLED),
      storeId: epStoreId,
      accountNum: epAccountNum,
      username: epUsername,
      password: epPassword,
      hashKey: epHashKey,
      baseUrl: epBaseUrl,
      inquireUrl: epInquireUrl,
      postBackUrl: epPostBackUrl,
      missingMerchantCredentials: epMissing,
    },
    twilio: {
      accountSid: cleanRealEnvValue(env.TWILIO_ACCOUNT_SID),
      authToken: cleanRealEnvValue(env.TWILIO_AUTH_TOKEN),
      smsFrom: cleanRealEnvValue(env.TWILIO_SMS_FROM),
      whatsappFrom: cleanRealEnvValue(env.TWILIO_WHATSAPP_FROM),
    },
    whatsappCloud: {
      accessToken: cleanRealEnvValue(env.WHATSAPP_CLOUD_ACCESS_TOKEN),
      phoneNumberId: cleanRealEnvValue(env.WHATSAPP_CLOUD_PHONE_NUMBER_ID),
    },
    signingSecret,
  };
}

/**
 * Only resolves approved third-party SMS/WhatsApp providers for optional phone ownership checks.
 * Neither JazzCash nor Easypaisa provides a standalone OTP verification API.
 */
export function resolveApprovedSmsOtpProvider(
  cfg: ResolvedDirectConfig
): { providerId: DirectOtpProviderId | null; missing: string[] } {
  if (cfg.twilio.accountSid && cfg.twilio.authToken && cfg.twilio.smsFrom) {
    return { providerId: 'twilio_sms', missing: [] };
  }
  if (cfg.twilio.accountSid && cfg.twilio.authToken && cfg.twilio.whatsappFrom) {
    return { providerId: 'twilio_whatsapp', missing: [] };
  }
  if (cfg.whatsappCloud.accessToken && cfg.whatsappCloud.phoneNumberId) {
    return { providerId: 'whatsapp_cloud', missing: [] };
  }
  return { providerId: null, missing: [...MISSING_SMS_OTP_ENV_LIST] };
}

export function buildPublicDirectWalletStatus(
  cfg: ResolvedDirectConfig
): MobileWalletDirectPublicStatus {
  const smsInfo = resolveApprovedSmsOtpProvider(cfg);
  const smsConfigured = smsInfo.providerId !== null;

  const jcConfigured = cfg.jazzcash.missingMerchantCredentials.length === 0;
  const epConfigured = cfg.easypaisa.missingMerchantCredentials.length === 0;
  const jcReady = cfg.jazzcash.enabledFlag && jcConfigured;
  const epReady = cfg.easypaisa.enabledFlag && epConfigured;

  return {
    ok: true,
    providers: {
      jazzcash: {
        provider: 'jazzcash',
        label: 'JazzCash',
        apiVersion: 'MWallet REST API v2.0',
        authorizationModel:
          'Customer authorizes payment via JazzCash App / USSD MPIN prompt on their phone (mobile + last 6 CNIC digits). No standalone wallet OTP API exists.',
        requiresCnicLast6: true,
        standaloneWalletOtpSupported: false,
        enabled: cfg.jazzcash.enabledFlag,
        merchantConfigured: jcConfigured,
        missingMerchantCredentials: [...cfg.jazzcash.missingMerchantCredentials],
        smsVerificationConfigured: smsConfigured,
        smsVerificationProvider: smsInfo.providerId,
        missingSmsCredentials: smsInfo.missing,
        readyForPayment: jcReady,
        pendingConfiguration: !jcReady,
      },
      easypaisa: {
        provider: 'easypaisa',
        label: 'Easypaisa',
        apiVersion: 'MA REST API v4',
        authorizationModel:
          'Customer authorizes payment via Easypaisa App / USSD prompt after initiate-ma-transaction. Status is verified via postBackURL and inquire-transaction.',
        requiresCnicLast6: false,
        standaloneWalletOtpSupported: false,
        enabled: cfg.easypaisa.enabledFlag,
        merchantConfigured: epConfigured,
        missingMerchantCredentials: [...cfg.easypaisa.missingMerchantCredentials],
        smsVerificationConfigured: smsConfigured,
        smsVerificationProvider: smsInfo.providerId,
        missingSmsCredentials: smsInfo.missing,
        readyForPayment: epReady,
        pendingConfiguration: !epReady,
      },
    },
    otpExpirySeconds: Math.floor(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    maxVerifyAttempts: MAX_VERIFY_ATTEMPTS,
    note: 'Neither JazzCash nor Easypaisa offers a standalone wallet OTP API. Customer MPIN/PIN is never collected here, and tickets are issued only after server-verified successful payment.',
  };
}

function hashOtpWithSalt(otp: string, saltHex: string, challengeId: string): Buffer {
  return crypto.scryptSync(`${challengeId}:${otp}`, Buffer.from(saltHex, 'hex'), 32);
}

function signTokenPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export interface OtpDispatchResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
}

export type OtpDispatcherFn = (params: {
  provider: DirectWalletProvider;
  otpProvider: DirectOtpProviderId;
  phoneE164: string;
  code: string;
  cfg: ResolvedDirectConfig;
}) => Promise<OtpDispatchResult>;

async function defaultSmsOtpDispatcher(params: {
  provider: DirectWalletProvider;
  otpProvider: DirectOtpProviderId;
  phoneE164: string;
  code: string;
  cfg: ResolvedDirectConfig;
}): Promise<OtpDispatchResult> {
  const { otpProvider, phoneE164, code, cfg } = params;
  const messageBody = `Your QismatDraw phone verification code is ${code}. Expires in 5 minutes. This does not confirm any payment.`;

  try {
    if (otpProvider === 'twilio_sms' || otpProvider === 'twilio_whatsapp') {
      const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
        cfg.twilio.accountSid
      )}/Messages.json`;
      const isWa = otpProvider === 'twilio_whatsapp';
      const from = isWa
        ? cfg.twilio.whatsappFrom.startsWith('whatsapp:')
          ? cfg.twilio.whatsappFrom
          : `whatsapp:${cfg.twilio.whatsappFrom}`
        : cfg.twilio.smsFrom;
      const to = isWa ? `whatsapp:${phoneE164}` : phoneE164;
      const form = new URLSearchParams();
      if (!isWa && /^MG[a-zA-Z0-9]+$/.test(from)) {
        form.set('MessagingServiceSid', from);
      } else {
        form.set('From', from);
      }
      form.set('To', to);
      form.set('Body', messageBody);

      const basicAuth = Buffer.from(
        `${cfg.twilio.accountSid}:${cfg.twilio.authToken}`,
        'utf8'
      ).toString('base64');

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        return { ok: false, error: `SMS OTP provider rejected request (HTTP ${resp.status}).` };
      }
      const data = (await resp.json().catch(() => ({}))) as { sid?: string };
      return { ok: true, providerMessageId: data.sid };
    }

    const endpoint = `https://graph.facebook.com/v20.0/${encodeURIComponent(
      cfg.whatsappCloud.phoneNumberId
    )}/messages`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.whatsappCloud.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phoneE164.replace(/^\+/, ''),
        type: 'text',
        text: { body: messageBody },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) {
      return { ok: false, error: `WhatsApp OTP provider rejected request (HTTP ${resp.status}).` };
    }
    const data = (await resp.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
    return { ok: true, providerMessageId: data.messages?.[0]?.id };
  } catch {
    return { ok: false, error: 'Unable to reach the configured SMS/WhatsApp OTP provider.' };
  }
}

export class MobileWalletDirectService {
  private readonly getEnv: () => Record<string, string | undefined>;
  private readonly dispatcher: OtpDispatcherFn;
  private readonly nowFn: () => number;
  private readonly ephemeralSecret: string;

  private readonly challenges = new Map<string, StoredOtpChallenge>();
  private readonly resendCooldowns = new Map<string, number>();
  private readonly rateLimitWindows = new Map<string, number[]>();
  private readonly consumedTokenJtis = new Map<string, number>();
  private readonly paymentIntents = new Map<string, StoredPaymentIntent>();
  private readonly intentsById = new Map<string, StoredPaymentIntent>();

  constructor(options?: {
    getEnv?: () => Record<string, string | undefined>;
    dispatcher?: OtpDispatcherFn;
    nowFn?: () => number;
  }) {
    this.getEnv = options?.getEnv || (() => process.env);
    this.dispatcher = options?.dispatcher || defaultSmsOtpDispatcher;
    this.nowFn = options?.nowFn || (() => Date.now());
    this.ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }

  private resolveConfig(): ResolvedDirectConfig {
    return resolveMobileWalletDirectConfig(this.getEnv(), this.ephemeralSecret);
  }

  private pruneExpired(nowMs: number): void {
    for (const [id, ch] of this.challenges.entries()) {
      if (ch.expiresAtMs <= nowMs || ch.consumed) this.challenges.delete(id);
    }
    for (const [k, untilMs] of this.resendCooldowns.entries()) {
      if (untilMs <= nowMs) this.resendCooldowns.delete(k);
    }
    for (const [k, timestamps] of this.rateLimitWindows.entries()) {
      const fresh = timestamps.filter((t) => nowMs - t < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) this.rateLimitWindows.delete(k);
      else this.rateLimitWindows.set(k, fresh);
    }
    for (const [jti, expMs] of this.consumedTokenJtis.entries()) {
      if (expMs <= nowMs) this.consumedTokenJtis.delete(jti);
    }
  }

  private checkRateLimit(bucketKey: string, nowMs: number): boolean {
    const existing = (this.rateLimitWindows.get(bucketKey) || []).filter(
      (t) => nowMs - t < RATE_LIMIT_WINDOW_MS
    );
    if (existing.length >= MAX_OTP_REQUESTS_PER_WINDOW) {
      this.rateLimitWindows.set(bucketKey, existing);
      return false;
    }
    existing.push(nowMs);
    this.rateLimitWindows.set(bucketKey, existing);
    return true;
  }

  getPublicStatus(): MobileWalletDirectPublicStatus {
    return buildPublicDirectWalletStatus(this.resolveConfig());
  }

  async requestOtp(params: {
    userId: string;
    provider: unknown;
    phone: unknown;
  }): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
    const nowMs = this.nowFn();
    this.pruneExpired(nowMs);

    if (!params.userId) {
      return { httpStatus: 401, body: { ok: false, error: 'Authentication required.' } };
    }
    if (!isDirectWalletProvider(params.provider)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PROVIDER', error: 'Select JazzCash or Easypaisa.' } };
    }
    const normalized = normalizePakistanMobileE164(params.phone);
    if (!normalized.ok) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PHONE', error: normalized.error } };
    }

    const cfg = this.resolveConfig();
    const smsInfo = resolveApprovedSmsOtpProvider(cfg);
    if (!smsInfo.providerId) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          code: 'SMS_OTP_PROVIDER_NOT_CONFIGURED',
          error:
            'JazzCash and Easypaisa do not provide standalone wallet OTP APIs. Configure an approved SMS/WhatsApp OTP provider to enable optional phone number checks.',
          missingCredentials: smsInfo.missing,
        },
      };
    }

    const cooldownKey = `${params.userId}:${params.provider}:${normalized.e164}`;
    const cooldownUntil = this.resendCooldowns.get(cooldownKey) || 0;
    if (cooldownUntil > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1000));
      return {
        httpStatus: 429,
        body: {
          ok: false,
          code: 'OTP_RESEND_COOLDOWN',
          retryAfterSeconds,
          error: `Please wait ${retryAfterSeconds}s before requesting another OTP.`,
        },
      };
    }

    const userBucket = `user:${params.userId}`;
    const phoneBucket = `phone:${normalized.e164}`;
    const userCount = (this.rateLimitWindows.get(userBucket) || []).filter((t) => nowMs - t < RATE_LIMIT_WINDOW_MS).length;
    const phoneCount = (this.rateLimitWindows.get(phoneBucket) || []).filter((t) => nowMs - t < RATE_LIMIT_WINDOW_MS).length;
    if (userCount >= MAX_OTP_REQUESTS_PER_WINDOW || phoneCount >= MAX_OTP_REQUESTS_PER_WINDOW) {
      return {
        httpStatus: 429,
        body: { ok: false, code: 'OTP_RATE_LIMITED', error: 'Too many OTP requests. Please wait 15 minutes.' },
      };
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const challengeId = `mwd_${crypto.randomBytes(16).toString('hex')}`;
    const saltHex = crypto.randomBytes(16).toString('hex');
    const otpHashHex = hashOtpWithSalt(otpCode, saltHex, challengeId).toString('hex');

    const dispatch = await this.dispatcher({
      provider: params.provider,
      otpProvider: smsInfo.providerId,
      phoneE164: normalized.e164,
      code: otpCode,
      cfg,
    });
    if (!dispatch.ok) {
      return {
        httpStatus: 502,
        body: { ok: false, code: 'OTP_DELIVERY_FAILED', error: dispatch.error || 'OTP delivery failed.' },
      };
    }

    this.checkRateLimit(userBucket, nowMs);
    this.checkRateLimit(phoneBucket, nowMs);
    this.resendCooldowns.set(cooldownKey, nowMs + RESEND_COOLDOWN_MS);

    for (const [id, ch] of this.challenges.entries()) {
      if (ch.userId === params.userId && ch.provider === params.provider && ch.phoneE164 === normalized.e164) {
        this.challenges.delete(id);
      }
    }

    this.challenges.set(challengeId, {
      challengeId,
      userId: params.userId,
      provider: params.provider,
      phoneE164: normalized.e164,
      saltHex,
      otpHashHex,
      attempts: 0,
      maxAttempts: MAX_VERIFY_ATTEMPTS,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + OTP_TTL_MS,
      consumed: false,
      otpProvider: smsInfo.providerId,
    });

    return {
      httpStatus: 200,
      body: {
        ok: true,
        challengeId,
        provider: params.provider,
        phoneMasked: normalized.masked,
        phoneE164: normalized.e164,
        otpProvider: smsInfo.providerId,
        expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
        paymentVerified: false,
      },
    };
  }

  verifyOtp(params: {
    userId: string;
    challengeId: unknown;
    provider: unknown;
    phone: unknown;
    code: unknown;
  }): { httpStatus: number; body: Record<string, unknown> } {
    const nowMs = this.nowFn();
    this.pruneExpired(nowMs);

    if (!params.userId) {
      return { httpStatus: 401, body: { ok: false, error: 'Authentication required.' } };
    }
    const challengeId = String(params.challengeId ?? '').trim();
    if (!/^mwd_[a-f0-9]{32}$/.test(challengeId)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_CHALLENGE', error: 'Invalid OTP session.' } };
    }
    if (!isDirectWalletProvider(params.provider)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PROVIDER', error: 'Invalid wallet provider.' } };
    }
    const normalized = normalizePakistanMobileE164(params.phone);
    if (!normalized.ok) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PHONE', error: normalized.error } };
    }
    const code = String(params.code ?? '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_OTP_FORMAT', error: 'Enter the 6-digit OTP code.' } };
    }

    const challenge = this.challenges.get(challengeId);
    if (!challenge || challenge.consumed || challenge.expiresAtMs <= nowMs) {
      if (challenge) this.challenges.delete(challengeId);
      return { httpStatus: 400, body: { ok: false, code: 'OTP_EXPIRED', error: 'OTP expired or already used.' } };
    }
    if (
      challenge.userId !== params.userId ||
      challenge.provider !== params.provider ||
      challenge.phoneE164 !== normalized.e164
    ) {
      return { httpStatus: 403, body: { ok: false, code: 'OTP_BINDING_MISMATCH', error: 'OTP binding mismatch.' } };
    }

    const candidateBuf = hashOtpWithSalt(code, challenge.saltHex, challenge.challengeId);
    const storedBuf = Buffer.from(challenge.otpHashHex, 'hex');
    const matched =
      candidateBuf.length === storedBuf.length && crypto.timingSafeEqual(candidateBuf, storedBuf);
    if (!matched) {
      challenge.attempts += 1;
      if (challenge.attempts >= challenge.maxAttempts) {
        this.challenges.delete(challengeId);
        return {
          httpStatus: 429,
          body: { ok: false, code: 'OTP_MAX_ATTEMPTS', error: 'Too many incorrect OTP attempts.' },
        };
      }
      return {
        httpStatus: 400,
        body: {
          ok: false,
          code: 'OTP_INCORRECT',
          remainingAttempts: challenge.maxAttempts - challenge.attempts,
          error: `Incorrect OTP code. ${challenge.maxAttempts - challenge.attempts} attempt(s) remaining.`,
        },
      };
    }

    challenge.consumed = true;
    this.challenges.delete(challengeId);

    const cfg = this.resolveConfig();
    const expMs = nowMs + VERIFICATION_TOKEN_TTL_MS;
    const payload: VerificationTokenPayload = {
      sub: params.userId,
      provider: params.provider,
      phoneE164: normalized.e164,
      jti: crypto.randomBytes(16).toString('hex'),
      purpose: 'mobile_verification_only',
      paymentVerified: false,
      iat: Math.floor(nowMs / 1000),
      exp: Math.floor(expMs / 1000),
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = signTokenPayload(payloadB64, cfg.signingSecret);

    return {
      httpStatus: 200,
      body: {
        ok: true,
        verified: true,
        provider: params.provider,
        phoneE164: normalized.e164,
        phoneMasked: normalized.masked,
        verificationToken: `${payloadB64}.${sigB64}`,
        expiresInSeconds: Math.floor(VERIFICATION_TOKEN_TTL_MS / 1000),
        paymentVerified: false,
        note: 'Phone number verified only. Payment authorization through the official wallet gateway is still required.',
      },
    };
  }

  private validateOptionalVerificationToken(params: {
    token: unknown;
    userId: string;
    provider: DirectWalletProvider;
    phoneE164: string;
    nowMs: number;
  }): { ok: true; jti: string; expMs: number } | { ok: false; code: string; error: string } {
    const raw = String(params.token ?? '').trim();
    const parts = raw.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { ok: false, code: 'INVALID_VERIFICATION_TOKEN', error: 'Invalid phone verification token.' };
    }
    const cfg = this.resolveConfig();
    if (!timingSafeStrEq(parts[1], signTokenPayload(parts[0], cfg.signingSecret))) {
      return { ok: false, code: 'INVALID_VERIFICATION_SIGNATURE', error: 'Invalid phone verification signature.' };
    }
    let decoded: VerificationTokenPayload;
    try {
      decoded = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as VerificationTokenPayload;
    } catch {
      return { ok: false, code: 'INVALID_VERIFICATION_TOKEN', error: 'Corrupted phone verification token.' };
    }
    if (
      decoded.purpose !== 'mobile_verification_only' ||
      decoded.paymentVerified !== false ||
      decoded.sub !== params.userId ||
      decoded.provider !== params.provider ||
      decoded.phoneE164 !== params.phoneE164 ||
      !decoded.jti
    ) {
      return { ok: false, code: 'VERIFICATION_BINDING_MISMATCH', error: 'Phone verification token mismatch.' };
    }
    if (decoded.exp * 1000 <= params.nowMs) {
      return { ok: false, code: 'VERIFICATION_TOKEN_EXPIRED', error: 'Phone verification token expired.' };
    }
    if (this.consumedTokenJtis.has(decoded.jti)) {
      return { ok: false, code: 'VERIFICATION_TOKEN_REPLAYED', error: 'Phone verification token already used.' };
    }
    return { ok: true, jti: decoded.jti, expMs: decoded.exp * 1000 };
  }

  initiatePayment(params: {
    userId: string;
    provider: unknown;
    phone: unknown;
    cnicLast6?: unknown;
    verificationToken?: unknown;
    amountPkr: unknown;
    purpose: unknown;
    idempotencyKey: unknown;
  }): { httpStatus: number; body: Record<string, unknown> } {
    const nowMs = this.nowFn();
    this.pruneExpired(nowMs);

    if (!params.userId) {
      return { httpStatus: 401, body: { ok: false, error: 'Authentication required.' } };
    }
    if (!isDirectWalletProvider(params.provider)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PROVIDER', error: 'Select JazzCash or Easypaisa.' } };
    }
    const provider = params.provider;
    const normalized = normalizePakistanMobileE164(params.phone);
    if (!normalized.ok) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PHONE', error: normalized.error } };
    }

    let cnicLast6: string | undefined;
    if (provider === 'jazzcash') {
      const cnicCheck = normalizeCnicLast6(params.cnicLast6);
      if (!cnicCheck.ok) {
        return { httpStatus: 400, body: { ok: false, code: 'INVALID_CNIC_LAST6', error: cnicCheck.error } };
      }
      cnicLast6 = cnicCheck.last6;
    }

    const amountPkr = Number(params.amountPkr);
    if (!Number.isFinite(amountPkr) || amountPkr <= 0 || amountPkr > 10_000_000) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_AMOUNT', error: 'Enter a valid PKR payment amount.' } };
    }
    const idempotencyKey = String(params.idempotencyKey ?? '').trim();
    if (!/^[a-zA-Z0-9._:-]{12,96}$/.test(idempotencyKey)) {
      return {
        httpStatus: 400,
        body: { ok: false, code: 'INVALID_IDEMPOTENCY_KEY', error: 'Valid idempotency key is required.' },
      };
    }

    const existing = this.paymentIntents.get(idempotencyKey);
    if (existing) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'DUPLICATE_PAYMENT_INTENT',
          intentId: existing.intentId,
          status: existing.status,
          paid: false,
          ticketsIssued: false,
          error: 'A payment request with this idempotency key already exists.',
        },
      };
    }

    const cfg = this.resolveConfig();
    const isEnabled = provider === 'jazzcash' ? cfg.jazzcash.enabledFlag : cfg.easypaisa.enabledFlag;
    const missing =
      provider === 'jazzcash'
        ? cfg.jazzcash.missingMerchantCredentials
        : cfg.easypaisa.missingMerchantCredentials;

    if (!isEnabled || missing.length > 0) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          code: !isEnabled ? 'GATEWAY_DISABLED_PENDING_APPROVAL' : 'MERCHANT_API_NOT_CONFIGURED',
          provider,
          missingCredentials: [
            ...missing,
            ...(!isEnabled
              ? [provider === 'jazzcash' ? 'JAZZCASH_ENABLED' : 'EASYPAISA_ENABLED']
              : []),
          ],
          paid: false,
          ticketsIssued: false,
          error: `${provider === 'jazzcash' ? 'JazzCash MWallet v2.0' : 'Easypaisa MA REST v4'} is disabled pending official merchant credentials and documentation approval. No payment was initiated and no tickets were issued.`,
        },
      };
    }

    if (params.verificationToken !== undefined && String(params.verificationToken).trim() !== '') {
      const tokenCheck = this.validateOptionalVerificationToken({
        token: params.verificationToken,
        userId: params.userId,
        provider,
        phoneE164: normalized.e164,
        nowMs,
      });
      if (!tokenCheck.ok) {
        return {
          httpStatus: 403,
          body: { ok: false, code: tokenCheck.code, paid: false, ticketsIssued: false, error: tokenCheck.error },
        };
      }
      this.consumedTokenJtis.set(tokenCheck.jti, tokenCheck.expMs);
    }

    const purpose: 'ticket' | 'wallet_topup' =
      params.purpose === 'wallet_topup' ? 'wallet_topup' : 'ticket';
    const intentId = `MWD${provider === 'jazzcash' ? 'JC' : 'EP'}${crypto
      .randomBytes(6)
      .toString('hex')
      .toUpperCase()}`;

    const intent: StoredPaymentIntent = {
      idempotencyKey,
      intentId,
      userId: params.userId,
      provider,
      phoneE164: normalized.e164,
      phoneLocal: normalized.local,
      ...(cnicLast6 ? { cnicLast6 } : {}),
      amountPkr,
      purpose,
      status: 'pending_authorization',
      createdAtMs: nowMs,
    };
    this.paymentIntents.set(idempotencyKey, intent);
    this.intentsById.set(intentId, intent);

    // Adapter stays strictly pending_authorization until official merchant live/sandbox
    // onboarding endpoints and webhook/inquiry specs are signed off. Never marks paid.
    return {
      httpStatus: 503,
      body: {
        ok: false,
        code: 'MERCHANT_AUTHORIZATION_ADAPTER_STAGED',
        intentId,
        provider,
        apiVersion: provider === 'jazzcash' ? 'MWallet REST API v2.0' : 'MA REST API v4',
        status: 'pending_authorization',
        paid: false,
        ticketsIssued: false,
        error: `Official ${provider === 'jazzcash' ? 'JazzCash MWallet v2.0' : 'Easypaisa MA REST v4'} adapter is staged. Attach approved merchant endpoint docs to dispatch live authorization requests and confirm via signed callback / inquire-transaction.`,
      },
    };
  }

  handleJazzCashCallback(payload: Record<string, unknown>): {
    httpStatus: number;
    body: Record<string, unknown>;
  } {
    const cfg = this.resolveConfig();
    if (!cfg.jazzcash.enabledFlag || cfg.jazzcash.missingMerchantCredentials.length > 0) {
      return {
        httpStatus: 503,
        body: { ok: false, code: 'JAZZCASH_DISABLED', paid: false, ticketsIssued: false },
      };
    }
    const refNo = String(payload.pp_TxnRefNo ?? '').trim();
    const intent = this.intentsById.get(refNo);
    if (!intent || intent.provider !== 'jazzcash') {
      return {
        httpStatus: 404,
        body: { ok: false, code: 'ORDER_NOT_FOUND', paid: false, ticketsIssued: false },
      };
    }
    if (intent.status === 'paid') {
      return {
        httpStatus: 200,
        body: { ok: true, alreadyProcessed: true, intentId: intent.intentId, paid: true },
      };
    }
    const check = verifyJazzCashCallback({
      payload,
      integritySalt: cfg.jazzcash.integritySalt,
      expectedTxnRefNo: intent.intentId,
      expectedAmountPkr: intent.amountPkr,
    });
    if (!check.ok) {
      return {
        httpStatus: 400,
        body: { ok: false, code: check.code, error: check.error, paid: false, ticketsIssued: false },
      };
    }
    if (check.paid) {
      intent.status = 'paid';
      intent.gatewayRef = check.authCode;
      intent.verifiedAtMs = this.nowFn();
    } else {
      intent.status = 'failed';
    }
    return {
      httpStatus: 200,
      body: {
        ok: true,
        intentId: intent.intentId,
        status: intent.status,
        paid: check.paid,
        ticketsIssued: false,
      },
    };
  }

  handleEasypaisaPostBack(payload: Record<string, unknown>): {
    httpStatus: number;
    body: Record<string, unknown>;
  } {
    const cfg = this.resolveConfig();
    if (!cfg.easypaisa.enabledFlag || cfg.easypaisa.missingMerchantCredentials.length > 0) {
      return {
        httpStatus: 503,
        body: { ok: false, code: 'EASYPAISA_DISABLED', paid: false, ticketsIssued: false },
      };
    }
    const orderId = String(payload.orderId ?? payload.orderRefNum ?? '').trim();
    if (!orderId || !this.intentsById.has(orderId)) {
      return {
        httpStatus: 404,
        body: { ok: false, code: 'ORDER_NOT_FOUND', paid: false, ticketsIssued: false },
      };
    }
    // Official Easypaisa postBackURL must ALWAYS be confirmed server-side via inquire-transaction
    // before marking paid or issuing tickets.
    return {
      httpStatus: 503,
      body: {
        ok: false,
        code: 'EASYPAISA_INQUIRE_REQUIRED',
        orderId,
        paid: false,
        ticketsIssued: false,
        error: 'Easypaisa postBack received; authoritative server-side inquire-transaction verification is required before confirming payment.',
      },
    };
  }

  verifyPaymentStatus(params: {
    userId: string;
    provider: unknown;
    orderId: unknown;
  }): { httpStatus: number; body: Record<string, unknown> } {
    if (!params.userId) {
      return { httpStatus: 401, body: { ok: false, error: 'Authentication required.' } };
    }
    if (!isDirectWalletProvider(params.provider)) {
      return { httpStatus: 400, body: { ok: false, code: 'INVALID_PROVIDER', error: 'Invalid wallet provider.' } };
    }
    const orderId = String(params.orderId ?? '').trim();
    if (!orderId) {
      return { httpStatus: 400, body: { ok: false, code: 'MISSING_ORDER_ID', error: 'Order ID is required.' } };
    }
    const cfg = this.resolveConfig();
    const isEnabled = params.provider === 'jazzcash' ? cfg.jazzcash.enabledFlag : cfg.easypaisa.enabledFlag;
    const missing =
      params.provider === 'jazzcash'
        ? cfg.jazzcash.missingMerchantCredentials
        : cfg.easypaisa.missingMerchantCredentials;
    return {
      httpStatus: 503,
      body: {
        ok: false,
        code: !isEnabled || missing.length > 0 ? 'MERCHANT_API_NOT_CONFIGURED' : 'MERCHANT_VERIFY_ADAPTER_STAGED',
        orderId,
        paid: false,
        ticketsIssued: false,
        ...(missing.length > 0 ? { missingCredentials: missing } : {}),
        error:
          'Server-side payment verification is unavailable until official merchant credentials and inquiry/callback specifications are enabled. Mobile number or OTP verification never proves payment.',
      },
    };
  }
}

export function createMobileWalletDirectService(): MobileWalletDirectService {
  return new MobileWalletDirectService();
}

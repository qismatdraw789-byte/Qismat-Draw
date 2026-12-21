import crypto from 'node:crypto';

export interface CashmaalConfig {
  webId: string;
  ipnKey: string;
  secretKey: string;
  merchantId: string;
  baseUrl: string;
  enabledFlag: boolean | undefined;
  envMode: 'production' | 'sandbox';
  webIdConfigured: boolean;
  ipnKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  configured: boolean;
  enabled: boolean;
  checkoutEnabled: boolean;
}

export type CashmaalOrderStatus =
  | 'pending'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface CashmaalOrderRecordLike {
  gateway?: 'safepay' | 'cashmaal' | 'volzix';
  orderId: string;
  tracker: string;
  currency: 'PKR' | string;
  amountPkr: number;
  status: CashmaalOrderStatus;
  safepayState: string;
  failureReason?: string;
  purpose?: 'ticket' | 'wallet_topup';
  userEmail?: string;
  prizeTitle?: string;
  verifiedByWebhook: boolean;
  verifiedByReporter: boolean;
  webhookEventId: string;
  gatewayTransactionId?: string;
  webhookSignatureValid: boolean;
  lastCheckedAt?: string;
  updatedAt: string;
  verifiedAt: string;
}

export type CashmaalMappedIpnStatus = 'paid' | 'pending' | 'failed' | 'cancelled' | 'unknown';

export type CashmaalPayMethodCode = '' | 'epa' | 'jca' | 'cm' | 'pm' | 'btc';

const OFFICIAL_CASHMAAL_VERIFY_V2_URL = 'https://api.cmaal.com/verify_v2';

/**
 * Normalizes a CashMaal Receive Money API `pay_method` value strictly to
 * official documented codes (`https://www.cashmaal.com/?i=api`):
 * `epa` (Easypaisa), `jca` (JazzCash), `cm` (CashMaal balance),
 * `pm` (Perfect Money), `btc` (Bitcoin), or blank `''` (user picks on CashMaal).
 * Direct debit/credit card codes do not exist in CashMaal's Receive Money API.
 */
export function normalizeCashmaalPayMethod(raw: unknown): CashmaalPayMethodCode {
  const norm = String(raw ?? '').trim().toLowerCase();
  if (!norm) return '';
  if (norm === 'epa' || norm === 'easypaisa') return 'epa';
  if (norm === 'jca' || norm === 'jazzcash') return 'jca';
  if (norm === 'cm' || norm === 'cashmaal' || norm === 'wallet') return 'cm';
  if (norm === 'pm' || norm === 'perfectmoney' || norm === 'perfect_money') return 'pm';
  if (norm === 'btc' || norm === 'bitcoin') return 'btc';
  return '';
}

function resolveCashmaalVerifyV2Url(baseUrl: string, cmTid: string, webId: string): string {
  const rawBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  const isDefaultPayEndpoint =
    !rawBase || /^https:\/\/(?:www\.)?(?:cashmaal|cmaal)\.com\/pay$/i.test(rawBase);
  const endpoint = isDefaultPayEndpoint
    ? OFFICIAL_CASHMAAL_VERIFY_V2_URL
    : `${rawBase}/verify_v2.php`;
  return `${endpoint}?CM_TID=${encodeURIComponent(cmTid)}&web_id=${encodeURIComponent(webId)}`;
}

export interface ProcessCashmaalIpnResult {
  httpStatus: number;
  body: string;
  changed: boolean;
  didTransitionToPaid: boolean;
  duplicateReplay: boolean;
  mappedStatus?: CashmaalMappedIpnStatus;
  cmTid?: string;
  order?: CashmaalOrderRecordLike;
}

export interface ProcessForwardedCashmaalConfirmationResult {
  httpStatus: number;
  body: {
    ok: boolean;
    code?: string;
    error?: string;
    alreadyProcessed?: boolean;
    orderId?: string;
    status?: CashmaalOrderStatus;
    cmTid?: string;
    eventId?: string;
    didTransitionToPaid?: boolean;
  };
  changed: boolean;
  didTransitionToPaid: boolean;
  duplicateReplay: boolean;
  mappedStatus?: CashmaalMappedIpnStatus;
  cmTid?: string;
  order?: CashmaalOrderRecordLike;
}

export function isQismatDrawCashmaalOrderId(orderId: string): boolean {
  const clean = String(orderId || '').trim();
  return /^(QD|QDC|QDWC)-[A-Za-z0-9._-]{1,80}$/i.test(clean);
}

function isRealConfiguredEnvValue(val: string | undefined): val is string {
  return Boolean(val && val.trim() && !val.trim().startsWith('MY_'));
}

function parseBoolFlag(val: string | undefined): boolean | undefined {
  if (!val || !val.trim()) return undefined;
  const norm = val.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on') return true;
  if (norm === 'false' || norm === '0' || norm === 'no' || norm === 'off') return false;
  return undefined;
}

export const SHARED_GKD_CASHMAAL_IPN_URL =
  'https://ghar-ka-dastarkhwan.ai.studio/api/payments/cashmaal/ipn';

function resolveCashmaalEnvMode(raw: string | undefined): 'production' | 'sandbox' {
  const norm = String(raw || '').trim().toLowerCase();
  if (norm === 'production' || norm === 'live') return 'production';
  return 'sandbox';
}

function isValidHttpsOrLocalHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (parsed.protocol === 'https:' || (isLocal && parsed.protocol === 'http:')) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves the shared Ghar Ka Dastarkhwan CashMaal IPN endpoint.
 * Never falls back to Qismat Draw's own /api/payments/cashmaal/ipn URL.
 */
export function resolveSharedCashmaalIpnUrl(
  env: Record<string, string | undefined> = process.env
): string {
  const explicit = isRealConfiguredEnvValue(env.CASHMAAL_IPN_URL)
    ? env.CASHMAAL_IPN_URL.trim()
    : '';
  if (explicit) {
    const parsed = isValidHttpsOrLocalHttpUrl(explicit);
    if (parsed) return parsed.toString();
  }
  const gkdBase = isRealConfiguredEnvValue(env.GHAR_KA_DASTARKHWAN_BASE_URL)
    ? env.GHAR_KA_DASTARKHWAN_BASE_URL.trim()
    : '';
  if (gkdBase) {
    const parsedBase = isValidHttpsOrLocalHttpUrl(gkdBase);
    if (parsedBase) {
      return `${parsedBase.origin}${parsedBase.pathname}`.replace(/\/+$/, '') + '/api/payments/cashmaal/ipn';
    }
  }
  return SHARED_GKD_CASHMAAL_IPN_URL;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Resolves CashMaal configuration strictly from server environment variables
 * (Google AI Studio Secrets: CASHMAAL_WEB_ID and CASHMAAL_IPN_KEY).
 * Never returns simulated/fake credentials.
 */
export function resolveCashmaalConfig(
  env: Record<string, string | undefined> = process.env
): CashmaalConfig {
  const webId = isRealConfiguredEnvValue(env.CASHMAAL_WEB_ID)
    ? env.CASHMAAL_WEB_ID.trim()
    : '';
  const ipnKey = isRealConfiguredEnvValue(env.CASHMAAL_IPN_KEY)
    ? env.CASHMAAL_IPN_KEY.trim()
    : isRealConfiguredEnvValue(env.CASHMAAL_IPN_SECRET)
      ? env.CASHMAAL_IPN_SECRET.trim()
      : '';
  const secretKey = isRealConfiguredEnvValue(env.CASHMAAL_SECRET_KEY)
    ? env.CASHMAAL_SECRET_KEY.trim()
    : '';
  const merchantId = isRealConfiguredEnvValue(env.CASHMAAL_MERCHANT_ID)
    ? env.CASHMAAL_MERCHANT_ID.trim()
    : '';
  const baseUrl = isRealConfiguredEnvValue(env.CASHMAAL_BASE_URL)
    ? env.CASHMAAL_BASE_URL.trim()
    : 'https://www.cashmaal.com/Pay/';
  const enabledFlag = parseBoolFlag(env.CASHMAAL_ENABLED);

  const webIdConfigured = Boolean(webId);
  const ipnKeyConfigured = Boolean(ipnKey);
  const secretKeyConfigured = Boolean(secretKey);
  const configured = webIdConfigured && ipnKeyConfigured;
  const enabled = enabledFlag !== undefined ? enabledFlag : webIdConfigured || ipnKeyConfigured;
  const checkoutEnabled = enabled && configured;

  return {
    webId,
    ipnKey,
    secretKey,
    merchantId,
    baseUrl,
    enabledFlag,
    envMode: resolveCashmaalEnvMode(env.CASHMAAL_ENV),
    webIdConfigured,
    ipnKeyConfigured,
    secretKeyConfigured,
    configured,
    enabled,
    checkoutEnabled,
  };
}

/**
 * Official CashMaal Receive Money IPN status code mapping (https://www.cashmaal.com/?i=api):
 *  - 1 = Successful
 *  - 2 = Pending
 *  - 3 = Rejected / Failed
 *  - 0 = Cancelled
 */
export function mapCashmaalStatusCode(rawStatus: unknown): CashmaalMappedIpnStatus {
  const norm = String(rawStatus ?? '')
    .trim()
    .toUpperCase();
  if (norm === '1' || norm === 'PAID' || norm === 'SUCCESS' || norm === 'COMPLETED') {
    return 'paid';
  }
  if (norm === '2' || norm === 'PENDING' || norm === 'PROCESSING') {
    return 'pending';
  }
  if (norm === '3' || norm === 'FAILED' || norm === 'REJECTED' || norm === 'DECLINED') {
    return 'failed';
  }
  if (norm === '0' || norm === 'CANCELLED' || norm === 'CANCELED') {
    return 'cancelled';
  }
  return 'unknown';
}

export function buildCashmaalCheckoutFields(params: {
  webId: string;
  orderId: string;
  tracker: string;
  amountPkr: number;
  clientEmail?: string;
  description?: string;
  successUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  payMethod?: string;
}): Record<string, string> {
  const cleanAmount = Number.isInteger(params.amountPkr)
    ? String(params.amountPkr)
    : params.amountPkr.toFixed(2);
  const payMethod = normalizeCashmaalPayMethod(params.payMethod);
  return {
    cmd: '_xclick',
    pay_method: payMethod,
    web_id: params.webId,
    amount: cleanAmount,
    currency: 'PKR',
    order_id: params.orderId.slice(0, 80),
    client_email: String(params.clientEmail || '').trim().slice(0, 160),
    addi_info: String(params.tracker || params.description || 'QismatDraw Order').trim().slice(0, 80),
    succes_url: params.successUrl,
    cancel_url: params.cancelUrl,
    ipn_url: params.ipnUrl,
    custom: params.tracker,
  };
}

function escapeHtmlAttrValue(val: string): string {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderCashmaalCheckoutRedirectHtml(params: {
  actionUrl: string;
  fields: Record<string, string>;
}): string {
  const hiddenInputs = Object.entries(params.fields)
    .map(
      ([name, value]) =>
        `      <input type="hidden" name="${escapeHtmlAttrValue(name)}" value="${escapeHtmlAttrValue(value)}" />`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Redirecting to CashMaal...</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#fff;color:#18181b;">
  <div style="text-align:center">
    <p style="font-weight:700">Connecting securely to CashMaal Checkout...</p>
    <form id="cm_form" method="POST" action="${escapeHtmlAttrValue(params.actionUrl)}">
${hiddenInputs}
      <noscript><button type="submit">Continue to CashMaal</button></noscript>
    </form>
  </div>
  <script>document.getElementById('cm_form').submit();</script>
</body>
</html>`;
}

function isAmountMatchingOrder(
  expectedPkr: number,
  rawAmount: unknown,
  rawFee: unknown
): boolean {
  if (!Number.isFinite(expectedPkr) || expectedPkr <= 0) return false;
  if (rawAmount === undefined || rawAmount === null || String(rawAmount).trim() === '') {
    return false;
  }
  const incomingAmount = Number(String(rawAmount).trim());
  if (!Number.isFinite(incomingAmount) || incomingAmount <= 0) {
    return false;
  }
  if (Math.abs(incomingAmount - expectedPkr) <= 0.01) {
    return true;
  }
  if (rawFee !== undefined && rawFee !== null && String(rawFee).trim() !== '') {
    const incomingFee = Number(String(rawFee).trim());
    if (
      Number.isFinite(incomingFee) &&
      incomingFee > 0 &&
      Math.abs(incomingAmount + incomingFee - expectedPkr) <= 0.01
    ) {
      return true;
    }
  }
  return false;
}

function hasConflictingCashmaalCmTid(params: {
  cmTid: string;
  orderId: string;
  orders: CashmaalOrderRecordLike[];
  processedWebhookEvents: string[];
}): boolean {
  const cleanTid = String(params.cmTid || '').trim();
  if (!cleanTid) return false;
  const conflictingOrder = params.orders.find(
    (o) =>
      o.orderId !== params.orderId &&
      (o.gatewayTransactionId === cleanTid || o.webhookEventId === cleanTid)
  );
  const tidBoundPrefix = `cashmaal_tid_bound:${cleanTid}:`;
  const boundElsewhere = params.processedWebhookEvents.some(
    (evt) => evt.startsWith(tidBoundPrefix) && evt !== `${tidBoundPrefix}${params.orderId}`
  );
  return Boolean(conflictingOrder || boundElsewhere);
}

function recordCashmaalCmTidBinding(params: {
  cmTid: string;
  orderId: string;
  processedWebhookEvents: string[];
  markPaid: boolean;
}): void {
  const cleanTid = String(params.cmTid || '').trim();
  if (!cleanTid) return;
  const boundKey = `cashmaal_tid_bound:${cleanTid}:${params.orderId}`;
  if (!params.processedWebhookEvents.includes(boundKey)) {
    params.processedWebhookEvents.push(boundKey);
  }
  if (params.markPaid) {
    const paidEventKey = `cashmaal_paid:${params.orderId}:${cleanTid}`;
    if (!params.processedWebhookEvents.includes(paidEventKey)) {
      params.processedWebhookEvents.push(paidEventKey);
    }
  }
}

/**
 * Verifies an incoming CashMaal IPN callback strictly against:
 *  - CASHMAAL_IPN_KEY
 *  - CASHMAAL_WEB_ID
 *  - order_id (and optional custom tracker)
 *  - currency (must match order currency, PKR)
 *  - Amount (must match order amountPkr, or Amount + fee == amountPkr)
 *  - CM_TID cross-order replay protection and duplicate wallet-credit idempotency
 */
export function processCashmaalIpn(params: {
  payload: Record<string, unknown>;
  config: CashmaalConfig;
  orders: CashmaalOrderRecordLike[];
  processedWebhookEvents: string[];
  releaseHolds: (orderId: string, tracker: string, targetStatus: 'released' | 'expired') => void;
  defaultFailureReason: (
    status: 'failed' | 'cancelled',
    purpose?: 'ticket' | 'wallet_topup'
  ) => string;
  nowIso?: string;
}): ProcessCashmaalIpnResult {
  const {
    payload,
    config,
    orders,
    processedWebhookEvents,
    releaseHolds,
    defaultFailureReason,
  } = params;
  const nowIso = params.nowIso || new Date().toISOString();

  if (!config.enabled) {
    return {
      httpStatus: 503,
      body: 'CashMaal gateway disabled',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }
  if (!config.webIdConfigured || !config.ipnKeyConfigured) {
    return {
      httpStatus: 503,
      body: 'CashMaal gateway credentials missing',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const incomingIpnKey = String(
    payload.ipn_key ?? payload.ipn_secret ?? payload.secret_key ?? ''
  ).trim();
  if (!timingSafeEqualStr(incomingIpnKey, config.ipnKey)) {
    return {
      httpStatus: 401,
      body: 'Invalid CashMaal IPN key',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const incomingWebId = String(payload.web_id ?? '').trim();
  if (!timingSafeEqualStr(incomingWebId, config.webId)) {
    return {
      httpStatus: 401,
      body: 'Invalid CashMaal web_id',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const orderId = String(payload.order_id ?? '').trim();
  if (!orderId) {
    return {
      httpStatus: 400,
      body: 'Missing CashMaal order_id',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const matched = orders.find((o) => o.gateway === 'cashmaal' && o.orderId === orderId);
  if (!matched) {
    return {
      httpStatus: 404,
      body: 'Order not found',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const customTracker = String(payload.custom ?? payload.tracker ?? '').trim();
  if (customTracker && customTracker !== matched.tracker) {
    return {
      httpStatus: 400,
      body: 'Order tracker mismatch',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const mappedStatus = mapCashmaalStatusCode(payload.status);
  if (mappedStatus === 'unknown') {
    return {
      httpStatus: 400,
      body: 'Unsupported CashMaal IPN status',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const incomingCurrency = String(payload.currency ?? '').trim().toUpperCase();
  const expectedCurrency = String(matched.currency || 'PKR').trim().toUpperCase();
  if (!incomingCurrency || incomingCurrency !== expectedCurrency) {
    return {
      httpStatus: 400,
      body: 'Currency mismatch',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  if (!isAmountMatchingOrder(matched.amountPkr, payload.Amount ?? payload.amount, payload.fee)) {
    return {
      httpStatus: 400,
      body: 'Amount mismatch',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const cmTid = String(payload.CM_TID ?? payload.cm_tid ?? payload.transaction_id ?? '').trim();
  if (mappedStatus === 'paid' && !cmTid) {
    return {
      httpStatus: 400,
      body: 'Missing CashMaal CM_TID for paid transaction',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  if (cmTid) {
    if (
      hasConflictingCashmaalCmTid({
        cmTid,
        orderId: matched.orderId,
        orders,
        processedWebhookEvents,
      })
    ) {
      return {
        httpStatus: 409,
        body: 'Duplicate CashMaal CM_TID already applied to another order',
        changed: false,
        didTransitionToPaid: false,
        duplicateReplay: true,
        mappedStatus,
        cmTid,
        order: matched,
      };
    }
  }

  const paidEventKey = cmTid ? `cashmaal_paid:${matched.orderId}:${cmTid}` : '';
  if (
    matched.status === 'paid' ||
    (paidEventKey && processedWebhookEvents.includes(paidEventKey))
  ) {
    return {
      httpStatus: 200,
      body: '**OK**',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: true,
      mappedStatus,
      cmTid,
      order: matched,
    };
  }

  if (
    (matched.status === 'failed' ||
      matched.status === 'cancelled' ||
      matched.status === 'expired') &&
    (mappedStatus === matched.status || mappedStatus === 'pending')
  ) {
    return {
      httpStatus: 200,
      body: '**OK**',
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: true,
      mappedStatus,
      cmTid,
      order: matched,
    };
  }

  matched.verifiedByWebhook = true;
  matched.webhookSignatureValid = true;
  matched.lastCheckedAt = nowIso;
  matched.updatedAt = nowIso;

  if (cmTid) {
    matched.gatewayTransactionId = cmTid;
    matched.webhookEventId = cmTid;
    recordCashmaalCmTidBinding({
      cmTid,
      orderId: matched.orderId,
      processedWebhookEvents,
      markPaid: false,
    });
  }

  let didTransitionToPaid = false;

  if (mappedStatus === 'paid') {
    matched.status = 'paid';
    matched.safepayState = 'CASHMAAL_IPN_PAID';
    matched.failureReason = '';
    matched.verifiedAt = matched.verifiedAt || nowIso;
    didTransitionToPaid = true;
    recordCashmaalCmTidBinding({
      cmTid,
      orderId: matched.orderId,
      processedWebhookEvents,
      markPaid: true,
    });
  } else if (mappedStatus === 'pending') {
    matched.status = 'pending';
    matched.safepayState = 'CASHMAAL_IPN_PENDING';
    matched.failureReason = '';
  } else if (mappedStatus === 'failed') {
    matched.status = 'failed';
    matched.safepayState = 'CASHMAAL_FAILED';
    matched.failureReason = defaultFailureReason('failed', matched.purpose);
    releaseHolds(matched.orderId, matched.tracker, 'released');
  } else if (mappedStatus === 'cancelled') {
    matched.status = 'cancelled';
    matched.safepayState = 'CASHMAAL_CANCELLED';
    matched.failureReason = defaultFailureReason('cancelled', matched.purpose);
    releaseHolds(matched.orderId, matched.tracker, 'released');
  }

  return {
    httpStatus: 200,
    body: '**OK**',
    changed: true,
    didTransitionToPaid,
    duplicateReplay: false,
    mappedStatus,
    cmTid,
    order: matched,
  };
}

/**
 * Verifies and applies a server-to-server CashMaal payment confirmation
 * forwarded by Ghar Ka Dastarkhwan after HMAC-SHA256 + API key authentication.
 */
export function processForwardedCashmaalConfirmation(params: {
  payload: Record<string, unknown>;
  eventId?: string;
  config: CashmaalConfig;
  orders: CashmaalOrderRecordLike[];
  processedWebhookEvents: string[];
  releaseHolds: (orderId: string, tracker: string, targetStatus: 'released' | 'expired') => void;
  defaultFailureReason: (
    status: 'failed' | 'cancelled',
    purpose?: 'ticket' | 'wallet_topup'
  ) => string;
  nowIso?: string;
}): ProcessForwardedCashmaalConfirmationResult {
  const {
    payload,
    config,
    orders,
    processedWebhookEvents,
    releaseHolds,
    defaultFailureReason,
  } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const cleanEventId = String(
    params.eventId ?? payload.eventId ?? payload.event_id ?? ''
  ).trim();

  if (config.enabledFlag === false) {
    return {
      httpStatus: 503,
      body: { ok: false, code: 'CASHMAAL_DISABLED', error: 'CashMaal gateway disabled' },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const incomingWebId = String(payload.web_id ?? payload.webId ?? '').trim();
  if (incomingWebId && config.webIdConfigured && !timingSafeEqualStr(incomingWebId, config.webId)) {
    return {
      httpStatus: 401,
      body: { ok: false, code: 'INVALID_WEB_ID', error: 'Invalid CashMaal web_id' },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const orderId = String(payload.order_id ?? payload.orderId ?? '').trim();
  if (!orderId) {
    return {
      httpStatus: 400,
      body: { ok: false, code: 'MISSING_ORDER_ID', error: 'Missing CashMaal order_id' },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  if (!isQismatDrawCashmaalOrderId(orderId)) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'NON_QISMATDRAW_ORDER_ID',
        error: 'Only Qismat Draw QD-prefixed CashMaal order IDs are accepted.',
        orderId,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const matched = orders.find((o) => o.gateway === 'cashmaal' && o.orderId === orderId);
  if (!matched) {
    return {
      httpStatus: 404,
      body: { ok: false, code: 'ORDER_NOT_FOUND', error: 'CashMaal order not found', orderId },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const customTracker = String(payload.custom ?? payload.tracker ?? '').trim();
  if (customTracker && customTracker !== matched.tracker) {
    return {
      httpStatus: 400,
      body: { ok: false, code: 'TRACKER_MISMATCH', error: 'Order tracker mismatch', orderId },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const mappedStatus = mapCashmaalStatusCode(payload.status);
  if (mappedStatus === 'unknown') {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'UNSUPPORTED_STATUS',
        error: 'Unsupported CashMaal confirmation status',
        orderId,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const incomingCurrency = String(payload.currency ?? '').trim().toUpperCase();
  const expectedCurrency = String(matched.currency || 'PKR').trim().toUpperCase();
  if (!incomingCurrency || incomingCurrency !== 'PKR' || incomingCurrency !== expectedCurrency) {
    return {
      httpStatus: 400,
      body: { ok: false, code: 'CURRENCY_MISMATCH', error: 'Currency mismatch', orderId },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  if (!isAmountMatchingOrder(matched.amountPkr, payload.Amount ?? payload.amount, payload.fee)) {
    return {
      httpStatus: 400,
      body: { ok: false, code: 'AMOUNT_MISMATCH', error: 'Amount mismatch', orderId },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  const cmTid = String(
    payload.CM_TID ?? payload.cm_tid ?? payload.cmTid ?? payload.transaction_id ?? ''
  ).trim();
  if (mappedStatus === 'paid' && !cmTid) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        code: 'MISSING_CM_TID',
        error: 'Missing CashMaal CM_TID for paid transaction',
        orderId,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: false,
    };
  }

  if (
    cmTid &&
    hasConflictingCashmaalCmTid({
      cmTid,
      orderId: matched.orderId,
      orders,
      processedWebhookEvents,
    })
  ) {
    return {
      httpStatus: 409,
      body: {
        ok: false,
        code: 'DUPLICATE_CM_TID',
        error: 'Duplicate CashMaal CM_TID already applied to another order',
        orderId: matched.orderId,
        cmTid,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: true,
      mappedStatus,
      cmTid,
      order: matched,
    };
  }

  if (cleanEventId) {
    const eventPrefix = `gkd_inbound:${cleanEventId}:`;
    const eventBoundElsewhere = processedWebhookEvents.some(
      (evt) => evt.startsWith(eventPrefix) && evt !== `${eventPrefix}${matched.orderId}`
    );
    if (eventBoundElsewhere) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          code: 'DUPLICATE_EVENT_ID',
          error: 'Webhook eventId already applied to another order',
          orderId: matched.orderId,
          eventId: cleanEventId,
        },
        changed: false,
        didTransitionToPaid: false,
        duplicateReplay: true,
        mappedStatus,
        cmTid,
        order: matched,
      };
    }
    if (processedWebhookEvents.includes(`${eventPrefix}${matched.orderId}`)) {
      return {
        httpStatus: 200,
        body: {
          ok: true,
          alreadyProcessed: true,
          orderId: matched.orderId,
          status: matched.status,
          cmTid: matched.gatewayTransactionId || cmTid || undefined,
          eventId: cleanEventId,
          didTransitionToPaid: false,
        },
        changed: false,
        didTransitionToPaid: false,
        duplicateReplay: true,
        mappedStatus,
        cmTid,
        order: matched,
      };
    }
  }

  const paidEventKey = cmTid ? `cashmaal_paid:${matched.orderId}:${cmTid}` : '';
  if (
    matched.status === 'paid' ||
    (paidEventKey && processedWebhookEvents.includes(paidEventKey))
  ) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        alreadyProcessed: true,
        orderId: matched.orderId,
        status: matched.status,
        cmTid: matched.gatewayTransactionId || cmTid || undefined,
        ...(cleanEventId ? { eventId: cleanEventId } : {}),
        didTransitionToPaid: false,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: true,
      mappedStatus,
      cmTid,
      order: matched,
    };
  }

  if (
    (matched.status === 'failed' ||
      matched.status === 'cancelled' ||
      matched.status === 'expired') &&
    (mappedStatus === matched.status || mappedStatus === 'pending')
  ) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        alreadyProcessed: true,
        orderId: matched.orderId,
        status: matched.status,
        cmTid: matched.gatewayTransactionId || cmTid || undefined,
        ...(cleanEventId ? { eventId: cleanEventId } : {}),
        didTransitionToPaid: false,
      },
      changed: false,
      didTransitionToPaid: false,
      duplicateReplay: true,
      mappedStatus,
      cmTid,
      order: matched,
    };
  }

  matched.verifiedByWebhook = true;
  matched.webhookSignatureValid = true;
  matched.lastCheckedAt = nowIso;
  matched.updatedAt = nowIso;

  if (cmTid) {
    matched.gatewayTransactionId = cmTid;
    matched.webhookEventId = cmTid;
    recordCashmaalCmTidBinding({
      cmTid,
      orderId: matched.orderId,
      processedWebhookEvents,
      markPaid: false,
    });
  }

  if (cleanEventId) {
    const eventKey = `gkd_inbound:${cleanEventId}:${matched.orderId}`;
    if (!processedWebhookEvents.includes(eventKey)) {
      processedWebhookEvents.push(eventKey);
    }
  }

  let didTransitionToPaid = false;

  if (mappedStatus === 'paid') {
    matched.status = 'paid';
    matched.safepayState = 'CASHMAAL_GKD_CONFIRMED';
    matched.failureReason = '';
    matched.verifiedAt = matched.verifiedAt || nowIso;
    didTransitionToPaid = true;
    recordCashmaalCmTidBinding({
      cmTid,
      orderId: matched.orderId,
      processedWebhookEvents,
      markPaid: true,
    });
  } else if (mappedStatus === 'pending') {
    matched.status = 'pending';
    matched.safepayState = 'CASHMAAL_IPN_PENDING';
    matched.failureReason = '';
  } else if (mappedStatus === 'failed') {
    matched.status = 'failed';
    matched.safepayState = 'CASHMAAL_FAILED';
    matched.failureReason = defaultFailureReason('failed', matched.purpose);
    releaseHolds(matched.orderId, matched.tracker, 'released');
  } else if (mappedStatus === 'cancelled') {
    matched.status = 'cancelled';
    matched.safepayState = 'CASHMAAL_CANCELLED';
    matched.failureReason = defaultFailureReason('cancelled', matched.purpose);
    releaseHolds(matched.orderId, matched.tracker, 'released');
  }

  return {
    httpStatus: 200,
    body: {
      ok: true,
      alreadyProcessed: false,
      orderId: matched.orderId,
      status: matched.status,
      ...(cmTid ? { cmTid } : {}),
      ...(cleanEventId ? { eventId: cleanEventId } : {}),
      didTransitionToPaid,
    },
    changed: true,
    didTransitionToPaid,
    duplicateReplay: false,
    mappedStatus,
    cmTid,
    order: matched,
  };
}

/**
 * Optional server-side transaction verification against CashMaal verify_v2.php
 * using CM_TID and CASHMAAL_WEB_ID. Never marks an order paid unless order_id,
 * currency, and amount all match strictly.
 */
export async function verifyCashmaalByCmTid(params: {
  cmTid: string;
  config: CashmaalConfig;
  order: CashmaalOrderRecordLike;
  orders?: CashmaalOrderRecordLike[];
  processedWebhookEvents?: string[];
  releaseHolds: (orderId: string, tracker: string, targetStatus: 'released' | 'expired') => void;
  defaultFailureReason: (
    status: 'failed' | 'cancelled',
    purpose?: 'ticket' | 'wallet_topup'
  ) => string;
  timeoutMs?: number;
}): Promise<{ checked: boolean; changed: boolean; error?: string }> {
  const {
    cmTid,
    config,
    order,
    orders = [],
    processedWebhookEvents = [],
    releaseHolds,
    defaultFailureReason,
    timeoutMs = 8000,
  } = params;
  if (!cmTid || !config.webIdConfigured || order.status === 'paid') {
    return { checked: false, changed: false };
  }

  if (
    hasConflictingCashmaalCmTid({
      cmTid,
      orderId: order.orderId,
      orders,
      processedWebhookEvents,
    })
  ) {
    return {
      checked: true,
      changed: false,
      error: 'Duplicate CashMaal CM_TID already applied to another order',
    };
  }

  try {
    const url = resolveCashmaalVerifyV2Url(config.baseUrl, cmTid, config.webId);

    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) {
      return { checked: false, changed: false, error: `CashMaal verify HTTP ${resp.status}` };
    }

    const rawText = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return { checked: true, changed: false, error: 'Non-JSON CashMaal verification response' };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { checked: true, changed: false };
    }

    // CashMaal verify_v2 returns {"status":"0","error":"Error! ..."} on invalid web_id or lookup errors.
    // Never treat an API error response as a customer-cancelled payment.
    const respError = String(parsed.error ?? '').trim();
    if (respError) {
      return { checked: true, changed: false, error: respError.slice(0, 220) };
    }

    const respOrderId = String(parsed.order_id ?? '').trim();
    if (respOrderId && respOrderId !== order.orderId) {
      return { checked: true, changed: false, error: 'CashMaal order_id mismatch' };
    }
    const respCurrency = String(parsed.currency ?? '').trim().toUpperCase();
    const expectedCurrency = String(order.currency || 'PKR').trim().toUpperCase();
    if (respCurrency && respCurrency !== expectedCurrency) {
      return { checked: true, changed: false, error: 'CashMaal currency mismatch' };
    }

    const mapped = mapCashmaalStatusCode(parsed.status);
    const nowIso = new Date().toISOString();
    const prevStatus = order.status;

    if (mapped === 'paid') {
      if (!isAmountMatchingOrder(order.amountPkr, parsed.Amount ?? parsed.amount, parsed.fee)) {
        return { checked: true, changed: false, error: 'CashMaal amount mismatch' };
      }
      if (
        hasConflictingCashmaalCmTid({
          cmTid,
          orderId: order.orderId,
          orders,
          processedWebhookEvents,
        })
      ) {
        return {
          checked: true,
          changed: false,
          error: 'Duplicate CashMaal CM_TID already applied to another order',
        };
      }
      order.status = 'paid';
      order.safepayState = 'CASHMAAL_VERIFIED';
      order.verifiedByReporter = true;
      order.gatewayTransactionId = cmTid;
      order.webhookEventId = order.webhookEventId || cmTid;
      order.failureReason = '';
      order.verifiedAt = order.verifiedAt || nowIso;
      recordCashmaalCmTidBinding({
        cmTid,
        orderId: order.orderId,
        processedWebhookEvents,
        markPaid: true,
      });
    } else if (mapped === 'failed') {
      order.status = 'failed';
      order.safepayState = 'CASHMAAL_FAILED';
      order.failureReason = defaultFailureReason('failed', order.purpose);
      releaseHolds(order.orderId, order.tracker, 'released');
    } else if (mapped === 'cancelled') {
      order.status = 'cancelled';
      order.safepayState = 'CASHMAAL_CANCELLED';
      order.failureReason = defaultFailureReason('cancelled', order.purpose);
      releaseHolds(order.orderId, order.tracker, 'released');
    }

    if (order.status !== prevStatus) {
      order.updatedAt = nowIso;
      return { checked: true, changed: true };
    }
    return { checked: true, changed: false };
  } catch (err) {
    return {
      checked: false,
      changed: false,
      error: err instanceof Error ? err.message : 'CashMaal verify request failed',
    };
  }
}

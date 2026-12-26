import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import {
  GharKaDastarkhwanWebhookManager,
  fetchAuthoritativePaymentSnapshotFromFirestore,
  getGharKaDastarkhwanConfig,
  getGharKaDastarkhwanInboundAuthConfig,
  verifyGharKaDastarkhwanApiKey,
  verifyGharKaDastarkhwanWebhookSignature,
  type GharKaDastarkhwanTriggerSource,
} from './server/gharKaDastarkhwanWebhook.ts';
import {
  buildCashmaalCheckoutFields,
  normalizeCashmaalPayMethod,
  processCashmaalIpn,
  processForwardedCashmaalConfirmation,
  renderCashmaalCheckoutRedirectHtml,
  resolveCashmaalConfig,
  resolveSharedCashmaalIpnUrl,
  verifyCashmaalByCmTid,
  type CashmaalPayMethodCode,
} from './server/cashmaal.ts';
import {
  PaymentWebhookLedger,
  headerValue as getWebhookHeaderValue,
  processGkdCashmaalWebhook,
  registerCashmaalIntentWithGkd,
  resolveGkdRouterConfig,
  validateGatewayPayloadAmountAndCurrency,
  verifyGkdInboundRequest,
  verifyVolzixOrderStatusFromApi,
} from './server/paymentWebhookRouter.ts';
import { createMobileWalletDirectService } from './server/mobileWalletDirect.ts';
import { AppBuildsOrchestrator } from './server/appBuildsOrchestrator.ts';
import {
  TICKET_CLEANUP_DAYS,
  buildTicketCleanupStatusReport,
  runScheduledTicketCleanup,
  tryFetchCloudRunMetadataAccessToken,
  verifyCleanupCronSecret,
} from './server/ticketCleanupService.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function isSharedPreviewService(): boolean {
  const kService = String(process.env.K_SERVICE || '').trim().toLowerCase();
  const appUrl = String(process.env.APP_URL || '').trim().toLowerCase();
  return kService.startsWith('ais-pre-') || appUrl.includes('://ais-pre-');
}

function isAiStudioHostedService(): boolean {
  const kService = String(process.env.K_SERVICE || '').trim().toLowerCase();
  const appUrl = String(process.env.APP_URL || '').trim().toLowerCase();
  return (
    kService.startsWith('ais-dev-') ||
    kService.startsWith('ais-pre-') ||
    appUrl.includes('://ais-dev-') ||
    appUrl.includes('://ais-pre-')
  );
}

function isRunningUnderTsx(): boolean {
  return (
    process.execArgv.some((arg) => arg.toLowerCase().includes('tsx')) ||
    process.argv.some((arg) => arg.toLowerCase().includes('tsx'))
  );
}

function resolveListenPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    }
    if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    }
  }
  // When nginx is running in front of Node (e.g. AI Studio workspace), bind DEFAULT_APP_PORT (3000).
  if (process.env.NGINX_PORT || process.env.DEFAULT_APP_PORT) {
    const defaultPort = Number(process.env.DEFAULT_APP_PORT || 3000);
    if (Number.isInteger(defaultPort) && defaultPort > 0 && defaultPort < 65536) {
      return defaultPort;
    }
  }
  // In direct Cloud Run / standalone containers without nginx, bind PORT (usually 8080);
  // startListening still falls back to 3000 automatically if PORT is occupied by a proxy.
  const envPort = Number(process.env.PORT || 3000);
  return Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : 3000;
}

const PORT = resolveListenPort();
const isProduction = process.env.NODE_ENV === 'production';

interface EligibleTicketInput {
  id: string;
  ticketNumber: string;
  userId: string;
  buyerDisplayName: string;
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isValidLuhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'American Express';
  if (/^62/.test(digits)) return 'UnionPay';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  if (/^35/.test(digits)) return 'JCB';
  if (/^3(?:0[0-5]|[68])/.test(digits)) return 'Diners Club';
  return 'International Card';
}

const ALLOWED_MEDIA_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/x-m4v': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mov': 'mov',
};

const ALLOWED_MEDIA_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

type SafepayTxStatus = 'pending' | 'processing' | 'paid' | 'failed' | 'cancelled' | 'expired';
type SafepayPaymentMethodId = 'card' | 'google_pay' | 'jazzcash' | 'easypaisa' | 'raast';
type SafepayOrderPurpose = 'ticket' | 'wallet_topup';
type SafepayRefundStatus = 'none' | 'refund_pending' | 'refunded' | 'refund_failed' | 'unsupported';
type PaymentGatewayId = 'safepay' | 'cashmaal' | 'volzix';

interface SafepayMethodCapability {
  id: SafepayPaymentMethodId;
  label: string;
  enabled: boolean;
  intent: string;
  checkoutFlow?: 'embedded' | 'hosted_v1';
  apiEngine?: 'payments_2_0' | 'legacy_v1';
  httpStatus?: number;
  reason: string;
  activationRequirement?: string;
}

interface SafepaySandboxDiagnostics {
  v1InitHttpStatus: number;
  v1InitReady: boolean;
  v1EnabledRails: string[];
  v3CardHttpStatus: number;
  v3RaastHttpStatus: number;
  passportReady: boolean;
}

interface SafepayMerchantCapabilities {
  checkedAt: string;
  methods: Record<SafepayPaymentMethodId, SafepayMethodCapability>;
  supportedMethods: SafepayPaymentMethodId[];
  trackerMetadataKeys?: string[];
  passportReady?: boolean;
  sandboxDiagnostics?: SafepaySandboxDiagnostics;
}

interface InventoryHoldRecord {
  holdId: string;
  orderId: string;
  tracker: string;
  prizeId: string;
  userId: string;
  quantity: number;
  totalTickets: number;
  soldTicketsSnapshot: number;
  status: 'active' | 'consumed' | 'released' | 'expired' | 'invalidated';
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
}

interface SafepayOrderRecord {
  gateway?: PaymentGatewayId;
  orderId: string;
  tracker: string;
  checkoutUrl: string;
  apiVersion?: 'v1' | 'v3';
  checkoutFlow?: 'embedded' | 'hosted_v1' | 'direct_wallet';
  environment: 'sandbox' | 'production';
  currency: 'PKR';
  amountPkr: number;
  amountPaisa: number;
  status: SafepayTxStatus;
  safepayState: string;
  failureReason?: string;
  expiresAt?: string;
  holdExpiresAt?: string;
  inventoryHoldId?: string;
  idempotencyKey?: string;
  refundStatus?: SafepayRefundStatus;
  refundReference?: string;
  refundMessage?: string;
  refundAttemptedAt?: string;
  lastCheckedAt?: string;
  isTestPayment: boolean;
  purpose?: SafepayOrderPurpose;
  paymentMethod?: SafepayPaymentMethodId;
  cashmaalPayMethod?: CashmaalPayMethodCode;
  safepayIntent?: string;
  topupId?: string;
  userId: string;
  userName: string;
  userEmail: string;
  userPhone: string;
  prizeId: string;
  prizeTitle: string;
  ticketCount: number;
  ticketNumbers: string[];
  paymentIds: string[];
  verifiedByWebhook: boolean;
  verifiedByReporter: boolean;
  webhookEventId: string;
  gatewayTransactionId?: string;
  webhookSignatureValid: boolean;
  gkdRegistered?: boolean;
  gkdRegistrationHttpStatus?: number;
  ticketId?: string;
  ticketIssued?: boolean;
  ticketIssuedAt?: string;
  receiptHash: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt: string;
}

interface SafepayPersistedState {
  orders: SafepayOrderRecord[];
  processedWebhookEvents: string[];
  inventoryHolds: InventoryHoldRecord[];
}

const SAFEPAY_SANDBOX_BASE_URL = 'https://sandbox.api.getsafepay.com';
const SAFEPAY_PRODUCTION_BASE_URL = 'https://api.getsafepay.com';
const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'qismatdraw@gmail.com',
  'qismatdraw789@gmail.com',
]);
const isBootstrappedAdminEmail = (email?: string | null): boolean =>
  BOOTSTRAPPED_ADMIN_EMAILS.has(String(email || '').trim().toLowerCase());
// 10-minute checkout verification window to accommodate mobile 3D Secure / bank OTP & app-switch redirects
const DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS = (() => {
  const raw = Number(process.env.SAFEPAY_CHECKOUT_TIMEOUT_MS || 10 * 60 * 1000);
  if (!Number.isFinite(raw)) return 10 * 60 * 1000;
  return Math.max(60 * 1000, Math.min(60 * 60 * 1000, Math.floor(raw)));
})();
// 5-minute temporary inventory hold for last-ticket protection (extended automatically during active 3DS processing)
const DEFAULT_INVENTORY_HOLD_MS = (() => {
  const raw = Number(process.env.TICKET_INVENTORY_HOLD_MS || 5 * 60 * 1000);
  if (!Number.isFinite(raw)) return 5 * 60 * 1000;
  return Math.max(60 * 1000, Math.min(15 * 60 * 1000, Math.floor(raw)));
})();

function loadFirebaseWebConfig(): { apiKey: string; projectId: string } {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
        apiKey?: string;
        projectId?: string;
      };
      return {
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
      };
    }
  } catch {
    // Fall back to empty strings if config file is unavailable
  }
  return { apiKey: '', projectId: '' };
}

const FIREBASE_WEB_CONFIG = loadFirebaseWebConfig();
const FIREBASE_WEB_API_KEY = FIREBASE_WEB_CONFIG.apiKey;
const FIREBASE_PROJECT_ID = FIREBASE_WEB_CONFIG.projectId;
const FIREBASE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CachedVerifiedFirebaseUser {
  email: string;
  uid: string;
  emailVerified: boolean;
  isAdmin: boolean;
  expiresAtMs: number;
}

const verifiedFirebaseTokenCache = new Map<string, CachedVerifiedFirebaseUser>();
const safepayGuestCustomerCache = new Map<string, { token: string; expiresAtMs: number }>();

let cachedFirebasePublicCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;
let firebaseCertsFetchInFlight: Promise<Record<string, string> | null> | null = null;

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string> | null> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedFirebasePublicCerts && cachedFirebasePublicCerts.expiresAtMs > nowMs) {
    return cachedFirebasePublicCerts.certs;
  }
  if (!forceRefresh && firebaseCertsFetchInFlight) {
    return firebaseCertsFetchInFlight;
  }

  const runFetch = async (): Promise<Record<string, string> | null> => {
    try {
      const resp = await fetch(FIREBASE_X509_CERTS_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) return null;
      const certs = (await resp.json().catch(() => null)) as Record<string, string> | null;
      if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
        return null;
      }
      const cacheControl = resp.headers.get('cache-control') || '';
      const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
      const maxAgeSeconds = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
      cachedFirebasePublicCerts = {
        certs,
        expiresAtMs: Date.now() + maxAgeSeconds * 1000,
      };
      return certs;
    } catch {
      return null;
    }
  };

  firebaseCertsFetchInFlight = runFetch().finally(() => {
    firebaseCertsFetchInFlight = null;
  });
  return firebaseCertsFetchInFlight;
}

async function verifyFirebaseJwtLocally(
  idToken: string
): Promise<
  | { state: 'valid'; email: string; uid: string; emailVerified: boolean; expMs: number }
  | { state: 'invalid'; error: string }
  | { state: 'unavailable' }
> {
  if (!FIREBASE_PROJECT_ID) {
    return { state: 'unavailable' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { state: 'invalid', error: 'Invalid authentication token.' };
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    exp?: number;
    iat?: number;
    auth_time?: number;
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as typeof header;
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as typeof payload;
  } catch {
    return { state: 'invalid', error: 'Invalid authentication token.' };
  }

  if (header.alg !== 'RS256' || !header.kid || typeof header.kid !== 'string') {
    return { state: 'invalid', error: 'Invalid authentication token.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIssuer) {
    return { state: 'invalid', error: 'Authentication token does not match this project.' };
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    return { state: 'invalid', error: 'Unable to verify signed-in user.' };
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - 30) {
    return { state: 'invalid', error: 'Session expired. Please sign in again.' };
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    return { state: 'invalid', error: 'Invalid authentication token timestamp.' };
  }

  let certs = await fetchFirebasePublicCerts(false);
  if (!certs) {
    return { state: 'unavailable' };
  }
  let certPem = certs[header.kid];
  if (!certPem) {
    // Handle Google key rotation once before rejecting
    certs = await fetchFirebasePublicCerts(true);
    if (!certs) {
      return { state: 'unavailable' };
    }
    certPem = certs[header.kid];
    if (!certPem) {
      return { state: 'invalid', error: 'Session expired. Please sign in again.' };
    }
  }

  try {
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signatureBuf = Buffer.from(signatureB64, 'base64url');
    const verified = crypto.verify('RSA-SHA256', signingInput, certPem, signatureBuf);
    if (!verified) {
      return { state: 'invalid', error: 'Session expired. Please sign in again.' };
    }
    return {
      state: 'valid',
      uid: payload.sub.trim(),
      email: String(payload.email || '').trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
      expMs: payload.exp * 1000,
    };
  } catch {
    return { state: 'unavailable' };
  }
}

function decodeJwtExpMs(token: string): number {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return 0;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: number;
    };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : 0;
  } catch {
    return 0;
  }
}

async function verifyFirebaseUserRequest(
  req: Request
): Promise<
  | { ok: true; email: string; uid: string; emailVerified: boolean; isAdmin: boolean }
  | { ok: false; status: number; error: string }
> {
  const rawCustomHeader = req.headers['x-firebase-auth'];
  const customToken = (Array.isArray(rawCustomHeader) ? rawCustomHeader[0] : rawCustomHeader || '')
    .trim()
    .replace(/^bearer\s+/i, '')
    .trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const idToken = customToken || bearerToken;
  if (!idToken) {
    return { ok: false, status: 401, error: 'Sign-in is required to access this payment endpoint.' };
  }
  if (idToken.length > 8192) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  const nowMs = Date.now();
  const tokenKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedFirebaseTokenCache.get(tokenKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return {
      ok: true,
      email: cached.email,
      uid: cached.uid,
      emailVerified: cached.emailVerified,
      isAdmin: cached.isAdmin,
    };
  }
  if (cached) {
    verifiedFirebaseTokenCache.delete(tokenKey);
  }

  const cacheVerifiedUser = (
    uid: string,
    email: string,
    emailVerified: boolean,
    jwtExpMs: number
  ) => {
    const isAdmin = emailVerified && isBootstrappedAdminEmail(email);
    const cacheUntil = Math.min(
      nowMs + 5 * 60 * 1000,
      jwtExpMs > nowMs + 10_000 ? jwtExpMs - 5_000 : nowMs + 60 * 1000
    );
    if (verifiedFirebaseTokenCache.size > 500) {
      verifiedFirebaseTokenCache.clear();
    }
    verifiedFirebaseTokenCache.set(tokenKey, {
      email,
      uid,
      emailVerified,
      isAdmin,
      expiresAtMs: cacheUntil,
    });
    return { ok: true as const, email, uid, emailVerified, isAdmin };
  };

  // Primary path: fast cryptographic RS256 verification against Google's official Firebase X.509 certificates
  const localCheck = await verifyFirebaseJwtLocally(idToken);
  if (localCheck.state === 'valid') {
    return cacheVerifiedUser(
      localCheck.uid,
      localCheck.email,
      localCheck.emailVerified,
      localCheck.expMs
    );
  }
  if (localCheck.state === 'invalid') {
    return { ok: false, status: 401, error: localCheck.error };
  }

  // Fallback path: Firebase Identity Toolkit accounts:lookup
  if (!FIREBASE_WEB_API_KEY) {
    return { ok: false, status: 503, error: 'Firebase authentication configuration is unavailable.' };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!resp.ok) {
      return { ok: false, status: 401, error: 'Session expired. Please sign in again.' };
    }
    const payload = (await resp.json().catch(() => ({}))) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = Array.isArray(payload.users) ? payload.users[0] : undefined;
    const email = String(user?.email || '').trim().toLowerCase();
    const uid = String(user?.localId || '').trim();
    const emailVerified = user?.emailVerified === true;
    if (!user || !uid) {
      return { ok: false, status: 401, error: 'Unable to verify signed-in user.' };
    }
    return cacheVerifiedUser(uid, email, emailVerified, decodeJwtExpMs(idToken));
  } catch {
    return { ok: false, status: 502, error: 'Unable to verify session with Firebase Auth.' };
  }
}

async function verifyBootstrappedAdminRequest(
  req: Request
): Promise<{ ok: true; email: string; uid: string } | { ok: false; status: number; error: string }> {
  const userCheck = await verifyFirebaseUserRequest(req);
  if (!userCheck.ok) {
    return userCheck;
  }
  if (!userCheck.isAdmin) {
    return { ok: false, status: 403, error: 'Administrator privileges are required for this action.' };
  }
  return { ok: true, email: userCheck.email, uid: userCheck.uid };
}

function isConfiguredEnvValue(val: string | undefined): val is string {
  return Boolean(val && val.trim() && !val.trim().startsWith('MY_'));
}

function parseEnvBoolFlag(val: string | undefined): boolean | undefined {
  if (!val || !val.trim()) return undefined;
  const norm = val.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on') return true;
  if (norm === 'false' || norm === '0' || norm === 'no' || norm === 'off') return false;
  return undefined;
}

function parseEnvGatewayMode(val: string | undefined): 'sandbox' | 'production' {
  const norm = String(val || 'sandbox').trim().toLowerCase();
  return norm === 'production' || norm === 'live' ? 'production' : 'sandbox';
}

const GATEWAY_RUNTIME_HMAC_SECRET =
  process.env.GATEWAY_SANDBOX_SECRET || crypto.randomBytes(32).toString('hex');

function signSandboxGatewayAction(gateway: PaymentGatewayId, orderId: string, tracker: string): string {
  return crypto
    .createHmac('sha256', GATEWAY_RUNTIME_HMAC_SECRET)
    .update(`${gateway}|${orderId}|${tracker}`)
    .digest('hex');
}

interface EffectiveGatewayConfig {
  id: PaymentGatewayId;
  name: string;
  subtitle: string;
  apiKeyLabel: string;
  merchantIdLabel: string;
  secretKeyLabel: string;
  webhookSecretLabel: string;
  enabled: boolean;
  checkoutEnabled: boolean;
  environment: 'sandbox' | 'production';
  apiKey: string;
  merchantId: string;
  secretKey: string;
  webhookSecret: string;
  customBaseUrl: string;
  configured: boolean;
  checkoutReady: boolean;
  apiKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookConfigured: boolean;
}

function getEffectiveGatewayConfig(id: PaymentGatewayId): EffectiveGatewayConfig {
  if (id === 'cashmaal') {
    const cmCfg = resolveCashmaalConfig(process.env);
    return {
      id: 'cashmaal',
      name: 'CashMaal',
      subtitle: 'CashMaal Pakistan Web ID & Instant IPN Wallet / PKR Checkout',
      apiKeyLabel: 'CASHMAAL_WEB_ID',
      merchantIdLabel: 'CASHMAAL_MERCHANT_ID',
      secretKeyLabel: 'CASHMAAL_SECRET_KEY',
      webhookSecretLabel: 'CASHMAAL_IPN_KEY',
      enabled: cmCfg.enabled,
      checkoutEnabled: cmCfg.checkoutEnabled,
      environment: cmCfg.envMode,
      apiKey: cmCfg.webId,
      merchantId: cmCfg.merchantId,
      secretKey: cmCfg.secretKey,
      webhookSecret: cmCfg.ipnKey,
      customBaseUrl: cmCfg.baseUrl,
      configured: cmCfg.configured,
      checkoutReady: cmCfg.checkoutEnabled,
      apiKeyConfigured: cmCfg.webIdConfigured,
      secretKeyConfigured: cmCfg.secretKeyConfigured,
      webhookConfigured: cmCfg.ipnKeyConfigured,
    };
  }

  const envVals =
    id === 'safepay'
      ? {
          environment: parseEnvGatewayMode(process.env.SAFEPAY_ENV),
          explicitEnabled: parseEnvBoolFlag(process.env.SAFEPAY_ENABLED),
          apiKey: isConfiguredEnvValue(process.env.SAFEPAY_API_KEY)
            ? process.env.SAFEPAY_API_KEY.trim()
            : '',
          merchantId: isConfiguredEnvValue(process.env.SAFEPAY_MERCHANT_ID)
            ? process.env.SAFEPAY_MERCHANT_ID.trim()
            : '',
          secretKey: isConfiguredEnvValue(process.env.SAFEPAY_SECRET_KEY)
            ? process.env.SAFEPAY_SECRET_KEY.trim()
            : '',
          webhookSecret: isConfiguredEnvValue(process.env.SAFEPAY_WEBHOOK_SECRET)
            ? process.env.SAFEPAY_WEBHOOK_SECRET.trim()
            : '',
          baseUrl: isConfiguredEnvValue(process.env.SAFEPAY_BASE_URL)
            ? process.env.SAFEPAY_BASE_URL.trim()
            : '',
        }
      : {
          environment: parseEnvGatewayMode(process.env.VOLZIX_ENV),
          explicitEnabled: parseEnvBoolFlag(process.env.VOLZIX_ENABLED),
          apiKey: isConfiguredEnvValue(process.env.VOLZIX_API_KEY)
            ? process.env.VOLZIX_API_KEY.trim()
            : '',
          merchantId: isConfiguredEnvValue(process.env.VOLZIX_MERCHANT_ID)
            ? process.env.VOLZIX_MERCHANT_ID.trim()
            : '',
          secretKey: isConfiguredEnvValue(process.env.VOLZIX_SECRET_KEY)
            ? process.env.VOLZIX_SECRET_KEY.trim()
            : '',
          webhookSecret: isConfiguredEnvValue(process.env.VOLZIX_WEBHOOK_SECRET)
            ? process.env.VOLZIX_WEBHOOK_SECRET.trim()
            : '',
          baseUrl: isConfiguredEnvValue(process.env.VOLZIX_BASE_URL)
            ? process.env.VOLZIX_BASE_URL.trim()
            : 'https://api.volzix.com',
        };

  const apiKey = envVals.apiKey;
  const merchantId = envVals.merchantId;
  const secretKey = envVals.secretKey;
  const webhookSecret = envVals.webhookSecret;
  const customBaseUrl = envVals.baseUrl;
  const environment = envVals.environment;

  const apiKeyConfigured = Boolean(apiKey);
  const secretKeyConfigured = Boolean(secretKey);
  const webhookConfigured = Boolean(webhookSecret);
  const hasAnyKey = Boolean(apiKey || merchantId || secretKey || webhookSecret);

  const enabled =
    id === 'safepay'
      ? envVals.explicitEnabled !== undefined
        ? envVals.explicitEnabled
        : true
      : envVals.explicitEnabled !== undefined
        ? envVals.explicitEnabled
        : hasAnyKey;

  const configured =
    id === 'safepay'
      ? apiKeyConfigured && secretKeyConfigured
      : environment === 'sandbox'
        ? enabled
        : apiKeyConfigured && secretKeyConfigured;

  const checkoutEnabled = enabled && configured;
  const checkoutReady = checkoutEnabled;

  const meta =
    id === 'safepay'
      ? {
          name: 'SafePay',
          subtitle: 'Existing PKR Cards, Google Pay, JazzCash, Easypaisa & Raast gateway',
          apiKeyLabel: 'SAFEPAY_API_KEY',
          merchantIdLabel: 'SAFEPAY_MERCHANT_ID',
          secretKeyLabel: 'SAFEPAY_SECRET_KEY',
          webhookSecretLabel: 'SAFEPAY_WEBHOOK_SECRET',
        }
      : {
          name: 'Volzix',
          subtitle: 'Volzix Digital Payment Gateway & Signed Webhook Checkout',
          apiKeyLabel: 'VOLZIX_API_KEY',
          merchantIdLabel: 'VOLZIX_MERCHANT_ID',
          secretKeyLabel: 'VOLZIX_SECRET_KEY',
          webhookSecretLabel: 'VOLZIX_WEBHOOK_SECRET',
        };

  return {
    id,
    ...meta,
    enabled,
    checkoutEnabled,
    environment,
    apiKey,
    merchantId,
    secretKey,
    webhookSecret,
    customBaseUrl,
    configured,
    checkoutReady,
    apiKeyConfigured,
    secretKeyConfigured,
    webhookConfigured,
  };
}

function getSafepaySandboxEnv(): {
  enabled: boolean;
  envValid: boolean;
  envError?: string;
  environment: 'sandbox' | 'production';
  baseUrl: string;
  apiKey: string;
  secretKey: string;
  webhookSecret: string;
  publicApiKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookConfigured: boolean;
} {
  const effective = getEffectiveGatewayConfig('safepay');
  const apiKey = effective.apiKey;
  const secretKey = effective.secretKey;
  const webhookSecret = effective.webhookSecret;
  const environment: 'sandbox' | 'production' = effective.environment;
  const customClean =
    effective.customBaseUrl && /^https?:\/\//i.test(effective.customBaseUrl)
      ? effective.customBaseUrl.replace(/\/+$/, '')
      : '';
  const baseUrl =
    customClean ||
    (environment === 'production' ? SAFEPAY_PRODUCTION_BASE_URL : SAFEPAY_SANDBOX_BASE_URL);

  let envValid = true;
  let envError: string | undefined;
  if (environment === 'production' && (!apiKey || !secretKey || !webhookSecret)) {
    envValid = false;
    envError =
      'Production payment mode requires valid SAFEPAY_API_KEY, SAFEPAY_SECRET_KEY, and SAFEPAY_WEBHOOK_SECRET.';
  }

  return {
    enabled: effective.enabled,
    envValid,
    envError,
    environment,
    baseUrl,
    apiKey,
    secretKey,
    webhookSecret,
    publicApiKeyConfigured: Boolean(apiKey),
    secretKeyConfigured: Boolean(secretKey),
    webhookConfigured: Boolean(webhookSecret),
  };
}

function redactSafepaySecrets(message: string, secretKey: string, webhookSecret: string): string {
  let clean = message;
  if (secretKey) clean = clean.split(secretKey).join('[REDACTED]');
  if (webhookSecret) clean = clean.split(webhookSecret).join('[REDACTED]');
  return clean;
}

function describeSafepayFetchError(
  err: unknown,
  stage: string,
  secretKey: string,
  webhookSecret: string
): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown network error');
  const causeCode =
    err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object' && 'code' in err.cause
      ? String((err.cause as { code?: unknown }).code || '')
      : '';
  const isTimeout =
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    causeCode === 'ETIMEDOUT' ||
    causeCode === 'UND_ERR_CONNECT_TIMEOUT';
  const detail = isTimeout
    ? `Request to payment processor timed out during ${stage}.`
    : causeCode
      ? `Unable to reach payment processor during ${stage} (${causeCode}: ${raw}).`
      : `Unable to reach payment processor during ${stage}: ${raw}`;
  return redactSafepaySecrets(detail, secretKey, webhookSecret);
}

function normalizeLegacySafepayCheckoutUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (
      (parsed.origin !== SAFEPAY_SANDBOX_BASE_URL &&
        parsed.origin !== SAFEPAY_PRODUCTION_BASE_URL) ||
      !parsed.pathname.startsWith('/embedded')
    ) {
      return rawUrl;
    }
    let changed = false;
    const beacon = parsed.searchParams.get('beacon');
    if (beacon && !parsed.searchParams.has('tracker')) {
      parsed.searchParams.set('tracker', beacon);
      parsed.searchParams.delete('beacon');
      changed = true;
    } else if (parsed.searchParams.has('beacon') && parsed.searchParams.has('tracker')) {
      parsed.searchParams.delete('beacon');
      changed = true;
    }
    if (parsed.searchParams.get('source') === 'custom') {
      parsed.searchParams.set('source', 'hosted');
      changed = true;
    }
    const redirectRaw = parsed.searchParams.get('redirect_url');
    if (redirectRaw) {
      try {
        const redirectParsed = new URL(redirectRaw);
        if (redirectParsed.searchParams.has('safepay_status')) {
          parsed.searchParams.set('redirect_url', `${redirectParsed.origin}/`);
          changed = true;
        }
      } catch {
        // Keep original redirect_url if unparseable
      }
    }
    return changed ? parsed.toString() : rawUrl;
  } catch {
    return rawUrl;
  }
}

function resolveSafepayStoreFile(): string {
  const preferredDir = path.resolve(__dirname, '.data');
  try {
    fs.mkdirSync(preferredDir, { recursive: true });
    return path.join(preferredDir, 'safepay-orders.json');
  } catch {
    const fallbackDir = path.join(os.tmpdir(), 'qismatdraw-data');
    fs.mkdirSync(fallbackDir, { recursive: true });
    return path.join(fallbackDir, 'safepay-orders.json');
  }
}

function loadSafepayStore(storeFile: string): SafepayPersistedState {
  try {
    if (fs.existsSync(storeFile)) {
      const raw = fs.readFileSync(storeFile, 'utf8');
      if (!raw.trim()) {
        return { orders: [], processedWebhookEvents: [], inventoryHolds: [] };
      }
      const parsed = JSON.parse(raw) as Partial<SafepayPersistedState>;
      let repairedLegacyUrls = false;
      const rawOrders = Array.isArray(parsed.orders) ? parsed.orders : [];
      const orders = rawOrders.map((order) => {
        if (order && typeof order.checkoutUrl === 'string') {
          const normalizedUrl = normalizeLegacySafepayCheckoutUrl(order.checkoutUrl);
          if (normalizedUrl !== order.checkoutUrl) {
            repairedLegacyUrls = true;
            return { ...order, checkoutUrl: normalizedUrl };
          }
        }
        return order;
      });
      const state: SafepayPersistedState = {
        orders,
        processedWebhookEvents: Array.isArray(parsed.processedWebhookEvents)
          ? parsed.processedWebhookEvents
          : [],
        inventoryHolds: Array.isArray(parsed.inventoryHolds) ? parsed.inventoryHolds : [],
      };
      if (repairedLegacyUrls) {
        try {
          saveSafepayStore(storeFile, state);
        } catch (saveErr) {
          console.warn('Unable to persist normalized payment order URLs:', saveErr);
        }
      }
      return state;
    }
  } catch (err) {
    console.warn('Unable to read payment store file, initializing clean ledger:', err);
  }
  return { orders: [], processedWebhookEvents: [], inventoryHolds: [] };
}

function saveSafepayStore(storeFile: string, state: SafepayPersistedState): void {
  const trimmed: SafepayPersistedState = {
    orders: state.orders.slice(0, 5000),
    processedWebhookEvents: state.processedWebhookEvents.slice(-5000),
    inventoryHolds: (state.inventoryHolds || []).slice(-2000),
  };
  const payload = JSON.stringify(trimmed);
  try {
    const tmpFile = `${storeFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, payload, 'utf8');
    fs.renameSync(tmpFile, storeFile);
  } catch {
    try {
      fs.writeFileSync(storeFile, payload, 'utf8');
    } catch (err) {
      console.warn('[Payment Store] Non-fatal store write warning:', err instanceof Error ? err.message : err);
    }
  }
}

function isAllowedCorsOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if ((parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:') && host === 'localhost') {
      return true;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const reqHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (reqHost && parsed.host.toLowerCase() === reqHost) {
      return true;
    }
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.run.app') ||
      host.endsWith('.aistudio.google.com')
    );
  } catch {
    return false;
  }
}

function sanitizeOriginUrl(candidate: unknown, req: Request): string {
  if (typeof candidate === 'string' && candidate.trim()) {
    try {
      const parsed = new URL(candidate.trim());
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        isAllowedCorsOrigin(parsed.origin, req)
      ) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed origin and fall back to request origin
    }
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  const proto = forwardedProto === 'https' ? 'https' : 'http';
  return `${proto}://${forwardedHost}`;
}

function mapSafepayStateToOrderStatus(rawState: string, eventType = ''): SafepayTxStatus {
  const state = rawState.trim().toUpperCase();
  const evt = eventType.trim().toLowerCase().replace(/:/g, '.');

  if (
    state === 'TRACKER_ENDED' ||
    state === 'TRACKER_APPROVED' ||
    state === 'TRACKER_CAPTURED' ||
    state === 'TRACKER_COMPLETED' ||
    state === 'TRACKER_SETTLED' ||
    state === 'TRACKER_PAID' ||
    state === 'PAID' ||
    state === 'CAPTURED' ||
    state === 'COMPLETED' ||
    state === 'SETTLED' ||
    state === 'APPROVED' ||
    state === 'SUCCEEDED' ||
    state === 'SUCCESS' ||
    evt === 'payment.succeeded' ||
    evt === 'payment.completed' ||
    evt === 'payment.captured'
  ) {
    return 'paid';
  }
  if (
    state === 'CANCELLED' ||
    state === 'CANCELED' ||
    state === 'TRACKER_CANCELLED' ||
    state === 'TRACKER_CANCELED' ||
    state === 'CANCELLED_BY_CUSTOMER' ||
    evt === 'payment.cancelled' ||
    evt === 'payment.canceled'
  ) {
    return 'cancelled';
  }
  if (
    state === 'EXPIRED' ||
    state === 'TRACKER_EXPIRED' ||
    state === 'TIMED_OUT' ||
    state === 'TIMEOUT' ||
    evt === 'payment.expired'
  ) {
    return 'expired';
  }
  if (
    state === 'FAILED' ||
    state === 'DECLINED' ||
    state === 'REJECTED' ||
    state === 'VOIDED' ||
    state === 'TRACKER_FAILED' ||
    state === 'TRACKER_DECLINED' ||
    state === 'TRACKER_VOIDED' ||
    state === 'CAPTURE_FAILED' ||
    evt === 'payment.failed' ||
    evt === 'payment.declined' ||
    evt === 'payment.rejected'
  ) {
    return 'failed';
  }
  if (
    state === 'PROCESSING' ||
    state === 'TRACKER_PROCESSING' ||
    state === 'TRACKER_AUTHORIZED' ||
    state === 'AUTHORIZED' ||
    state === 'IN_PROGRESS' ||
    state === 'AUTHENTICATING' ||
    state === '3DS_REQUIRED' ||
    state === 'TRACKER_3DS_REQUIRED' ||
    state === 'AWAITING_3DS' ||
    state === 'CHALLENGE_REQUIRED' ||
    state === 'ENROLLED' ||
    state === 'TRACKER_ENROLLED' ||
    state === 'PENDING_CAPTURE' ||
    state === 'PENDING_CONFIRMATION' ||
    state === 'PAYMENT_PROCESSING' ||
    evt === 'payment.processing' ||
    evt === 'payment.authenticating' ||
    evt === 'payment.authorized'
  ) {
    return 'processing';
  }
  return 'pending';
}

function getOrderExpiryTimestampMs(order: Pick<SafepayOrderRecord, 'createdAt' | 'expiresAt'>): number {
  const createdMs = Date.parse(order.createdAt);
  const timeoutCapMs = !Number.isNaN(createdMs)
    ? createdMs + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS
    : Number.POSITIVE_INFINITY;
  if (order.expiresAt) {
    const parsedExp = Date.parse(order.expiresAt);
    if (!Number.isNaN(parsedExp)) {
      return Math.min(parsedExp, timeoutCapMs);
    }
  }
  if (!Number.isNaN(createdMs)) {
    return timeoutCapMs;
  }
  return Date.now() + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS;
}

function isOrderPastCheckoutTimeout(
  order: Pick<SafepayOrderRecord, 'createdAt' | 'expiresAt' | 'paymentMethod'>,
  nowMs = Date.now()
): boolean {
  if (order.paymentMethod === 'card' || order.paymentMethod === 'google_pay') {
    return false;
  }
  return nowMs >= getOrderExpiryTimestampMs(order);
}

function defaultFailureReasonForStatus(
  status: SafepayTxStatus,
  purpose?: SafepayOrderPurpose
): string {
  if (status === 'cancelled') {
    return purpose === 'wallet_topup'
      ? 'Wallet recharge was cancelled before completion.'
      : 'Payment was cancelled before completion.';
  }
  if (status === 'expired') {
    return purpose === 'wallet_topup'
      ? 'Wallet recharge session expired before bank confirmation completed.'
      : 'Payment session expired before bank confirmation completed. Any temporary ticket hold has been released.';
  }
  if (status === 'failed') {
    return purpose === 'wallet_topup'
      ? 'Wallet recharge payment failed or was declined.'
      : 'Payment failed or was declined by the issuing bank or wallet provider.';
  }
  return '';
}

function parseWebhookTimestampMs(rawTimestamp: string): number | null {
  const clean = rawTimestamp.trim();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    return num < 1e12 ? num * 1000 : num;
  }
  const parsed = Date.parse(clean);
  return Number.isNaN(parsed) ? null : parsed;
}

function verifySafepayWebhookHmac(params: {
  rawBody: string;
  timestamp: string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  const { rawBody, timestamp, signatureHeader, webhookSecret } = params;
  const cleanSig = signatureHeader.trim().toLowerCase();
  const normalizedHex = cleanSig.startsWith('sha256=') ? cleanSig.slice(7) : cleanSig;
  if (!/^[a-f0-9]{64}$/.test(normalizedHex)) {
    return false;
  }
  const providedBuf = Buffer.from(normalizedHex, 'utf8');
  const candidatePayloads = timestamp ? [`${timestamp}.${rawBody}`, rawBody] : [rawBody];

  const trimmedSecret = webhookSecret.trim();
  const candidateKeys: Buffer[] = [];
  const base64Bytes = Buffer.from(trimmedSecret, 'base64');
  if (base64Bytes.length > 0 && base64Bytes.toString('base64') === trimmedSecret) {
    candidateKeys.push(base64Bytes);
  }
  candidateKeys.push(Buffer.from(trimmedSecret, 'utf8'));

  for (const keyBuf of candidateKeys) {
    for (const signedPayload of candidatePayloads) {
      const expectedHex = crypto
        .createHmac('sha256', keyBuf)
        .update(signedPayload, 'utf8')
        .digest('hex');
      const expectedBuf = Buffer.from(expectedHex, 'utf8');
      if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        return true;
      }
    }
  }
  return false;
}

function extractReporterStatus(
  reporterPayload: Record<string, unknown>,
  expectedAmountPaisa = 0
): {
  status: SafepayTxStatus;
  safepayState: string;
  isFullyPaid: boolean;
  amountMismatch?: boolean;
  reportedAmountRaw?: number;
  reportedIntent?: string;
} {
  const dataObj =
    reporterPayload.data && typeof reporterPayload.data === 'object'
      ? (reporterPayload.data as Record<string, unknown>)
      : reporterPayload;
  const trackerObj =
    dataObj.tracker && typeof dataObj.tracker === 'object'
      ? (dataObj.tracker as Record<string, unknown>)
      : null;
  const txnObj =
    dataObj.transaction && typeof dataObj.transaction === 'object'
      ? (dataObj.transaction as Record<string, unknown>)
      : null;

  const orderObj =
    dataObj.order && typeof dataObj.order === 'object'
      ? (dataObj.order as Record<string, unknown>)
      : null;
  const totalsObj =
    trackerObj?.totals && typeof trackerObj.totals === 'object'
      ? (trackerObj.totals as Record<string, unknown>)
      : dataObj.totals && typeof dataObj.totals === 'object'
        ? (dataObj.totals as Record<string, unknown>)
        : null;

  const isFullyPaid = Boolean(
    dataObj.is_fully_paid === true ||
      trackerObj?.is_fully_paid === true ||
      orderObj?.is_fully_paid === true
  );
  const rawState = String(
    dataObj.state ||
      trackerObj?.state ||
      txnObj?.state ||
      orderObj?.state ||
      dataObj.status ||
      trackerObj?.status ||
      txnObj?.status ||
      orderObj?.status ||
      reporterPayload.state ||
      ''
  ).trim();
  const reportedCurrency = String(
    dataObj.currency || trackerObj?.currency || txnObj?.currency || orderObj?.currency || ''
  )
    .trim()
    .toUpperCase();
  // Compare ONLY gross order/tracker amounts (never net_amount, which has merchant fees deducted)
  const rawGrossCandidate =
    trackerObj?.amount ??
    dataObj.amount ??
    txnObj?.amount ??
    orderObj?.amount ??
    dataObj.gross_amount ??
    totalsObj?.amount ??
    NaN;
  const reportedAmountRaw =
    typeof rawGrossCandidate === 'number' || typeof rawGrossCandidate === 'string'
      ? Number(rawGrossCandidate)
      : NaN;

  const reportedIntent = String(
    dataObj.intent || trackerObj?.intent || txnObj?.intent || orderObj?.intent || ''
  )
    .trim()
    .toUpperCase();

  const upperRawState = rawState.trim().toUpperCase();
  const hasExplicitNullV1Txn =
    Object.prototype.hasOwnProperty.call(dataObj, 'transaction') && dataObj.transaction === null;
  const mappedFromState =
    hasExplicitNullV1Txn &&
    (upperRawState === 'TRACKER_AUTHORIZED' || upperRawState === 'AUTHORIZED')
      ? 'processing'
      : mapSafepayStateToOrderStatus(rawState);
  const looksPaid = (isFullyPaid || mappedFromState === 'paid') && !hasExplicitNullV1Txn;

  if (looksPaid) {
    // Guard against currency or gross-amount tampering — never confirm paid if mismatched
    if (reportedCurrency && reportedCurrency !== 'PKR') {
      return {
        status: 'failed',
        safepayState: rawState || 'CURRENCY_MISMATCH',
        isFullyPaid: false,
        amountMismatch: true,
        reportedAmountRaw: Number.isFinite(reportedAmountRaw) ? reportedAmountRaw : 0,
        reportedIntent,
      };
    }
    if (
      expectedAmountPaisa > 0 &&
      Number.isFinite(reportedAmountRaw) &&
      reportedAmountRaw > 0
    ) {
      const matchesPaisa = Math.abs(Math.round(reportedAmountRaw) - expectedAmountPaisa) <= 1;
      const matchesMajorPkr =
        Math.abs(Math.round(reportedAmountRaw * 100) - expectedAmountPaisa) <= 1;
      if (!matchesPaisa && !matchesMajorPkr) {
        return {
          status: 'failed',
          safepayState: rawState || 'AMOUNT_MISMATCH',
          isFullyPaid: false,
          amountMismatch: true,
          reportedAmountRaw: Number.isFinite(reportedAmountRaw) ? reportedAmountRaw : 0,
          reportedIntent,
        };
      }
    }
    return {
      status: 'paid',
      safepayState: rawState || 'PAID',
      isFullyPaid: true,
      reportedAmountRaw: Number.isFinite(reportedAmountRaw) ? reportedAmountRaw : 0,
      reportedIntent,
    };
  }

  return {
    status: mappedFromState,
    safepayState: rawState || 'TRACKER_STARTED',
    isFullyPaid: false,
    reportedAmountRaw: Number.isFinite(reportedAmountRaw) ? reportedAmountRaw : 0,
    reportedIntent,
  };
}

async function startServer() {
  const app = express();
  const safepayStoreFile = resolveSafepayStoreFile();
  const safepayState = loadSafepayStore(safepayStoreFile);
  if (!Array.isArray(safepayState.inventoryHolds)) {
    safepayState.inventoryHolds = [];
  }

  const gkDastarkhwanManager = new GharKaDastarkhwanWebhookManager(path.dirname(safepayStoreFile));
  gkDastarkhwanManager.resumePendingRetries();
  const paymentWebhookLedger = new PaymentWebhookLedger(path.dirname(safepayStoreFile));

  const extractFirebaseIdTokenFromReq = (req: Request): string => {
    const rawCustomHeader = req.headers['x-firebase-auth'];
    const customToken = (Array.isArray(rawCustomHeader) ? rawCustomHeader[0] : rawCustomHeader || '')
      .trim()
      .replace(/^bearer\s+/i, '')
      .trim();
    if (customToken) return customToken;
    const authHeader = String(req.headers.authorization || '').trim();
    return authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  };

  const triggerGharKaDastarkhwanForPaidSafepayOrder = async (
    order: SafepayOrderRecord,
    triggerSource: GharKaDastarkhwanTriggerSource,
    idToken?: string
  ) => {
    if (
      order.status !== 'paid' ||
      order.purpose === 'wallet_topup' ||
      order.isTestPayment ||
      !Array.isArray(order.paymentIds) ||
      order.paymentIds.length === 0 ||
      !Number.isFinite(order.amountPkr) ||
      order.amountPkr <= 0
    ) {
      return;
    }
    if (idToken && firebaseClientConfig.projectId && firebaseClientConfig.apiKey) {
      for (const payId of order.paymentIds.slice(0, 50)) {
        const fetched = await fetchAuthoritativePaymentSnapshotFromFirestore({
          paymentId: payId,
          idToken,
          projectId: firebaseClientConfig.projectId,
          databaseId: firebaseClientConfig.databaseId,
          apiKey: firebaseClientConfig.apiKey,
        });
        if (fetched.ok) {
          void gkDastarkhwanManager
            .dispatchConfirmedPurchase(fetched.snapshot, triggerSource)
            .catch(() => undefined);
        }
      }
      return;
    }
    // Single-payment Safepay webhook server fallback when no client Firebase ID token is present
    if (order.paymentIds.length === 1 && order.paymentIds[0]) {
      const paymentId = order.paymentIds[0];
      void gkDastarkhwanManager
        .dispatchConfirmedPurchase(
          {
            paymentId,
            safepayOrderId: order.orderId,
            userId: order.userId,
            customerName: order.userName || 'Participant',
            customerEmail: order.userEmail || '',
            customerPhone: order.userPhone || '',
            ticketIds: [],
            ticketNumbers: Array.isArray(order.ticketNumbers) ? order.ticketNumbers : [],
            ticketCount: Math.max(1, Number(order.ticketCount || order.ticketNumbers?.length || 1)),
            prizeId: order.prizeId || '',
            prizeTitle: order.prizeTitle || 'QismatDraw Ticket',
            amountPkr: order.amountPkr,
            transactionReference: order.tracker || order.orderId,
            paymentMethod: order.paymentMethod || 'safepay',
            rawPaymentStatus: 'paid',
            purchasedAt: order.verifiedAt || order.updatedAt || order.createdAt,
          },
          triggerSource
        )
        .catch(() => undefined);
    }
  };

  // Server-only in-memory TTL cache for Safepay v2 mobile wallet (Easypaisa / JazzCash) guest sessions.
  // Guest session JWTs are never persisted to disk and never exposed to client browsers.
  interface SafepayWalletAuthSession {
    session: string;
    requestId: string;
    intent: 'easypaisa' | 'payfast';
    userId: string;
    phoneE164: string;
    expiresAtMs: number;
  }
  const safepayWalletAuthSessions = new Map<string, SafepayWalletAuthSession>();
  const pruneSafepayWalletAuthSessions = () => {
    const now = Date.now();
    for (const [key, entry] of safepayWalletAuthSessions.entries()) {
      if (entry.expiresAtMs <= now) {
        safepayWalletAuthSessions.delete(key);
      }
    }
    if (safepayWalletAuthSessions.size > 500) {
      const overflow = safepayWalletAuthSessions.size - 500;
      let removed = 0;
      for (const key of safepayWalletAuthSessions.keys()) {
        safepayWalletAuthSessions.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  };

  // --- Atomic Temporary Inventory Hold Manager (Last-Ticket Protection) ---
  const pruneExpiredHolds = (nowMs = Date.now()): boolean => {
    let changed = false;
    const nowIso = new Date(nowMs).toISOString();
    for (const hold of safepayState.inventoryHolds) {
      if (hold.status !== 'active') continue;
      const expMs = Date.parse(hold.expiresAt);
      if (!Number.isNaN(expMs) && nowMs >= expMs) {
        hold.status = 'expired';
        hold.updatedAt = nowIso;
        changed = true;
      }
    }
    return changed;
  };

  // Automatically prune inactive expired inventory holds older than 1 week (7 days)
  // Saved Safepay orders and wallet payment details are preserved intact
  const HISTORY_AUTO_CLEAR_MS = 7 * 24 * 60 * 60 * 1000;
  const pruneWeeklyExpiredHolds = (nowMs = Date.now()): boolean => {
    const cutoffMs = nowMs - HISTORY_AUTO_CLEAR_MS;
    const prevHoldsLen = safepayState.inventoryHolds.length;

    safepayState.inventoryHolds = safepayState.inventoryHolds.filter((hold) => {
      if (hold.status === 'active') return true;
      const ts = Date.parse(hold.updatedAt || hold.createdAt || '');
      if (Number.isNaN(ts)) return true;
      return ts > cutoffMs;
    });

    const changed = safepayState.inventoryHolds.length !== prevHoldsLen;
    if (changed) {
      saveSafepayStore(safepayStoreFile, safepayState);
    }
    return changed;
  };

  pruneWeeklyExpiredHolds();
  const weeklyHistoryPruneTimer = setInterval(() => {
    pruneWeeklyExpiredHolds();
  }, 60 * 60 * 1000);
  if (typeof weeklyHistoryPruneTimer.unref === 'function') {
    weeklyHistoryPruneTimer.unref();
  }

  const releaseHoldsForOrder = (
    orderId: string,
    tracker: string,
    nextStatus: 'consumed' | 'released' | 'expired' | 'invalidated' = 'released'
  ): boolean => {
    let changed = false;
    const nowIso = new Date().toISOString();
    for (const hold of safepayState.inventoryHolds) {
      if (hold.status !== 'active') continue;
      if ((orderId && hold.orderId === orderId) || (tracker && hold.tracker === tracker)) {
        hold.status = nextStatus;
        hold.updatedAt = nowIso;
        changed = true;
      }
    }
    return changed;
  };

  const extendHoldsForOrder = (orderId: string, tracker: string, extraMs = 3 * 60 * 1000): boolean => {
    let changed = false;
    const nowMs = Date.now();
    const targetExpIso = new Date(nowMs + extraMs).toISOString();
    const nowIso = new Date(nowMs).toISOString();
    for (const hold of safepayState.inventoryHolds) {
      if (hold.status !== 'active') continue;
      if ((orderId && hold.orderId === orderId) || (tracker && hold.tracker === tracker)) {
        const curExp = Date.parse(hold.expiresAt);
        if (Number.isNaN(curExp) || curExp < nowMs + extraMs) {
          hold.expiresAt = targetExpIso;
          hold.updatedAt = nowIso;
          changed = true;
        }
      }
    }
    return changed;
  };

  const attemptProviderCancelOrRefund = async (params: {
    order: SafepayOrderRecord;
    cfg: ReturnType<typeof getSafepaySandboxEnv>;
    reason: string;
  }): Promise<{
    refundStatus: SafepayRefundStatus;
    refundReference: string;
    refundMessage: string;
    providerConfirmed: boolean;
  }> => {
    const { order, cfg, reason } = params;
    const nowIso = new Date().toISOString();
    order.refundAttemptedAt = nowIso;

    if (!cfg.secretKeyConfigured || !order.tracker) {
      order.refundStatus = 'unsupported';
      order.refundMessage =
        'Provider credentials or payment reference unavailable for automatic reversal. Flagged for manual review.';
      return {
        refundStatus: 'unsupported',
        refundReference: '',
        refundMessage: order.refundMessage,
        providerConfirmed: false,
      };
    }

    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
    };

    // If order is paid, attempt official refund/reversal endpoints in order;
    // if still pending/processing, attempt void/cancel endpoint.
    const endpoints: Array<{ url: string; body: Record<string, unknown>; label: string }> =
      order.status === 'paid'
        ? [
            {
              url: `${cfg.baseUrl}/order/payments/v3/refund`,
              body: {
                tracker: order.tracker,
                amount: order.amountPaisa,
                currency: 'PKR',
                reason: reason.slice(0, 180),
              },
              label: 'refund',
            },
            {
              url: `${cfg.baseUrl}/order/payments/v3/${encodeURIComponent(order.tracker)}/refund`,
              body: {
                amount: order.amountPaisa,
                currency: 'PKR',
                reason: reason.slice(0, 180),
              },
              label: 'refund',
            },
            {
              url: `${cfg.baseUrl}/order/payments/v3/${encodeURIComponent(order.tracker)}/void`,
              body: { reason: reason.slice(0, 180) },
              label: 'void',
            },
          ]
        : [
            {
              url: `${cfg.baseUrl}/order/payments/v3/${encodeURIComponent(order.tracker)}/void`,
              body: { reason: reason.slice(0, 180) },
              label: 'void',
            },
            {
              url: `${cfg.baseUrl}/order/payments/v3/${encodeURIComponent(order.tracker)}/cancel`,
              body: { reason: reason.slice(0, 180) },
              label: 'cancel',
            },
          ];

    let lastHttpStatus = 0;
    let lastErrorDetail = '';
    for (const ep of endpoints) {
      try {
        const resp = await fetch(ep.url, {
          method: 'POST',
          headers,
          body: JSON.stringify(ep.body),
          signal: AbortSignal.timeout(10000),
        });
        lastHttpStatus = resp.status;
        const json = (await resp.json().catch(() => ({}))) as {
          data?: { token?: string; reference?: string; refund_id?: string; state?: string };
          status?: { message?: string; errors?: string[] };
          message?: string;
        };
        if (resp.ok) {
          const ref = String(
            json?.data?.refund_id || json?.data?.reference || json?.data?.token || order.tracker
          ).trim();
          const stateStr = String(json?.data?.state || '').toUpperCase();
          const isPending = stateStr.includes('PENDING') || stateStr.includes('PROCESSING');
          order.refundStatus = isPending ? 'refund_pending' : 'refunded';
          order.refundReference = ref;
          order.refundMessage = isPending
            ? `Provider accepted ${ep.label} request (Ref ${ref}). Settlement is pending provider confirmation.`
            : `Provider confirmed ${ep.label} (Ref ${ref}).`;
          order.updatedAt = new Date().toISOString();
          return {
            refundStatus: order.refundStatus,
            refundReference: ref,
            refundMessage: order.refundMessage,
            providerConfirmed: !isPending,
          };
        }
        lastErrorDetail = redactSafepaySecrets(
          json?.status?.errors?.join(', ') ||
            json?.status?.message ||
            json?.message ||
            `HTTP ${resp.status}`,
          cfg.secretKey,
          cfg.webhookSecret
        );
      } catch (err) {
        lastErrorDetail = redactSafepaySecrets(
          err instanceof Error ? err.message : 'Network error',
          cfg.secretKey,
          cfg.webhookSecret
        );
      }
    }

    // NEVER falsely claim refunded/cancelled if the provider did not confirm it
    const isUnsupported = lastHttpStatus === 404 || lastHttpStatus === 405 || lastHttpStatus === 501;
    order.refundStatus = isUnsupported ? 'unsupported' : 'refund_failed';
    order.refundMessage = isUnsupported
      ? 'Automatic reversal is not enabled on this payment rail. Your payment has been flagged for priority refund handling by QismatDraw support.'
      : `Automatic reversal could not be confirmed by the payment provider (${lastErrorDetail || `HTTP ${lastHttpStatus}`}). Flagged for priority support refund.`;
    order.updatedAt = new Date().toISOString();
    return {
      refundStatus: order.refundStatus,
      refundReference: '',
      refundMessage: order.refundMessage,
      providerConfirmed: false,
    };
  };

  const invalidateCompetingAttemptsForSoldOutPrizes = async (
    soldOutPrizeIds: string[],
    winningOrderId: string,
    cfg: ReturnType<typeof getSafepaySandboxEnv>
  ): Promise<number> => {
    const prizeSet = new Set(soldOutPrizeIds.filter(Boolean));
    if (prizeSet.size === 0) return 0;
    const nowIso = new Date().toISOString();
    const affectedOrderIds = new Set<string>();
    for (const hold of safepayState.inventoryHolds) {
      if (
        hold.status === 'active' &&
        prizeSet.has(hold.prizeId) &&
        hold.orderId !== winningOrderId
      ) {
        hold.status = 'invalidated';
        hold.updatedAt = nowIso;
        affectedOrderIds.add(hold.orderId);
      }
    }
    let invalidatedCount = 0;
    for (const order of safepayState.orders) {
      if (order.orderId === winningOrderId) continue;
      if (order.purpose === 'wallet_topup' || order.isTestPayment) continue;
      const matchesPrize = prizeSet.has(order.prizeId) || affectedOrderIds.has(order.orderId);
      if (!matchesPrize) continue;
      if (order.status === 'pending' || order.status === 'processing') {
        order.status = 'cancelled';
        order.safepayState = 'INVALIDATED_SOLD_OUT';
        order.failureReason =
          'The last available ticket was just purchased by another customer. This checkout attempt has been cancelled.';
        order.updatedAt = nowIso;
        invalidatedCount++;
        void attemptProviderCancelOrRefund({
          order,
          cfg,
          reason: 'Ticket inventory sold out before payment settled',
        }).catch(() => undefined);
      }
    }
    if (affectedOrderIds.size > 0 || invalidatedCount > 0) {
      saveSafepayStore(safepayStoreFile, safepayState);
    }
    return invalidatedCount;
  };

  let uploadsRoot = path.resolve(__dirname, 'uploads');
  let winnerMediaDir = path.join(uploadsRoot, 'winner-media');
  let drawMusicDir = path.join(uploadsRoot, 'draw-music');
  try {
    fs.mkdirSync(winnerMediaDir, { recursive: true });
    fs.mkdirSync(drawMusicDir, { recursive: true });
  } catch {
    uploadsRoot = path.join(os.tmpdir(), 'qismatdraw-uploads');
    winnerMediaDir = path.join(uploadsRoot, 'winner-media');
    drawMusicDir = path.join(uploadsRoot, 'draw-music');
    fs.mkdirSync(winnerMediaDir, { recursive: true });
    fs.mkdirSync(drawMusicDir, { recursive: true });
  }

  interface DrawMusicConfig {
    suspenseTrackUrl: string;
    suspenseTrackName: string;
    winnerTrackUrl: string;
    winnerTrackName: string;
    updatedAt: string;
    updatedBy: string;
  }

  const drawMusicConfigFile = path.join(path.dirname(safepayStoreFile), 'draw-music.json');
  const defaultDrawMusicConfig = (): DrawMusicConfig => ({
    suspenseTrackUrl: '',
    suspenseTrackName: '',
    winnerTrackUrl: '',
    winnerTrackName: '',
    updatedAt: '',
    updatedBy: '',
  });

  const loadDrawMusicConfig = (): DrawMusicConfig => {
    try {
      if (fs.existsSync(drawMusicConfigFile)) {
        const raw = fs.readFileSync(drawMusicConfigFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DrawMusicConfig>;
        const cfg: DrawMusicConfig = {
          suspenseTrackUrl: typeof parsed.suspenseTrackUrl === 'string' ? parsed.suspenseTrackUrl : '',
          suspenseTrackName: typeof parsed.suspenseTrackName === 'string' ? parsed.suspenseTrackName : '',
          winnerTrackUrl: typeof parsed.winnerTrackUrl === 'string' ? parsed.winnerTrackUrl : '',
          winnerTrackName: typeof parsed.winnerTrackName === 'string' ? parsed.winnerTrackName : '',
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
          updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : '',
        };
        // Verify local uploaded audio files still exist on disk
        if (cfg.suspenseTrackUrl.startsWith('/uploads/draw-music/')) {
          const fname = path.basename(cfg.suspenseTrackUrl);
          if (!fs.existsSync(path.join(drawMusicDir, fname))) {
            cfg.suspenseTrackUrl = '';
            cfg.suspenseTrackName = '';
          }
        }
        if (cfg.winnerTrackUrl.startsWith('/uploads/draw-music/')) {
          const fname = path.basename(cfg.winnerTrackUrl);
          if (!fs.existsSync(path.join(drawMusicDir, fname))) {
            cfg.winnerTrackUrl = '';
            cfg.winnerTrackName = '';
          }
        }
        return cfg;
      }
    } catch {
      // Fall back to defaults
    }
    return defaultDrawMusicConfig();
  };

  let drawMusicConfig: DrawMusicConfig = loadDrawMusicConfig();

  const persistDrawMusicConfig = (next: DrawMusicConfig) => {
    drawMusicConfig = next;
    try {
      fs.writeFileSync(drawMusicConfigFile, JSON.stringify(next, null, 2), 'utf8');
    } catch (err) {
      console.error('Unable to persist draw music config:', err);
    }
  };

  const removeOldLocalMusicFile = (oldUrl: string) => {
    if (!oldUrl.startsWith('/uploads/draw-music/')) return;
    const fname = path.basename(oldUrl);
    if (!fname || fname.includes('..')) return;
    const target = path.join(drawMusicDir, fname);
    try {
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch {
      // Ignore cleanup errors
    }
  };

  interface PublicShareConfig {
    publicAppUrl: string;
    updatedAt: string;
    updatedBy: string;
  }

  const shareConfigFile = path.join(path.dirname(safepayStoreFile), 'share-config.json');
  const appearanceConfigFile = path.join(path.dirname(safepayStoreFile), 'appearance-config.json');
  const normalizeShareOrigin = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(withProto);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
      const host = parsed.hostname.toLowerCase();
      if (host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) return '';
      return parsed.origin;
    } catch {
      return '';
    }
  };

  interface PublicPrizeSummary {
    id: string;
    code: string;
    title: string;
    description: string;
    category: string;
    imageUrl: string;
    prizeValuePkr: number;
    ticketPricePkr: number;
    totalTickets: number;
    maxTicketsPerUser: number;
    soldTickets: number;
    pendingTickets: number;
    collectedAmountPkr: number;
    nextSequenceNumber: number;
    status: string;
    drawStatus: string;
    drawScheduledAt: string;
    isDisabled: boolean;
    createdBy: string;
  }

  interface PublicDrawSummary {
    id: string;
    prizeId: string;
    prizeCode: string;
    prizeTitle: string;
    prizeCategory: string;
    prizeImageUrl: string;
    prizeValuePkr: number;
    winningTicketNumber: string;
    winnerDisplayName: string;
    totalEligibleTickets: number;
    executedAt: string;
  }

  const firebaseClientConfig = (() => {
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
          projectId?: string;
          firestoreDatabaseId?: string;
          apiKey?: string;
        };
        return {
          projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
          databaseId:
            typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()
              ? parsed.firestoreDatabaseId.trim()
              : '(default)',
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '',
        };
      }
    } catch {
      // Ignore missing or unreadable config
    }
    return { projectId: '', databaseId: '(default)', apiKey: '' };
  })();

  const parseFirestoreValue = (val: unknown): unknown => {
    if (!val || typeof val !== 'object') return undefined;
    const v = val as Record<string, unknown>;
    if ('stringValue' in v) return String(v.stringValue ?? '');
    if ('integerValue' in v) return Number(v.integerValue ?? 0);
    if ('doubleValue' in v) return Number(v.doubleValue ?? 0);
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return String(v.timestampValue ?? '');
    if ('arrayValue' in v && v.arrayValue && typeof v.arrayValue === 'object') {
      const vals = (v.arrayValue as { values?: unknown[] }).values;
      return Array.isArray(vals) ? vals.map(parseFirestoreValue) : [];
    }
    if ('mapValue' in v && v.mapValue && typeof v.mapValue === 'object') {
      const fields = (v.mapValue as { fields?: Record<string, unknown> }).fields || {};
      const out: Record<string, unknown> = {};
      for (const [k, fv] of Object.entries(fields)) {
        out[k] = parseFirestoreValue(fv);
      }
      return out;
    }
    return undefined;
  };

  const parseFirestorePrizeDoc = (
    docObj: { name?: string; fields?: Record<string, unknown> } | null | undefined
  ): PublicPrizeSummary | null => {
    if (!docObj || !docObj.fields) return null;
    const f = docObj.fields;
    const str = (key: string) => {
      const parsed = parseFirestoreValue(f[key]);
      return typeof parsed === 'string' ? parsed : '';
    };
    const num = (key: string) => {
      const parsed = parseFirestoreValue(f[key]);
      return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
    };
    const bool = (key: string) => Boolean(parseFirestoreValue(f[key]));
    const docIdFromName =
      typeof docObj.name === 'string' ? docObj.name.split('/').pop() || '' : '';
    const id = str('id') || docIdFromName;
    const title = str('title');
    if (!id || !title) return null;
    return {
      id,
      code: str('code'),
      title,
      description: str('description'),
      category: str('category'),
      imageUrl: str('imageUrl'),
      prizeValuePkr: num('prizeValuePkr'),
      ticketPricePkr: num('ticketPricePkr'),
      totalTickets: num('totalTickets'),
      maxTicketsPerUser: num('maxTicketsPerUser') || 1,
      soldTickets: num('soldTickets'),
      pendingTickets: num('pendingTickets'),
      collectedAmountPkr: num('collectedAmountPkr'),
      nextSequenceNumber: num('nextSequenceNumber') || 1,
      status: str('status') || 'active',
      drawStatus: str('drawStatus') || 'pending',
      drawScheduledAt: str('drawScheduledAt'),
      isDisabled: bool('isDisabled'),
      createdBy: str('createdBy'),
    };
  };

  const sanitizePublicPrizeKey = (raw: string | undefined | null): string => {
    if (!raw) return '';
    let decoded = raw.trim();
    if (/%[0-9a-fA-F]{2}/.test(decoded)) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // Keep raw if malformed
      }
    }
    const token = decoded.replace(/&amp;/gi, '&').split(/[\s/?#&=]/)[0] || '';
    const cleaned = token.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
    return /^[a-zA-Z0-9_-]{1,128}$/.test(cleaned) ? cleaned : '';
  };

  const publicPrizeCache = new Map<
    string,
    { prize: PublicPrizeSummary | null; expiresAt: number }
  >();

  const fetchPublicPrizeByIdOrCode = async (
    rawId: string,
    timeoutMs = 2500
  ): Promise<PublicPrizeSummary | null> => {
    const cleanId = sanitizePublicPrizeKey(rawId);
    if (!cleanId || !firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      return null;
    }
    const cached = publicPrizeCache.get(cleanId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.prize;
    }

    const baseRestUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseClientConfig.projectId
    )}/databases/${encodeURIComponent(firebaseClientConfig.databaseId)}/documents`;
    const keyQuery = `key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const directResp = await fetch(
        `${baseRestUrl}/prizes/${encodeURIComponent(cleanId)}?${keyQuery}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        }
      );
      if (directResp.ok) {
        const directJson = (await directResp.json()) as {
          name?: string;
          fields?: Record<string, unknown>;
        };
        const prize = parseFirestorePrizeDoc(directJson);
        if (prize) {
          publicPrizeCache.set(cleanId, { prize, expiresAt: Date.now() + 30_000 });
          return prize;
        }
      }

      const upperCode = cleanId.toUpperCase();
      if (/^[A-Z0-9]{2,12}$/.test(upperCode)) {
        const queryResp = await fetch(`${baseRestUrl}:runQuery?${keyQuery}`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'prizes' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'code' },
                  op: 'EQUAL',
                  value: { stringValue: upperCode },
                },
              },
              limit: 1,
            },
          }),
          signal: controller.signal,
        });
        if (queryResp.ok) {
          const rows = (await queryResp.json()) as Array<{
            document?: { name?: string; fields?: Record<string, unknown> };
          }>;
          const firstDoc = Array.isArray(rows) ? rows.find((r) => r.document)?.document : null;
          const prize = parseFirestorePrizeDoc(firstDoc);
          if (prize) {
            publicPrizeCache.set(cleanId, { prize, expiresAt: Date.now() + 30_000 });
            return prize;
          }
        }
      }

      if (directResp.status === 404) {
        publicPrizeCache.set(cleanId, { prize: null, expiresAt: Date.now() + 10_000 });
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const parseFirestoreDrawDoc = (
    docObj: { name?: string; fields?: Record<string, unknown> } | null | undefined
  ): PublicDrawSummary | null => {
    if (!docObj || !docObj.fields) return null;
    const f = docObj.fields;
    const str = (key: string) => {
      const parsed = parseFirestoreValue(f[key]);
      return typeof parsed === 'string' ? parsed : '';
    };
    const num = (key: string) => {
      const parsed = parseFirestoreValue(f[key]);
      return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
    };
    const docIdFromName =
      typeof docObj.name === 'string' ? docObj.name.split('/').pop() || '' : '';
    const id = str('id') || docIdFromName;
    const prizeTitle = str('prizeTitle');
    if (!id || !prizeTitle) return null;
    // Strictly public non-PII winner announcement summary (no email, phone, or address)
    return {
      id,
      prizeId: str('prizeId'),
      prizeCode: str('prizeCode'),
      prizeTitle,
      prizeCategory: str('prizeCategory'),
      prizeImageUrl: str('prizeImageUrl'),
      prizeValuePkr: num('prizeValuePkr'),
      winningTicketNumber: str('winningTicketNumber'),
      winnerDisplayName: str('winnerDisplayName') || 'Verified Winner',
      totalEligibleTickets: num('totalEligibleTickets'),
      executedAt: str('executedAt'),
    };
  };

  const publicDrawCache = new Map<
    string,
    { draw: PublicDrawSummary | null; expiresAt: number }
  >();

  const fetchPublicDrawById = async (
    rawId: string,
    timeoutMs = 2500
  ): Promise<PublicDrawSummary | null> => {
    const cleanId = sanitizePublicPrizeKey(rawId);
    if (!cleanId || !firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      return null;
    }
    const cached = publicDrawCache.get(cleanId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.draw;
    }

    const baseRestUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseClientConfig.projectId
    )}/databases/${encodeURIComponent(firebaseClientConfig.databaseId)}/documents`;
    const keyQuery = `key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const directResp = await fetch(
        `${baseRestUrl}/draws/${encodeURIComponent(cleanId)}?${keyQuery}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        }
      );
      if (directResp.ok) {
        const directJson = (await directResp.json()) as {
          name?: string;
          fields?: Record<string, unknown>;
        };
        const draw = parseFirestoreDrawDoc(directJson);
        if (draw) {
          // Hydrate prize image if draw doc omitted it
          if (!draw.prizeImageUrl && draw.prizeId) {
            const linkedPrize = await fetchPublicPrizeByIdOrCode(draw.prizeId, 1500);
            if (linkedPrize?.imageUrl) {
              draw.prizeImageUrl = linkedPrize.imageUrl;
            }
          }
          publicDrawCache.set(cleanId, { draw, expiresAt: Date.now() + 30_000 });
          return draw;
        }
      }
      if (directResp.status === 404) {
        publicDrawCache.set(cleanId, { draw: null, expiresAt: Date.now() + 10_000 });
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const extractSharedPrizeIdFromRequest = (req: Request): string => {
    const qPrize =
      typeof req.query.prize === 'string'
        ? req.query.prize
        : typeof req.query.campaign === 'string'
          ? req.query.campaign
          : '';
    if (qPrize) return sanitizePublicPrizeKey(qPrize);
    const pathMatch = req.path.match(/^\/(?:p|prize|campaign|share)\/([^/?#]+)\/?$/i);
    if (pathMatch?.[1]) return sanitizePublicPrizeKey(pathMatch[1]);
    if (typeof req.query.return_url === 'string' && req.query.return_url.trim()) {
      try {
        const parsedReturn = new URL(req.query.return_url.trim());
        const nestedPrize =
          parsedReturn.searchParams.get('prize') ||
          parsedReturn.searchParams.get('campaign') ||
          '';
        if (nestedPrize) return sanitizePublicPrizeKey(nestedPrize);
        const nestedPathMatch = parsedReturn.pathname.match(
          /^\/(?:p|prize|campaign|share)\/([^/?#]+)\/?$/i
        );
        if (nestedPathMatch?.[1]) return sanitizePublicPrizeKey(nestedPathMatch[1]);
      } catch {
        // Ignore malformed return_url
      }
    }
    return '';
  };

  const extractSharedDrawIdFromRequest = (req: Request): string => {
    const qDraw =
      typeof req.query.draw === 'string'
        ? req.query.draw
        : typeof req.query.winner === 'string'
          ? req.query.winner
          : '';
    if (qDraw) return sanitizePublicPrizeKey(qDraw);
    const pathMatch = req.path.match(/^\/(?:w|winner|draw)\/([^/?#]+)\/?$/i);
    if (pathMatch?.[1]) return sanitizePublicPrizeKey(pathMatch[1]);
    if (typeof req.query.return_url === 'string' && req.query.return_url.trim()) {
      try {
        const parsedReturn = new URL(req.query.return_url.trim());
        const nestedDraw =
          parsedReturn.searchParams.get('draw') ||
          parsedReturn.searchParams.get('winner') ||
          '';
        if (nestedDraw) return sanitizePublicPrizeKey(nestedDraw);
        const nestedPathMatch = parsedReturn.pathname.match(
          /^\/(?:w|winner|draw)\/([^/?#]+)\/?$/i
        );
        if (nestedPathMatch?.[1]) return sanitizePublicPrizeKey(nestedPathMatch[1]);
      } catch {
        // Ignore malformed return_url
      }
    }
    return '';
  };

  const isSocialCrawlerUserAgent = (uaRaw: string): boolean => {
    if (!uaRaw) return false;
    // Never classify real interactive mobile/desktop WebViews or Chrome browsers as headless preview bots
    const looksLikeInteractiveBrowser =
      /\b(?:Chrome|CriOS|Firefox|FxiOS|EdgA|Edg|Safari)\/\d+/i.test(uaRaw) &&
      !/(?:facebookexternalhit|facebot|telegrambot|twitterbot|linkedinbot|slackbot|discordbot|pinterestbot|applebot|googlebot|bingpreview|meta-externalagent|embedly|rogerbot|viber|snapchat|whatsapp|googlemessages)/i.test(
        uaRaw
      );
    if (looksLikeInteractiveBrowser) {
      return false;
    }
    return /(?:^whatsapp\/|\bwhatsapp\/\d|facebookexternalhit|facebot|telegrambot|twitterbot|linkedinbot|slackbot|discordbot|pinterestbot|applebot|googlebot|google-read-aloud|googlemessages|bingpreview|vkshare|skypeuripreview|meta-externalagent|embedly|quora link preview|outbrain|rogerbot|viber|snapchat|signal|line\/|kakaotalk|imo|duckduckbot|yandex)/i.test(
      uaRaw
    );
  };

  let publicPrizesListCache: { prizes: PublicPrizeSummary[]; expiresAt: number } | null = null;
  const fetchPublicPrizesList = async (timeoutMs = 3000): Promise<PublicPrizeSummary[]> => {
    if (publicPrizesListCache && publicPrizesListCache.expiresAt > Date.now()) {
      return publicPrizesListCache.prizes;
    }
    if (!firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      return [];
    }
    const baseRestUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseClientConfig.projectId
    )}/databases/${encodeURIComponent(firebaseClientConfig.databaseId)}/documents`;
    const keyQuery = `key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`${baseRestUrl}:runQuery?${keyQuery}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'prizes' }],
            limit: 24,
          },
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return [];
      const rows = (await resp.json()) as Array<{
        document?: { name?: string; fields?: Record<string, unknown> };
      }>;
      const list: PublicPrizeSummary[] = [];
      for (const row of Array.isArray(rows) ? rows : []) {
        const parsed = parseFirestorePrizeDoc(row.document);
        if (!parsed) continue;
        // Replace large inline base64 images with our lightweight binary JPEG endpoint for fast Android mobile loading
        list.push({
          ...parsed,
          imageUrl:
            parsed.imageUrl.startsWith('data:image/') && parsed.imageUrl.length > 40000
              ? `/api/public/prize/${encodeURIComponent(parsed.id)}/og-image.jpg`
              : parsed.imageUrl,
        });
      }
      publicPrizesListCache = { prizes: list, expiresAt: Date.now() + 3_000 };
      return list;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const escapeHtmlAttr = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const safeJsonForInlineScript = (value: unknown): string =>
    JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');

  const resolvePublicOriginFromRequest = (req: Request): string => {
    const envAppOrigin = normalizeShareOrigin(process.env.APP_URL || '');
    const hostHeader = String(req.headers['x-forwarded-host'] || req.get('host') || '')
      .split(',')[0]
      .trim();
    if (!hostHeader) {
      return publicShareConfig.publicAppUrl || envAppOrigin || '';
    }
    const hostLower = hostHeader.toLowerCase();
    const isLocalHost =
      hostLower.startsWith('localhost') ||
      hostLower.startsWith('127.0.0.1') ||
      hostLower.startsWith('0.0.0.0');
    const isPreviewHost =
      hostLower.startsWith('ais-dev-') || hostLower.startsWith('ais-pre-');
    if (publicShareConfig.publicAppUrl && (isLocalHost || isPreviewHost)) {
      return publicShareConfig.publicAppUrl;
    }
    if (isLocalHost && envAppOrigin) {
      return envAppOrigin;
    }
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim()
      .toLowerCase();
    // Behind Cloud Run + nginx, internal $scheme is http even when public traffic is HTTPS;
    // always emit https:// for non-localhost hosts so WhatsApp/Facebook/Telegram load OG previews.
    const proto = isLocalHost ? (rawProto === 'https' ? 'https' : 'http') : 'https';
    return `${proto}://${hostHeader}`;
  };

  const extractImageMetaFromDataUrl = (
    dataUrl: string
  ): { mime: string; width: number | null; height: number | null } | null => {
    try {
      const m = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
      if (!m) return null;
      const mime = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
      const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
      if (buf.length < 24) return { mime, width: null, height: null };

      // PNG IHDR dimensions
      if (
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      ) {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        if (width > 0 && height > 0 && width <= 10000 && height <= 10000) {
          return { mime: 'image/png', width, height };
        }
      }

      // JPEG SOF0/SOF1/SOF2/SOF3 dimensions
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        let offset = 2;
        while (offset + 9 < buf.length) {
          if (buf[offset] !== 0xff) {
            offset += 1;
            continue;
          }
          while (offset < buf.length && buf[offset] === 0xff) {
            offset += 1;
          }
          if (offset >= buf.length) break;
          const marker = buf[offset];
          offset += 1;
          if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            continue;
          }
          if (offset + 2 > buf.length) break;
          const segLen = buf.readUInt16BE(offset);
          if (segLen < 2 || offset + segLen > buf.length) break;
          if (
            (marker >= 0xc0 && marker <= 0xc3) ||
            (marker >= 0xc5 && marker <= 0xc7) ||
            (marker >= 0xc9 && marker <= 0xcb) ||
            (marker >= 0xcd && marker <= 0xcf)
          ) {
            if (offset + 7 < buf.length) {
              const height = buf.readUInt16BE(offset + 3);
              const width = buf.readUInt16BE(offset + 5);
              if (width > 0 && height > 0 && width <= 10000 && height <= 10000) {
                return { mime: 'image/jpeg', width, height };
              }
            }
            break;
          }
          offset += segLen;
        }
      }

      return { mime, width: null, height: null };
    } catch {
      return null;
    }
  };

  const injectSharedPrizeIntoHtml = (
    rawHtml: string,
    origin: string,
    originalUrl: string,
    prize: PublicPrizeSummary | null,
    draw: PublicDrawSummary | null = null
  ): string => {
    let html = rawHtml;
    const safeOrigin = origin ? escapeHtmlAttr(origin) : '';
    const defaultImage = safeOrigin ? `${safeOrigin}/og-preview.jpg` : '/og-preview.jpg';
    const cleanOriginalUrl = originalUrl && originalUrl.startsWith('/') ? originalUrl : '/';
    const absUrl = safeOrigin ? `${safeOrigin}${escapeHtmlAttr(cleanOriginalUrl)}` : '';

    const applyOgMeta = (opts: {
      ogTitle: string;
      ogDesc: string;
      ogImage: string;
      ogImageMime: string;
      ogImageWidth: number | null;
      ogImageHeight: number | null;
      ogImageAlt: string;
      bootstrapScript?: string;
    }) => {
      const {
        ogTitle,
        ogDesc,
        ogImage,
        ogImageMime,
        ogImageWidth,
        ogImageHeight,
        ogImageAlt,
        bootstrapScript,
      } = opts;
      const ogImageUrlTag =
        ogImage.startsWith('http://') || ogImage.startsWith('https://')
          ? `\n    <meta property="og:image:url" content="${ogImage}" />`
          : '';
      const secureImageTag = ogImage.startsWith('https://')
        ? `\n    <meta property="og:image:secure_url" content="${ogImage}" />`
        : '';
      const itempropImageTag = `\n    <meta itemprop="image" content="${ogImage}" />`;
      const canonicalAndUrlTags = absUrl
        ? `\n    <link rel="canonical" href="${absUrl}" />\n    <meta property="og:url" content="${absUrl}" />`
        : '';

      html = html.replace(/<title>[^<]*<\/title>/i, `<title>${ogTitle}</title>`);
      html = html.replace(
        /<meta name="description" content="[^"]*"\s*\/?>/i,
        `<meta name="description" content="${ogDesc}" />`
      );
      if (canonicalAndUrlTags) {
        html = html.replace(
          /<meta property="og:type" content="[^"]*"\s*\/?>/i,
          `<meta property="og:type" content="website" />${canonicalAndUrlTags}`
        );
      }
      html = html.replace(
        /<meta property="og:title" content="[^"]*"\s*\/?>/i,
        `<meta property="og:title" content="${ogTitle}" />`
      );
      html = html.replace(
        /<meta property="og:description" content="[^"]*"\s*\/?>/i,
        `<meta property="og:description" content="${ogDesc}" />`
      );
      html = html.replace(
        /<meta property="og:image" content="[^"]*"\s*\/?>/i,
        `<meta property="og:image" content="${ogImage}" />${ogImageUrlTag}${secureImageTag}${itempropImageTag}`
      );
      html = html.replace(
        /<meta property="og:image:type" content="[^"]*"\s*\/?>/i,
        `<meta property="og:image:type" content="${ogImageMime}" />`
      );
      if (ogImageWidth && ogImageHeight) {
        html = html
          .replace(
            /<meta property="og:image:width" content="[^"]*"\s*\/?>/i,
            `<meta property="og:image:width" content="${ogImageWidth}" />`
          )
          .replace(
            /<meta property="og:image:height" content="[^"]*"\s*\/?>/i,
            `<meta property="og:image:height" content="${ogImageHeight}" />`
          );
      } else {
        html = html
          .replace(/\s*<meta property="og:image:width" content="[^"]*"\s*\/?>/gi, '')
          .replace(/\s*<meta property="og:image:height" content="[^"]*"\s*\/?>/gi, '');
      }
      html = html.replace(
        /<meta property="og:image:alt" content="[^"]*"\s*\/?>/i,
        `<meta property="og:image:alt" content="${ogImageAlt}" />`
      );
      html = html.replace(
        /<link rel="image_src" href="[^"]*"\s*\/?>/i,
        `<link rel="image_src" href="${ogImage}" />`
      );
      html = html.replace(
        /<meta name="twitter:title" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:title" content="${ogTitle}" />`
      );
      html = html.replace(
        /<meta name="twitter:description" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:description" content="${ogDesc}" />`
      );
      html = html.replace(
        /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image" content="${ogImage}" />`
      );
      html = html.replace(
        /<meta name="twitter:image:alt" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image:alt" content="${ogImageAlt}" />`
      );
      if (bootstrapScript) {
        html = html.replace('</head>', `    ${bootstrapScript}\n  </head>`);
      }
      return html;
    };

    const resolveOgImageFields = (
      rawImgUrl: string,
      endpointPath: string
    ): {
      ogImage: string;
      ogImageMime: string;
      ogImageWidth: number | null;
      ogImageHeight: number | null;
    } => {
      let ogImage = defaultImage;
      let ogImageMime = 'image/jpeg';
      let ogImageWidth: number | null = 1200;
      let ogImageHeight: number | null = 630;
      if (rawImgUrl) {
        if (/^https?:\/\//i.test(rawImgUrl)) {
          ogImage = escapeHtmlAttr(rawImgUrl);
          ogImageMime = rawImgUrl.toLowerCase().includes('.png') ? 'image/png' : 'image/jpeg';
          ogImageWidth = null;
          ogImageHeight = null;
        } else if (rawImgUrl.startsWith('data:image/')) {
          ogImage = safeOrigin ? `${safeOrigin}${endpointPath}` : endpointPath;
          const parsedMeta = extractImageMetaFromDataUrl(rawImgUrl);
          ogImageMime = parsedMeta?.mime || 'image/jpeg';
          ogImageWidth = parsedMeta?.width ?? null;
          ogImageHeight = parsedMeta?.height ?? null;
        } else if (rawImgUrl.startsWith('/')) {
          ogImage = safeOrigin
            ? `${safeOrigin}${escapeHtmlAttr(rawImgUrl)}`
            : escapeHtmlAttr(rawImgUrl);
          ogImageMime = rawImgUrl.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
          ogImageWidth = null;
          ogImageHeight = null;
        }
      }
      return { ogImage, ogImageMime, ogImageWidth, ogImageHeight };
    };

    if (prize) {
      const remaining = Math.max(0, prize.totalTickets - prize.soldTickets);
      const formattedValue = `PKR ${Math.round(prize.prizeValuePkr).toLocaleString('en-PK')}`;
      const formattedTicket = `PKR ${Math.round(prize.ticketPricePkr).toLocaleString('en-PK')}`;
      const ogTitle = escapeHtmlAttr(`${prize.title} — QismatDraw`);
      const ogDesc = escapeHtmlAttr(
        remaining > 0
          ? `Win ${prize.title} (worth ${formattedValue}) on QismatDraw! Entries from ${formattedTicket} (${remaining} tickets left).`
          : `Watch the Live Lucky Draw for ${prize.title} (worth ${formattedValue}) on QismatDraw!`
      );
      const ogImagePath = `/api/public/prize/${encodeURIComponent(prize.id)}/og-image.jpg`;
      const imgFields = resolveOgImageFields(prize.imageUrl, ogImagePath);
      const ogImageAlt = escapeHtmlAttr(`${prize.title} — QismatDraw Prize`);
      const bootstrapPrize: PublicPrizeSummary = {
        ...prize,
        imageUrl:
          prize.imageUrl.startsWith('data:image/') && prize.imageUrl.length > 40000
            ? ogImagePath
            : prize.imageUrl,
      };
      const bootstrapScript = `<script>window.__QISMAT_SHARED_PRIZE__=${safeJsonForInlineScript(
        bootstrapPrize
      )};</script>`;
      return applyOgMeta({
        ogTitle,
        ogDesc,
        ...imgFields,
        ogImageAlt,
        bootstrapScript,
      });
    }

    if (draw) {
      const formattedValue = `PKR ${Math.round(draw.prizeValuePkr).toLocaleString('en-PK')}`;
      const ogTitle = escapeHtmlAttr(
        `${draw.winnerDisplayName} Won ${draw.prizeTitle} — QismatDraw Winner`
      );
      const ogDesc = escapeHtmlAttr(
        `Verified Lucky Draw Winner! ${draw.winnerDisplayName} won ${draw.prizeTitle} (worth ${formattedValue}) with Ticket ${draw.winningTicketNumber} on QismatDraw.`
      );
      const ogImagePath = `/api/public/draw/${encodeURIComponent(draw.id)}/og-image.jpg`;
      const imgFields = resolveOgImageFields(draw.prizeImageUrl, ogImagePath);
      const ogImageAlt = escapeHtmlAttr(
        `${draw.winnerDisplayName} — Winner of ${draw.prizeTitle} on QismatDraw`
      );
      const bootstrapDraw: PublicDrawSummary = {
        ...draw,
        prizeImageUrl:
          draw.prizeImageUrl.startsWith('data:image/') && draw.prizeImageUrl.length > 40000
            ? ogImagePath
            : draw.prizeImageUrl,
      };
      const bootstrapScript = `<script>window.__QISMAT_SHARED_DRAW__=${safeJsonForInlineScript(
        bootstrapDraw
      )};</script>`;
      return applyOgMeta({
        ogTitle,
        ogDesc,
        ...imgFields,
        ogImageAlt,
        bootstrapScript,
      });
    }

    if (safeOrigin) {
      const defaultImageUrlTag =
        defaultImage.startsWith('http://') || defaultImage.startsWith('https://')
          ? `\n    <meta property="og:image:url" content="${defaultImage}" />`
          : '';
      const secureDefaultTag = defaultImage.startsWith('https://')
        ? `\n    <meta property="og:image:secure_url" content="${defaultImage}" />`
        : '';
      const itempropDefaultTag = `\n    <meta itemprop="image" content="${defaultImage}" />`;
      const canonicalAndUrlTags = absUrl
        ? `\n    <link rel="canonical" href="${absUrl}" />\n    <meta property="og:url" content="${absUrl}" />`
        : '';
      if (canonicalAndUrlTags) {
        html = html.replace(
          /<meta property="og:type" content="[^"]*"\s*\/?>/i,
          `<meta property="og:type" content="website" />${canonicalAndUrlTags}`
        );
      }
      html = html.replace(
        /<meta property="og:image" content="[^"]*"\s*\/?>/i,
        `<meta property="og:image" content="${defaultImage}" />${defaultImageUrlTag}${secureDefaultTag}${itempropDefaultTag}`
      );
      html = html.replace(
        /<link rel="image_src" href="[^"]*"\s*\/?>/i,
        `<link rel="image_src" href="${defaultImage}" />`
      );
      html = html.replace(
        /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
        `<meta name="twitter:image" content="${defaultImage}" />`
      );
    }
    return html;
  };

  const loadShareConfig = (): PublicShareConfig => {
    try {
      if (fs.existsSync(shareConfigFile)) {
        const parsed = JSON.parse(fs.readFileSync(shareConfigFile, 'utf8')) as Partial<PublicShareConfig>;
        return {
          publicAppUrl:
            typeof parsed.publicAppUrl === 'string'
              ? normalizeShareOrigin(parsed.publicAppUrl)
              : '',
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
          updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : '',
        };
      }
    } catch {
      // Ignore corrupt config file
    }
    return { publicAppUrl: '', updatedAt: '', updatedBy: '' };
  };

  let publicShareConfig: PublicShareConfig = loadShareConfig();

  const persistShareConfig = (next: PublicShareConfig) => {
    publicShareConfig = next;
    try {
      fs.writeFileSync(shareConfigFile, JSON.stringify(next, null, 2), 'utf8');
    } catch (err) {
      console.error('Unable to persist public share config:', err);
    }
  };

  let lastFirestoreShareHydrateAt = 0;
  const hydrateShareConfigFromFirestore = async (force = false): Promise<PublicShareConfig> => {
    if (
      !force &&
      (publicShareConfig.publicAppUrl || Date.now() - lastFirestoreShareHydrateAt < 60_000)
    ) {
      return publicShareConfig;
    }
    if (!firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      return publicShareConfig;
    }
    lastFirestoreShareHydrateAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseClientConfig.projectId
      )}/databases/${encodeURIComponent(
        firebaseClientConfig.databaseId
      )}/documents/settings/paymentConfig?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) return publicShareConfig;
      const docJson = (await resp.json()) as { fields?: Record<string, unknown> };
      const rawOrigin = parseFirestoreValue(docJson?.fields?.publicShareOrigin);
      const normalized =
        typeof rawOrigin === 'string' ? normalizeShareOrigin(rawOrigin) : '';
      if (normalized && normalized !== publicShareConfig.publicAppUrl) {
        persistShareConfig({
          publicAppUrl: normalized,
          updatedAt: new Date().toISOString(),
          updatedBy: 'firestore-sync',
        });
      }
    } catch {
      // Non-blocking hydration failure
    } finally {
      clearTimeout(timer);
    }
    return publicShareConfig;
  };

  interface ServerMaintenanceState {
    enabled: boolean;
    title: string;
    message: string;
    estimatedReturn: string;
    checkedAt: number;
  }

  let serverMaintenanceState: ServerMaintenanceState = {
    enabled: false,
    title: 'Scheduled Maintenance',
    message:
      'Qismat Draw is currently paused for scheduled maintenance and system upgrades. All your purchased tickets, draw entries, and wallet balances remain completely safe. Please check back shortly.',
    estimatedReturn: '',
    checkedAt: 0,
  };

  const getServerMaintenanceState = async (force = false): Promise<ServerMaintenanceState> => {
    const now = Date.now();
    if (!force && serverMaintenanceState.checkedAt > 0 && now - serverMaintenanceState.checkedAt < 5_000) {
      return serverMaintenanceState;
    }
    if (!firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      serverMaintenanceState = { ...serverMaintenanceState, checkedAt: now };
      return serverMaintenanceState;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseClientConfig.projectId
      )}/databases/${encodeURIComponent(
        firebaseClientConfig.databaseId
      )}/documents/settings/maintenance?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (resp.status === 404) {
        serverMaintenanceState = {
          ...serverMaintenanceState,
          enabled: false,
          checkedAt: Date.now(),
        };
        return serverMaintenanceState;
      }
      if (!resp.ok) {
        return serverMaintenanceState;
      }
      const docJson = (await resp.json()) as { fields?: Record<string, unknown> };
      const rawEnabled = parseFirestoreValue(docJson?.fields?.enabled);
      const rawTitle = parseFirestoreValue(docJson?.fields?.title);
      const rawMessage = parseFirestoreValue(docJson?.fields?.message);
      const rawEst = parseFirestoreValue(docJson?.fields?.estimatedReturn);
      serverMaintenanceState = {
        enabled: rawEnabled === true,
        title:
          typeof rawTitle === 'string' && rawTitle.trim().length >= 2
            ? rawTitle.trim().slice(0, 120)
            : 'Scheduled Maintenance',
        message:
          typeof rawMessage === 'string' && rawMessage.trim().length >= 4
            ? rawMessage.trim().slice(0, 500)
            : serverMaintenanceState.message,
        estimatedReturn: typeof rawEst === 'string' ? rawEst.trim().slice(0, 100) : '',
        checkedAt: Date.now(),
      };
    } catch {
      // Keep last known state on transient network failure
    } finally {
      clearTimeout(timer);
    }
    return serverMaintenanceState;
  };

  app.get('/api/system/maintenance', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const state = await getServerMaintenanceState();
    res.json({
      enabled: state.enabled,
      title: state.title,
      message: state.message,
      estimatedReturn: state.estimatedReturn,
    });
  });

  app.post('/api/system/maintenance/sync', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const authResult = await verifyBootstrappedAdminRequest(req);
      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.enabled !== 'boolean') {
        res.status(400).json({ error: 'Invalid maintenance enabled flag.' });
        return;
      }
      const cleanTitle =
        typeof body.title === 'string' && body.title.trim().length >= 2
          ? body.title.trim().slice(0, 120)
          : 'Scheduled Maintenance';
      const cleanMessage =
        typeof body.message === 'string' && body.message.trim().length >= 4
          ? body.message.trim().slice(0, 500)
          : serverMaintenanceState.message;
      const cleanEstimatedReturn =
        typeof body.estimatedReturn === 'string' ? body.estimatedReturn.trim().slice(0, 100) : '';

      serverMaintenanceState = {
        enabled: body.enabled,
        title: cleanTitle,
        message: cleanMessage,
        estimatedReturn: cleanEstimatedReturn,
        checkedAt: Date.now(),
      };
      res.json({
        ok: true,
        enabled: serverMaintenanceState.enabled,
        title: serverMaintenanceState.title,
        message: serverMaintenanceState.message,
        estimatedReturn: serverMaintenanceState.estimatedReturn,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to sync maintenance status.',
      });
    }
  });

  const ALLOWED_AUDIO_MIME_EXT: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/webm': 'webm',
  };

  const ALLOWED_AUDIO_EXT_TO_MIME: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    webm: 'audio/webm',
  };

  const isSafeAudioTrackUrl = (url: string): boolean => {
    if (!url) return true;
    if (url.length > 1000) return false;
    if (url.startsWith('/uploads/draw-music/')) {
      return !url.includes('..');
    }
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  };

  app.use(
    '/uploads',
    express.static(uploadsRoot, {
      maxAge: '7d',
      setHeaders: (res) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Accept-Ranges', 'bytes');
      },
    })
  );

  // Clean CORS & preflight handling for /api/* routes (reflects vetted origins only)
  app.use('/api', (req: Request, res: Response, next) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin && isAllowedCorsOrigin(reqOrigin, req)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Firebase-Auth, X-SFPY-Signature, X-SFPY-Timestamp, X-SFPY-Event-Id, X-SFPY-Event-Type, x-mime-type, x-file-ext, x-file-name, x-music-slot'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Shared authoritative Safepay Sandbox status lookup supporting BOTH v3 (/reporter/api/v1/payments)
  // and v1 (/order/v1/{tracker}) trackers — v1 trackers return HTTP 500 on Reporter API so we query /order/v1 directly.
  const querySafepayTrackerStatus = async (params: {
    tracker: string;
    apiVersion?: 'v1' | 'v3';
    cfg: ReturnType<typeof getSafepaySandboxEnv>;
    expectedAmountPaisa?: number;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    httpStatus: number;
    status: SafepayTxStatus;
    safepayState: string;
    errorMessage: string;
    reportedAmountRaw?: number;
    reportedIntent?: string;
    sourceApi?: 'v1' | 'v3';
  }> => {
    const { tracker, apiVersion, cfg, expectedAmountPaisa = 0, timeoutMs = 8000 } = params;
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
    };

    const fetchEndpoint = async (url: string, sourceApi: 'v1' | 'v3') => {
      const resp = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) {
        return { ok: false as const, httpStatus: resp.status };
      }
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      const extracted = extractReporterStatus(json, expectedAmountPaisa);
      return {
        ok: true as const,
        httpStatus: resp.status,
        status: extracted.status,
        safepayState: extracted.safepayState,
        reportedAmountRaw: extracted.reportedAmountRaw,
        reportedIntent: extracted.reportedIntent,
        sourceApi,
      };
    };

    const v1Url = `${cfg.baseUrl}/order/v1/${encodeURIComponent(tracker)}`;
    const v3Url = `${cfg.baseUrl}/reporter/api/v1/payments/${encodeURIComponent(tracker)}`;

    try {
      if (apiVersion === 'v1') {
        const v1Res = await fetchEndpoint(v1Url, 'v1');
        if (v1Res.ok) {
          return { ...v1Res, errorMessage: '' };
        }
        // Fallback to v3 reporter if v1 returned 404
        if (v1Res.httpStatus === 404) {
          const v3Res = await fetchEndpoint(v3Url, 'v3');
          if (v3Res.ok) {
            return { ...v3Res, errorMessage: '' };
          }
        }
        return {
          ok: false,
          httpStatus: v1Res.httpStatus,
          status: 'pending',
          safepayState: '',
          errorMessage: `Safepay order lookup returned HTTP ${v1Res.httpStatus}`,
        };
      }

      const v3Res = await fetchEndpoint(v3Url, 'v3');
      if (v3Res.ok) {
        return { ...v3Res, errorMessage: '' };
      }
      // Automatic fallback for v1 trackers (which return HTTP 500 or 404 on v3 Reporter API)
      if (v3Res.httpStatus === 500 || v3Res.httpStatus === 404) {
        const v1Res = await fetchEndpoint(v1Url, 'v1');
        if (v1Res.ok) {
          return { ...v1Res, errorMessage: '' };
        }
      }
      return {
        ok: false,
        httpStatus: v3Res.httpStatus,
        status: 'pending',
        safepayState: '',
        errorMessage: `Reporter returned HTTP ${v3Res.httpStatus}`,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 0,
        status: 'pending',
        safepayState: '',
        errorMessage: describeSafepayFetchError(
          err,
          apiVersion === 'v1' ? 'order status verification (/order/v1)' : 'payment status verification (/reporter/api/v1/payments)',
          cfg.secretKey,
          cfg.webhookSecret
        ),
      };
    }
  };

  // Safepay Sandbox Webhook MUST be registered BEFORE express.json() to preserve exact raw bytes for X-SFPY-SIGNATURE
  app.post(
    '/api/payments/safepay/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req: Request, res: Response) => {
      try {
        const cfg = getSafepaySandboxEnv();
        if (!cfg.envValid) {
          res.status(403).json({ error: cfg.envError });
          return;
        }
        if (!cfg.webhookConfigured && !cfg.secretKeyConfigured) {
          res.status(503).json({
            error: 'Neither SAFEPAY_WEBHOOK_SECRET nor SAFEPAY_SECRET_KEY is configured on the server.',
          });
          return;
        }

        const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const rawBody = rawBuffer.toString('utf8');
        if (!rawBody) {
          res.status(400).json({ error: 'Empty webhook payload.' });
          return;
        }

        const signatureHeader = String(req.headers['x-sfpy-signature'] || '');
        const timestampHeader = String(req.headers['x-sfpy-timestamp'] || '');
        const eventIdHeader = String(req.headers['x-sfpy-event-id'] || '').trim();
        const eventTypeHeader = String(req.headers['x-sfpy-event-type'] || '').trim();

        let hmacVerified = false;
        if (cfg.webhookConfigured) {
          if (!signatureHeader || !timestampHeader) {
            res.status(401).json({ error: 'Missing Safepay signature or timestamp headers.' });
            return;
          }

          const tsMs = parseWebhookTimestampMs(timestampHeader);
          if (tsMs === null || Math.abs(Date.now() - tsMs) > 15 * 60 * 1000) {
            res.status(401).json({ error: 'Invalid or expired Safepay webhook timestamp.' });
            return;
          }

          const sigOk = verifySafepayWebhookHmac({
            rawBody,
            timestamp: timestampHeader,
            signatureHeader,
            webhookSecret: cfg.webhookSecret,
          });

          if (!sigOk) {
            res.status(401).json({ error: 'Invalid Safepay webhook signature.' });
            return;
          }
          hmacVerified = true;
        }

        interface SafepayWebhookNotificationNode {
          tracker?: string;
          state?: string;
          reference?: string;
          metadata?: { order_id?: string };
        }
        const payload = JSON.parse(rawBody) as {
          type?: string;
          event?: string;
          webhook_event_type?: string;
          tracker?: string;
          order_id?: string;
          notification?: SafepayWebhookNotificationNode;
          subject?: SafepayWebhookNotificationNode;
          data?: {
            type?: string;
            tracker?: string | { token?: string };
            state?: string;
            metadata?: { order_id?: string };
            notification?: SafepayWebhookNotificationNode;
          };
        };

        if (eventIdHeader && safepayState.processedWebhookEvents.includes(eventIdHeader)) {
          res.json({ received: true, duplicate: true, alreadyProcessed: true, eventId: eventIdHeader });
          return;
        }

        const notification =
          payload.data?.notification || payload.notification || payload.subject;
        const dataTracker =
          typeof payload.data?.tracker === 'string'
            ? payload.data.tracker
            : payload.data?.tracker?.token;
        const tracker = String(
          notification?.tracker || dataTracker || payload.tracker || ''
        ).trim();
        const orderId = String(
          notification?.metadata?.order_id ||
            notification?.reference ||
            payload.data?.metadata?.order_id ||
            payload.order_id ||
            ''
        ).trim();
        const eventType = String(
          eventTypeHeader ||
            payload.webhook_event_type ||
            payload.data?.type ||
            payload.type ||
            payload.event ||
            ''
        ).trim();
        const rawState = String(notification?.state || payload.data?.state || '').trim();

        const nowIso = new Date().toISOString();
        const matched = safepayState.orders.find(
          (o) => (tracker && o.tracker === tracker) || (orderId && o.orderId === orderId)
        );

        // Idempotency guard: if order is already paid, never duplicate or downgrade it
        if (matched && matched.status === 'paid') {
          const paidDedupeKey =
            eventIdHeader ||
            (tracker && (eventType || rawState)
              ? `auto:${tracker}:${(eventType || rawState).toLowerCase()}`
              : '');
          if (paidDedupeKey && !safepayState.processedWebhookEvents.includes(paidDedupeKey)) {
            safepayState.processedWebhookEvents.push(paidDedupeKey);
            saveSafepayStore(safepayStoreFile, safepayState);
          }
          res.json({
            received: true,
            duplicate: true,
            alreadyProcessed: true,
            verified: true,
            tracker: matched.tracker,
            orderId: matched.orderId,
            status: 'paid',
          });
          return;
        }

        // Enforce strict gateway and sandbox/production isolation
        if (matched && (matched.gateway === 'cashmaal' || matched.gateway === 'volzix')) {
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'safepay',
            environment: cfg.environment,
            txRef: matched.orderId,
            tracker: matched.tracker,
            ticketId: matched.ticketId || '',
            eventId: eventIdHeader,
            eventType,
            gatewayReference: tracker,
            status: 'rejected',
            verified: false,
            verificationMethod: hmacVerified ? 'webhook_hmac' : 'reporter_api',
            ticketIssued: false,
            amountPkr: matched.amountPkr,
            currency: matched.currency,
            httpStatus: 409,
            attempts: 1,
            error: `Gateway mismatch: order belongs to ${matched.gateway}.`,
          });
          res.status(409).json({ error: 'Order gateway does not match SafePay webhook.' });
          return;
        }
        if (matched && matched.environment !== cfg.environment) {
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'safepay',
            environment: cfg.environment,
            txRef: matched.orderId,
            tracker: matched.tracker,
            ticketId: matched.ticketId || '',
            eventId: eventIdHeader,
            eventType,
            gatewayReference: tracker,
            status: 'rejected',
            verified: false,
            verificationMethod: hmacVerified ? 'webhook_hmac' : 'reporter_api',
            ticketIssued: false,
            amountPkr: matched.amountPkr,
            currency: matched.currency,
            httpStatus: 409,
            attempts: 1,
            error: `Environment mismatch: order is ${matched.environment}, webhook configured for ${cfg.environment}.`,
          });
          res.status(409).json({ error: 'Order environment does not match SafePay environment.' });
          return;
        }

        // Validate gross amount & currency whenever present in the signed payload
        if (matched) {
          const notifRecord = (notification || {}) as Record<string, unknown>;
          const dataRecord = (payload.data || {}) as Record<string, unknown>;
          const amountCheck = validateGatewayPayloadAmountAndCurrency({
            expectedAmountPkr: matched.amountPkr,
            expectedCurrency: matched.currency,
            incomingAmount: notifRecord.amount ?? dataRecord.amount,
            incomingCurrency: notifRecord.currency ?? dataRecord.currency,
          });
          if (!amountCheck.ok) {
            paymentWebhookLedger.recordLog({
              direction: 'inbound_webhook',
              gateway: 'safepay',
              environment: matched.environment,
              txRef: matched.orderId,
              tracker: matched.tracker,
              ticketId: matched.ticketId || '',
              eventId: eventIdHeader,
              eventType,
              gatewayReference: tracker,
              status: 'rejected',
              verified: false,
              verificationMethod: hmacVerified ? 'webhook_hmac' : 'reporter_api',
              ticketIssued: false,
              amountPkr: matched.amountPkr,
              currency: matched.currency,
              httpStatus: 400,
              attempts: 1,
              error: amountCheck.error,
            });
            res.status(400).json({ error: amountCheck.error });
            return;
          }
        }

        // Determine authoritative status:
        // - If HMAC verified: verify directly against SafePay Reporter API when configured, falling back to signed event.
        // - If SAFEPAY_WEBHOOK_SECRET is not yet set: NEVER trust the unsigned payload;
        //   verify directly against SafePay's official API using SAFEPAY_SECRET_KEY!
        let finalStatus: SafepayTxStatus = 'pending';
        let finalState = rawState || eventType || matched?.safepayState || 'TRACKER_STARTED';
        let verifiedByReporterNow = false;

        if (hmacVerified) {
          finalStatus = mapSafepayStateToOrderStatus(rawState, eventType);
          const effectiveTracker = matched?.tracker || tracker;
          if (
            finalStatus === 'paid' &&
            cfg.secretKeyConfigured &&
            effectiveTracker &&
            /^[A-Za-z0-9_-]{4,128}$/.test(effectiveTracker)
          ) {
            const lookup = await querySafepayTrackerStatus({
              tracker: effectiveTracker,
              apiVersion: matched?.apiVersion,
              cfg,
              expectedAmountPaisa: matched?.amountPaisa,
              timeoutMs: 10000,
            });
            if (lookup.ok) {
              finalStatus = lookup.status;
              finalState = lookup.safepayState;
              verifiedByReporterNow = true;
            }
          }
        } else {
          const effectiveTracker = matched?.tracker || tracker;
          if (!effectiveTracker || !/^[A-Za-z0-9_-]{4,128}$/.test(effectiveTracker)) {
            res.status(400).json({ error: 'Missing valid tracker in Safepay webhook payload.' });
            return;
          }
          const lookup = await querySafepayTrackerStatus({
            tracker: effectiveTracker,
            apiVersion: matched?.apiVersion,
            cfg,
            expectedAmountPaisa: matched?.amountPaisa,
            timeoutMs: 15000,
          });
          if (!lookup.ok) {
            res.status(202).json({
              received: true,
              verified: false,
              verificationMethod: 'reporter_api_deferred',
              tracker: effectiveTracker,
              orderId: matched?.orderId || orderId,
              status: matched?.status || 'pending',
            });
            return;
          }
          finalStatus = lookup.status;
          finalState = lookup.safepayState;
          verifiedByReporterNow = true;
        }

        const dedupeKey =
          eventIdHeader ||
          (tracker && (finalState || eventType)
            ? `auto:${tracker}:${(finalState || eventType).toLowerCase()}`
            : '');

        if (dedupeKey && safepayState.processedWebhookEvents.includes(dedupeKey)) {
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'safepay',
            environment: matched?.environment || cfg.environment,
            txRef: matched?.orderId || orderId,
            tracker: matched?.tracker || tracker,
            ticketId: matched?.ticketId || '',
            eventId: dedupeKey,
            eventType,
            gatewayReference: tracker,
            status: 'duplicate',
            verified: true,
            verificationMethod: hmacVerified ? 'webhook_hmac' : 'reporter_api',
            ticketIssued: false,
            amountPkr: matched?.amountPkr || 0,
            currency: matched?.currency || 'PKR',
            httpStatus: 200,
            attempts: 1,
            error: 'Duplicate SafePay webhook ignored.',
          });
          res.json({
            received: true,
            duplicate: true,
            alreadyProcessed: true,
            eventId: dedupeKey,
            tracker: matched?.tracker || tracker,
            orderId: matched?.orderId || orderId,
            status: matched?.status || finalStatus,
          });
          return;
        }

        if (dedupeKey) {
          safepayState.processedWebhookEvents.push(dedupeKey);
        }

        let ticketIssuedNow = false;
        if (matched) {
          matched.safepayState = finalState || matched.safepayState;
          matched.verifiedByWebhook = true;
          matched.webhookSignatureValid = hmacVerified;
          if (verifiedByReporterNow) {
            matched.verifiedByReporter = true;
          }
          matched.webhookEventId = dedupeKey || matched.webhookEventId;
          matched.lastCheckedAt = nowIso;
          matched.updatedAt = nowIso;

          // Transition status strictly based on verified provider response (never treat pending/processing as paid)
          if (finalStatus === 'paid') {
            const claim = paymentWebhookLedger.claimTicketIssuanceAtomic({
              txRef: matched.orderId,
              ticketId: matched.ticketId || matched.orderId,
              gateway: 'safepay',
              environment: matched.environment,
              eventId: dedupeKey,
              gatewayReference: matched.tracker,
              amountPkr: matched.amountPkr,
              currency: matched.currency,
            });
            if (claim.conflict) {
              res.status(409).json({ error: claim.conflictReason });
              return;
            }
            ticketIssuedNow = claim.issued;
            matched.status = 'paid';
            matched.failureReason = '';
            matched.verifiedAt = matched.verifiedAt || nowIso;
            matched.ticketIssued = true;
            matched.ticketIssuedAt = matched.ticketIssuedAt || claim.record?.issuedAt || nowIso;
          } else if (finalStatus === 'processing') {
            if (matched.status !== 'paid') {
              matched.status = 'processing';
              matched.failureReason = '';
            }
          } else if (finalStatus === 'failed') {
            matched.status = 'failed';
            matched.failureReason = defaultFailureReasonForStatus('failed', matched.purpose);
            releaseHoldsForOrder(matched.orderId, matched.tracker, 'released');
          } else if (finalStatus === 'cancelled') {
            matched.status = 'cancelled';
            matched.failureReason = defaultFailureReasonForStatus('cancelled', matched.purpose);
            releaseHoldsForOrder(matched.orderId, matched.tracker, 'released');
          } else if (finalStatus === 'expired') {
            matched.status = 'expired';
            matched.failureReason = defaultFailureReasonForStatus('expired', matched.purpose);
            releaseHoldsForOrder(matched.orderId, matched.tracker, 'expired');
          }
          saveSafepayStore(safepayStoreFile, safepayState);
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'safepay',
            environment: matched.environment,
            txRef: matched.orderId,
            tracker: matched.tracker,
            ticketId: matched.ticketId || '',
            eventId: dedupeKey,
            eventType,
            gatewayReference: matched.tracker,
            status: matched.status,
            verified: verifiedByReporterNow || hmacVerified,
            verificationMethod: verifiedByReporterNow
              ? hmacVerified
                ? 'webhook_hmac+reporter_api'
                : 'reporter_api'
              : 'webhook_hmac',
            ticketIssued: ticketIssuedNow,
            amountPkr: matched.amountPkr,
            currency: matched.currency,
            httpStatus: 200,
            attempts: 1,
            error: '',
          });
          if (matched.status === 'paid') {
            void triggerGharKaDastarkhwanForPaidSafepayOrder(matched, 'safepay_webhook');
          }
        } else {
          saveSafepayStore(safepayStoreFile, safepayState);
        }

        res.json({
          received: true,
          duplicate: false,
          verified: (matched?.status || finalStatus) === 'paid',
          verificationMethod: verifiedByReporterNow
            ? hmacVerified
              ? 'webhook_hmac+reporter_api'
              : 'reporter_api'
            : 'webhook_hmac',
          tracker: matched?.tracker || tracker,
          orderId: matched?.orderId || orderId,
          status: matched?.status || finalStatus,
          ticketIssued: ticketIssuedNow,
        });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'Invalid Safepay webhook payload.',
        });
      }
    }
  );

  // Volzix Webhook MUST be registered BEFORE express.json() to preserve raw bytes for HMAC signature verification
  app.post(
    '/api/payments/volzix/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req: Request, res: Response) => {
      try {
        const cfg = getEffectiveGatewayConfig('volzix');
        if (!cfg.enabled) {
          res.status(503).json({ error: 'Volzix gateway is currently disabled.' });
          return;
        }
        const signingKey = cfg.webhookSecret || cfg.secretKey;
        if (!signingKey) {
          res.status(503).json({ error: 'Volzix webhook secret or secret key is not configured.' });
          return;
        }
        const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const rawBody = rawBuffer.toString('utf8');
        if (!rawBody) {
          res.status(400).json({ error: 'Empty Volzix webhook payload.' });
          return;
        }

        const volzixTsHeader = getWebhookHeaderValue(
          req.headers as Record<string, string | string[] | undefined>,
          'x-volzix-timestamp'
        ) || getWebhookHeaderValue(
          req.headers as Record<string, string | string[] | undefined>,
          'x-webhook-timestamp'
        );
        if (volzixTsHeader) {
          const tsMs = parseWebhookTimestampMs(volzixTsHeader);
          if (tsMs === null || Math.abs(Date.now() - tsMs) > 300 * 1000) {
            res.status(401).json({ error: 'Invalid or expired Volzix webhook timestamp.' });
            return;
          }
        }

        const sigHeader = String(
          req.headers['x-volzix-signature'] || req.headers['x-webhook-signature'] || ''
        )
          .trim()
          .replace(/^sha256=/i, '');
        if (!sigHeader) {
          res.status(401).json({ error: 'Missing Volzix signature header.' });
          return;
        }
        const signedInput = volzixTsHeader ? `${volzixTsHeader}.${rawBody}` : rawBody;
        const expectedWithTs = crypto
          .createHmac('sha256', signingKey)
          .update(signedInput)
          .digest('hex');
        const expectedRaw = crypto
          .createHmac('sha256', signingKey)
          .update(rawBody)
          .digest('hex');
        const matchesSig = (expectedHex: string) =>
          sigHeader.length === expectedHex.length &&
          /^[a-f0-9]+$/i.test(sigHeader) &&
          crypto.timingSafeEqual(
            Buffer.from(sigHeader.toLowerCase(), 'utf8'),
            Buffer.from(expectedHex.toLowerCase(), 'utf8')
          );
        const sigOk = matchesSig(expectedWithTs) || matchesSig(expectedRaw);
        if (!sigOk) {
          res.status(401).json({ error: 'Invalid Volzix webhook signature.' });
          return;
        }

        const payload = JSON.parse(rawBody) as {
          event_id?: string;
          event?: string;
          status?: string;
          order_id?: string;
          tracker?: string;
          reference?: string;
          transaction_id?: string;
          environment?: string;
          amount?: number | string;
          currency?: string;
          data?: {
            order_id?: string;
            tracker?: string;
            status?: string;
            transaction_id?: string;
            environment?: string;
            amount?: number | string;
            currency?: string;
          };
        };
        const eventId = String(
          req.headers['x-volzix-event-id'] || payload.event_id || ''
        ).trim();
        if (eventId && safepayState.processedWebhookEvents.includes(eventId)) {
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'volzix',
            environment: cfg.environment,
            txRef: String(payload.order_id || payload.data?.order_id || '').trim(),
            tracker: String(payload.tracker || payload.data?.tracker || '').trim(),
            ticketId: '',
            eventId,
            eventType: String(payload.event || 'payment.updated'),
            gatewayReference: String(payload.transaction_id || payload.data?.transaction_id || ''),
            status: 'duplicate',
            verified: true,
            verificationMethod: 'volzix_hmac',
            ticketIssued: false,
            amountPkr: Number(payload.amount ?? payload.data?.amount ?? 0) || 0,
            currency: String(payload.currency || payload.data?.currency || 'PKR').toUpperCase(),
            httpStatus: 200,
            attempts: 1,
            error: 'Duplicate Volzix webhook ignored.',
          });
          res.json({ received: true, duplicate: true, alreadyProcessed: true, eventId });
          return;
        }

        const orderId = String(
          payload.order_id || payload.data?.order_id || payload.reference || ''
        ).trim();
        const tracker = String(payload.tracker || payload.data?.tracker || '').trim();
        const gatewayRef = String(
          payload.transaction_id || payload.data?.transaction_id || ''
        ).trim();
        const rawState = String(
          payload.status || payload.data?.status || payload.event || ''
        ).trim();
        let mappedStatus = mapSafepayStateToOrderStatus(rawState, String(payload.event || ''));
        const payloadEnv = String(payload.environment || payload.data?.environment || '')
          .trim()
          .toLowerCase();

        const matched = safepayState.orders.find(
          (o) => (tracker && o.tracker === tracker) || (orderId && o.orderId === orderId)
        );
        if (matched && matched.gateway !== 'volzix') {
          res.status(409).json({ error: 'Order gateway does not match Volzix webhook.' });
          return;
        }
        if (
          (payloadEnv && payloadEnv !== cfg.environment) ||
          (matched && matched.environment !== cfg.environment)
        ) {
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'volzix',
            environment: cfg.environment,
            txRef: matched?.orderId || orderId,
            tracker: matched?.tracker || tracker,
            ticketId: matched?.ticketId || '',
            eventId,
            eventType: String(payload.event || 'payment.updated'),
            gatewayReference: gatewayRef,
            status: 'rejected',
            verified: false,
            verificationMethod: 'volzix_hmac',
            ticketIssued: false,
            amountPkr: matched?.amountPkr || 0,
            currency: matched?.currency || 'PKR',
            httpStatus: 409,
            attempts: 1,
            error: `Environment mismatch: order/config=${matched?.environment || cfg.environment}, payload=${payloadEnv || cfg.environment}.`,
          });
          res.status(409).json({ error: 'Volzix webhook environment does not match order environment.' });
          return;
        }

        if (matched) {
          const check = validateGatewayPayloadAmountAndCurrency({
            expectedAmountPkr: matched.amountPkr,
            expectedCurrency: matched.currency,
            incomingAmount: payload.amount ?? payload.data?.amount,
            incomingCurrency: payload.currency ?? payload.data?.currency,
          });
          if (!check.ok) {
            paymentWebhookLedger.recordLog({
              direction: 'inbound_webhook',
              gateway: 'volzix',
              environment: matched.environment,
              txRef: matched.orderId,
              tracker: matched.tracker,
              ticketId: matched.ticketId || '',
              eventId,
              eventType: String(payload.event || 'payment.updated'),
              gatewayReference: gatewayRef,
              status: 'rejected',
              verified: false,
              verificationMethod: 'volzix_hmac',
              ticketIssued: false,
              amountPkr: matched.amountPkr,
              currency: matched.currency,
              httpStatus: 400,
              attempts: 1,
              error: check.error,
            });
            res.status(400).json({ error: check.error });
            return;
          }
          if (gatewayRef) {
            const owner = paymentWebhookLedger.getGatewayReferenceOwner('volzix', gatewayRef);
            if (owner && owner.txRef !== matched.orderId) {
              res.status(409).json({ error: 'Volzix transaction_id is already bound to another order.' });
              return;
            }
          }
        }

        let verifiedByApi = false;
        if (matched && mappedStatus === 'paid' && cfg.apiKey && cfg.secretKey) {
          const apiCheck = await verifyVolzixOrderStatusFromApi({
            baseUrl: cfg.customBaseUrl || 'https://api.volzix.com',
            apiKey: cfg.apiKey,
            secretKey: cfg.secretKey,
            environment: matched.environment,
            orderId: matched.orderId,
            tracker: matched.tracker,
            expectedAmountPkr: matched.amountPkr,
            expectedCurrency: matched.currency,
          });
          if (apiCheck.amountMismatch || apiCheck.currencyMismatch) {
            res.status(400).json({ error: apiCheck.error });
            return;
          }
          if (apiCheck.ok) {
            verifiedByApi = true;
            mappedStatus = apiCheck.status;
          } else if (cfg.environment === 'production') {
            res.status(502).json({
              error: 'Unable to confirm Volzix production payment status directly right now.',
            });
            return;
          }
        }

        const nowIso = new Date().toISOString();
        if (eventId) {
          safepayState.processedWebhookEvents.push(eventId);
        }

        let ticketIssuedNow = false;
        if (matched) {
          if (matched.status !== 'paid') {
            matched.safepayState = rawState.toUpperCase() || mappedStatus.toUpperCase();
            matched.verifiedByWebhook = true;
            matched.verifiedByReporter = verifiedByApi || matched.verifiedByReporter;
            matched.webhookSignatureValid = true;
            matched.webhookEventId = eventId || matched.webhookEventId;
            if (gatewayRef && !matched.gatewayTransactionId) {
              matched.gatewayTransactionId = gatewayRef;
            }
            matched.lastCheckedAt = nowIso;
            matched.updatedAt = nowIso;
            if (mappedStatus === 'paid') {
              const claim = paymentWebhookLedger.claimTicketIssuanceAtomic({
                txRef: matched.orderId,
                ticketId: matched.ticketId || matched.orderId,
                gateway: 'volzix',
                environment: matched.environment,
                eventId,
                gatewayReference: gatewayRef || matched.tracker,
                amountPkr: matched.amountPkr,
                currency: matched.currency,
              });
              if (claim.conflict) {
                res.status(409).json({ error: claim.conflictReason });
                return;
              }
              ticketIssuedNow = claim.issued;
              matched.status = 'paid';
              matched.failureReason = '';
              matched.verifiedAt = matched.verifiedAt || nowIso;
              matched.ticketIssued = true;
              matched.ticketIssuedAt = matched.ticketIssuedAt || claim.record?.issuedAt || nowIso;
            } else if (mappedStatus === 'processing') {
              matched.status = 'processing';
            } else if (
              mappedStatus === 'failed' ||
              mappedStatus === 'cancelled' ||
              mappedStatus === 'expired'
            ) {
              matched.status = mappedStatus;
              matched.failureReason = defaultFailureReasonForStatus(mappedStatus, matched.purpose);
              releaseHoldsForOrder(
                matched.orderId,
                matched.tracker,
                mappedStatus === 'expired' ? 'expired' : 'released'
              );
            }
          }
          saveSafepayStore(safepayStoreFile, safepayState);
          paymentWebhookLedger.recordLog({
            direction: 'inbound_webhook',
            gateway: 'volzix',
            environment: matched.environment,
            txRef: matched.orderId,
            tracker: matched.tracker,
            ticketId: matched.ticketId || '',
            eventId,
            eventType: String(payload.event || 'payment.updated'),
            gatewayReference: gatewayRef || matched.tracker,
            status: matched.status,
            verified: true,
            verificationMethod: verifiedByApi ? 'volzix_hmac+api_check' : 'volzix_hmac',
            ticketIssued: ticketIssuedNow,
            amountPkr: matched.amountPkr,
            currency: matched.currency,
            httpStatus: 200,
            attempts: 1,
            error: '',
          });
          if (matched.status === 'paid') {
            void triggerGharKaDastarkhwanForPaidSafepayOrder(matched, 'safepay_webhook');
          }
        } else {
          saveSafepayStore(safepayStoreFile, safepayState);
        }

        res.json({
          received: true,
          verified: (matched?.status || mappedStatus) === 'paid',
          verificationMethod: verifiedByApi ? 'volzix_hmac+api_check' : 'volzix_hmac',
          orderId: matched?.orderId || orderId,
          tracker: matched?.tracker || tracker,
          status: matched?.status || mappedStatus,
          ticketIssued: ticketIssuedNow,
        });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : 'Invalid Volzix webhook payload.',
        });
      }
    }
  );

  // Authenticated raw binary media upload for Winner Photos & Videos (up to 25MB)
  app.post(
    '/api/winner-media/upload',
    express.raw({
      type: ['image/*', 'video/*', 'application/octet-stream'],
      limit: '25mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const authCheck = await verifyFirebaseUserRequest(req);
        if (!authCheck.ok) {
          res.status(authCheck.status).json({ error: authCheck.error });
          return;
        }
        const rawMime = String(req.headers['x-mime-type'] || req.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const rawExt = String(req.headers['x-file-ext'] || '')
          .replace(/[^a-zA-Z0-9]/g, '')
          .trim()
          .toLowerCase();

        let ext = ALLOWED_MEDIA_MIME_EXT[rawMime];
        let resolvedMime = rawMime;

        if (!ext && (rawMime === '' || rawMime === 'application/octet-stream') && rawExt) {
          const fallbackMime = ALLOWED_MEDIA_EXT_TO_MIME[rawExt];
          if (fallbackMime) {
            ext = ALLOWED_MEDIA_MIME_EXT[fallbackMime];
            resolvedMime = fallbackMime;
          }
        } else if (ext && resolvedMime === 'video/x-m4v') {
          resolvedMime = 'video/mp4';
        } else if (ext && (resolvedMime === 'image/pjpeg' || resolvedMime === 'image/jpg')) {
          resolvedMime = 'image/jpeg';
        } else if (ext && resolvedMime === 'video/mov') {
          resolvedMime = 'video/quicktime';
        }

        if (!ext) {
          res.status(400).json({
            error: 'Unsupported file format. Please upload JPG, PNG, WebP, MP4, WebM, or MOV files.',
          });
          return;
        }
        const buffer = req.body;
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          res.status(400).json({ error: 'Uploaded file is empty.' });
          return;
        }
        if (buffer.length > 25 * 1024 * 1024) {
          res.status(413).json({ error: 'File exceeds the 25MB upload limit.' });
          return;
        }

        const safeFilename = `wm_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
        const targetPath = path.join(winnerMediaDir, safeFilename);
        fs.writeFileSync(targetPath, buffer);

        res.json({
          url: `/uploads/winner-media/${safeFilename}`,
          mimeType: resolvedMime,
          sizeBytes: buffer.length,
        });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : 'Media upload failed.',
        });
      }
    }
  );

  // Admin-authenticated raw binary audio upload for Full-Screen Live Draw Music (up to 15MB)
  app.post(
    '/api/draw-music/upload',
    express.raw({
      type: ['audio/*', 'application/octet-stream'],
      limit: '15mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const authCheck = await verifyBootstrappedAdminRequest(req);
        if (!authCheck.ok) {
          res.status(authCheck.status).json({ error: authCheck.error });
          return;
        }

        const slotRaw = String(req.headers['x-music-slot'] || 'suspense')
          .trim()
          .toLowerCase();
        const slot: 'suspense' | 'winner' = slotRaw === 'winner' ? 'winner' : 'suspense';

        const rawMime = String(req.headers['x-mime-type'] || req.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const rawExt = String(req.headers['x-file-ext'] || '')
          .replace(/[^a-zA-Z0-9]/g, '')
          .trim()
          .toLowerCase();

        let ext = ALLOWED_AUDIO_MIME_EXT[rawMime];
        let resolvedMime = rawMime;

        if (!ext && (rawMime === '' || rawMime === 'application/octet-stream') && rawExt) {
          const fallbackMime = ALLOWED_AUDIO_EXT_TO_MIME[rawExt];
          if (fallbackMime) {
            ext = ALLOWED_AUDIO_MIME_EXT[fallbackMime];
            resolvedMime = fallbackMime;
          }
        }

        if (!ext) {
          res.status(400).json({
            error: 'Unsupported audio format. Please upload MP3, WAV, M4A, OGG, AAC, or WebM audio.',
          });
          return;
        }

        const buffer = req.body;
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          res.status(400).json({ error: 'Uploaded audio file is empty.' });
          return;
        }
        if (buffer.length > 15 * 1024 * 1024) {
          res.status(413).json({ error: 'Audio file exceeds the 15MB upload limit.' });
          return;
        }

        const rawNameHeader = String(req.headers['x-file-name'] || '').trim();
        let decodedName = rawNameHeader;
        try {
          decodedName = decodeURIComponent(rawNameHeader);
        } catch {
          decodedName = rawNameHeader;
        }
        const safeTrackName =
          decodedName.replace(/[^\w\s.\-()]/g, '').trim().slice(0, 80) ||
          `${slot === 'winner' ? 'Winner Fanfare' : 'Draw Suspense'}.${ext}`;

        const safeFilename = `dm_${slot}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
        const targetPath = path.join(drawMusicDir, safeFilename);
        fs.writeFileSync(targetPath, buffer);

        const publicUrl = `/uploads/draw-music/${safeFilename}`;
        const prevUrl =
          slot === 'winner' ? drawMusicConfig.winnerTrackUrl : drawMusicConfig.suspenseTrackUrl;

        const nextConfig: DrawMusicConfig = {
          ...drawMusicConfig,
          ...(slot === 'winner'
            ? { winnerTrackUrl: publicUrl, winnerTrackName: safeTrackName }
            : { suspenseTrackUrl: publicUrl, suspenseTrackName: safeTrackName }),
          updatedAt: new Date().toISOString(),
          updatedBy: authCheck.email,
        };
        persistDrawMusicConfig(nextConfig);

        if (prevUrl && prevUrl !== publicUrl) {
          removeOldLocalMusicFile(prevUrl);
        }

        res.json({
          url: publicUrl,
          name: safeTrackName,
          mimeType: resolvedMime,
          slot,
          config: nextConfig,
        });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : 'Draw music upload failed.',
        });
      }
    }
  );

  // Ghar Ka Dastarkhwan shared CashMaal IPN forwarder MUST be registered BEFORE express.json()
  // so HMAC-SHA256 verification uses the exact raw request body bytes.
  app.post(
    '/api/integrations/gharkadastarkhwan/cashmaal-confirmed',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req: Request, res: Response) => {
      try {
        const authCfg = getGharKaDastarkhwanInboundAuthConfig(process.env);
        if (!authCfg.configured) {
          res.status(503).json({
            ok: false,
            code: 'GKD_INBOUND_AUTH_UNCONFIGURED',
            error:
              authCfg.configError ||
              'Ghar Ka Dastarkhwan inbound credentials are not configured.',
          });
          return;
        }

        const headerStr = (val: string | string[] | undefined): string =>
          Array.isArray(val) ? String(val[0] || '') : String(val || '');

        const apiKeyCheck = verifyGharKaDastarkhwanApiKey({
          apiKeyHeader: headerStr(req.headers['x-api-key']),
          authorizationHeader: headerStr(req.headers.authorization),
          expectedApiKey: authCfg.apiKey,
        });
        if (!apiKeyCheck.valid) {
          res.status(401).json({
            ok: false,
            code: 'INVALID_API_KEY',
            error: apiKeyCheck.reason || 'Invalid API key.',
          });
          return;
        }

        const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const rawBody = rawBuffer.toString('utf8');
        if (!rawBody) {
          res.status(400).json({
            ok: false,
            code: 'EMPTY_PAYLOAD',
            error: 'Empty CashMaal confirmation payload.',
          });
          return;
        }

        const timestampHeader = headerStr(req.headers['x-webhook-timestamp']);
        const signatureHeader =
          headerStr(req.headers['x-webhook-signature']) ||
          headerStr(req.headers['x-qismatdraw-signature']);
        const sigCheck = verifyGharKaDastarkhwanWebhookSignature({
          rawBody,
          timestampHeader,
          signatureHeader,
          secret: authCfg.webhookSecret,
          maxAgeSeconds: 300,
        });
        if (!sigCheck.valid) {
          res.status(401).json({
            ok: false,
            code: 'INVALID_SIGNATURE',
            error: sigCheck.reason || 'Invalid webhook signature.',
          });
          return;
        }

        let payload: unknown;
        try {
          payload = JSON.parse(rawBody);
        } catch {
          res.status(400).json({
            ok: false,
            code: 'INVALID_JSON',
            error: 'Malformed JSON payload.',
          });
          return;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_PAYLOAD',
            error: 'Confirmation payload must be a JSON object.',
          });
          return;
        }

        const eventIdHeader = (
          headerStr(req.headers['x-webhook-event-id']) ||
          headerStr(req.headers['x-webhook-idempotency-key'])
        ).trim();
        const cmCfg = resolveCashmaalConfig(process.env);
        const outcome = processForwardedCashmaalConfirmation({
          payload: payload as Record<string, unknown>,
          eventId: eventIdHeader || undefined,
          config: cmCfg,
          orders: safepayState.orders,
          processedWebhookEvents: safepayState.processedWebhookEvents,
          releaseHolds: releaseHoldsForOrder,
          defaultFailureReason: defaultFailureReasonForStatus,
        });

        if (outcome.changed) {
          saveSafepayStore(safepayStoreFile, safepayState);
        }

        res.status(outcome.httpStatus).json(outcome.body);
      } catch (error) {
        res.status(500).json({
          ok: false,
          code: 'INTERNAL_ERROR',
          error: error instanceof Error ? error.message : 'Unable to process CashMaal confirmation.',
        });
      }
    }
  );

  // Shared CashMaal IPN Router inbound webhook (X-GKD-* headers + raw-body HMAC-SHA256 verification)
  // MUST be registered BEFORE express.json() so exact raw request body bytes are verified.
  app.post(
    '/api/webhooks/cashmaal',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req: Request, res: Response) => {
      try {
        const routerCfg = resolveGkdRouterConfig(process.env);
        const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const rawBody = rawBuffer.toString('utf8');
        if (!rawBody) {
          res.status(400).json({
            ok: false,
            code: 'EMPTY_PAYLOAD',
            error: 'Empty CashMaal webhook payload.',
          });
          return;
        }

        const authCheck = verifyGkdInboundRequest({
          rawBody,
          headers: req.headers as Record<string, string | string[] | undefined>,
          config: routerCfg,
          maxAgeSeconds: 300,
        });
        if (!authCheck.ok) {
          if (authCheck.httpStatus === 401) {
            paymentWebhookLedger.recordLog({
              direction: 'inbound_webhook',
              gateway: 'cashmaal',
              environment: 'sandbox',
              txRef: '',
              tracker: '',
              ticketId: '',
              eventId: authCheck.eventId,
              eventType: 'webhook.auth_failed',
              gatewayReference: '',
              status: 'rejected',
              verified: false,
              verificationMethod: 'gkd_hmac_v2',
              ticketIssued: false,
              amountPkr: 0,
              currency: 'PKR',
              httpStatus: 401,
              attempts: 1,
              error: authCheck.error,
            });
          }
          res.status(authCheck.httpStatus).json({
            ok: false,
            code: authCheck.code,
            error: authCheck.error,
          });
          return;
        }

        let payload: unknown;
        try {
          payload = JSON.parse(rawBody);
        } catch {
          res.status(400).json({
            ok: false,
            code: 'INVALID_JSON',
            error: 'Malformed JSON payload.',
          });
          return;
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_PAYLOAD',
            error: 'CashMaal webhook payload must be a JSON object.',
          });
          return;
        }

        const outcome = processGkdCashmaalWebhook({
          payload: payload as Record<string, unknown>,
          headerEventId: authCheck.eventId,
          orders: safepayState.orders,
          ledger: paymentWebhookLedger,
          releaseHolds: releaseHoldsForOrder,
          defaultFailureReason: (status, purpose) =>
            defaultFailureReasonForStatus(
              status,
              purpose === 'wallet_topup' ? 'wallet_topup' : 'ticket'
            ),
        });

        if (outcome.changed) {
          saveSafepayStore(safepayStoreFile, safepayState);
        }
        res.status(outcome.httpStatus).json(outcome.body);
      } catch (error) {
        // Return 500 only on transient/unexpected server failures so GKD retries automatically
        res.status(500).json({
          ok: false,
          code: 'TRANSIENT_ERROR',
          error: error instanceof Error ? error.message : 'Transient error processing webhook.',
        });
      }
    }
  );

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/draw-music', (_req: Request, res: Response) => {
    drawMusicConfig = loadDrawMusicConfig();
    res.json({ config: drawMusicConfig });
  });

  app.post('/api/draw-music/config', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body || {}) as Partial<DrawMusicConfig>;
      const nextSuspenseUrl =
        typeof body.suspenseTrackUrl === 'string'
          ? body.suspenseTrackUrl.trim()
          : drawMusicConfig.suspenseTrackUrl;
      const nextWinnerUrl =
        typeof body.winnerTrackUrl === 'string'
          ? body.winnerTrackUrl.trim()
          : drawMusicConfig.winnerTrackUrl;

      if (!isSafeAudioTrackUrl(nextSuspenseUrl) || !isSafeAudioTrackUrl(nextWinnerUrl)) {
        res.status(400).json({
          error: 'Audio URL must be a valid https:// audio link or an uploaded draw music track.',
        });
        return;
      }

      const nextSuspenseName =
        typeof body.suspenseTrackName === 'string'
          ? body.suspenseTrackName.trim().slice(0, 80)
          : nextSuspenseUrl
            ? drawMusicConfig.suspenseTrackName || 'Custom Suspense Track'
            : '';
      const nextWinnerName =
        typeof body.winnerTrackName === 'string'
          ? body.winnerTrackName.trim().slice(0, 80)
          : nextWinnerUrl
            ? drawMusicConfig.winnerTrackName || 'Custom Winner Track'
            : '';

      const oldSuspense = drawMusicConfig.suspenseTrackUrl;
      const oldWinner = drawMusicConfig.winnerTrackUrl;

      const nextConfig: DrawMusicConfig = {
        suspenseTrackUrl: nextSuspenseUrl,
        suspenseTrackName: nextSuspenseUrl ? nextSuspenseName : '',
        winnerTrackUrl: nextWinnerUrl,
        winnerTrackName: nextWinnerUrl ? nextWinnerName : '',
        updatedAt: new Date().toISOString(),
        updatedBy: authCheck.email,
      };
      persistDrawMusicConfig(nextConfig);

      if (oldSuspense && oldSuspense !== nextSuspenseUrl) {
        removeOldLocalMusicFile(oldSuspense);
      }
      if (oldWinner && oldWinner !== nextWinnerUrl) {
        removeOldLocalMusicFile(oldWinner);
      }

      res.json({ config: nextConfig });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to save draw music settings.',
      });
    }
  });

  app.get('/api/share-config', async (_req: Request, res: Response) => {
    publicShareConfig = loadShareConfig();
    if (!publicShareConfig.publicAppUrl) {
      await hydrateShareConfigFromFirestore(false);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({ config: publicShareConfig });
  });

  // Mobile App Wrapper Config (Android APK / Play Store / iOS App Store / TestFlight)
  const mobileDownloadsDir = path.resolve(__dirname, 'public', 'downloads');
  const pushDevicesFile = path.join(path.dirname(safepayStoreFile), 'push-devices.json');

  const resolveLocalPackage = (
    ext: '.apk' | '.ipa' | '.mobileconfig'
  ): { filename: string; sizeBytes: number; mtimeMs: number; fullPath: string } => {
    try {
      if (!fs.existsSync(mobileDownloadsDir)) {
        return { filename: '', sizeBytes: 0, mtimeMs: 0, fullPath: '' };
      }
      const entries = fs.readdirSync(mobileDownloadsDir);
      const match = entries.find((name) => name.toLowerCase().endsWith(ext));
      if (!match) return { filename: '', sizeBytes: 0, mtimeMs: 0, fullPath: '' };
      const fullPath = path.join(mobileDownloadsDir, match);
      const stat = fs.statSync(fullPath);
      return {
        filename: stat.isFile() && stat.size > 0 ? match : '',
        sizeBytes: stat.isFile() ? stat.size : 0,
        mtimeMs: stat.isFile() ? stat.mtimeMs : 0,
        fullPath: stat.isFile() ? fullPath : '',
      };
    } catch {
      return { filename: '', sizeBytes: 0, mtimeMs: 0, fullPath: '' };
    }
  };

  let cachedApkVersionMeta: {
    fullPath: string;
    sizeBytes: number;
    mtimeMs: number;
    versionName: string;
    versionCode: number;
  } | null = null;

  let cachedApkSha256Meta: {
    fullPath: string;
    sizeBytes: number;
    mtimeMs: number;
    sha256: string;
  } | null = null;

  const computeApkSha256Hex = (
    fullPath: string,
    sizeBytes: number,
    mtimeMs: number
  ): string => {
    if (!fullPath || sizeBytes <= 0) return '';
    if (
      cachedApkSha256Meta &&
      cachedApkSha256Meta.fullPath === fullPath &&
      cachedApkSha256Meta.sizeBytes === sizeBytes &&
      cachedApkSha256Meta.mtimeMs === mtimeMs
    ) {
      return cachedApkSha256Meta.sha256;
    }
    try {
      const digest = crypto
        .createHash('sha256')
        .update(fs.readFileSync(fullPath))
        .digest('hex');
      cachedApkSha256Meta = { fullPath, sizeBytes, mtimeMs, sha256: digest };
      return digest;
    } catch {
      return '';
    }
  };

  const extractApkManifestVersionMeta = (
    fullPath: string,
    sizeBytes: number,
    mtimeMs: number
  ): { versionName: string; versionCode: number } => {
    if (!fullPath || sizeBytes <= 0) return { versionName: '', versionCode: 0 };
    if (
      cachedApkVersionMeta &&
      cachedApkVersionMeta.fullPath === fullPath &&
      cachedApkVersionMeta.sizeBytes === sizeBytes &&
      cachedApkVersionMeta.mtimeMs === mtimeMs
    ) {
      return {
        versionName: cachedApkVersionMeta.versionName,
        versionCode: cachedApkVersionMeta.versionCode,
      };
    }

    let extracted = '';
    let extractedCode = 0;
    try {
      const buf = fs.readFileSync(fullPath);
      let eocdOffset = buf.length - 22;
      const minOffset = Math.max(0, buf.length - 65557);
      while (eocdOffset >= minOffset && buf.readUInt32LE(eocdOffset) !== 0x06054b50) {
        eocdOffset--;
      }
      if (eocdOffset >= 0 && buf.readUInt32LE(eocdOffset) === 0x06054b50) {
        const cdOffset = buf.readUInt32LE(eocdOffset + 16);
        const cdEntries = buf.readUInt16LE(eocdOffset + 10);
        let pos = cdOffset;
        let axml: Buffer | null = null;
        for (let i = 0; i < cdEntries && pos + 46 <= buf.length; i++) {
          if (buf.readUInt32LE(pos) !== 0x02014b50) break;
          const method = buf.readUInt16LE(pos + 10);
          const compSize = buf.readUInt32LE(pos + 20);
          const nameLen = buf.readUInt16LE(pos + 28);
          const extraLen = buf.readUInt16LE(pos + 30);
          const commentLen = buf.readUInt16LE(pos + 32);
          const localHdr = buf.readUInt32LE(pos + 42);
          const entryName = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
          if (entryName === 'AndroidManifest.xml') {
            const lNameLen = buf.readUInt16LE(localHdr + 26);
            const lExtraLen = buf.readUInt16LE(localHdr + 28);
            const dataStart = localHdr + 30 + lNameLen + lExtraLen;
            const compressed = buf.subarray(dataStart, dataStart + compSize);
            axml = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
            break;
          }
          pos += 46 + nameLen + extraLen + commentLen;
        }

        if (axml && axml.length >= 32 && axml.readUInt16LE(0) === 0x0003) {
          let off = axml.readUInt16LE(2);
          let strings: string[] = [];
          while (off + 8 <= axml.length) {
            const chunkType = axml.readUInt16LE(off);
            const hdrSize = axml.readUInt16LE(off + 2);
            const chunkSize = axml.readUInt32LE(off + 4);
            if (chunkSize < 8) break;
            if (chunkType === 0x0001) {
              const stringCount = axml.readUInt32LE(off + 8);
              const flags = axml.readUInt32LE(off + 16);
              const stringsStart = off + axml.readUInt32LE(off + 20);
              const isUtf8 = (flags & 0x00000100) !== 0;
              strings = [];
              for (let i = 0; i < stringCount; i++) {
                const strRel = axml.readUInt32LE(off + hdrSize + i * 4);
                let p = stringsStart + strRel;
                if (isUtf8) {
                  let charLen = axml[p++];
                  if (charLen & 0x80) charLen = ((charLen & 0x7f) << 8) | axml[p++];
                  let byteLen = axml[p++];
                  if (byteLen & 0x80) byteLen = ((byteLen & 0x7f) << 8) | axml[p++];
                  strings.push(axml.toString('utf8', p, p + byteLen));
                } else {
                  let charLen = axml.readUInt16LE(p);
                  p += 2;
                  if (charLen & 0x8000) {
                    charLen = ((charLen & 0x7fff) << 16) | axml.readUInt16LE(p);
                    p += 2;
                  }
                  strings.push(axml.toString('utf16le', p, p + charLen * 2));
                }
              }
            } else if (chunkType === 0x0102 && strings.length > 0 && off + 36 <= axml.length) {
              const nameIdx = axml.readInt32LE(off + 20);
              if (strings[nameIdx] === 'manifest') {
                const attrCount = axml.readUInt16LE(off + 28);
                const attrStart = off + 36;
                for (let a = 0; a < attrCount && attrStart + a * 20 + 20 <= axml.length; a++) {
                  const ap = attrStart + a * 20;
                  const attrNameIdx = axml.readInt32LE(ap + 4);
                  const rawValIdx = axml.readInt32LE(ap + 8);
                  const valType = axml[ap + 15];
                  const valData = axml.readInt32LE(ap + 16);
                  const attrName = strings[attrNameIdx];
                  if (attrName === 'versionName') {
                    const candidate =
                      rawValIdx >= 0
                        ? strings[rawValIdx]
                        : valType === 0x03
                          ? strings[valData]
                          : '';
                    const cleaned = String(candidate || '').trim().replace(/^v/i, '');
                    if (/^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(cleaned)) {
                      extracted = cleaned;
                    }
                  } else if (attrName === 'versionCode' && (valType === 0x10 || valType === 0x11)) {
                    if (valData > 0) extractedCode = valData;
                  }
                }
                if (extracted || extractedCode > 0) break;
              }
            }
            off += chunkSize;
          }
        }
      }
    } catch {
      extracted = '';
      extractedCode = 0;
    }

    cachedApkVersionMeta = {
      fullPath,
      sizeBytes,
      mtimeMs,
      versionName: extracted,
      versionCode: extractedCode,
    };
    return { versionName: extracted, versionCode: extractedCode };
  };

  const extractApkManifestVersionName = (
    fullPath: string,
    sizeBytes: number,
    mtimeMs: number
  ): string => extractApkManifestVersionMeta(fullPath, sizeBytes, mtimeMs).versionName;

  interface VerifiedGithubAndroidRelease {
    version: string;
    versionCode: number;
    releaseTag: string;
    releaseUrl: string;
    apkDownloadUrl: string;
    apkSizeBytes: number;
    apkSha256: string;
  }

  let cachedGithubAndroidRelease: {
    release: VerifiedGithubAndroidRelease | null;
    fetchedAtMs: number;
  } = { release: null, fetchedAtMs: 0 };

  const PERMANENT_ANDROID_CERT_SHA256 =
    'b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3';

  const compareServerSemver = (a: string, b: string): number => {
    const parse = (s: string) =>
      String(s || '')
        .trim()
        .replace(/^v/i, '')
        .split('.')
        .map((n) => parseInt(n, 10) || 0);
    const pa = parse(a);
    const pb = parse(b);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  };

  const fetchLatestVerifiedGithubAndroidRelease = async (
    force = false
  ): Promise<VerifiedGithubAndroidRelease | null> => {
    const now = Date.now();
    const ttlMs = cachedGithubAndroidRelease.release ? 60_000 : 30_000;
    if (!force && cachedGithubAndroidRelease.fetchedAtMs > 0 && now - cachedGithubAndroidRelease.fetchedAtMs < ttlMs) {
      return cachedGithubAndroidRelease.release;
    }

    const rawOwner = String(process.env.GITHUB_REPO_OWNER || 'qismatdraw789-byte').trim();
    const rawRepo = String(process.env.GITHUB_REPO_NAME || 'Qismat-Draw').trim();
    const owner = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(rawOwner) ? rawOwner : 'qismatdraw789-byte';
    const repo = /^[A-Za-z0-9._-]{1,100}$/.test(rawRepo) ? rawRepo : 'Qismat-Draw';
    const ghToken = String(process.env.GITHUB_TOKEN || '').trim();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'QismatDraw-Release-Sync',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (ghToken && !ghToken.startsWith('MY_')) {
      headers.Authorization = `Bearer ${ghToken}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const relResp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`,
        { headers, signal: controller.signal }
      );
      if (!relResp.ok) {
        cachedGithubAndroidRelease = { release: cachedGithubAndroidRelease.release, fetchedAtMs: now };
        return cachedGithubAndroidRelease.release;
      }
      const rel = (await relResp.json()) as {
        tag_name?: string;
        html_url?: string;
        draft?: boolean;
        assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
      };
      if (rel?.draft || !Array.isArray(rel?.assets)) {
        cachedGithubAndroidRelease = { release: null, fetchedAtMs: now };
        return null;
      }
      const apkAsset = rel.assets.find((a) => a && a.name === 'qismatdraw.apk');
      const manifestAsset = rel.assets.find((a) => a && a.name === 'release-manifest.json');
      if (
        !apkAsset?.browser_download_url ||
        !manifestAsset?.browser_download_url ||
        typeof apkAsset.size !== 'number' ||
        apkAsset.size < 1_000_000
      ) {
        cachedGithubAndroidRelease = { release: null, fetchedAtMs: now };
        return null;
      }
      const expectedPrefix = `https://github.com/${owner}/${repo}/releases/download/`;
      if (
        !apkAsset.browser_download_url.startsWith(expectedPrefix) ||
        !manifestAsset.browser_download_url.startsWith(expectedPrefix)
      ) {
        cachedGithubAndroidRelease = { release: null, fetchedAtMs: now };
        return null;
      }

      const mResp = await fetch(manifestAsset.browser_download_url, {
        headers: { Accept: 'application/json', 'User-Agent': 'QismatDraw-Release-Sync' },
        signal: controller.signal,
      });
      if (!mResp.ok) {
        cachedGithubAndroidRelease = { release: cachedGithubAndroidRelease.release, fetchedAtMs: now };
        return cachedGithubAndroidRelease.release;
      }
      const manifest = (await mResp.json()) as {
        version?: string;
        versionCode?: number;
        packageId?: string;
        signingCertSha256?: string;
        apkSha256?: string;
        apkSizeBytes?: number;
        releaseTag?: string;
        releaseUrl?: string;
      };
      const ver = normalizeServerSemver(manifest.version || rel.tag_name);
      const code = Number(manifest.versionCode || 0);
      const sha = String(manifest.apkSha256 || '').trim().toLowerCase();
      if (
        !ver ||
        !Number.isInteger(code) ||
        code < 10000 ||
        manifest.packageId !== 'app.qismatdraw.mobile' ||
        String(manifest.signingCertSha256 || '').trim().toLowerCase() !== PERMANENT_ANDROID_CERT_SHA256 ||
        !/^[a-f0-9]{64}$/.test(sha)
      ) {
        cachedGithubAndroidRelease = { release: null, fetchedAtMs: now };
        return null;
      }

      const verified: VerifiedGithubAndroidRelease = {
        version: ver,
        versionCode: code,
        releaseTag: `v${ver}`,
        releaseUrl:
          typeof rel.html_url === 'string' && rel.html_url.startsWith(`https://github.com/${owner}/${repo}/releases/tag/`)
            ? rel.html_url
            : `https://github.com/${owner}/${repo}/releases/tag/v${ver}`,
        apkDownloadUrl: apkAsset.browser_download_url,
        apkSizeBytes: apkAsset.size,
        apkSha256: sha,
      };
      cachedGithubAndroidRelease = { release: verified, fetchedAtMs: now };
      return verified;
    } catch {
      cachedGithubAndroidRelease = { release: cachedGithubAndroidRelease.release, fetchedAtMs: now };
      return cachedGithubAndroidRelease.release;
    } finally {
      clearTimeout(timer);
    }
  };

  const resolveEffectiveAndroidApkInfo = async (force = false) => {
    const localApk = resolveLocalPackage('.apk');
    const localMeta = extractApkManifestVersionMeta(
      localApk.fullPath,
      localApk.sizeBytes,
      localApk.mtimeMs
    );
    const localSha256 = computeApkSha256Hex(
      localApk.fullPath,
      localApk.sizeBytes,
      localApk.mtimeMs
    );
    const ghRel = await fetchLatestVerifiedGithubAndroidRelease(force);
    const ghIsNewer = Boolean(
      ghRel &&
        (!localMeta.versionName ||
          compareServerSemver(ghRel.version, localMeta.versionName) > 0 ||
          (compareServerSemver(ghRel.version, localMeta.versionName) === 0 &&
            ghRel.versionCode > localMeta.versionCode))
    );
    if (ghIsNewer && ghRel) {
      return {
        versionName: ghRel.version,
        versionCode: ghRel.versionCode,
        url: ghRel.apkDownloadUrl,
        sizeBytes: ghRel.apkSizeBytes,
        sha256: ghRel.apkSha256,
        source: 'github_release' as const,
        releaseTag: ghRel.releaseTag,
      };
    }
    return {
      versionName: localMeta.versionName,
      versionCode: localMeta.versionCode,
      url: localApk.filename ? `/downloads/${encodeURIComponent(localApk.filename)}` : '',
      sizeBytes: localApk.sizeBytes,
      sha256: localSha256,
      source: 'hosted_apk' as const,
      releaseTag: localMeta.versionName ? `v${localMeta.versionName}` : '',
    };
  };

  interface ServerAppReleaseDoc {
    latestVersion: string;
    androidVersion: string;
    iosVersion: string;
    webVersion: string;
    minSupportedVersion: string;
    mandatory: boolean;
    releaseNotes: string;
    publishedReleaseId: string;
    androidChannel: 'play_store_or_apk' | 'play_store' | 'verified_apk';
    androidPlayStoreUrl: string;
    androidApkUrl: string;
    iosAppStoreUrl: string;
    publishedAtMs: number;
  }

  let cachedAppReleaseDoc: { doc: ServerAppReleaseDoc | null; fetchedAtMs: number } = {
    doc: null,
    fetchedAtMs: 0,
  };

  const normalizeServerSemver = (raw: unknown): string => {
    const cleaned = String(raw || '')
      .trim()
      .replace(/^v/i, '')
      .slice(0, 24);
    return /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(cleaned) ? cleaned : '';
  };

  const readBuiltWebVersionMeta = (): { version: string; buildId: string; builtAt: string } => {
    const fallbackVer =
      normalizeServerSemver(process.env.MOBILE_APP_VERSION) ||
      normalizeServerSemver(process.env.VITE_MOBILE_APP_VERSION) ||
      '1.0.9';
    const distVersionPath = path.resolve(__dirname, 'dist', 'app-version.json');
    try {
      if (fs.existsSync(distVersionPath)) {
        const parsed = JSON.parse(fs.readFileSync(distVersionPath, 'utf8')) as {
          version?: string;
          buildId?: string;
          builtAt?: string;
        };
        const distVer = normalizeServerSemver(parsed?.version) || fallbackVer;
        const distBuild =
          typeof parsed?.buildId === 'string' && parsed.buildId.trim()
            ? parsed.buildId.trim()
            : distVer;
        const distBuiltAt = typeof parsed?.builtAt === 'string' ? parsed.builtAt : '';
        const shouldUseDistMeta =
          isProduction || isSharedPreviewService() || !isRunningUnderTsx();
        if (shouldUseDistMeta) {
          return { version: distVer, buildId: distBuild, builtAt: distBuiltAt };
        }
      }
    } catch {
      // Fall back to environment defaults
    }
    return {
      version: fallbackVer,
      buildId: String(process.env.VITE_APP_BUILD_ID || fallbackVer).trim(),
      builtAt: '',
    };
  };

  const hydrateAppReleaseFromFirestore = async (
    force = false
  ): Promise<ServerAppReleaseDoc | null> => {
    const now = Date.now();
    if (!force && cachedAppReleaseDoc.fetchedAtMs > 0 && now - cachedAppReleaseDoc.fetchedAtMs < 15_000) {
      return cachedAppReleaseDoc.doc;
    }
    if (!firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      return cachedAppReleaseDoc.doc;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseClientConfig.projectId
      )}/databases/${encodeURIComponent(
        firebaseClientConfig.databaseId
      )}/documents/settings/appRelease?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (resp.status === 404) {
        cachedAppReleaseDoc = { doc: null, fetchedAtMs: Date.now() };
        return null;
      }
      if (!resp.ok) {
        return cachedAppReleaseDoc.doc;
      }
      const docJson = (await resp.json()) as {
        updateTime?: string;
        fields?: Record<string, unknown>;
      };
      const f = docJson?.fields || {};
      const pickStr = (k: string): string => {
        const v = parseFirestoreValue(f[k]);
        return typeof v === 'string' ? v.trim() : '';
      };
      const pickBool = (k: string): boolean => parseFirestoreValue(f[k]) === true;
      const fallbackVer = normalizeServerSemver(process.env.MOBILE_APP_VERSION) || '1.0.9';
      const latestVersion = normalizeServerSemver(pickStr('latestVersion')) || fallbackVer;
      const androidVersion = normalizeServerSemver(pickStr('androidVersion')) || latestVersion;
      const iosVersion = normalizeServerSemver(pickStr('iosVersion')) || latestVersion;
      const webVersion = normalizeServerSemver(pickStr('webVersion')) || latestVersion;
      const minSupportedVersion =
        normalizeServerSemver(pickStr('minSupportedVersion')) || '1.0.0';
      const rawChannel = pickStr('androidChannel');
      const androidChannel: ServerAppReleaseDoc['androidChannel'] =
        rawChannel === 'play_store' || rawChannel === 'verified_apk'
          ? rawChannel
          : 'play_store_or_apk';
      const updatedIso = pickStr('publishedAt') || pickStr('updatedAt') || docJson.updateTime || '';
      const parsedMs = updatedIso ? Date.parse(updatedIso) : 0;
      const releaseDoc: ServerAppReleaseDoc = {
        latestVersion,
        androidVersion,
        iosVersion,
        webVersion,
        minSupportedVersion,
        mandatory: pickBool('mandatory'),
        releaseNotes: pickStr('releaseNotes').slice(0, 1500),
        publishedReleaseId: pickStr('publishedReleaseId') || `rel_${latestVersion.replace(/\./g, '_')}`,
        androidChannel,
        androidPlayStoreUrl: pickStr('androidPlayStoreUrl').slice(0, 400),
        androidApkUrl: pickStr('androidApkUrl').slice(0, 400),
        iosAppStoreUrl: pickStr('iosAppStoreUrl').slice(0, 400),
        publishedAtMs: Number.isFinite(parsedMs) ? parsedMs : Date.now(),
      };
      cachedAppReleaseDoc = { doc: releaseDoc, fetchedAtMs: Date.now() };
      return releaseDoc;
    } catch {
      return cachedAppReleaseDoc.doc;
    } finally {
      clearTimeout(timer);
    }
  };

  app.get('/api/app-version', async (req: Request, res: Response) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const [releaseDoc, effectiveApk] = await Promise.all([
      hydrateAppReleaseFromFirestore(force),
      resolveEffectiveAndroidApkInfo(force),
    ]);
    const webMeta = readBuiltWebVersionMeta();
    const latestVersion = releaseDoc?.latestVersion || webMeta.version;
    const androidVersion = releaseDoc?.androidVersion || latestVersion;
    const iosVersion = releaseDoc?.iosVersion || latestVersion;
    const webVersion = releaseDoc?.webVersion || webMeta.version;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      version: latestVersion,
      webVersion,
      webBuildId: webMeta.buildId,
      webBuiltAt: webMeta.builtAt,
      androidVersion,
      iosVersion,
      minSupportedVersion: releaseDoc?.minSupportedVersion || '1.0.0',
      mandatory: releaseDoc?.mandatory === true,
      releaseNotes: releaseDoc?.releaseNotes || '',
      publishedReleaseId:
        releaseDoc?.publishedReleaseId || `rel_${latestVersion.replace(/\./g, '_')}`,
      androidChannel: releaseDoc?.androidChannel || 'verified_apk',
      androidPlayStoreUrl: releaseDoc?.androidPlayStoreUrl || '',
      androidApkUrl: (() => {
        const docUrl =
          releaseDoc?.androidApkUrl && releaseDoc.androidApkUrl !== '/'
            ? releaseDoc.androidApkUrl.trim()
            : '';
        const envUrl = String(process.env.ANDROID_APK_URL || '').trim();
        const isDocSelfHosted =
          !docUrl || docUrl.startsWith('/download') || docUrl.startsWith('/downloads/');
        // Never pair a newer verified GitHub Release SHA-256/versionCode with a stale local APK path
        if (effectiveApk.source === 'github_release' && isDocSelfHosted && !envUrl) {
          return effectiveApk.url;
        }
        return docUrl || envUrl || effectiveApk.url;
      })(),
      androidApkBundledVersion: effectiveApk.versionName || '',
      androidVersionCode: effectiveApk.versionCode || 0,
      androidApkSizeBytes: effectiveApk.sizeBytes,
      androidApkSha256: effectiveApk.sha256,
      androidApkSource: effectiveApk.source,
      androidReleaseTag: effectiveApk.releaseTag,
      iosAppStoreUrl: releaseDoc?.iosAppStoreUrl || String(process.env.IOS_APP_STORE_URL || '').trim(),
      publishedAtMs: releaseDoc?.publishedAtMs || 0,
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/mobile-app/ios-store-lookup', async (req: Request, res: Response) => {
    const requestedBundleId =
      typeof req.query.bundleId === 'string' && req.query.bundleId.trim()
        ? req.query.bundleId.trim()
        : String(process.env.IOS_BUNDLE_ID || 'app.qismatdraw.mobile').trim();
    const safeBundleId = /^[A-Za-z0-9.-]{3,120}$/.test(requestedBundleId)
      ? requestedBundleId
      : 'app.qismatdraw.mobile';
    const rawCountry =
      typeof req.query.country === 'string' && /^[a-z]{2}$/i.test(req.query.country.trim())
        ? req.query.country.trim().toLowerCase()
        : 'pk';

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const lookupUrl = `https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(
        safeBundleId
      )}&country=${encodeURIComponent(rawCountry)}`;
      const resp = await fetch(lookupUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!resp.ok) {
        res.json({ ok: false, found: false, bundleId: safeBundleId, country: rawCountry });
        return;
      }
      const data = (await resp.json()) as {
        resultCount?: number;
        results?: Array<{
          version?: string;
          trackViewUrl?: string;
          releaseNotes?: string;
          trackName?: string;
          minimumOsVersion?: string;
          currentVersionReleaseDate?: string;
        }>;
      };
      const entry = Array.isArray(data.results) ? data.results[0] : undefined;
      if (!entry || !entry.version) {
        res.json({ ok: true, found: false, bundleId: safeBundleId, country: rawCountry });
        return;
      }
      res.json({
        ok: true,
        found: true,
        bundleId: safeBundleId,
        country: rawCountry,
        version: normalizeServerSemver(entry.version) || String(entry.version).trim(),
        trackViewUrl: typeof entry.trackViewUrl === 'string' ? entry.trackViewUrl : '',
        releaseNotes: typeof entry.releaseNotes === 'string' ? entry.releaseNotes.slice(0, 1500) : '',
        trackName: typeof entry.trackName === 'string' ? entry.trackName : 'QismatDraw',
        minimumOsVersion: typeof entry.minimumOsVersion === 'string' ? entry.minimumOsVersion : '',
        currentVersionReleaseDate:
          typeof entry.currentVersionReleaseDate === 'string'
            ? entry.currentVersionReleaseDate
            : '',
      });
    } catch {
      res.json({ ok: false, found: false, bundleId: safeBundleId, country: rawCountry });
    } finally {
      clearTimeout(timer);
    }
  });

  app.get('/api/mobile-app/config', async (req: Request, res: Response) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const [releaseDoc, effectiveApk] = await Promise.all([
      hydrateAppReleaseFromFirestore(force),
      resolveEffectiveAndroidApkInfo(force),
    ]);
    const webMeta = readBuiltWebVersionMeta();
    const envApkUrl = String(process.env.ANDROID_APK_URL || '').trim();
    const androidApkUrl = envApkUrl || effectiveApk.url;
    const androidApkAvailable = Boolean(androidApkUrl);
    const fallbackAppVersion = String(process.env.MOBILE_APP_VERSION || '1.0.9').trim();
    const effectiveAndroidApkVersion = envApkUrl
      ? releaseDoc?.androidVersion || fallbackAppVersion
      : effectiveApk.versionName || releaseDoc?.androidVersion || fallbackAppVersion;

    const envIpaUrl = String(process.env.IOS_IPA_URL || '').trim();
    const localIpa = resolveLocalPackage('.ipa');
    const iosIpaUrl =
      envIpaUrl || (localIpa.filename ? `/downloads/${encodeURIComponent(localIpa.filename)}` : '');
    const iosIpaAvailable = Boolean(iosIpaUrl);

    const localIosProfile = resolveLocalPackage('.mobileconfig');
    const iosProfileUrl = localIosProfile.filename
      ? `/downloads/${encodeURIComponent(localIosProfile.filename)}`
      : '';
    const iosProfileAvailable = Boolean(iosProfileUrl);
    const pkgId = String(process.env.ANDROID_PACKAGE_ID || 'app.qismatdraw.mobile').trim();

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      config: {
        appName: 'QismatDraw',
        androidPackageId: pkgId,
        iosBundleId: String(process.env.IOS_BUNDLE_ID || 'app.qismatdraw.mobile').trim(),
        androidApkUrl,
        androidApkAvailable,
        androidApkSizeBytes: effectiveApk.sizeBytes,
        androidApkSha256: effectiveApk.sha256,
        androidApkSource: envApkUrl ? 'hosted_apk' : effectiveApk.source,
        androidReleaseTag: effectiveApk.releaseTag,
        androidVersionCode: effectiveApk.versionCode || 0,
        androidApkVersion: effectiveAndroidApkVersion,
        androidApkBundledVersion: effectiveApk.versionName || effectiveAndroidApkVersion,
        androidPlayStoreUrl: releaseDoc?.androidPlayStoreUrl || '',
        iosAppVersion: releaseDoc?.iosVersion || fallbackAppVersion,
        iosAppStoreUrl:
          releaseDoc?.iosAppStoreUrl || String(process.env.IOS_APP_STORE_URL || '').trim(),
        webVersion: releaseDoc?.webVersion || webMeta.version,
        webBuildId: webMeta.buildId,
        minSupportedVersion: releaseDoc?.minSupportedVersion || '1.0.0',
        mandatoryUpdate: releaseDoc?.mandatory === true,
        releaseNotes: releaseDoc?.releaseNotes || '',
        publishedReleaseId:
          releaseDoc?.publishedReleaseId ||
          `rel_${(releaseDoc?.latestVersion || fallbackAppVersion).replace(/\./g, '_')}`,
        minAndroidVersion: '6.0',
        minIosVersion: '12.0',
        iosIpaUrl,
        iosIpaAvailable,
        iosIpaSizeBytes: localIpa.sizeBytes,
        iosProfileUrl,
        iosProfileAvailable,
        iosProfileSizeBytes: localIosProfile.sizeBytes,
        downloadPath: '/download',
        authBridgeAvailable: true,
        authBridgePath: '/mobile-google-auth',
      },
    });
  });

  app.options('/downloads/:filename', (req: Request, res: Response) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin && isAllowedCorsOrigin(reqOrigin, req)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
    }
    res.status(204).end();
  });

  const serveDownloadPackage = async (req: Request, res: Response, isHead: boolean) => {
    const rawName = path.basename(String(req.params.filename || '').trim());
    if (!rawName || rawName.includes('..') || !/\.(?:apk|ipa|mobileconfig)$/i.test(rawName)) {
      res.status(404).send('Mobile package not found.');
      return;
    }
    const lowerName = rawName.toLowerCase();
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin && isAllowedCorsOrigin(reqOrigin, req)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Length, Content-Range, Accept-Ranges, Content-Disposition'
      );
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    // Always serve the latest verified GitHub Release APK instead of the stale local v1.0.9 file.
    if (lowerName === 'qismatdraw.apk' && req.query.local !== '1') {
      try {
        const effectiveApk = await resolveEffectiveAndroidApkInfo(false);
        if (
          effectiveApk.source === 'github_release' &&
          effectiveApk.url &&
          /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(effectiveApk.url)
        ) {
          res.redirect(302, effectiveApk.url);
          return;
        }
      } catch {
        // Fall through to local APK file if GitHub metadata lookup fails
      }
    }

    const targetPath = path.resolve(mobileDownloadsDir, rawName);
    if (!targetPath.startsWith(`${mobileDownloadsDir}${path.sep}`) || !fs.existsSync(targetPath)) {
      res.status(404).send('Mobile package not found.');
      return;
    }
    res.setHeader('Accept-Ranges', 'bytes');
    const expectedExt = path.extname(lowerName);
    const requestedFilenameRaw =
      typeof req.query.filename === 'string' ? path.basename(req.query.filename.trim()) : '';
    const safeDownloadFilename =
      requestedFilenameRaw &&
      /^[A-Za-z0-9._-]{1,100}$/.test(requestedFilenameRaw) &&
      requestedFilenameRaw.toLowerCase().endsWith(expectedExt)
        ? requestedFilenameRaw
        : rawName;
    if (lowerName.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    } else if (lowerName.endsWith('.mobileconfig')) {
      res.setHeader('Content-Type', 'application/x-apple-aspen-config');
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename}"`);

    if (lowerName.endsWith('.mobileconfig')) {
      try {
        const xmlRaw = fs.readFileSync(targetPath, 'utf8');
        let resolvedOrigin = resolvePublicOriginFromRequest(req);
        if (resolvedOrigin) {
          resolvedOrigin = resolvedOrigin.replace('://ais-dev-', '://ais-pre-').replace(/\/+$/, '');
        }
        const safeWebClipUrl =
          resolvedOrigin &&
          !/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?$/i.test(resolvedOrigin)
            ? `${resolvedOrigin}/`
            : '';
        const xmlOut = safeWebClipUrl
          ? xmlRaw.replace(
              /(<key>URL<\/key>\s*<string>)[^<]+(<\/string>)/i,
              `$1${escapeHtmlAttr(safeWebClipUrl)}$2`
            )
          : xmlRaw;
        const buf = Buffer.from(xmlOut, 'utf8');
        res.setHeader('Content-Length', String(buf.byteLength));
        if (isHead) {
          res.status(200).end();
          return;
        }
        res.status(200).send(buf);
        return;
      } catch {
        // Fall through to standard file serving
      }
    }

    if (isHead) {
      const stat = fs.statSync(targetPath);
      res.setHeader('Content-Length', String(stat.size));
      res.status(200).end();
      return;
    }
    res.sendFile(targetPath);
  };

  app.head('/downloads/:filename', (req: Request, res: Response) => {
    void serveDownloadPackage(req, res, true);
  });

  app.get('/downloads/:filename', (req: Request, res: Response) => {
    void serveDownloadPackage(req, res, false);
  });

  app.get('/mobile-google-auth', (req: Request, res: Response) => {
    let clientCfg: {
      apiKey?: string;
      authDomain?: string;
      projectId?: string;
      appId?: string;
    } = {};
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        clientCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as typeof clientCfg;
      }
    } catch {
      clientCfg = {};
    }

    const fbConfigPayload = {
      apiKey: String(clientCfg.apiKey || FIREBASE_WEB_API_KEY || '').trim(),
      authDomain: String(
        clientCfg.authDomain ||
          (clientCfg.projectId ? `${clientCfg.projectId}.firebaseapp.com` : '')
      ).trim(),
      projectId: String(clientCfg.projectId || FIREBASE_PROJECT_ID || '').trim(),
      appId: String(clientCfg.appId || '').trim(),
    };
    const isReauth = String(req.query.action || '').trim().toLowerCase() === 'reauth';
    const safeFbJson = JSON.stringify(fbConfigPayload).replace(/</g, '\\u003c');

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.type('html').send(`<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>QismatDraw — Google Sign-In</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100dvh;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: linear-gradient(160deg, #04145E 0%, #0B227A 60%, #162F94 100%);
        color: #111827;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .card {
        width: 100%;
        max-width: 400px;
        background: #FFFFFF;
        border-radius: 26px;
        overflow: hidden;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
      }
      .hero {
        background: linear-gradient(135deg, #FF2A6D 0%, #FA265A 55%, #F43F5E 100%);
        color: #FFFFFF;
        text-align: center;
        padding: 24px 20px 22px;
      }
      .brand {
        font-size: 24px;
        font-weight: 900;
        letter-spacing: -0.02em;
      }
      .subtitle {
        margin-top: 6px;
        font-size: 13px;
        font-weight: 700;
        color: rgba(255, 255, 255, 0.94);
      }
      .body {
        padding: 24px 22px 26px;
        text-align: center;
      }
      .desc {
        margin: 0 0 18px;
        font-size: 13.5px;
        line-height: 1.5;
        color: #4B5563;
      }
      .btn-primary {
        width: 100%;
        min-height: 50px;
        border: 0;
        border-radius: 9999px;
        background: #111827;
        color: #FFFFFF;
        font-size: 14.5px;
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 12px 18px;
        text-decoration: none;
      }
      .btn-primary:disabled {
        opacity: 0.65;
        cursor: default;
      }
      .btn-secondary {
        margin-top: 12px;
        display: inline-block;
        font-size: 13px;
        font-weight: 600;
        color: #4F46E5;
        text-decoration: none;
        padding: 8px 12px;
      }
      .status {
        margin-top: 14px;
        padding: 10px 12px;
        border-radius: 12px;
        font-size: 12.5px;
        line-height: 1.45;
        display: none;
        text-align: left;
      }
      .status.error {
        display: block;
        background: #FEF2F2;
        border: 1px solid #FECACA;
        color: #B91C1C;
      }
      .status.info {
        display: block;
        background: #EEF2FF;
        border: 1px solid #C7D2FE;
        color: #312ECB;
      }
      .hidden { display: none !important; }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="hero">
        <div class="brand">QismatDraw</div>
        <div class="subtitle">${isReauth ? 'VERIFY GOOGLE ACCOUNT' : 'GOOGLE SIGN-IN'}</div>
      </div>
      <div class="body">
        <p class="desc" id="descText">
          ${
            isReauth
              ? 'Tap below to confirm your Google account and return safely to the QismatDraw app.'
              : 'Tap below to select your Google account in Chrome and return automatically to the QismatDraw app.'
          }
        </p>
        <button type="button" class="btn-primary" id="googleBtn">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"/>
          </svg>
          <span id="googleBtnLabel">Continue with Google</span>
        </button>
        <a id="returnAppBtn" href="qismatdraw://auth-callback#error=cancelled" class="btn-primary hidden">
          Open QismatDraw App
        </a>
        <div id="statusBox" class="status"></div>
        <div>
          <a id="cancelLink" href="qismatdraw://auth-callback#error=cancelled" class="btn-secondary">
            Cancel &amp; Return to App
          </a>
        </div>
      </div>
    </main>
    <script type="module">
      import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
      import {
        getAuth,
        getRedirectResult,
        GoogleAuthProvider,
        signInWithPopup,
        signInWithRedirect,
      } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';

      const fbConfig = ${safeFbJson};
      const btn = document.getElementById('googleBtn');
      const btnLabel = document.getElementById('googleBtnLabel');
      const statusBox = document.getElementById('statusBox');
      const returnAppBtn = document.getElementById('returnAppBtn');

      const showStatus = (msg, type) => {
        statusBox.textContent = msg;
        statusBox.className = 'status ' + type;
      };

      const completeWithAuthResult = (result) => {
        const cred = GoogleAuthProvider.credentialFromResult(result);
        const idToken = cred?.idToken || '';
        const accessToken = cred?.accessToken || '';
        if (!idToken && !accessToken) {
          throw new Error('Google did not return a verification token. Please try again.');
        }
        const hashParams = new URLSearchParams();
        if (idToken) hashParams.set('id_token', idToken);
        if (accessToken) hashParams.set('access_token', accessToken);
        const callbackUrl = 'qismatdraw://auth-callback#' + hashParams.toString();

        showStatus('Verified! Returning you to the QismatDraw app...', 'info');
        btn.classList.add('hidden');
        returnAppBtn.href = callbackUrl;
        returnAppBtn.classList.remove('hidden');
        window.location.replace(callbackUrl);
      };

      let auth = null;
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });

      try {
        if (!fbConfig.apiKey || !fbConfig.authDomain) {
          throw new Error('Missing Google authentication configuration.');
        }
        const app = initializeApp(fbConfig);
        auth = getAuth(app);
        getRedirectResult(auth)
          .then((redirectResult) => {
            if (redirectResult && redirectResult.user) {
              completeWithAuthResult(redirectResult);
            }
          })
          .catch((redirectErr) => {
            if (redirectErr?.message) {
              showStatus(redirectErr.message, 'error');
            }
          });
      } catch (err) {
        showStatus('Unable to initialize authentication: ' + (err?.message || 'Unknown error'), 'error');
        btn.disabled = true;
      }

      btn.addEventListener('click', async () => {
        if (!auth) return;
        statusBox.className = 'status';
        btn.disabled = true;
        btnLabel.textContent = 'Opening Google...';
        try {
          const result = await signInWithPopup(auth, provider);
          completeWithAuthResult(result);
        } catch (err) {
          const code = err?.code || '';
          if (
            code === 'auth/popup-blocked' ||
            code === 'auth/operation-not-supported-in-this-environment' ||
            code === 'auth/web-storage-unsupported' ||
            code === 'auth/internal-error'
          ) {
            try {
              btnLabel.textContent = 'Redirecting to Google...';
              await signInWithRedirect(auth, provider);
              return;
            } catch (redirErr) {
              showStatus(redirErr?.message || 'Google sign-in redirect failed. Please try again.', 'error');
            }
          } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
            showStatus('Google window was closed before completing. Tap Continue with Google to try again.', 'error');
          } else {
            showStatus(err?.message || 'Google sign-in failed. Please try again.', 'error');
          }
          btn.disabled = false;
          btnLabel.textContent = 'Continue with Google';
        }
      });
    </script>
  </body>
</html>`);
  });

  app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
    const packageName = String(process.env.ANDROID_PACKAGE_ID || 'app.qismatdraw.mobile').trim();
    const rawFingerprints = String(process.env.ANDROID_SHA256_FINGERPRINT || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawFingerprints.length === 0) {
      try {
        const certPath = path.resolve(process.cwd(), '.data', 'android-signing', 'release-cert.der');
        if (fs.existsSync(certPath)) {
          const hex = crypto.createHash('sha256').update(fs.readFileSync(certPath)).digest('hex').toUpperCase();
          const formatted = hex.match(/.{2}/g)?.join(':') || '';
          if (formatted) rawFingerprints.push(formatted);
        }
      } catch {
        // Ignore if signing certificate is not provisioned yet
      }
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: rawFingerprints,
        },
      },
    ]);
  });

  app.get('/.well-known/apple-app-site-association', (_req: Request, res: Response) => {
    const teamId = String(process.env.APPLE_TEAM_ID || 'TEAMID').trim();
    const bundleId = String(process.env.IOS_BUNDLE_ID || 'app.qismatdraw.mobile').trim();
    const appId = `${teamId}.${bundleId}`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({
      applinks: {
        apps: [],
        details: [
          {
            appID: appId,
            paths: ['/', '/download', '/app', '/p/*', '/w/*', '/prize/*', '/winner/*'],
          },
        ],
      },
      webcredentials: {
        apps: [appId],
      },
    });
  });

  app.post('/api/push/register', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        token?: unknown;
        platform?: unknown;
        userId?: unknown;
      };
      const token = typeof body.token === 'string' ? body.token.trim().slice(0, 512) : '';
      const rawPlatform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : 'web';
      const platform =
        rawPlatform === 'android' || rawPlatform === 'ios' || rawPlatform === 'web'
          ? rawPlatform
          : 'web';
      if (!token) {
        res.status(400).json({ error: 'Valid push device token is required.' });
        return;
      }

      let verifiedUid = '';
      if (req.headers['x-firebase-auth'] || req.headers.authorization) {
        const authCheck = await verifyFirebaseUserRequest(req);
        if (authCheck.ok) {
          verifiedUid = authCheck.uid;
        }
      }

      const dataDir = path.dirname(pushDevicesFile);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      let existing: Array<{
        token: string;
        platform: string;
        uid: string;
        updatedAt: string;
      }> = [];
      try {
        if (fs.existsSync(pushDevicesFile)) {
          const parsed = JSON.parse(fs.readFileSync(pushDevicesFile, 'utf8'));
          if (Array.isArray(parsed)) existing = parsed;
        }
      } catch {
        existing = [];
      }

      const filtered = existing.filter((d) => d && d.token !== token).slice(-999);
      filtered.push({
        token,
        platform,
        uid: verifiedUid,
        updatedAt: new Date().toISOString(),
      });
      const tmpPath = `${pushDevicesFile}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(filtered, null, 2), 'utf8');
      fs.renameSync(tmpPath, pushDevicesFile);
      res.json({ ok: true, platform });
    } catch {
      res.status(500).json({ error: 'Unable to register push device.' });
    }
  });

  app.post('/api/push/broadcast-update', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body || {}) as {
        version?: unknown;
        latestVersion?: unknown;
        title?: unknown;
        message?: unknown;
        releaseNotes?: unknown;
        mandatory?: unknown;
        releaseId?: unknown;
      };
      const version =
        normalizeServerSemver(body.version) ||
        normalizeServerSemver(body.latestVersion) ||
        '1.0.9';
      const isMandatory = body.mandatory === true;
      const customNotes =
        typeof body.message === 'string' && body.message.trim()
          ? body.message.trim().slice(0, 500)
          : typeof body.releaseNotes === 'string' && body.releaseNotes.trim()
            ? body.releaseNotes.trim().slice(0, 500)
            : '';
      const title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 120)
          : isMandatory
            ? `Important Qismat Draw Update (v${version})`
            : `New Qismat Draw v${version} Available!`;
      const message =
        customNotes ||
        `A new version of Qismat Draw (v${version}) is now available. Update now for the latest improvements.`;
      const releaseId =
        typeof body.releaseId === 'string' && body.releaseId.trim()
          ? body.releaseId.trim().slice(0, 64)
          : `rel_${version.replace(/\./g, '_')}`;

      let devices: Array<{ token: string; platform: string; uid: string; updatedAt: string }> = [];
      try {
        if (fs.existsSync(pushDevicesFile)) {
          const parsed = JSON.parse(fs.readFileSync(pushDevicesFile, 'utf8'));
          if (Array.isArray(parsed)) {
            devices = parsed.filter(
              (d): d is { token: string; platform: string; uid: string; updatedAt: string } =>
                Boolean(d && typeof d.token === 'string' && d.token.trim())
            );
          }
        }
      } catch {
        devices = [];
      }

      // Deduplicate by token
      const uniqueDevices = Array.from(
        new Map(devices.map((d) => [d.token, d])).values()
      );
      const nativeFcmTokensAll = uniqueDevices
        .filter(
          (d) =>
            !d.token.startsWith('web-browser-') &&
            !d.token.startsWith('android-native-') &&
            !d.token.startsWith('ios-native-')
        )
        .map((d) => d.token);
      const webDeviceCount = uniqueDevices.filter((d) => d.token.startsWith('web-browser-')).length;

      // Per-release server-side deduplication so re-broadcasting never double-notifies the same token
      const broadcastLogFile = path.join(path.dirname(pushDevicesFile), 'push-broadcast-log.json');
      let broadcastLog: Record<string, string[]> = {};
      try {
        if (fs.existsSync(broadcastLogFile)) {
          const parsed = JSON.parse(fs.readFileSync(broadcastLogFile, 'utf8'));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            broadcastLog = parsed as Record<string, string[]>;
          }
        }
      } catch {
        broadcastLog = {};
      }
      const alreadySentSet = new Set(Array.isArray(broadcastLog[releaseId]) ? broadcastLog[releaseId] : []);
      const nativeFcmTokens = nativeFcmTokensAll.filter((t) => !alreadySentSet.has(t));
      const skippedDuplicateTokens = nativeFcmTokensAll.length - nativeFcmTokens.length;

      const fcmServerKey = isConfiguredEnvValue(process.env.FCM_SERVER_KEY)
        ? process.env.FCM_SERVER_KEY.trim()
        : '';
      let fcmDispatched = 0;
      let fcmFailed = 0;
      const newlySentTokens: string[] = [];

      if (fcmServerKey && nativeFcmTokens.length > 0) {
        // Batch up to 500 tokens per FCM legacy HTTP call
        for (let i = 0; i < nativeFcmTokens.length; i += 500) {
          const batch = nativeFcmTokens.slice(i, i + 500);
          try {
            const resp = await fetch('https://fcm.googleapis.com/fcm/send', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `key=${fcmServerKey}`,
              },
              body: JSON.stringify({
                registration_ids: batch,
                notification: { title, body: message },
                data: {
                  type: 'app_update',
                  version,
                  releaseId,
                  url: '/download',
                },
              }),
              signal: AbortSignal.timeout(6000),
            });
            if (resp.ok) {
              const payload = (await resp.json().catch(() => ({}))) as {
                success?: number;
                failure?: number;
                results?: Array<{ message_id?: string; error?: string }>;
              };
              fcmDispatched += typeof payload.success === 'number' ? payload.success : batch.length;
              fcmFailed += typeof payload.failure === 'number' ? payload.failure : 0;
              if (Array.isArray(payload.results) && payload.results.length === batch.length) {
                payload.results.forEach((r, idx) => {
                  if (!r?.error) newlySentTokens.push(batch[idx]);
                });
              } else if ((payload.failure || 0) === 0) {
                newlySentTokens.push(...batch);
              }
            } else {
              fcmFailed += batch.length;
            }
          } catch {
            fcmFailed += batch.length;
          }
        }
      }

      if (newlySentTokens.length > 0) {
        try {
          newlySentTokens.forEach((t) => alreadySentSet.add(t));
          broadcastLog[releaseId] = Array.from(alreadySentSet);
          const dataDir = path.dirname(broadcastLogFile);
          if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
          const tmpPath = `${broadcastLogFile}.tmp`;
          fs.writeFileSync(tmpPath, JSON.stringify(broadcastLog, null, 2), 'utf8');
          fs.renameSync(tmpPath, broadcastLogFile);
        } catch {
          // Non-fatal log write failure
        }
      }

      // Invalidate cached appRelease so next /api/app-version call reads latest immediately
      cachedAppReleaseDoc.fetchedAtMs = 0;

      res.json({
        ok: true,
        releaseId,
        version,
        registeredDevices: uniqueDevices.length,
        webOptInDevices: webDeviceCount,
        nativePushTokens: nativeFcmTokensAll.length,
        skippedDuplicateTokens,
        fcmConfigured: Boolean(fcmServerKey),
        pushConfigured: Boolean(fcmServerKey),
        fcmDispatched,
        sentCount: fcmDispatched,
        fcmFailed,
      });
    } catch {
      res.status(500).json({ error: 'Unable to dispatch push broadcast.' });
    }
  });

  // Centralized Build & Update All Apps orchestration (admin-only; credentials remain strictly server-side)
  const appBuildsOrchestrator = new AppBuildsOrchestrator({
    storeFilePath: path.join(path.dirname(pushDevicesFile), 'app-build-batches.json'),
    readDefaultVersion: () => readBuiltWebVersionMeta().version,
    readHostedApkVersion: () => {
      const localApk = resolveLocalPackage('.apk');
      return extractApkManifestVersionName(
        localApk.fullPath,
        localApk.sizeBytes,
        localApk.mtimeMs
      );
    },
    onAndroidReleaseSucceeded: () => {
      cachedGithubAndroidRelease = { release: null, fetchedAtMs: 0 };
    },
  });

  const handleAdminBuildTrigger = async (
    req: Request,
    res: Response,
    forcedPlatforms?: Array<'android' | 'ios'>
  ) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body || {}) as {
        version?: unknown;
        autoIncrement?: unknown;
        platforms?: unknown;
        exportMethod?: unknown;
        uploadToTestflight?: unknown;
      };
      const isAndroidOnly = forcedPlatforms?.length === 1 && forcedPlatforms[0] === 'android';
      const autoIncrement =
        typeof body.autoIncrement === 'boolean' ? body.autoIncrement : isAndroidOnly;
      const result = await appBuildsOrchestrator.triggerAll({
        version: typeof body.version === 'string' ? body.version : undefined,
        autoIncrement,
        platforms: forcedPlatforms ?? body.platforms,
        exportMethod: typeof body.exportMethod === 'string' ? body.exportMethod : undefined,
        uploadToTestflight: body.uploadToTestflight === true,
        requestedByEmail: authCheck.email,
        requestedByUid: authCheck.uid,
      });
      if (!result.ok) {
        res.status(result.status).json({
          ok: false,
          error: result.error,
          ...(result.configured !== undefined ? { configured: result.configured } : {}),
          ...(result.missingPrerequisites ? { missingPrerequisites: result.missingPrerequisites } : {}),
          ...(result.activeBatch ? { activeBatch: result.activeBatch } : {}),
        });
        return;
      }
      res.status(result.status).json({
        ok: true,
        batch: result.batch,
        history: result.history,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to trigger app build workflows.' });
    }
  };

  app.post('/api/builds/trigger-all', async (req: Request, res: Response) => {
    await handleAdminBuildTrigger(req, res);
  });

  app.post('/api/builds/trigger-android', async (req: Request, res: Response) => {
    await handleAdminBuildTrigger(req, res, ['android']);
  });

  app.post('/api/builds/trigger-ios', async (req: Request, res: Response) => {
    await handleAdminBuildTrigger(req, res, ['ios']);
  });

  app.get('/api/builds/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const force = req.query.force === '1' || req.query.force === 'true';
      const statusPayload = await appBuildsOrchestrator.getStatus(force);
      res.json(statusPayload);
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to read build status.' });
    }
  });

  app.get('/api/builds/:batchId', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const force = req.query.force !== '0' && req.query.force !== 'false';
      const result = await appBuildsOrchestrator.getBatchById(String(req.params.batchId || ''), force);
      if (!result.ok) {
        res.status(result.status).json({ ok: false, error: result.error });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to read build batch details.' });
    }
  });

  app.get('/api/public/prizes', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const prizes = await fetchPublicPrizesList(3500);
    res.json({ prizes, serverNowMs: Date.now(), scheduleRevision: liveScheduleRevision });
  });

  interface PersistedAppearanceConfig {
    ticketPriceColor?: string;
    buyButtonColor?: string;
    textColor?: string;
    ticketPriceFontFamily?: string;
    ticketPriceFontWeight?: string;
    ticketPriceItalic?: boolean;
    ticketPriceSize?: string;
    appFontStyle?: string;
    appFontScale?: string;
    appFontWeight?: string;
    headingFontSizePx?: number;
    subtitleFontSizePx?: number;
    paragraphFontSizePx?: number;
    buttonFontSizePx?: number;
    buttonPriceTextSizePx?: number;
    labelFontSizePx?: number;
    navFontSizePx?: number;
    lineHeight?: number;
    letterSpacingEm?: number;
    mobileFontScale?: number;
    tabletFontScale?: number;
    themeRevision?: number;
    prizeCurrencyEnabled?: boolean;
    prizeCurrencyCode?: string;
    prizeCurrencyCustomRate?: number;
    showAllCountryCurrencies?: boolean;
    updatedAtMs: number;
  }

  const APPEARANCE_HEX_RE = /^#[0-9A-Fa-f]{6}$/;
  const APPEARANCE_FONT_FAMILIES = new Set(['mono', 'sans', 'display', 'serif', 'condensed']);
  const APPEARANCE_PRICE_WEIGHTS = new Set(['semibold', 'bold', 'extrabold', 'black']);
  const APPEARANCE_PRICE_SIZES = new Set(['normal', 'large']);
  const APPEARANCE_APP_FONTS = new Set([
    'default',
    'outfit',
    'editorial',
    'condensed',
    'inter',
    'poppins',
    'roboto',
    'montserrat',
    'lato',
    'merriweather',
  ]);
  const APPEARANCE_SCALES = new Set(['xs', 'sm', 'md', 'lg', 'xl']);
  const APPEARANCE_WEIGHTS = new Set(['light', 'regular', 'medium', 'bold']);

  const sanitizeAppearancePayload = (
    raw: Record<string, unknown>,
    updatedAtMsHint = 0
  ): PersistedAppearanceConfig => {
    const pickHex = (key: string): string | undefined => {
      const v = typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
      return APPEARANCE_HEX_RE.test(v) ? v.toUpperCase() : undefined;
    };
    const pickEnum = (key: string, allowed: Set<string>): string | undefined => {
      const v = typeof raw[key] === 'string' ? (raw[key] as string).trim() : '';
      return allowed.has(v) ? v : undefined;
    };
    const pickBool = (key: string): boolean | undefined =>
      typeof raw[key] === 'boolean' ? (raw[key] as boolean) : undefined;
    const pickNum = (key: string, min: number, max: number, decimals = 2): number | undefined => {
      const n = typeof raw[key] === 'number' ? (raw[key] as number) : Number(raw[key]);
      if (!Number.isFinite(n)) return undefined;
      const clamped = Math.max(min, Math.min(max, n));
      const factor = Math.pow(10, decimals);
      return Math.round(clamped * factor) / factor;
    };
    const rawCurrency =
      typeof raw.prizeCurrencyCode === 'string'
        ? raw.prizeCurrencyCode.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3)
        : '';
    const themeRevision = pickNum('themeRevision', 0, Number.MAX_SAFE_INTEGER, 0);
    const updatedAtCandidate = Math.max(
      Number.isFinite(updatedAtMsHint) ? updatedAtMsHint : 0,
      typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) ? raw.updatedAtMs : 0,
      typeof themeRevision === 'number' ? themeRevision : 0
    );
    const cleaned: PersistedAppearanceConfig = {
      updatedAtMs: updatedAtCandidate,
    };
    const assign = <K extends keyof PersistedAppearanceConfig>(
      key: K,
      value: PersistedAppearanceConfig[K] | undefined
    ) => {
      if (value !== undefined) cleaned[key] = value;
    };
    assign('ticketPriceColor', pickHex('ticketPriceColor'));
    assign('buyButtonColor', pickHex('buyButtonColor'));
    assign('textColor', pickHex('textColor'));
    assign('ticketPriceFontFamily', pickEnum('ticketPriceFontFamily', APPEARANCE_FONT_FAMILIES));
    assign('ticketPriceFontWeight', pickEnum('ticketPriceFontWeight', APPEARANCE_PRICE_WEIGHTS));
    assign('ticketPriceItalic', pickBool('ticketPriceItalic'));
    assign('ticketPriceSize', pickEnum('ticketPriceSize', APPEARANCE_PRICE_SIZES));
    assign('appFontStyle', pickEnum('appFontStyle', APPEARANCE_APP_FONTS));
    assign('appFontScale', pickEnum('appFontScale', APPEARANCE_SCALES));
    assign('appFontWeight', pickEnum('appFontWeight', APPEARANCE_WEIGHTS));
    assign('headingFontSizePx', pickNum('headingFontSizePx', 14, 48, 0));
    assign('subtitleFontSizePx', pickNum('subtitleFontSizePx', 12, 34, 0));
    assign('paragraphFontSizePx', pickNum('paragraphFontSizePx', 10, 26, 0));
    assign('buttonFontSizePx', pickNum('buttonFontSizePx', 10, 26, 0));
    assign('buttonPriceTextSizePx', pickNum('buttonPriceTextSizePx', 10, 30, 0));
    assign('labelFontSizePx', pickNum('labelFontSizePx', 9, 22, 0));
    assign('navFontSizePx', pickNum('navFontSizePx', 10, 24, 0));
    assign('lineHeight', pickNum('lineHeight', 1.0, 2.4, 2));
    assign('letterSpacingEm', pickNum('letterSpacingEm', -0.05, 0.25, 3));
    assign('mobileFontScale', pickNum('mobileFontScale', 0.7, 1.4, 2));
    assign('tabletFontScale', pickNum('tabletFontScale', 0.75, 1.4, 2));
    assign('themeRevision', themeRevision);
    assign('prizeCurrencyEnabled', pickBool('prizeCurrencyEnabled'));
    assign('prizeCurrencyCode', rawCurrency.length === 3 ? rawCurrency : undefined);
    assign('prizeCurrencyCustomRate', pickNum('prizeCurrencyCustomRate', 0, 100000, 4));
    assign('showAllCountryCurrencies', pickBool('showAllCountryCurrencies'));
    return cleaned;
  };

  const loadPersistedAppearanceConfig = (): PersistedAppearanceConfig | null => {
    try {
      if (fs.existsSync(appearanceConfigFile)) {
        const parsed = JSON.parse(fs.readFileSync(appearanceConfigFile, 'utf8')) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object') {
          return sanitizeAppearancePayload(parsed);
        }
      }
    } catch {
      // Ignore corrupt appearance cache file
    }
    return null;
  };

  let persistedAppearanceConfig: PersistedAppearanceConfig | null = loadPersistedAppearanceConfig();

  const savePersistedAppearanceConfig = (next: PersistedAppearanceConfig): void => {
    persistedAppearanceConfig = next;
    try {
      const tmpFile = `${appearanceConfigFile}.tmp.${process.pid}`;
      fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2), 'utf8');
      fs.renameSync(tmpFile, appearanceConfigFile);
    } catch {
      try {
        fs.writeFileSync(appearanceConfigFile, JSON.stringify(next, null, 2), 'utf8');
      } catch (err) {
        console.warn('Unable to persist appearance config:', err instanceof Error ? err.message : err);
      }
    }
  };

  app.get('/api/public/appearance', async (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    let firestoreAppearance: PersistedAppearanceConfig | null = null;

    if (firebaseClientConfig.projectId && firebaseClientConfig.apiKey) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          firebaseClientConfig.projectId
        )}/databases/${encodeURIComponent(
          firebaseClientConfig.databaseId
        )}/documents/settings/paymentConfig?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`;
        const resp = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (resp.ok) {
          const docJson = (await resp.json()) as {
            updateTime?: string;
            fields?: Record<string, unknown>;
          };
          const f = docJson?.fields || {};
          const rawObj: Record<string, unknown> = {};
          for (const key of Object.keys(f)) {
            rawObj[key] = parseFirestoreValue(f[key]);
          }
          const rawUpdated = rawObj.updatedAt;
          const updatedIso =
            typeof rawUpdated === 'string'
              ? rawUpdated
              : typeof docJson?.updateTime === 'string'
                ? docJson.updateTime
                : '';
          const updatedAtMs = updatedIso ? Date.parse(updatedIso) : 0;
          firestoreAppearance = sanitizeAppearancePayload(
            rawObj,
            Number.isFinite(updatedAtMs) ? updatedAtMs : 0
          );
        }
      } catch {
        // Non-blocking fallback to persisted disk cache
      } finally {
        clearTimeout(timer);
      }
    }

    const disk = persistedAppearanceConfig;
    let chosen: PersistedAppearanceConfig | null = null;
    if (firestoreAppearance && disk) {
      chosen =
        firestoreAppearance.updatedAtMs >= disk.updatedAtMs
          ? firestoreAppearance
          : disk;
      if (firestoreAppearance.updatedAtMs > disk.updatedAtMs) {
        savePersistedAppearanceConfig(firestoreAppearance);
      }
    } else if (firestoreAppearance) {
      chosen = firestoreAppearance;
      savePersistedAppearanceConfig(firestoreAppearance);
    } else {
      chosen = disk;
    }

    res.json({
      appearance: chosen,
      updatedAtMs: chosen?.updatedAtMs || 0,
      themeRevision: chosen?.themeRevision || chosen?.updatedAtMs || 0,
    });
  });

  app.post('/api/appearance', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object'
        ? req.body
        : {}) as Record<string, unknown>;
      const nowMs = Date.now();
      const mergedRaw: Record<string, unknown> = {
        ...(persistedAppearanceConfig || {}),
        ...body,
        themeRevision: Math.max(
          nowMs,
          typeof body.themeRevision === 'number' && Number.isFinite(body.themeRevision)
            ? body.themeRevision
            : 0
        ),
        updatedAtMs: nowMs,
      };
      const sanitized = sanitizeAppearancePayload(mergedRaw, nowMs);
      savePersistedAppearanceConfig(sanitized);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json({
        ok: true,
        appearance: sanitized,
        updatedAtMs: sanitized.updatedAtMs,
        themeRevision: sanitized.themeRevision || sanitized.updatedAtMs,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to save appearance settings.',
      });
    }
  });

  app.get('/api/public/prize/:id', async (req: Request, res: Response) => {
    const cleanId = sanitizePublicPrizeKey(String(req.params.id || ''));
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }
    const prize = await fetchPublicPrizeByIdOrCode(cleanId, 4000);
    if (!prize) {
      res.status(404).json({ error: 'Shared campaign not found.' });
      return;
    }
    res.json({ prize });
  });

  app.get('/og-preview.jpg', (_req: Request, res: Response) => {
    const candidates = [
      path.resolve(__dirname, 'public', 'og-preview.jpg'),
      path.resolve(__dirname, 'dist', 'og-preview.jpg'),
      path.resolve(__dirname, 'public', 'assets', 'aistudio', 'image_8697492d__1__63d59c36.jpg'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.sendFile(candidate);
        return;
      }
    }
    res.status(404).send('Preview image not found.');
  });

  const sendRawOgImageResponse = (req: Request, res: Response, rawImg: string) => {
    const fallbackLogoPaths = [
      path.resolve(__dirname, 'public', 'og-preview.jpg'),
      path.resolve(__dirname, 'dist', 'og-preview.jpg'),
      path.resolve(__dirname, 'public', 'assets', 'aistudio', 'image_8697492d__1__63d59c36.jpg'),
    ];
    const sendFallbackLogo = () => {
      for (const fallbackLogoPath of fallbackLogoPaths) {
        if (fs.existsSync(fallbackLogoPath)) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.sendFile(fallbackLogoPath);
          return;
        }
      }
      res.status(404).send('Image not found.');
    };

    const trimmed = rawImg.trim();
    if (!trimmed) {
      sendFallbackLogo();
      return;
    }

    const dataMatch = trimmed.match(
      /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i
    );
    if (dataMatch) {
      const mime = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
      const imgBuf = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
      const userAgent = String(req.headers['user-agent'] || '');
      const isAndroidOrSocialCrawler =
        /whatsapp|viber|snapchat|signal|telegram|facebookexternalhit|facebot|meta-externalagent|googlemessages/i.test(
          userAgent
        );
      // Android WhatsApp / SMS link previewers drop og:image previews larger than ~300KB or in WebP format;
      // fall back to our 77KB branded 1200x630 JPEG card so Android link cards always render cleanly.
      if (isAndroidOrSocialCrawler && (imgBuf.length > 300 * 1024 || mime === 'image/webp')) {
        sendFallbackLogo();
        return;
      }
      if (imgBuf.length > 0 && imgBuf.length <= 5 * 1024 * 1024) {
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', String(imgBuf.length));
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(imgBuf);
        return;
      }
    }

    if (/^https?:\/\//i.test(trimmed)) {
      res.redirect(302, trimmed);
      return;
    }

    if (trimmed.startsWith('/') && !trimmed.includes('..')) {
      const cleanRel = trimmed.replace(/^\/+/, '');
      const candidateBases = [
        path.resolve(__dirname, 'public'),
        path.resolve(__dirname, 'dist'),
        path.resolve(__dirname),
      ];
      for (const baseDir of candidateBases) {
        const candidatePath = path.resolve(baseDir, cleanRel);
        if (
          candidatePath.startsWith(`${baseDir}${path.sep}`) &&
          fs.existsSync(candidatePath) &&
          fs.statSync(candidatePath).isFile()
        ) {
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.sendFile(candidatePath);
          return;
        }
      }
    }

    sendFallbackLogo();
  };

  app.get(['/api/public/prize/:id/og-image', '/api/public/prize/:id/og-image.jpg'], async (req: Request, res: Response) => {
    const cleanId = sanitizePublicPrizeKey(String(req.params.id || ''));
    if (!cleanId) {
      sendRawOgImageResponse(req, res, '');
      return;
    }
    try {
      const prize = await fetchPublicPrizeByIdOrCode(cleanId, 3500);
      sendRawOgImageResponse(req, res, prize?.imageUrl || '');
    } catch {
      sendRawOgImageResponse(req, res, '');
    }
  });

  app.get('/api/public/draw/:id', async (req: Request, res: Response) => {
    const cleanId = sanitizePublicPrizeKey(String(req.params.id || ''));
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid draw ID.' });
      return;
    }
    const draw = await fetchPublicDrawById(cleanId, 4000);
    if (!draw) {
      res.status(404).json({ error: 'Shared winner announcement not found.' });
      return;
    }
    res.json({ draw });
  });

  app.get(['/api/public/draw/:id/og-image', '/api/public/draw/:id/og-image.jpg'], async (req: Request, res: Response) => {
    const cleanId = sanitizePublicPrizeKey(String(req.params.id || ''));
    if (!cleanId) {
      sendRawOgImageResponse(req, res, '');
      return;
    }
    try {
      const draw = await fetchPublicDrawById(cleanId, 3500);
      sendRawOgImageResponse(req, res, draw?.prizeImageUrl || '');
    } catch {
      sendRawOgImageResponse(req, res, '');
    }
  });

  app.post('/api/share-config', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body || {}) as { publicAppUrl?: unknown };
      const rawUrl = typeof body.publicAppUrl === 'string' ? body.publicAppUrl.trim() : '';
      const normalized = rawUrl ? normalizeShareOrigin(rawUrl) : '';
      if (rawUrl && !normalized) {
        res.status(400).json({
          error:
            'Please enter a valid deployed public website URL (avoid private ais-dev- / ais-pre- preview URLs).',
        });
        return;
      }
      const nextConfig: PublicShareConfig = {
        publicAppUrl: normalized,
        updatedAt: new Date().toISOString(),
        updatedBy: authCheck.email,
      };
      persistShareConfig(nextConfig);
      res.json({ config: nextConfig });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to save public share URL.',
      });
    }
  });

  app.get('/api/payments/gateway-status', (_req: Request, res: Response) => {
    const safepayCfg = getSafepaySandboxEnv();
    const isProd = safepayCfg.environment === 'production' && safepayCfg.envValid;
    res.json({
      liveGatewayConfigured: isProd && safepayCfg.publicApiKeyConfigured && safepayCfg.secretKeyConfigured,
      livePaymentsDisabled: !isProd,
      environment: safepayCfg.environment,
      configured:
        safepayCfg.envValid && safepayCfg.publicApiKeyConfigured && safepayCfg.secretKeyConfigured,
    });
  });

  let cachedCapabilities: { data: SafepayMerchantCapabilities; expiresAtMs: number } | null = null;
  let capabilitiesInFlight: Promise<SafepayMerchantCapabilities> | null = null;

  const probeSingleSafepayIntent = async (
    cfg: ReturnType<typeof getSafepaySandboxEnv>,
    intent: string,
    extraPayload?: Record<string, unknown>
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    errorMessage: string;
    trackerData?: Record<string, unknown>;
  }> => {
    try {
      const resp = await fetch(`${cfg.baseUrl}/order/payments/v3/`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
        },
        body: JSON.stringify({
          merchant_api_key: cfg.apiKey,
          intent,
          mode: 'payment',
          entry_mode: 'raw',
          currency: 'PKR',
          amount: 10000,
          ...(extraPayload || {}),
          metadata: {
            source: 'hosted',
            order_id: `CAP-CHECK-${intent}-${Date.now()}`,
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        data?: {
          token?: string;
          tracker?: Record<string, unknown>;
        } & Record<string, unknown>;
        status?: { errors?: string[]; message?: string };
        message?: string;
      };
      const trackerObj = (json?.data?.tracker || json?.data || {}) as Record<string, unknown>;
      const token = String(trackerObj?.token || '').trim();
      if (resp.ok && token) {
        return { ok: true, httpStatus: resp.status, errorMessage: '', trackerData: trackerObj };
      }
      const rawErr =
        json?.status?.errors?.join(', ') ||
        json?.status?.message ||
        json?.message ||
        `HTTP ${resp.status}`;
      return {
        ok: false,
        httpStatus: resp.status,
        errorMessage: redactSafepaySecrets(rawErr, cfg.secretKey, cfg.webhookSecret).slice(0, 220),
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 0,
        errorMessage: redactSafepaySecrets(
          err instanceof Error ? err.message : 'Network error',
          cfg.secretKey,
          cfg.webhookSecret
        ).slice(0, 220),
      };
    }
  };

  const probeSafepayMerchantCapabilities = async (
    cfg: ReturnType<typeof getSafepaySandboxEnv>,
    forceRefresh = false
  ): Promise<SafepayMerchantCapabilities> => {
    const nowMs = Date.now();
    if (!forceRefresh && cachedCapabilities && cachedCapabilities.expiresAtMs > nowMs) {
      return cachedCapabilities.data;
    }
    if (!forceRefresh && capabilitiesInFlight) {
      return capabilitiesInFlight;
    }

    const fallbackDisabled = (reason: string): SafepayMerchantCapabilities => ({
      checkedAt: new Date().toISOString(),
      methods: {
        card: {
          id: 'card',
          label: 'Card Payment',
          enabled: false,
          intent: 'CYBERSOURCE',
          reason,
        },
        google_pay: {
          id: 'google_pay',
          label: 'Google Pay',
          enabled: false,
          intent: 'CYBERSOURCE',
          reason,
        },
        jazzcash: {
          id: 'jazzcash',
          label: 'JazzCash',
          enabled: false,
          intent: 'JAZZCASH',
          reason,
          activationRequirement: 'Enable JazzCash mobile wallet rail on your merchant account.',
        },
        easypaisa: {
          id: 'easypaisa',
          label: 'Easypaisa',
          enabled: false,
          intent: 'EASYPAISA',
          reason,
          activationRequirement: 'Enable Easypaisa mobile wallet rail on your merchant account.',
        },
        raast: {
          id: 'raast',
          label: 'Raast',
          enabled: false,
          intent: 'RAAST',
          reason,
          activationRequirement: 'Enable Raast P2M on your merchant account.',
        },
      },
      supportedMethods: [],
    });

    if (!cfg.envValid || !cfg.publicApiKeyConfigured || !cfg.secretKeyConfigured) {
      return fallbackDisabled(cfg.envError || 'Online payment credentials are not configured.');
    }

    const envLabel = cfg.environment === 'production' ? 'Production' : 'Sandbox';

    const runProbe = async (): Promise<SafepayMerchantCapabilities> => {
      const v1HostedProbePromise = (async () => {
        let httpStatus = 0;
        let ready = false;
        let enabledRails: string[] = [];
        try {
          const initResp = await fetch(`${cfg.baseUrl}/order/v1/init`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
            },
            body: JSON.stringify({
              client: cfg.apiKey,
              amount: 100,
              currency: 'PKR',
              environment: cfg.environment,
            }),
            signal: AbortSignal.timeout(8000),
          });
          httpStatus = initResp.status;
          const initJson = (await initResp.json().catch(() => ({}))) as {
            data?: { token?: string };
          };
          const v1Token = String(initJson?.data?.token || '').trim();
          if (initResp.ok && v1Token) {
            ready = true;
            const capResp = await fetch(
              `${cfg.baseUrl}/order/payments/v2/capabilities?tracker=${encodeURIComponent(v1Token)}`,
              {
                method: 'GET',
                headers: {
                  Accept: 'application/json',
                  'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
                },
                signal: AbortSignal.timeout(8000),
              }
            );
            const capJson = (await capResp.json().catch(() => ({}))) as {
              data?: Record<string, { enabled?: boolean }>;
            };
            if (capJson?.data && typeof capJson.data === 'object') {
              enabledRails = Object.entries(capJson.data)
                .filter(([, val]) => Boolean(val && val.enabled === true))
                .map(([k]) => k.toUpperCase());
            }
          }
        } catch {
          // Non-fatal probe error
        }
        return { httpStatus, ready, enabledRails };
      })();

      const [cybersourceProbe, raastProbe, passportReady, v1HostedProbe] = await Promise.all([
        probeSingleSafepayIntent(cfg, 'CYBERSOURCE'),
        probeSingleSafepayIntent(cfg, 'RAAST'),
        fetch(`${cfg.baseUrl}/client/passport/v1/token`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
          },
          body: JSON.stringify({}),
          signal: AbortSignal.timeout(8000),
        })
          .then(async (resp) => {
            if (!resp.ok) return false;
            const json = (await resp.json().catch(() => ({}))) as {
              data?: string | { token?: string };
            };
            const tbt =
              typeof json?.data === 'string'
                ? json.data.trim()
                : String(json?.data?.token || '').trim();
            return Boolean(tbt);
          })
          .catch(() => false),
        v1HostedProbePromise,
      ]);

      const v1PayfastEnabled = v1HostedProbe.ready && v1HostedProbe.enabledRails.includes('PAYFAST');
      const v1EasypaisaEnabled = v1HostedProbe.ready && v1HostedProbe.enabledRails.includes('EASYPAISA');
      const v1WalletsEnabled = v1PayfastEnabled || v1EasypaisaEnabled;

      const skippedProbe = {
        ok: false,
        httpStatus: 0,
        errorMessage: '',
        trackerData: undefined as Record<string, unknown> | undefined,
      };
      const [mpgsProbe, payfastV3Probe] = await Promise.all([
        cybersourceProbe.ok
          ? Promise.resolve(skippedProbe)
          : probeSingleSafepayIntent(cfg, 'MPGS'),
        v1WalletsEnabled
          ? Promise.resolve(skippedProbe)
          : probeSingleSafepayIntent(cfg, 'PAYFAST'),
      ]);

      const cardOk = cybersourceProbe.ok || mpgsProbe.ok;
      const cardIntent = cybersourceProbe.ok ? 'CYBERSOURCE' : mpgsProbe.ok ? 'MPGS' : 'CYBERSOURCE';
      const cardTrackerData = cybersourceProbe.trackerData || mpgsProbe.trackerData;

      const jazzcashOk = v1PayfastEnabled || payfastV3Probe.ok;
      const jazzcashFlow: 'hosted_v1' | 'embedded' = v1PayfastEnabled ? 'hosted_v1' : 'embedded';
      const jazzcashIntent = 'PAYFAST';

      const easypaisaOk = v1EasypaisaEnabled || v1PayfastEnabled || payfastV3Probe.ok;
      const easypaisaFlow: 'hosted_v1' | 'embedded' =
        v1EasypaisaEnabled || v1PayfastEnabled ? 'hosted_v1' : 'embedded';
      const easypaisaIntent = v1EasypaisaEnabled ? 'EASYPAISA' : 'PAYFAST';

      const raastOk = raastProbe.ok;

      const methods: Record<SafepayPaymentMethodId, SafepayMethodCapability> = {
        card: {
          id: 'card',
          label: 'Card Payment',
          enabled: cardOk,
          intent: cardIntent,
          checkoutFlow: 'embedded',
          apiEngine: 'payments_2_0',
          httpStatus: cybersourceProbe.ok ? cybersourceProbe.httpStatus : mpgsProbe.httpStatus,
          reason: cardOk
            ? `Active on ${envLabel} Payments 2.0 (${cardIntent} · Secure Card Checkout)`
            : `Unavailable on merchant account (${cybersourceProbe.errorMessage || mpgsProbe.errorMessage})`,
          ...(cardOk
            ? {}
            : {
                activationRequirement:
                  'Enable Visa/Mastercard card acquiring (CYBERSOURCE or MPGS) on your merchant account.',
              }),
        },
        google_pay: {
          id: 'google_pay',
          label: 'Google Pay',
          enabled: cardOk,
          intent: cardIntent,
          checkoutFlow: 'embedded',
          apiEngine: 'payments_2_0',
          httpStatus: cybersourceProbe.ok ? cybersourceProbe.httpStatus : mpgsProbe.httpStatus,
          reason: cardOk
            ? `Active via ${envLabel} Payments 2.0 (${cardIntent} · supported devices & Chrome)`
            : 'Requires active card acquiring rail on your merchant account.',
          ...(cardOk
            ? {}
            : {
                activationRequirement:
                  'Enable card acquiring with Google Pay wallet support on your merchant account.',
              }),
        },
        jazzcash: {
          id: 'jazzcash',
          label: 'JazzCash',
          enabled: jazzcashOk,
          intent: jazzcashIntent,
          checkoutFlow: jazzcashFlow,
          apiEngine: jazzcashFlow === 'hosted_v1' ? 'legacy_v1' : 'payments_2_0',
          httpStatus: v1PayfastEnabled ? v1HostedProbe.httpStatus : payfastV3Probe.httpStatus,
          reason: jazzcashOk
            ? v1PayfastEnabled
              ? `Legacy Payments 1.0 (PAYFAST v1/v2 · shows under Safepay Legacy Payments, not Payments 2.0)`
              : `Active on ${envLabel} (PAYFAST)`
            : `Not enabled on merchant account (${payfastV3Probe.errorMessage || 'unsupported intent'})`,
          ...(jazzcashOk
            ? {}
            : {
                activationRequirement:
                  'Request JazzCash / PayFast Mobile Wallet activation for your merchant account.',
              }),
        },
        easypaisa: {
          id: 'easypaisa',
          label: 'Easypaisa',
          enabled: easypaisaOk,
          intent: easypaisaIntent,
          checkoutFlow: easypaisaFlow,
          apiEngine: easypaisaFlow === 'hosted_v1' ? 'legacy_v1' : 'payments_2_0',
          httpStatus:
            v1EasypaisaEnabled || v1PayfastEnabled
              ? v1HostedProbe.httpStatus
              : payfastV3Probe.httpStatus,
          reason: easypaisaOk
            ? v1EasypaisaEnabled
              ? `Legacy Payments 1.0 (EASYPAISA v1/v2 · shows under Safepay Legacy Payments, not Payments 2.0)`
              : v1PayfastEnabled
                ? `Legacy Payments 1.0 (PAYFAST fallback · direct EASYPAISA rail not active on ${envLabel})`
                : `Active on ${envLabel} (PAYFAST)`
            : `Not enabled on merchant account (${payfastV3Probe.errorMessage || 'unsupported intent'})`,
          ...(easypaisaOk
            ? {}
            : {
                activationRequirement:
                  'Request Easypaisa / PayFast Mobile Wallet activation for your merchant account.',
              }),
        },
        raast: {
          id: 'raast',
          label: 'Raast',
          enabled: raastOk,
          intent: 'RAAST',
          checkoutFlow: 'embedded',
          apiEngine: 'payments_2_0',
          httpStatus: raastProbe.httpStatus,
          reason: raastOk
            ? `Active on ${envLabel} Payments 2.0 (SBP RAAST)`
            : `Not enabled on merchant account (${raastProbe.errorMessage || 'unsupported intent'})`,
          ...(raastOk
            ? {}
            : {
                activationRequirement:
                  'Request SBP Raast P2M activation (requires merchant IBAN onboarding).',
              }),
        },
      };

      const supportedMethods = (
        ['card', 'google_pay', 'jazzcash', 'easypaisa', 'raast'] as SafepayPaymentMethodId[]
      ).filter((m) => methods[m].enabled);

      const hadTransientProbeFailure =
        [cybersourceProbe, raastProbe].some(
          (p) => !p.ok && (p.httpStatus === 0 || p.httpStatus === 429 || p.httpStatus >= 500)
        ) ||
        (!v1HostedProbe.ready &&
          (v1HostedProbe.httpStatus === 0 ||
            v1HostedProbe.httpStatus === 429 ||
            v1HostedProbe.httpStatus >= 500));

      const data: SafepayMerchantCapabilities = {
        checkedAt: new Date().toISOString(),
        methods,
        supportedMethods,
        trackerMetadataKeys: cardTrackerData ? Object.keys(cardTrackerData).slice(0, 30) : [],
        passportReady,
        sandboxDiagnostics: {
          v1InitHttpStatus: v1HostedProbe.httpStatus,
          v1InitReady: v1HostedProbe.ready,
          v1EnabledRails: v1HostedProbe.enabledRails,
          v3CardHttpStatus: cybersourceProbe.httpStatus,
          v3RaastHttpStatus: raastProbe.httpStatus,
          passportReady,
        },
      };
      if (supportedMethods.length > 0) {
        cachedCapabilities = {
          data,
          expiresAtMs: Date.now() + (hadTransientProbeFailure || !passportReady ? 15 * 1000 : 10 * 60 * 1000),
        };
      }
      return data;
    };

    capabilitiesInFlight = runProbe().finally(() => {
      capabilitiesInFlight = null;
    });
    return capabilitiesInFlight;
  };

  // Payment gateway configuration & live enabled payment methods.
  // Provider/Sandbox internals & masked key previews are strictly restricted to verified Admin requests;
  // private secrets NEVER leave the backend server.
  app.get('/api/payments/safepay/config', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const cfg = getSafepaySandboxEnv();
    const hasAuthHeader = Boolean(req.headers['x-firebase-auth'] || req.headers.authorization);
    const adminCheck = hasAuthHeader ? await verifyBootstrappedAdminRequest(req) : null;
    const isAdminRequest = Boolean(adminCheck && adminCheck.ok);
    const forceRefresh = isAdminRequest && String(req.query.refresh || '').trim() === '1';
    const capabilities = await probeSafepayMerchantCapabilities(cfg, forceRefresh);

    // Strip provider/sandbox diagnostic details for non-admin customer requests
    const sanitizedMethods = isAdminRequest
      ? capabilities.methods
      : (Object.fromEntries(
          (Object.keys(capabilities.methods) as SafepayPaymentMethodId[]).map((key) => {
            const cap = capabilities.methods[key];
            return [
              key,
              {
                id: cap.id,
                label: cap.label,
                enabled: cap.enabled,
                intent: cap.enabled ? 'ENABLED' : 'UNAVAILABLE',
                checkoutFlow: cap.checkoutFlow,
                reason: cap.enabled
                  ? 'Available for instant verification'
                  : 'Currently unavailable',
              },
            ];
          })
        ) as Record<SafepayPaymentMethodId, SafepayMethodCapability>);

    res.json({
      configured: cfg.envValid && cfg.publicApiKeyConfigured && cfg.secretKeyConfigured,
      publicApiKeyConfigured: isAdminRequest ? cfg.publicApiKeyConfigured : false,
      secretKeyConfigured: isAdminRequest ? cfg.secretKeyConfigured : false,
      webhookConfigured: isAdminRequest ? cfg.webhookConfigured : false,
      environment: cfg.environment,
      currency: 'PKR',
      customAmountAllowed: isAdminRequest,
      dailyLimitEnabled: false,
      repeatedTestsAllowed: cfg.environment === 'sandbox',
      livePaymentsDisabled: cfg.environment !== 'production',
      autoVerificationEnabled: true,
      checkoutTimeoutSeconds: Math.round(DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS / 1000),
      inventoryHoldSeconds: Math.round(DEFAULT_INVENTORY_HOLD_MS / 1000),
      checkoutBaseUrl: isAdminRequest ? cfg.baseUrl : '',
      paymentMethods: sanitizedMethods,
      supportedMethods: capabilities.supportedMethods,
      passportReady: capabilities.passportReady === true,
      ...(isAdminRequest && capabilities.sandboxDiagnostics
        ? { sandboxDiagnostics: capabilities.sandboxDiagnostics }
        : {}),
      capabilitiesCheckedAt: capabilities.checkedAt,
      ...(isAdminRequest && cfg.envError ? { warning: cfg.envError } : {}),
    });
  });

  // Official Backend Checkout Session Generator (PKR — Sandbox by default; Production only with explicit valid config)
  app.post('/api/payments/safepay/create-session', async (req: Request, res: Response) => {
    let acquiredHoldOrderId = '';
    const rollbackHolds = () => {
      if (acquiredHoldOrderId) {
        if (releaseHoldsForOrder(acquiredHoldOrderId, '', 'released')) {
          saveSafepayStore(safepayStoreFile, safepayState);
        }
        acquiredHoldOrderId = '';
      }
    };
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      if (!authCheck.isAdmin) {
        const maint = await getServerMaintenanceState();
        if (maint.enabled) {
          res.status(503).json({
            error:
              'Qismat Draw is currently paused for maintenance. Ticket purchases will resume once maintenance ends.',
            maintenance: true,
          });
          return;
        }
      }

      const cfg = getSafepaySandboxEnv();
      if (!cfg.enabled) {
        res.status(403).json({
          error: authCheck.isAdmin
            ? 'Safepay gateway is currently disabled in Admin Gateway Management.'
            : 'SafePay checkout is currently disabled. Please choose another active payment gateway.',
        });
        return;
      }
      if (!cfg.envValid) {
        res.status(403).json({
          error: authCheck.isAdmin
            ? cfg.envError
            : 'Online checkout is temporarily unavailable. Please try another payment option.',
        });
        return;
      }
      if (!cfg.publicApiKeyConfigured || !cfg.secretKeyConfigured) {
        res.status(503).json({
          error: authCheck.isAdmin
            ? 'Payment gateway API credentials (SAFEPAY_API_KEY and SAFEPAY_SECRET_KEY) are not configured on the backend server yet.'
            : 'Online checkout is temporarily unavailable. Please try another payment option.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const isTestPayment = body.isTestPayment === true;
      const rawPurpose = String(body.purpose || 'ticket').trim().toLowerCase();
      const purpose: SafepayOrderPurpose = rawPurpose === 'wallet_topup' ? 'wallet_topup' : 'ticket';
      const rawPaymentMethod = String(body.paymentMethod || 'card').trim().toLowerCase();
      const normalizedPaymentMethod: SafepayPaymentMethodId =
        rawPaymentMethod === 'jazzcash' ||
        rawPaymentMethod === 'easypaisa' ||
        rawPaymentMethod === 'raast' ||
        rawPaymentMethod === 'google_pay'
          ? rawPaymentMethod
          : 'card';
      const idempotencyKey = String(body.idempotencyKey || '')
        .trim()
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 96);

      // Idempotency guard: if an active non-expired checkout session already exists for this user + key, reuse it
      // (but never replay orders whose capture already failed or whose temporary ticket hold was released/expired)
      if (idempotencyKey) {
        const nowCheckMs = Date.now();
        const existingIdempotent = safepayState.orders.find((o) => {
          if (
            o.userId !== authCheck.uid ||
            o.idempotencyKey !== idempotencyKey ||
            (o.status !== 'pending' && o.status !== 'processing') ||
            o.safepayState === 'CAPTURE_FAILED' ||
            isOrderPastCheckoutTimeout(o, nowCheckMs)
          ) {
            return false;
          }
          if (o.inventoryHoldId) {
            const hasValidHold = safepayState.inventoryHolds.some(
              (h) =>
                h.orderId === o.orderId &&
                h.status === 'active' &&
                Date.parse(h.expiresAt) > nowCheckMs
            );
            if (!hasValidHold) return false;
          }
          return true;
        });
        if (existingIdempotent) {
          res.json({
            ok: true,
            idempotentReplay: true,
            order: existingIdempotent,
          });
          return;
        }
      }

      // Use warm capability cache only to fast-fail definitive merchant rejections
      const warmCaps =
        cachedCapabilities && cachedCapabilities.expiresAtMs > Date.now()
          ? cachedCapabilities.data
          : null;
      const cachedMethodCap = warmCaps?.methods[normalizedPaymentMethod];
      const definitivelyDisabled =
        Boolean(cachedMethodCap && !cachedMethodCap.enabled) &&
        typeof cachedMethodCap?.httpStatus === 'number' &&
        cachedMethodCap.httpStatus >= 400 &&
        cachedMethodCap.httpStatus < 500 &&
        cachedMethodCap.httpStatus !== 429;
      if (definitivelyDisabled && cachedMethodCap) {
        res.status(400).json({
          error: authCheck.isAdmin
            ? `${cachedMethodCap.label || normalizedPaymentMethod} is not currently enabled on this merchant account. ${cachedMethodCap.activationRequirement || ''}`.trim()
            : `${cachedMethodCap.label || normalizedPaymentMethod} is currently unavailable. Please choose another payment method.`,
          unsupportedMethod: normalizedPaymentMethod,
        });
        return;
      }

      const defaultIntentByMethod: Record<SafepayPaymentMethodId, string> = {
        card: 'CYBERSOURCE',
        google_pay: 'CYBERSOURCE',
        jazzcash: 'PAYFAST',
        easypaisa: 'PAYFAST',
        raast: 'RAAST',
      };
      const defaultFlowByMethod: Record<SafepayPaymentMethodId, 'embedded' | 'hosted_v1'> = {
        card: 'embedded',
        google_pay: 'embedded',
        jazzcash: 'hosted_v1',
        easypaisa: 'hosted_v1',
        raast: 'embedded',
      };
      const rawCachedIntent = String(cachedMethodCap?.intent || '').trim().toUpperCase();
      let selectedIntent =
        rawCachedIntent && rawCachedIntent !== 'ENABLED' && rawCachedIntent !== 'UNAVAILABLE'
          ? rawCachedIntent
          : defaultIntentByMethod[normalizedPaymentMethod];
      const selectedCheckoutFlow =
        cachedMethodCap?.checkoutFlow || defaultFlowByMethod[normalizedPaymentMethod];

      const requestedCurrency = String(body.currency || 'PKR').trim().toUpperCase();
      if (requestedCurrency !== 'PKR') {
        res.status(400).json({ error: 'Only PKR currency is supported for online checkout.' });
        return;
      }

      const hasExplicitAmount =
        body.amountPkr !== undefined && body.amountPkr !== null && String(body.amountPkr).trim() !== '';
      const rawAmountPkr = hasExplicitAmount ? Number(body.amountPkr) : NaN;
      if (!Number.isFinite(rawAmountPkr) || rawAmountPkr <= 0) {
        res.status(400).json({ error: 'Please enter a valid PKR payment amount greater than 0.' });
        return;
      }
      if (purpose === 'wallet_topup' && rawAmountPkr < 100) {
        res.status(400).json({ error: 'Minimum wallet recharge amount is PKR 100.' });
        return;
      }
      const amountPaisa = Math.round(rawAmountPkr * 100);
      if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 1) {
        res.status(400).json({ error: 'Payment amount must be at least PKR 0.01.' });
        return;
      }
      const amountPkr = Number((amountPaisa / 100).toFixed(2));

      const userId = authCheck.uid.slice(0, 128);
      const userName = String(body.userName || 'Participant').trim().slice(0, 100) || 'Participant';
      const userEmail = String(authCheck.email || body.userEmail || '').trim().slice(0, 160);
      const userPhone = String(body.userPhone || '').trim().slice(0, 24);
      const prizeId =
        purpose === 'wallet_topup'
          ? 'wallet_topup'
          : String(body.prizeId || (isTestPayment ? 'gateway_sandbox_test' : '')).trim().slice(0, 120);
      const prizeTitle =
        purpose === 'wallet_topup'
          ? `Wallet Recharge (PKR ${amountPkr.toLocaleString('en-PK')})`
          : String(
              body.prizeTitle ||
                (isTestPayment
                  ? `Online Test Payment (PKR ${amountPkr.toLocaleString('en-PK')})`
                  : 'QismatDraw Ticket Order')
            )
              .trim()
              .slice(0, 140) || 'QismatDraw Ticket Order';
      const ticketNumbers =
        purpose === 'wallet_topup'
          ? []
          : Array.isArray(body.ticketNumbers)
            ? body.ticketNumbers.map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 100)
            : [];
      const ticketCount =
        purpose === 'wallet_topup'
          ? 0
          : Number.isFinite(Number(body.ticketCount)) && Number(body.ticketCount) > 0
            ? Math.min(100, Math.floor(Number(body.ticketCount)))
            : ticketNumbers.length;

      const orderPrefix = purpose === 'wallet_topup' ? 'QDW' : 'QD';
      const orderId = `${orderPrefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      // --- Atomic Last-Ticket Temporary Inventory Hold Acquisition (synchronous before any await) ---
      let primaryHoldId = '';
      let holdExpiresAtIso = '';
      if (purpose === 'ticket' && !isTestPayment) {
        const rawItems = Array.isArray(body.items) ? body.items : [];
        const parsedItems: Array<{
          prizeId: string;
          quantity: number;
          totalTickets: number;
          soldTickets: number;
        }> = [];
        for (const item of rawItems.slice(0, 20)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const pId = String(rec.prizeId || '').trim().slice(0, 120);
          const qty = Math.floor(Number(rec.quantity || 0));
          const tot = Math.floor(Number(rec.totalTickets || 0));
          const sold = Math.max(0, Math.floor(Number(rec.soldTickets || 0)));
          if (pId && qty > 0 && tot > 0) {
            parsedItems.push({ prizeId: pId, quantity: Math.min(100, qty), totalTickets: tot, soldTickets: sold });
          }
        }
        if (parsedItems.length > 0) {
          const holdNowMs = Date.now();
          const holdNowIso = new Date(holdNowMs).toISOString();
          holdExpiresAtIso = new Date(holdNowMs + DEFAULT_INVENTORY_HOLD_MS).toISOString();
          pruneExpiredHolds(holdNowMs);

          // Release any stale active hold belonging to this exact user for the same prizes so switching payment methods never self-blocks
          const requestedPrizeSet = new Set(parsedItems.map((i) => i.prizeId));
          for (const existingHold of safepayState.inventoryHolds) {
            if (
              existingHold.status === 'active' &&
              existingHold.userId === userId &&
              requestedPrizeSet.has(existingHold.prizeId)
            ) {
              existingHold.status = 'released';
              existingHold.updatedAt = holdNowIso;
            }
          }

          // Validate remaining inventory atomically against active holds from other customers
          for (const item of parsedItems) {
            const rawRemaining = Math.max(0, item.totalTickets - item.soldTickets);
            if (rawRemaining <= 0) {
              res.status(409).json({
                code: 'SOLD_OUT',
                prizeId: item.prizeId,
                available: 0,
                error: 'This campaign is already sold out. No tickets remain.',
              });
              return;
            }
            const otherHeldQty = safepayState.inventoryHolds
              .filter(
                (h) =>
                  h.status === 'active' &&
                  h.prizeId === item.prizeId &&
                  h.userId !== userId &&
                  Date.parse(h.expiresAt) > holdNowMs
              )
              .reduce((sum, h) => sum + h.quantity, 0);
            const effectiveAvailable = Math.max(0, rawRemaining - otherHeldQty);
            if (item.quantity > effectiveAvailable) {
              res.status(409).json({
                code: 'LAST_TICKET_HELD',
                prizeId: item.prizeId,
                available: effectiveAvailable,
                error:
                  effectiveAvailable === 0
                    ? 'The last available ticket is currently reserved in another customer’s active checkout. Please try again in a moment if their payment does not complete.'
                    : `Only ${effectiveAvailable} ticket(s) are currently available because remaining ticket(s) are temporarily reserved in checkout.`,
              });
              return;
            }
          }

          // Atomically register all temporary holds for this order
          for (const item of parsedItems) {
            const holdId = `HOLD-${holdNowMs}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            if (!primaryHoldId) primaryHoldId = holdId;
            safepayState.inventoryHolds.unshift({
              holdId,
              orderId,
              tracker: '',
              userId,
              prizeId: item.prizeId,
              quantity: item.quantity,
              totalTickets: item.totalTickets,
              soldTicketsSnapshot: item.soldTickets,
              status: 'active',
              createdAt: holdNowIso,
              expiresAt: holdExpiresAtIso,
              updatedAt: holdNowIso,
            });
          }
          acquiredHoldOrderId = orderId;
          saveSafepayStore(safepayStoreFile, safepayState);
        }
      }

      const appOrigin = sanitizeOriginUrl(body.returnOrigin, req);

      const useHostedV1Checkout =
        (normalizedPaymentMethod === 'jazzcash' || normalizedPaymentMethod === 'easypaisa') &&
        selectedCheckoutFlow === 'hosted_v1';

      // Fast parallel initialization for v3 /embedded: run Guest Customer prefill concurrently with Tracker & Passport
      const cleanNameParts = userName
        .replace(/[^A-Za-z0-9\s.'-]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const customerFirstName = (cleanNameParts[0] || 'Qismat').slice(0, 50);
      const customerLastName = (
        cleanNameParts.length > 1 ? cleanNameParts.slice(1).join(' ') : 'Customer'
      ).slice(0, 50);
      const validCustomerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)
        ? userEmail
        : `customer.${userId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'guest'}@qismatdraw.app`;
      const rawPhoneDigits = userPhone.replace(/[^\d+]/g, '');
      let normalizedCustomerPhone = '+923001234567';
      if (/^\+\d{10,15}$/.test(rawPhoneDigits)) {
        normalizedCustomerPhone = rawPhoneDigits;
      } else if (/^03\d{9}$/.test(rawPhoneDigits)) {
        normalizedCustomerPhone = `+92${rawPhoneDigits.slice(1)}`;
      } else if (/^923\d{9}$/.test(rawPhoneDigits)) {
        normalizedCustomerPhone = `+${rawPhoneDigits}`;
      } else if (/^3\d{9}$/.test(rawPhoneDigits)) {
        normalizedCustomerPhone = `+92${rawPhoneDigits}`;
      }

      const customerCacheKey = `${cfg.environment}|${userId}|${validCustomerEmail}|${normalizedCustomerPhone}|${customerFirstName}|${customerLastName}`;
      const cachedGuestCustomer = safepayGuestCustomerCache.get(customerCacheKey);
      const createGuestCustomerPromise: Promise<string> = useHostedV1Checkout
        ? Promise.resolve('')
        : cachedGuestCustomer && cachedGuestCustomer.expiresAtMs > Date.now()
          ? Promise.resolve(cachedGuestCustomer.token)
          : fetch(`${cfg.baseUrl}/user/customers/v1/`, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
              },
              body: JSON.stringify({
                first_name: customerFirstName,
                last_name: customerLastName,
                email: validCustomerEmail,
                phone_number: normalizedCustomerPhone,
                country: 'PK',
                is_guest: true,
              }),
              signal: AbortSignal.timeout(2500),
            })
              .then(async (resp) => {
                if (!resp.ok) return '';
                const json = (await resp.json().catch(() => ({}))) as {
                  data?: { token?: string; customer?: { token?: string } };
                };
                const tok = String(json?.data?.token || json?.data?.customer?.token || '').trim();
                if (tok.startsWith('cus_')) {
                  if (safepayGuestCustomerCache.size > 500) {
                    safepayGuestCustomerCache.clear();
                  }
                  safepayGuestCustomerCache.set(customerCacheKey, {
                    token: tok,
                    expiresAtMs: Date.now() + 30 * 60 * 1000,
                  });
                  return tok;
                }
                return '';
              })
              .catch(() => '');

      const fetchSafepayWithTransientRetry = async (
        url: string,
        initFactory: () => RequestInit
      ): Promise<globalThis.Response> => {
        let lastResp: globalThis.Response | null = null;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const resp = await fetch(url, initFactory());
            if (resp.status !== 429 && resp.status < 500) {
              return resp;
            }
            lastResp = resp;
            if (attempt < 2) {
              const retryAfterRaw = Number(resp.headers.get('retry-after') || '');
              const backoffMs =
                resp.status === 429 && Number.isFinite(retryAfterRaw) && retryAfterRaw > 0
                  ? Math.min(3000, Math.max(500, Math.round(retryAfterRaw * 1000)))
                  : attempt === 0
                    ? 500
                    : 1100;
              await new Promise((resolve) => setTimeout(resolve, backoffMs));
            }
          } catch (err) {
            lastErr = err;
            if (attempt < 2) {
              await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 500 : 1100));
            }
          }
        }
        if (lastResp) return lastResp;
        throw lastErr instanceof Error ? lastErr : new Error('Payment gateway request failed');
      };

      let trackerToken = '';
      let initialSafepayState = 'TRACKER_STARTED';
      let checkoutUrl = '';
      let apiVersion: 'v1' | 'v3' = 'v3';

      if (useHostedV1Checkout) {
        // JazzCash / Easypaisa mobile wallets use provider multi-rail hosted flow (never collects PIN/MPIN/OTP in our app)
        apiVersion = 'v1';
        let v1Resp: globalThis.Response;
        try {
          v1Resp = await fetchSafepayWithTransientRetry(`${cfg.baseUrl}/order/v1/init`, () => ({
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
            },
            body: JSON.stringify({
              client: cfg.apiKey,
              amount: amountPkr,
              currency: 'PKR',
              environment: cfg.environment,
            }),
            signal: AbortSignal.timeout(15000),
          }));
        } catch (err) {
          rollbackHolds();
          const netMsg = describeSafepayFetchError(
            err,
            'mobile wallet checkout initialization (/order/v1/init)',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Payment Gateway]', netMsg);
          res.status(502).json({
            error: authCheck.isAdmin
              ? netMsg
              : 'Unable to reach the online payment service right now. Please try again shortly.',
          });
          return;
        }

        const v1Json = (await v1Resp.json().catch(() => ({}))) as {
          data?: { token?: string; state?: string };
          status?: { errors?: string[]; message?: string };
          message?: string;
        };
        trackerToken = String(v1Json?.data?.token || '').trim();
        initialSafepayState = String(v1Json?.data?.state || 'TRACKER_STARTED');

        if (!v1Resp.ok || !trackerToken) {
          rollbackHolds();
          if (v1Resp.status === 429) {
            const retryAfter = v1Resp.headers.get('retry-after');
            if (retryAfter) res.setHeader('Retry-After', retryAfter);
          }
          const apiError = redactSafepaySecrets(
            v1Json?.status?.errors?.join(', ') ||
              v1Json?.status?.message ||
              v1Json?.message ||
              (v1Resp.status === 429
                ? 'Payment gateway rate limit reached. Please wait briefly and try again.'
                : 'Payment gateway rejected mobile wallet checkout initialization.'),
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error(
            `[Payment Gateway] v1 init failed (HTTP ${v1Resp.status}) for order ${orderId}: ${apiError}`
          );
          const forwardStatus = v1Resp.status >= 400 && v1Resp.status < 500 ? v1Resp.status : 502;
          res.status(forwardStatus).json({
            error: authCheck.isAdmin
              ? apiError
              : v1Resp.status === 429
                ? 'Payment service is busy. Please wait a moment and try again.'
                : 'Unable to start mobile wallet checkout right now. Please try another method or retry shortly.',
          });
          return;
        }

        const successRedirectUrl = `${appOrigin}/payment-return?safepay_status=success&order_id=${encodeURIComponent(orderId)}&tracker=${encodeURIComponent(trackerToken)}`;
        const cancelUrl = `${appOrigin}/payment-return?safepay_status=cancelled&order_id=${encodeURIComponent(orderId)}&tracker=${encodeURIComponent(trackerToken)}`;
        const v1Params = new URLSearchParams({
          env: cfg.environment,
          beacon: trackerToken,
          order_id: orderId,
          source: 'custom',
          webhooks: 'true',
          redirect_url: successRedirectUrl,
          cancel_url: cancelUrl,
        });
        checkoutUrl = `${cfg.baseUrl}/checkout/pay?${v1Params.toString()}`;
      } else {
        // Card / Google Pay (CYBERSOURCE, with automatic MPGS fallback) & Raast (RAAST) use v3 Tracker + Passport Token + /embedded Checkout
        const createV3Tracker = (intentName: string) =>
          fetchSafepayWithTransientRetry(`${cfg.baseUrl}/order/payments/v3/`, () => ({
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
            },
            body: JSON.stringify({
              merchant_api_key: cfg.apiKey,
              intent: intentName,
              mode: 'payment',
              entry_mode: 'raw',
              currency: 'PKR',
              amount: amountPaisa,
              metadata: {
                source: 'hosted',
                order_id: orderId,
              },
            }),
            signal: AbortSignal.timeout(15000),
          }));

        const trackerFetchPromise = (async () => {
          const primaryResp = await createV3Tracker(selectedIntent);
          if (
            !primaryResp.ok &&
            (normalizedPaymentMethod === 'card' || normalizedPaymentMethod === 'google_pay') &&
            selectedIntent === 'CYBERSOURCE' &&
            primaryResp.status >= 400 &&
            primaryResp.status < 500 &&
            primaryResp.status !== 429
          ) {
            const fallbackResp = await createV3Tracker('MPGS');
            if (fallbackResp.ok) {
              selectedIntent = 'MPGS';
              return fallbackResp;
            }
          }
          return primaryResp;
        })();

        const passportFetchPromise = fetchSafepayWithTransientRetry(
          `${cfg.baseUrl}/client/passport/v1/token`,
          () => ({
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
            },
            body: JSON.stringify({}),
            signal: AbortSignal.timeout(15000),
          })
        );

        const [trackerResult, passportResult] = await Promise.all([
          trackerFetchPromise.then(
            (resp) => ({ ok: true as const, resp }),
            (err) => ({ ok: false as const, err })
          ),
          passportFetchPromise.then(
            (resp) => ({ ok: true as const, resp }),
            (err) => ({ ok: false as const, err })
          ),
        ]);

        const prefilledCustomerToken = await Promise.race([
          createGuestCustomerPromise,
          new Promise<string>((resolve) => setTimeout(() => resolve(''), 200)),
        ]);

        if (!trackerResult.ok) {
          rollbackHolds();
          const netMsg = describeSafepayFetchError(
            trackerResult.err,
            'payment tracker creation (/order/payments/v3/)',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Payment Gateway]', netMsg);
          res.status(502).json({
            error: authCheck.isAdmin
              ? netMsg
              : 'Unable to reach the online payment service right now. Please try again shortly.',
          });
          return;
        }

        if (!passportResult.ok) {
          rollbackHolds();
          const netMsg = describeSafepayFetchError(
            passportResult.err,
            'passport token generation (/client/passport/v1/token)',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Payment Gateway]', netMsg);
          res.status(502).json({
            error: authCheck.isAdmin
              ? netMsg
              : 'Unable to reach the online payment service right now. Please try again shortly.',
          });
          return;
        }

        const trackerResponse = trackerResult.resp;
        const passportResponse = passportResult.resp;

        const [trackerJson, passportJson] = await Promise.all([
          trackerResponse.json().catch(() => ({})) as Promise<{
            data?: {
              token?: string;
              state?: string;
              tracker?: { token?: string; state?: string };
            };
            status?: { errors?: string[]; message?: string };
            message?: string;
          }>,
          passportResponse.json().catch(() => ({})) as Promise<{
            data?: string | { token?: string };
            status?: { errors?: string[]; message?: string };
            message?: string;
          }>,
        ]);

        trackerToken = String(
          trackerJson?.data?.tracker?.token || trackerJson?.data?.token || ''
        ).trim();
        initialSafepayState = String(
          trackerJson?.data?.tracker?.state || trackerJson?.data?.state || 'TRACKER_STARTED'
        );

        if (!trackerResponse.ok || !trackerToken) {
          rollbackHolds();
          if (trackerResponse.status === 429) {
            const retryAfter = trackerResponse.headers.get('retry-after');
            if (retryAfter) {
              res.setHeader('Retry-After', retryAfter);
            }
          }
          const apiError = redactSafepaySecrets(
            trackerJson?.status?.errors?.join(', ') ||
              trackerJson?.status?.message ||
              trackerJson?.message ||
              (trackerResponse.status === 429
                ? 'Payment gateway rate limit reached. Please wait briefly and try again.'
                : 'Payment gateway rejected payment tracker creation.'),
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error(
            `[Payment Gateway] Tracker creation failed (HTTP ${trackerResponse.status}) for order ${orderId}: ${apiError}`
          );
          const forwardStatus =
            trackerResponse.status >= 400 && trackerResponse.status < 500
              ? trackerResponse.status
              : 502;
          res.status(forwardStatus).json({
            error: authCheck.isAdmin
              ? apiError
              : trackerResponse.status === 429
                ? 'Payment service is busy. Please wait a moment and try again.'
                : 'Unable to start online checkout right now. Please try again shortly.',
          });
          return;
        }

        const tbt =
          typeof passportJson?.data === 'string'
            ? passportJson.data.trim()
            : String(passportJson?.data?.token || '').trim();

        if (!passportResponse.ok || !tbt) {
          rollbackHolds();
          if (passportResponse.status === 429) {
            const retryAfter = passportResponse.headers.get('retry-after');
            if (retryAfter) {
              res.setHeader('Retry-After', retryAfter);
            }
          }
          const passportErr = redactSafepaySecrets(
            passportJson?.status?.errors?.join(', ') ||
              passportJson?.status?.message ||
              passportJson?.message ||
              (passportResponse.status === 429
                ? 'Payment gateway rate limit reached. Please wait briefly and try again.'
                : 'Payment gateway rejected checkout authorization token.'),
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error(
            `[Payment Gateway] Passport token failed (HTTP ${passportResponse.status}) for tracker ${trackerToken}: ${passportErr}`
          );
          const forwardStatus =
            passportResponse.status >= 400 && passportResponse.status < 500
              ? passportResponse.status
              : 502;
          res.status(forwardStatus).json({
            error: authCheck.isAdmin
              ? passportErr
              : passportResponse.status === 429
                ? 'Payment service is busy. Please wait a moment and try again.'
                : 'Unable to authorize online checkout right now. Please try again shortly.',
          });
          return;
        }

        const successRedirectUrl = `${appOrigin}/payment-return?safepay_status=success&order_id=${encodeURIComponent(orderId)}&tracker=${encodeURIComponent(trackerToken)}`;
        const cancelUrl = `${appOrigin}/payment-return?safepay_status=cancelled&order_id=${encodeURIComponent(orderId)}&tracker=${encodeURIComponent(trackerToken)}`;
        const checkoutParams = new URLSearchParams({
          tracker: trackerToken,
          tbt,
          environment: cfg.environment,
          order_id: orderId,
          source: 'hosted',
          webhooks: 'true',
          redirect_url: successRedirectUrl,
          cancel_url: cancelUrl,
        });
        if (normalizedPaymentMethod === 'raast') {
          checkoutParams.set('raast', 'true');
        }
        if (prefilledCustomerToken) {
          checkoutParams.set('user_id', prefilledCustomerToken);
        }
        checkoutUrl = `${cfg.baseUrl}/embedded?${checkoutParams.toString()}`;
      }

      // Attach tracker token to any temporary inventory holds acquired for this order
      if (acquiredHoldOrderId) {
        for (const h of safepayState.inventoryHolds) {
          if (h.orderId === acquiredHoldOrderId && h.status === 'active') {
            h.tracker = trackerToken;
          }
        }
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtIso = new Date(nowMs + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS).toISOString();
      const receiptHash = sha256(
        `${orderId}|${trackerToken}|PKR|${amountPkr}|${prizeId}|${nowIso}`
      );

      const newOrder: SafepayOrderRecord = {
        gateway: 'safepay',
        orderId,
        tracker: trackerToken,
        checkoutUrl,
        apiVersion,
        checkoutFlow: useHostedV1Checkout ? 'direct_wallet' : 'embedded',
        environment: cfg.environment,
        currency: 'PKR',
        amountPkr,
        amountPaisa,
        status: 'pending',
        safepayState: initialSafepayState,
        failureReason: '',
        expiresAt: expiresAtIso,
        holdExpiresAt: holdExpiresAtIso || undefined,
        inventoryHoldId: primaryHoldId || undefined,
        idempotencyKey: idempotencyKey || undefined,
        lastCheckedAt: nowIso,
        isTestPayment,
        purpose,
        paymentMethod: normalizedPaymentMethod,
        safepayIntent: selectedIntent,
        topupId: '',
        userId,
        userName,
        userEmail,
        userPhone,
        prizeId,
        prizeTitle,
        ticketCount,
        ticketNumbers,
        paymentIds: [],
        verifiedByWebhook: false,
        verifiedByReporter: false,
        webhookEventId: '',
        webhookSignatureValid: false,
        refundStatus: 'none',
        receiptHash,
        createdAt: nowIso,
        updatedAt: nowIso,
        verifiedAt: '',
      };

      safepayState.orders.unshift(newOrder);
      saveSafepayStore(safepayStoreFile, safepayState);
      acquiredHoldOrderId = '';

      res.json({
        ok: true,
        order: newOrder,
      });
    } catch (error) {
      rollbackHolds();
      const cfg = getSafepaySandboxEnv();
      const safeErr = redactSafepaySecrets(
        error instanceof Error ? error.message : 'Unable to create online checkout session.',
        cfg.secretKey,
        cfg.webhookSecret
      );
      console.error('[Payment Gateway] Unexpected /create-session error:', safeErr);
      res.status(500).json({
        error: 'Unable to create online checkout session. Please try again shortly.',
      });
    }
  });

  // Attach Firestore paymentIds & confirmed ticket serials to an existing Safepay session
  app.post('/api/payments/safepay/link-order', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const { orderId, tracker, paymentIds, ticketNumbers, topupId } = (req.body ?? {}) as {
        orderId?: string;
        tracker?: string;
        paymentIds?: unknown;
        ticketNumbers?: unknown;
        topupId?: string;
      };
      const cleanOrderId = String(orderId || '').trim();
      const cleanTracker = String(tracker || '').trim();
      const matched = safepayState.orders.find(
        (o) =>
          (cleanOrderId && o.orderId === cleanOrderId) ||
          (cleanTracker && o.tracker === cleanTracker)
      );
      if (!matched) {
        res.status(404).json({ error: 'Payment order session not found.' });
        return;
      }
      if (!authCheck.isAdmin && matched.userId && matched.userId !== authCheck.uid) {
        res.status(403).json({ error: 'You are not authorized to modify this payment order.' });
        return;
      }
      if (Array.isArray(paymentIds)) {
        matched.paymentIds = paymentIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 50);
      }
      if (typeof topupId === 'string' && topupId.trim()) {
        matched.topupId = topupId.trim().slice(0, 128);
      }
      if (Array.isArray(ticketNumbers) && ticketNumbers.length > 0) {
        matched.ticketNumbers = ticketNumbers
          .map((t) => String(t).trim())
          .filter(Boolean)
          .slice(0, 100);
        matched.ticketCount = matched.ticketNumbers.length;
      }
      matched.updatedAt = new Date().toISOString();
      saveSafepayStore(safepayStoreFile, safepayState);
      if (matched.status === 'paid') {
        const callerToken = extractFirebaseIdTokenFromReq(req);
        void triggerGharKaDastarkhwanForPaidSafepayOrder(matched, 'safepay_verify', callerToken);
      }
      res.json({ ok: true, order: matched });
    } catch (error) {
      res.status(500).json({
        error: 'Unable to link payment order.',
      });
    }
  });

  const verifyNonSafepayGatewayOrder = async (
    order: SafepayOrderRecord,
    returnStatus?: string,
    candidateCmTid?: string
  ): Promise<{ reporterChecked: boolean; reporterError: string; changed: boolean }> => {
    const prevStatus = order.status;
    const prevState = order.safepayState;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    order.lastCheckedAt = nowIso;

    if (order.status === 'paid') {
      return { reporterChecked: true, reporterError: '', changed: false };
    }

    const gwId: PaymentGatewayId =
      order.gateway === 'cashmaal' || order.tracker.startsWith('trk_cm_')
        ? 'cashmaal'
        : 'volzix';
    let reporterChecked = order.verifiedByWebhook || order.verifiedByReporter;
    let reporterError = '';

    if (gwId === 'cashmaal' && (order.status === 'pending' || order.status === 'processing')) {
      const cmCfg = resolveCashmaalConfig(process.env);
      const knownCmTid =
        order.gatewayTransactionId ||
        (order.webhookEventId && !order.webhookEventId.startsWith('cm_ipn_')
          ? order.webhookEventId
          : '') ||
        String(candidateCmTid || '').trim();

      if (cmCfg.webIdConfigured && knownCmTid) {
        const cmCheck = await verifyCashmaalByCmTid({
          cmTid: knownCmTid,
          config: cmCfg,
          order,
          orders: safepayState.orders,
          processedWebhookEvents: safepayState.processedWebhookEvents,
          releaseHolds: releaseHoldsForOrder,
          defaultFailureReason: defaultFailureReasonForStatus,
        });
        reporterChecked = reporterChecked || cmCheck.checked;
        if (cmCheck.error) {
          reporterError = cmCheck.error;
        }
      }
    }

    if (
      returnStatus === 'cancelled' &&
      (order.status === 'pending' || order.status === 'processing')
    ) {
      order.status = 'cancelled';
      order.safepayState = 'CANCELLED_BY_CUSTOMER';
      order.failureReason = defaultFailureReasonForStatus('cancelled', order.purpose);
      releaseHoldsForOrder(order.orderId, order.tracker, 'released');
    } else if (
      (order.status === 'pending' || order.status === 'processing') &&
      isOrderPastCheckoutTimeout(order, returnStatus === 'success' ? nowMs - 60_000 : nowMs)
    ) {
      order.status = 'expired';
      order.safepayState = 'CHECKOUT_EXPIRED';
      order.failureReason = defaultFailureReasonForStatus('expired', order.purpose);
      releaseHoldsForOrder(order.orderId, order.tracker, 'expired');
    }

    const changed = order.status !== prevStatus || order.safepayState !== prevState;
    if (changed) {
      order.updatedAt = nowIso;
    }
    return {
      reporterChecked: (order.status as SafepayTxStatus) === 'paid' || reporterChecked,
      reporterError,
      changed,
    };
  };

  // Shared server-side Reporter verification + 3DS processing support + checkout timeout enforcement
  const verifyOrderWithSafepay = async (
    order: SafepayOrderRecord,
    cfg: ReturnType<typeof getSafepaySandboxEnv>,
    returnStatus?: string,
    candidateCmTid?: string
  ): Promise<{ reporterChecked: boolean; reporterError: string; changed: boolean }> => {
    if (
      order.gateway === 'cashmaal' ||
      order.gateway === 'volzix' ||
      order.tracker.startsWith('trk_cm_') ||
      order.tracker.startsWith('trk_vz_')
    ) {
      return verifyNonSafepayGatewayOrder(order, returnStatus, candidateCmTid);
    }

    const prevStatus = order.status;
    const prevState = order.safepayState;
    let reporterChecked = false;
    let reporterError = '';
    let reporterState = '';
    let reporterStatus: SafepayTxStatus = 'pending';

    if (order.status === 'paid') {
      return { reporterChecked: true, reporterError: '', changed: false };
    }

    if (cfg.secretKeyConfigured && order.tracker && /^[A-Za-z0-9_-]{4,128}$/.test(order.tracker)) {
      const lookup = await querySafepayTrackerStatus({
        tracker: order.tracker,
        apiVersion: order.apiVersion,
        cfg,
        expectedAmountPaisa: order.amountPaisa,
        timeoutMs: 8000,
      });
      if (lookup.ok) {
        reporterChecked = true;
        reporterState = lookup.safepayState;
        reporterStatus = lookup.status;
        if (
          order.amountPkr === 0 &&
          typeof lookup.reportedAmountRaw === 'number' &&
          Number.isFinite(lookup.reportedAmountRaw) &&
          lookup.reportedAmountRaw > 0
        ) {
          const computedPkr =
            lookup.sourceApi === 'v3'
              ? Math.round(lookup.reportedAmountRaw) / 100
              : Math.round(lookup.reportedAmountRaw * 100) / 100;
          order.amountPkr = computedPkr;
          order.amountPaisa = Math.round(computedPkr * 100);
        }
        if (!order.paymentMethod && lookup.reportedIntent) {
          if (lookup.reportedIntent === 'EASYPAISA') order.paymentMethod = 'easypaisa';
          else if (lookup.reportedIntent === 'PAYFAST') order.paymentMethod = 'jazzcash';
          else if (lookup.reportedIntent === 'RAAST') order.paymentMethod = 'raast';
          else if (lookup.reportedIntent === 'CYBERSOURCE' || lookup.reportedIntent === 'MPGS') {
            order.paymentMethod = 'card';
          }
          order.safepayIntent = order.safepayIntent || lookup.reportedIntent;
        }
      } else {
        reporterError = lookup.errorMessage;
        console.error(
          `[Payment Gateway] Verification failed for ${order.tracker}: ${reporterError}`
        );
      }
    } else if (!cfg.secretKeyConfigured) {
      reporterError = 'Payment verification secret key is not configured.';
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    order.lastCheckedAt = nowIso;

    const preserveCaptureFailed =
      order.status === 'failed' &&
      order.safepayState === 'CAPTURE_FAILED' &&
      (reporterStatus === 'pending' || reporterStatus === 'processing');

    if (reporterChecked) {
      order.verifiedByReporter = true;
      if (!preserveCaptureFailed) {
        order.safepayState = reporterState;
      }
    }

    // Guard: For direct_wallet (Easypaisa/JazzCash) orders awaiting Step 2 capture,
    // an AUTHORIZED state alone is not yet settled/captured — keep as 'processing' until capture completes.
    const awaitingWalletCapture =
      (order.checkoutFlow === 'direct_wallet' ||
        order.paymentMethod === 'easypaisa' ||
        order.paymentMethod === 'jazzcash') &&
      safepayWalletAuthSessions.has(`${order.orderId}:${order.tracker}`);
    const upperReporterState = reporterState.trim().toUpperCase();
    if (
      awaitingWalletCapture &&
      reporterStatus === 'paid' &&
      (upperReporterState === 'TRACKER_AUTHORIZED' || upperReporterState === 'AUTHORIZED')
    ) {
      reporterStatus = 'processing';
    }

    // Transition ONLY from authoritative provider API/Webhook evidence or checkout expiry
    // (never trust returnStatus === 'success'; allow late authoritative 'paid' even after local timeout)
    if (reporterStatus === 'paid') {
      order.status = 'paid';
      order.failureReason = '';
      order.verifiedAt = order.verifiedAt || nowIso;
    } else if (reporterStatus === 'processing' && !preserveCaptureFailed) {
      // Bank 3DS / OTP / authorization in progress: extend hold & checkout expiry so mobile 3DS never times out prematurely
      order.status = 'processing';
      order.failureReason = '';
      extendHoldsForOrder(order.orderId, order.tracker, 3 * 60 * 1000);
      const curExpMs = Date.parse(order.expiresAt || '');
      if (Number.isNaN(curExpMs) || curExpMs < nowMs + 3 * 60 * 1000) {
        order.expiresAt = new Date(nowMs + 3 * 60 * 1000).toISOString();
      }
    } else if (reporterStatus === 'failed' || (order.verifiedByWebhook && order.status === 'failed')) {
      order.status = 'failed';
      order.failureReason =
        order.failureReason || defaultFailureReasonForStatus('failed', order.purpose);
      releaseHoldsForOrder(order.orderId, order.tracker, 'released');
    } else if (
      reporterStatus === 'cancelled' ||
      (order.verifiedByWebhook && order.status === 'cancelled') ||
      (returnStatus === 'cancelled' && (order.status === 'pending' || order.status === 'processing'))
    ) {
      order.status = 'cancelled';
      order.failureReason =
        order.failureReason || defaultFailureReasonForStatus('cancelled', order.purpose);
      if (returnStatus === 'cancelled' && (!reporterState || reporterState === 'TRACKER_STARTED')) {
        order.safepayState = 'CANCELLED_BY_CUSTOMER';
      }
      releaseHoldsForOrder(order.orderId, order.tracker, 'released');
    } else if (
      reporterStatus === 'expired' ||
      (order.verifiedByWebhook && order.status === 'expired')
    ) {
      order.status = 'expired';
      order.failureReason =
        order.failureReason || defaultFailureReasonForStatus('expired', order.purpose);
      releaseHoldsForOrder(order.orderId, order.tracker, 'expired');
    } else if (
      (order.status === 'pending' || order.status === 'processing') &&
      isOrderPastCheckoutTimeout(
        order,
        order.status === 'processing'
          ? nowMs - 3 * 60 * 1000
          : returnStatus === 'success'
            ? nowMs - 60_000
            : nowMs
      )
    ) {
      // Automatic timeout (with 60s settlement grace when user returns from bank 3DS, and +3m grace while processing)
      order.status = 'expired';
      order.safepayState =
        reporterState && reporterState !== 'TRACKER_STARTED' ? reporterState : 'TRACKER_EXPIRED';
      order.failureReason = defaultFailureReasonForStatus('expired', order.purpose);
      releaseHoldsForOrder(order.orderId, order.tracker, 'expired');
    }

    const changed = order.status !== prevStatus || order.safepayState !== prevState;
    if (changed || reporterChecked) {
      order.updatedAt = nowIso;
    }
    return { reporterChecked, reporterError, changed };
  };

  // Official Safepay v2 Mobile Wallet Authorize + Capture flow for Easypaisa & JazzCash.
  // Processes mobile wallet checkout directly against Safepay's v2 API using server-held credentials
  // and ephemeral guest sessions (never collects MPIN/PIN, never exposes secrets or JWTs to the client).
  app.post('/api/payments/safepay/wallet-pay', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      if (!authCheck.isAdmin) {
        const maint = await getServerMaintenanceState();
        if (maint.enabled) {
          res.status(503).json({
            error:
              'Qismat Draw is currently paused for maintenance. Payments will resume once maintenance ends.',
            maintenance: true,
          });
          return;
        }
      }

      const cfg = getSafepaySandboxEnv();
      if (!cfg.envValid || !cfg.publicApiKeyConfigured || !cfg.secretKeyConfigured) {
        res.status(503).json({
          error: authCheck.isAdmin
            ? cfg.envError || 'Safepay API credentials are not configured on the backend server.'
            : 'Mobile wallet checkout is temporarily unavailable. Please try another payment option.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const action = String(body.action || '').trim().toLowerCase();
      if (action !== 'authorize' && action !== 'capture') {
        res.status(400).json({ error: 'Invalid wallet payment action.' });
        return;
      }

      const orderId = String(body.orderId || '').trim().slice(0, 120);
      const tracker = String(body.tracker || '').trim().slice(0, 120);
      if (!orderId && !tracker) {
        res.status(400).json({ error: 'Payment order reference is required.' });
        return;
      }

      const order = safepayState.orders.find(
        (o) =>
          (orderId && o.orderId === orderId) ||
          (tracker && o.tracker === tracker)
      );
      if (!order) {
        res.status(404).json({ error: 'Payment checkout session was not found. Please start checkout again.' });
        return;
      }
      if (!authCheck.isAdmin && order.userId && order.userId !== authCheck.uid) {
        res.status(403).json({ error: 'You are not authorized to complete this payment order.' });
        return;
      }
      if (order.paymentMethod !== 'easypaisa' && order.paymentMethod !== 'jazzcash') {
        res.status(400).json({ error: 'This checkout session is not a mobile wallet payment.' });
        return;
      }
      if (order.status === 'paid') {
        res.json({
          ok: true,
          step: 'captured',
          paid: true,
          status: order.status,
          safepayState: order.safepayState,
          order,
        });
        return;
      }
      if (order.status === 'cancelled' || order.status === 'expired') {
        res.status(409).json({
          error:
            order.status === 'expired'
              ? 'This payment session has expired. Please go back and start a fresh checkout.'
              : 'This payment session was cancelled. Please start a fresh checkout.',
        });
        return;
      }

      pruneSafepayWalletAuthSessions();
      let sessionKey = `${order.orderId}:${order.tracker}`;

      if (action === 'authorize') {
        const rawPhone = String(body.phone || order.userPhone || '').trim();
        const digitsOnly = rawPhone.replace(/[^\d]/g, '');
        let localPkPhone = '';
        let e164PkPhone = '';
        if (/^03\d{9}$/.test(digitsOnly)) {
          localPkPhone = digitsOnly;
          e164PkPhone = `+92${digitsOnly.slice(1)}`;
        } else if (/^923\d{9}$/.test(digitsOnly)) {
          localPkPhone = `0${digitsOnly.slice(2)}`;
          e164PkPhone = `+${digitsOnly}`;
        } else if (/^00923\d{9}$/.test(digitsOnly)) {
          localPkPhone = `0${digitsOnly.slice(4)}`;
          e164PkPhone = `+${digitsOnly.slice(2)}`;
        } else if (/^3\d{9}$/.test(digitsOnly)) {
          localPkPhone = `0${digitsOnly}`;
          e164PkPhone = `+92${digitsOnly}`;
        } else {
          res.status(400).json({
            error: 'Please enter a valid Pakistani mobile number (e.g., 03001234567 or +923001234567).',
          });
          return;
        }
        const formattedIntlPhone = `+92 ${localPkPhone.slice(1, 4)} ${localPkPhone.slice(4)}`;

        const rawCnic = String(body.cnic || '').replace(/\D/g, '').slice(0, 13);

        // If a prior capture attempt failed on this tracker, create a fresh Safepay v1 tracker
        // so the retry never reuses a consumed/failed tracker token.
        const upperOrderState = String(order.safepayState || '').toUpperCase();
        if (
          upperOrderState === 'CAPTURE_FAILED' ||
          upperOrderState === 'TRACKER_FAILED_AUTH' ||
          upperOrderState === 'TRACKER_CANCELLED'
        ) {
          try {
            const refreshInitResp = await fetch(`${cfg.baseUrl}/order/v1/init`, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
              },
              body: JSON.stringify({
                client: cfg.apiKey,
                amount: order.amountPkr,
                currency: 'PKR',
                environment: cfg.environment,
              }),
              signal: AbortSignal.timeout(12000),
            });
            const refreshInitJson = (await refreshInitResp.json().catch(() => ({}))) as {
              data?: { token?: string; state?: string };
            };
            const refreshedTracker = String(refreshInitJson?.data?.token || '').trim();
            if (refreshInitResp.ok && refreshedTracker) {
              safepayWalletAuthSessions.delete(sessionKey);
              order.tracker = refreshedTracker;
              order.safepayState = String(refreshInitJson?.data?.state || 'TRACKER_STARTED');
              order.failureReason = '';
              try {
                const parsedCheckout = new URL(order.checkoutUrl);
                parsedCheckout.searchParams.set('beacon', refreshedTracker);
                parsedCheckout.searchParams.set('tracker', refreshedTracker);
                order.checkoutUrl = parsedCheckout.toString();
              } catch {
                // keep existing checkoutUrl
              }
              for (const hold of safepayState.inventoryHolds) {
                if (hold.orderId === order.orderId && hold.status === 'active') {
                  hold.tracker = refreshedTracker;
                }
              }
              sessionKey = `${order.orderId}:${order.tracker}`;
              saveSafepayStore(safepayStoreFile, safepayState);
            }
          } catch {
            // Fall through and attempt authorize with current tracker
          }
        }

        // Step 1: Inspect live Safepay v2 capabilities for this tracker to pick the active wallet rail
        let capResp: globalThis.Response;
        try {
          capResp = await fetch(
            `${cfg.baseUrl}/order/payments/v2/capabilities?tracker=${encodeURIComponent(order.tracker)}`,
            {
              method: 'GET',
              headers: {
                Accept: 'application/json',
                'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
              },
              signal: AbortSignal.timeout(10000),
            }
          );
        } catch (err) {
          const msg = describeSafepayFetchError(
            err,
            'mobile wallet capabilities check',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Safepay Wallet]', msg);
          res.status(502).json({
            error: 'Unable to reach Safepay mobile wallet service right now. Please try again.',
          });
          return;
        }

        if (!capResp.ok) {
          const capErrJson = (await capResp.json().catch(() => ({}))) as {
            error?: string;
            status?: { errors?: string[]; message?: string };
            message?: string;
          };
          const capErr = redactSafepaySecrets(
            capErrJson?.error ||
              capErrJson?.status?.errors?.join(', ') ||
              capErrJson?.status?.message ||
              capErrJson?.message ||
              'Unable to verify Safepay mobile wallet capabilities right now.',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error(`[Safepay Wallet] Capabilities check failed (HTTP ${capResp.status}): ${capErr}`);
          res.status(502).json({ error: capErr });
          return;
        }

        const capJson = (await capResp.json().catch(() => ({}))) as {
          data?: Record<string, { enabled?: boolean }>;
        };
        const normalizedCaps: Record<string, { enabled?: boolean }> = {};
        if (capJson?.data && typeof capJson.data === 'object') {
          for (const [k, v] of Object.entries(capJson.data)) {
            normalizedCaps[k.toUpperCase()] = v || {};
          }
        }
        const easypaisaRailEnabled = Boolean(normalizedCaps.EASYPAISA?.enabled === true);
        const payfastRailEnabled = Boolean(normalizedCaps.PAYFAST?.enabled === true);

        let selectedRail: 'easypaisa' | 'payfast' | null = null;
        if (order.paymentMethod === 'easypaisa') {
          if (easypaisaRailEnabled) {
            selectedRail = 'easypaisa';
          } else if (payfastRailEnabled) {
            selectedRail = 'payfast';
          }
        } else if (order.paymentMethod === 'jazzcash') {
          if (payfastRailEnabled) {
            selectedRail = 'payfast';
          }
        }

        if (!selectedRail) {
          res.status(400).json({
            error:
              order.paymentMethod === 'easypaisa'
                ? 'Easypaisa mobile wallet rail is not enabled on this Safepay merchant account. Please try another payment method.'
                : 'JazzCash (PayFast) mobile wallet rail is not enabled on this Safepay merchant account. Please try another payment method.',
          });
          return;
        }

        if (selectedRail === 'payfast' && !/^\d{13}$/.test(rawCnic)) {
          res.status(400).json({
            error: 'Please enter a valid 13-digit CNIC number (without dashes) to authorize this mobile wallet payment.',
            requiresCnic: true,
            rail: selectedRail,
          });
          return;
        }

        // Step 2: Create ephemeral Safepay guest session linked to the customer's wallet phone
        const cleanNameParts = (order.userName || 'Qismat Customer')
          .replace(/[^A-Za-z0-9\s.'-]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        const firstName = (cleanNameParts[0] || 'Qismat').slice(0, 50);
        const lastName = (
          cleanNameParts.length > 1 ? cleanNameParts.slice(1).join(' ') : 'Customer'
        ).slice(0, 50);
        const primaryGuestEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.userEmail || '')
          ? order.userEmail
          : `customer.${order.userId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'guest'}@qismatdraw.app`;

        const createGuestSession = (emailToUse: string) =>
          fetch(`${cfg.baseUrl}/user/v1/guest/`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              first_name: firstName,
              last_name: lastName,
              email: emailToUse,
              phone: formattedIntlPhone,
              country: 'PK',
            }),
            signal: AbortSignal.timeout(12000),
          });

        let guestResp: globalThis.Response;
        try {
          guestResp = await createGuestSession(primaryGuestEmail);
          // If Safepay rejects an email already registered as a full account, retry once with a unique guest email
          if (guestResp.status === 400 || guestResp.status === 409) {
            const fallbackEmail = `guest.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@qismatdraw.app`;
            const retryResp = await createGuestSession(fallbackEmail);
            if (retryResp.ok) {
              guestResp = retryResp;
            }
          }
        } catch (err) {
          const msg = describeSafepayFetchError(
            err,
            'guest session creation (/user/v1/guest/)',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Safepay Wallet]', msg);
          res.status(502).json({
            error: 'Unable to initialize your Safepay wallet session. Please try again.',
          });
          return;
        }

        const guestJson = (await guestResp.json().catch(() => ({}))) as {
          error?: string;
          data?: { session?: string; token?: string };
          status?: { errors?: string[]; message?: string };
          message?: string;
        };
        const guestSession = String(guestJson?.data?.session || '').trim();
        if (!guestResp.ok || !guestSession) {
          const guestErr = redactSafepaySecrets(
            guestJson?.error ||
              guestJson?.status?.errors?.join(', ') ||
              guestJson?.status?.message ||
              guestJson?.message ||
              'Safepay rejected guest session creation for this mobile number.',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error(`[Safepay Wallet] Guest creation failed (HTTP ${guestResp.status}): ${guestErr}`);
          res.status(guestResp.status >= 400 && guestResp.status < 500 ? guestResp.status : 502).json({
            error: guestErr,
          });
          return;
        }

        // Step 3: Attach order metadata to the tracker (best-effort)
        await fetch(`${cfg.baseUrl}/order/metadata/v1/add`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${guestSession}`,
          },
          body: JSON.stringify({
            tracker: order.tracker,
            data: [
              { key: 'order_id', value: order.orderId },
              { key: 'source', value: 'custom' },
            ],
          }),
          signal: AbortSignal.timeout(6000),
        }).catch(() => undefined);

        // Step 4: Authorize mobile wallet payment via Safepay v2
        const authorizeBody =
          selectedRail === 'easypaisa'
            ? {
                tracker: order.tracker,
                intent: 'easypaisa',
              }
            : {
                tracker: order.tracker,
                intent: 'payfast',
                payfast_authorization: {
                  account_number: localPkPhone,
                  cnic: rawCnic,
                  bank_id: '1',
                  product_id: order.tracker,
                  account_type_id: '4',
                },
              };

        let authResp: globalThis.Response;
        try {
          authResp = await fetch(`${cfg.baseUrl}/order/payments/v2/authorize`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: `Bearer ${guestSession}`,
            },
            body: JSON.stringify(authorizeBody),
            signal: AbortSignal.timeout(20000),
          });
        } catch (err) {
          const msg = describeSafepayFetchError(
            err,
            'wallet authorization (/order/payments/v2/authorize)',
            cfg.secretKey,
            cfg.webhookSecret
          );
          console.error('[Safepay Wallet]', msg);
          res.status(502).json({
            error: 'Safepay wallet authorization timed out. Please try again.',
          });
          return;
        }

        const authJson = (await authResp.json().catch(() => ({}))) as {
          error?: string;
          data?: {
            token?: string;
            request_id?: string;
            transaction_id?: string;
            tracker?: string;
            status?: string;
            auth_response?: Record<string, unknown>;
          };
          status?: { errors?: string[]; message?: string };
          message?: string;
        };

        if (!authResp.ok) {
          const authErr = redactSafepaySecrets(
            authJson?.error ||
              authJson?.status?.errors?.join(', ') ||
              authJson?.status?.message ||
              authJson?.message ||
              'Safepay declined the mobile wallet authorization request. Please check the number and try again.',
            cfg.secretKey,
            cfg.webhookSecret
          );
          if (authResp.status >= 400 && authResp.status < 500) {
            console.info(
              `[Safepay Wallet] Authorize declined (HTTP ${authResp.status}) for ${order.orderId}: ${authErr}`
            );
          } else {
            console.error(
              `[Safepay Wallet] Authorize failed (HTTP ${authResp.status}) for ${order.orderId}: ${authErr}`
            );
          }
          res.status(authResp.status >= 400 && authResp.status < 500 ? authResp.status : 502).json({
            error: authErr,
          });
          return;
        }

        const authData = authJson?.data || {};
        const requestId = String(
          authData.request_id ||
            authData.token ||
            (authData.auth_response && typeof authData.auth_response.request_id === 'string'
              ? authData.auth_response.request_id
              : '') ||
            authData.transaction_id ||
            order.tracker
        ).trim();

        safepayWalletAuthSessions.set(sessionKey, {
          session: guestSession,
          requestId,
          intent: selectedRail,
          userId: authCheck.uid,
          phoneE164: e164PkPhone,
          expiresAtMs: Date.now() + 10 * 60 * 1000,
        });

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        order.status = 'processing';
        order.safepayState = 'PENDING_CONFIRMATION';
        order.safepayIntent = selectedRail.toUpperCase();
        order.userPhone = localPkPhone;
        order.failureReason = '';
        order.updatedAt = nowIso;
        extendHoldsForOrder(order.orderId, order.tracker, 5 * 60 * 1000);
        const curExpMs = Date.parse(order.expiresAt || '');
        if (Number.isNaN(curExpMs) || curExpMs < nowMs + 5 * 60 * 1000) {
          order.expiresAt = new Date(nowMs + 5 * 60 * 1000).toISOString();
        }
        saveSafepayStore(safepayStoreFile, safepayState);

        const authorizeWalletLabel =
          order.paymentMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash';
        res.json({
          ok: true,
          step: 'authorized',
          rail: selectedRail,
          walletMethod: order.paymentMethod,
          requiresOtp: selectedRail === 'payfast',
          requestId,
          phoneDisplay: localPkPhone,
          environment: cfg.environment,
          message:
            selectedRail === 'easypaisa'
              ? cfg.environment === 'sandbox'
                ? `Safepay Sandbox authorized your ${authorizeWalletLabel} request. Tap "Confirm & Complete Payment" to settle and verify.`
                : `A payment prompt has been sent to your ${authorizeWalletLabel} mobile app. Approve it on your phone, then tap "Confirm & Complete Payment".`
              : cfg.environment === 'sandbox'
                ? `Safepay Sandbox authorized your ${authorizeWalletLabel} wallet request. Tap "Confirm & Complete Payment" (Sandbox OTP 999999 prefilled).`
                : `Approve the ${authorizeWalletLabel} MPIN prompt on your mobile phone (or enter the OTP if prompted), then tap "Confirm & Complete Payment".`,
          order,
        });
        return;
      }

      // action === 'capture'
      const cachedAuth = safepayWalletAuthSessions.get(sessionKey);
      if (!cachedAuth || cachedAuth.expiresAtMs <= Date.now()) {
        safepayWalletAuthSessions.delete(sessionKey);
        res.status(409).json({
          error: 'Authorization session expired. Please request a fresh payment prompt.',
          code: 'AUTH_SESSION_EXPIRED',
        });
        return;
      }
      if (!authCheck.isAdmin && cachedAuth.userId !== authCheck.uid) {
        res.status(403).json({ error: 'You are not authorized to complete this payment session.' });
        return;
      }

      const rawOtpInput = String(body.otp || '').replace(/\D/g, '').slice(0, 8);
      if (cachedAuth.intent === 'payfast' && rawOtpInput.length > 0 && !/^\d{4,8}$/.test(rawOtpInput)) {
        res.status(400).json({ error: 'Please enter a valid 4–8 digit verification OTP code.' });
        return;
      }
      // Safepay's JazzCash mobile wallet rail settles via MPIN push using otp: "999999" by default
      const effectivePayfastOtp = rawOtpInput || '999999';

      const captureBody =
        cachedAuth.intent === 'easypaisa'
          ? {
              tracker: order.tracker,
              intent: 'easypaisa',
              easypaisa_settlement: {
                request_id: cachedAuth.requestId,
              },
            }
          : {
              tracker: order.tracker,
              intent: 'payfast',
              payfast_settlement: {
                request_id: cachedAuth.requestId,
                otp: effectivePayfastOtp,
              },
            };

      let captureResp: globalThis.Response;
      try {
        captureResp = await fetch(`${cfg.baseUrl}/order/payments/v2/capture`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cachedAuth.session}`,
          },
          body: JSON.stringify(captureBody),
          signal: AbortSignal.timeout(25000),
        });
      } catch (err) {
        const msg = describeSafepayFetchError(
          err,
          'wallet capture (/order/payments/v2/capture)',
          cfg.secretKey,
          cfg.webhookSecret
        );
        console.error('[Safepay Wallet]', msg);
        res.status(502).json({
          error: 'Safepay capture request timed out. Tap "Verify" or try again shortly.',
        });
        return;
      }

      const captureJson = (await captureResp.json().catch(() => ({}))) as {
        error?: string;
        data?: {
          token?: string;
          tracker?: string;
          state?: string;
          status?: string;
          currency?: string;
          amount?: number | string;
          reference?: string;
          signature?: string;
          transaction_id?: string;
        };
        status?: { errors?: string[]; message?: string };
        message?: string;
      };

      if (!captureResp.ok) {
        // Double-check Safepay Reporter BEFORE clearing auth session so an uncaptured TRACKER_AUTHORIZED
        // can NEVER be mistaken for a settled capture; only a true TRACKER_ENDED / CAPTURED state counts as paid.
        const fallbackVerify = await verifyOrderWithSafepay(order, cfg, 'success');
        safepayWalletAuthSessions.delete(sessionKey);
        if (
          (order.status as SafepayTxStatus) === 'paid' &&
          order.safepayState !== 'TRACKER_AUTHORIZED' &&
          order.safepayState !== 'AUTHORIZED'
        ) {
          saveSafepayStore(safepayStoreFile, safepayState);
          res.json({
            ok: true,
            step: 'captured',
            paid: true,
            status: order.status,
            safepayState: order.safepayState,
            verifiedByReporter: order.verifiedByReporter,
            reporterError: fallbackVerify.reporterError || undefined,
            order,
          });
          return;
        }

        const rawGatewayErr = redactSafepaySecrets(
          captureJson?.error ||
            captureJson?.status?.errors?.join(', ') ||
            captureJson?.status?.message ||
            captureJson?.message ||
            '',
          cfg.secretKey,
          cfg.webhookSecret
        );
        const walletLabel = order.paymentMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash';
        const isSandboxSwitchDecline =
          /\b(?:002|999|011)\b|transaction (?:has )?failed|connectivity failed/i.test(
            rawGatewayErr
          );
        const friendlyError =
          cfg.environment === 'sandbox' && isSandboxSwitchDecline
            ? `Safepay Sandbox's external ${walletLabel} (PayFast v1/v2) test switch declined capture ("${rawGatewayErr || 'Transaction Failed'}"), so PKR 0 was settled and it will not add to Safepay Payments 2.0 balance. Use Card or Google Pay for instant Safepay Payments 2.0 settlement & balance testing in Sandbox.`
            : rawGatewayErr ||
              (cachedAuth.intent === 'easypaisa'
                ? 'Easypaisa payment was not approved yet. Please approve the prompt in your Easypaisa app and try again.'
                : 'JazzCash mobile wallet verification failed. Please approve the prompt on your phone and try again.');

        const nowIso = new Date().toISOString();
        order.status = 'failed';
        order.safepayState = 'CAPTURE_FAILED';
        order.failureReason = rawGatewayErr || friendlyError;
        order.updatedAt = nowIso;
        saveSafepayStore(safepayStoreFile, safepayState);

        if (!(cfg.environment === 'sandbox' && isSandboxSwitchDecline)) {
          console.info(
            `[Safepay Wallet] Capture not completed (rail=${cachedAuth.intent}, env=${cfg.environment}) for ${order.orderId}.`
          );
        }
        res.status(200).json({
          ok: false,
          declined: true,
          code: 'WALLET_CAPTURE_DECLINED',
          rail: cachedAuth.intent,
          environment: cfg.environment,
          gatewayError: rawGatewayErr || undefined,
          error: friendlyError,
          order,
        });
        return;
      }

      safepayWalletAuthSessions.delete(sessionKey);

      // Authoritatively verify settlement with Safepay Reporter API (retry once after brief delay if settling)
      let verifyResult = await verifyOrderWithSafepay(order, cfg, 'success');
      if ((order.status as SafepayTxStatus) !== 'paid') {
        await new Promise((resolve) => setTimeout(resolve, 750));
        verifyResult = await verifyOrderWithSafepay(order, cfg, 'success');
      }

      // Safepay's /order/payments/v2/capture HTTP 200 returns a completed Transaction receipt
      // ({ token, tracker, currency, amount, reference, signature }) without a `state` field.
      // Validate tracker, currency, and amount before confirming settlement when Reporter is lagging.
      if ((order.status as SafepayTxStatus) !== 'paid') {
        const capData = captureJson?.data || {};
        const directCaptureState = String(capData.state || capData.status || '').trim();
        const hasReceiptId = Boolean(
          String(capData.token || capData.reference || capData.signature || capData.transaction_id || '').trim()
        );
        const trackerMatches = !capData.tracker || String(capData.tracker).trim() === order.tracker;
        const currencyMatches =
          !capData.currency || String(capData.currency).trim().toUpperCase() === 'PKR';
        const capAmountNum = Number(capData.amount);
        const amountMatches =
          capData.amount === undefined ||
          capData.amount === null ||
          (Number.isFinite(capAmountNum) &&
            (Math.abs(capAmountNum - order.amountPaisa) <= 1 ||
              Math.abs(capAmountNum - order.amountPkr) <= 0.01));

        if (
          mapSafepayStateToOrderStatus(directCaptureState) === 'paid' ||
          (hasReceiptId && trackerMatches && currencyMatches && amountMatches)
        ) {
          const nowIso = new Date().toISOString();
          order.status = 'paid';
          order.verifiedByReporter = true;
          order.safepayState = directCaptureState || 'TRACKER_CAPTURED';
          order.failureReason = '';
          order.verifiedAt = order.verifiedAt || nowIso;
          order.updatedAt = nowIso;
        }
      }

      saveSafepayStore(safepayStoreFile, safepayState);
      const finalStatus = order.status as SafepayTxStatus;
      if (finalStatus === 'paid') {
        const callerToken = extractFirebaseIdTokenFromReq(req);
        void triggerGharKaDastarkhwanForPaidSafepayOrder(order, 'safepay_wallet', callerToken);
      }

      res.json({
        ok: true,
        step: 'captured',
        paid: finalStatus === 'paid',
        status: finalStatus,
        safepayState: order.safepayState,
        verifiedByReporter: order.verifiedByReporter,
        reporterError: verifyResult.reporterError || undefined,
        order,
      });
    } catch (error) {
      const cfg = getSafepaySandboxEnv();
      const safeErr = redactSafepaySecrets(
        error instanceof Error ? error.message : 'Unable to process mobile wallet payment.',
        cfg.secretKey,
        cfg.webhookSecret
      );
      console.error('[Safepay Wallet] Unexpected /wallet-pay error:', safeErr);
      res.status(500).json({
        error: 'Unable to complete mobile wallet payment right now. Please try again.',
      });
    }
  });

  // QismatDraw-branded payment return bridge for embedded checkout & mobile full-screen bank/3DS redirects.
  // Inside embedded checkout it notifies the parent modal immediately via postMessage;
  // in a top-level mobile browser tab it redirects cleanly to /?safepay_status=... for server verification.
  const handleSafepayPaymentReturn = (req: Request, res: Response) => {
    const bodyObj =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rawStatus = String(
      req.query.safepay_status || req.query.status || bodyObj.safepay_status || bodyObj.status || 'success'
    )
      .trim()
      .toLowerCase();
    const status = rawStatus === 'cancelled' || rawStatus === 'cancel' ? 'cancelled' : 'success';
    const orderId = String(req.query.order_id || bodyObj.order_id || '').trim().slice(0, 120);
    const tracker = String(
      req.query.tracker || req.query.beacon || bodyObj.tracker || bodyObj.beacon || ''
    )
      .trim()
      .slice(0, 120);

    const payloadJson = JSON.stringify({
      type: 'QISMAT_SAFEPAY_RETURN',
      status,
      orderId,
      tracker,
    }).replace(/</g, '\\u003c');

    const sp = new URLSearchParams();
    sp.set('safepay_status', status);
    if (orderId) sp.set('order_id', orderId);
    if (tracker) sp.set('tracker', tracker);
    const topRedirectJson = JSON.stringify(`/?${sp.toString()}`).replace(/</g, '\\u003c');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>QismatDraw — Verifying Payment</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#18181b;text-align:center;padding:24px}
    .spin{width:34px;height:34px;border:3px solid #e4e4e7;border-top-color:#312ecb;border-radius:50%;animation:s .8s linear infinite;margin:0 auto 12px}
    @keyframes s{to{transform:rotate(360deg)}}
    h1{font-size:16px;font-weight:700;margin:0 0 6px}
    p{font-size:12px;color:#71717a;margin:0}
  </style>
</head>
<body>
  <div>
    <div class="spin"></div>
    <h1>${status === 'cancelled' ? 'Payment Cancelled' : 'Verifying Payment...'}</h1>
    <p>${status === 'cancelled' ? 'Updating your QismatDraw order status...' : 'Confirming your QismatDraw payment securely...'}</p>
  </div>
  <script>
    (function(){
      var payload = ${payloadJson};
      var deliveredSameOrigin = false;
      var isInIframe = false;
      try {
        isInIframe = window.self !== window.top;
      } catch (e) {
        isInIframe = true;
      }
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          var bc = new BroadcastChannel('qismat_payment_return');
          bc.postMessage(payload);
          bc.close();
        }
      } catch (e) {}
      try {
        window.localStorage.setItem('qismat_payment_return_signal', JSON.stringify({
          type: payload.type,
          status: payload.status,
          orderId: payload.orderId,
          tracker: payload.tracker,
          ts: Date.now()
        }));
      } catch (e) {}
      try {
        var cur = window;
        for (var depth = 0; depth < 6; depth++) {
          if (!cur.parent || cur.parent === cur) break;
          cur = cur.parent;
          var parentSameOrigin = false;
          try {
            if (cur.location && cur.location.origin === window.location.origin) {
              parentSameOrigin = true;
              deliveredSameOrigin = true;
            }
          } catch (e) {}
          try {
            cur.postMessage(payload, parentSameOrigin ? window.location.origin : '*');
          } catch (e) {}
        }
      } catch (e) {}
      if (deliveredSameOrigin || isInIframe) {
        return;
      }
      // If opened as a popup/new tab from mobile checkout, notify opener and close if allowed
      try {
        if (window.opener && window.opener !== window) {
          try {
            window.opener.postMessage(payload, window.location.origin);
          } catch (e) {}
          try {
            window.opener.postMessage(payload, '*');
          } catch (e) {}
          try { window.close(); } catch (e) {}
        }
      } catch (e) {}
      // Only redirect current frame (never window.top) when this page is NOT inside our checkout iframe
      window.location.replace(${topRedirectJson});
    })();
  </script>
</body>
</html>`);
  };
  app.get('/payment-return', handleSafepayPaymentReturn);
  app.post('/payment-return', express.urlencoded({ extended: false }), handleSafepayPaymentReturn);

  // Automatic background expiry & hold-cleanup worker (respects 10-minute checkout window and 3DS processing grace)
  let backgroundReconcileRunning = false;
  const runBackgroundSafepayReconcile = async (maxOrders = 8) => {
    if (backgroundReconcileRunning) return;
    const nowMs = Date.now();
    const prunedHolds = pruneExpiredHolds(nowMs);
    const cfg = getSafepaySandboxEnv();
    if (!cfg.envValid || !cfg.secretKeyConfigured) {
      if (prunedHolds) saveSafepayStore(safepayStoreFile, safepayState);
      return;
    }

    const candidates = safepayState.orders
      .filter(
        (o) =>
          (o.status === 'pending' && isOrderPastCheckoutTimeout(o, nowMs)) ||
          (o.status === 'processing' && isOrderPastCheckoutTimeout(o, nowMs - 3 * 60 * 1000))
      )
      .slice(0, maxOrders);

    if (candidates.length === 0) {
      if (prunedHolds) saveSafepayStore(safepayStoreFile, safepayState);
      return;
    }

    backgroundReconcileRunning = true;
    try {
      let dirty = prunedHolds;
      for (const order of candidates) {
        const res = await verifyOrderWithSafepay(order, cfg);
        if (res.changed || res.reporterChecked) {
          dirty = true;
        }
      }
      if (dirty) {
        saveSafepayStore(safepayStoreFile, safepayState);
      }
    } catch (err) {
      console.error('[Payment Gateway] Background expiry reconciliation error:', err);
    } finally {
      backgroundReconcileRunning = false;
    }
  };

  setTimeout(() => {
    void runBackgroundSafepayReconcile(12);
  }, 5000);
  const safepayReconcileInterval = setInterval(() => {
    void runBackgroundSafepayReconcile(8);
  }, 15000);
  safepayReconcileInterval.unref?.();

  // Server-side Safepay Verification (Reporter API + verified Webhook store + automatic timeout — NEVER trusts URL return params)
  app.post('/api/payments/safepay/verify', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const cfg = getSafepaySandboxEnv();
      if (!cfg.envValid) {
        res.status(403).json({ error: cfg.envError });
        return;
      }

      const { orderId, tracker, returnStatus } = (req.body ?? {}) as {
        orderId?: string;
        tracker?: string;
        returnStatus?: string;
      };
      const cleanOrderId = String(orderId || '').trim();
      const cleanTracker = String(tracker || '').trim();

      let matched = safepayState.orders.find(
        (o) =>
          (cleanOrderId && o.orderId === cleanOrderId) ||
          (cleanTracker && o.tracker === cleanTracker)
      );

      if (matched && !authCheck.isAdmin && matched.userId && matched.userId !== authCheck.uid) {
        res.status(403).json({ error: 'You are not authorized to verify this payment order.' });
        return;
      }

      const effectiveTracker = cleanTracker || matched?.tracker || '';
      if (!effectiveTracker) {
        res.status(404).json({
          error: 'Payment reference token is required for server-side verification.',
        });
        return;
      }

      if (!/^[A-Za-z0-9_-]{4,128}$/.test(effectiveTracker)) {
        res.status(400).json({ error: 'Invalid payment reference format.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (!matched) {
        const tempOrder: SafepayOrderRecord = {
          orderId: cleanOrderId || `QD-EXT-${effectiveTracker.slice(-8).toUpperCase()}`,
          tracker: effectiveTracker,
          checkoutUrl: '',
          environment: cfg.environment,
          currency: 'PKR',
          amountPkr: 0,
          amountPaisa: 0,
          status: 'pending',
          safepayState: 'TRACKER_STARTED',
          failureReason: '',
          expiresAt: new Date(Date.now() + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS).toISOString(),
          isTestPayment: false,
          userId: authCheck.uid,
          userName: 'Participant',
          userEmail: authCheck.email,
          userPhone: '',
          prizeId: '',
          prizeTitle: 'Online Payment Order',
          ticketCount: 0,
          ticketNumbers: [],
          paymentIds: [],
          verifiedByWebhook: false,
          verifiedByReporter: false,
          webhookEventId: '',
          webhookSignatureValid: false,
          receiptHash: sha256(`${effectiveTracker}|${nowIso}`),
          createdAt: nowIso,
          updatedAt: nowIso,
          verifiedAt: '',
        };
        const check = await verifyOrderWithSafepay(tempOrder, cfg, returnStatus);
        if (!check.reporterChecked && tempOrder.status === 'pending') {
          res.status(404).json({
            error: authCheck.isAdmin
              ? check.reporterError || 'Safepay order not found and could not be verified on Safepay.'
              : 'Payment order could not be verified yet. Please try again in a moment.',
          });
          return;
        }
        matched = tempOrder;
        safepayState.orders.unshift(matched);
        saveSafepayStore(safepayStoreFile, safepayState);

        res.json({
          ok: true,
          verified: matched.status === 'paid',
          status: matched.status,
          safepayState: matched.safepayState,
          verifiedByReporter: matched.verifiedByReporter,
          verifiedByWebhook: matched.verifiedByWebhook,
          reporterChecked: check.reporterChecked,
          reporterError: check.reporterChecked
            ? undefined
            : authCheck.isAdmin
              ? check.reporterError
              : 'Payment verification is still in progress.',
          order: matched,
        });
        return;
      }

      const check = await verifyOrderWithSafepay(matched, cfg, returnStatus);
      saveSafepayStore(safepayStoreFile, safepayState);
      if (matched.status === 'paid') {
        const callerToken = extractFirebaseIdTokenFromReq(req);
        void triggerGharKaDastarkhwanForPaidSafepayOrder(matched, 'safepay_verify', callerToken);
      }

      res.json({
        ok: true,
        verified: matched.status === 'paid',
        status: matched.status,
        safepayState: matched.safepayState,
        verifiedByReporter: matched.verifiedByReporter,
        verifiedByWebhook: matched.verifiedByWebhook,
        reporterChecked: check.reporterChecked,
        reporterError: check.reporterChecked
          ? undefined
          : authCheck.isAdmin
            ? check.reporterError
            : 'Payment verification is still in progress.',
        order: matched,
      });
    } catch (error) {
      const cfg = getSafepaySandboxEnv();
      const safeErr = redactSafepaySecrets(
        error instanceof Error ? error.message : 'Unable to verify payment status.',
        cfg.secretKey,
        cfg.webhookSecret
      );
      console.error('[Safepay Sandbox] Unexpected /verify error:', safeErr);
      res.status(500).json({
        error: 'Unable to verify payment status right now. Please try again shortly.',
      });
    }
  });

  // Automatic batch reconciliation endpoint (Customer reconciles own orders; Admin reconciles all pending orders)
  app.post('/api/payments/safepay/reconcile', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const cfg = getSafepaySandboxEnv();
      if (!cfg.envValid) {
        res.status(403).json({ error: cfg.envError });
        return;
      }

      const body = (req.body ?? {}) as {
        trackers?: unknown;
        orderIds?: unknown;
      };
      const reqTrackers = new Set(
        Array.isArray(body.trackers)
          ? body.trackers.map((t) => String(t || '').trim()).filter((t) => /^[A-Za-z0-9_-]{4,128}$/.test(t)).slice(0, 30)
          : []
      );
      const reqOrderIds = new Set(
        Array.isArray(body.orderIds)
          ? body.orderIds.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 30)
          : []
      );

      const scopedOrders = safepayState.orders.filter((o) => {
        if (!authCheck.isAdmin && o.userId !== authCheck.uid) {
          return false;
        }
        if (reqTrackers.size > 0 || reqOrderIds.size > 0) {
          return reqTrackers.has(o.tracker) || reqOrderIds.has(o.orderId);
        }
        return o.status === 'pending' || o.status === 'processing';
      });

      let dirty = false;
      const pendingScoped = scopedOrders
        .slice(0, 15)
        .filter((o) => o.status === 'pending' || o.status === 'processing');
      if (pendingScoped.length > 0) {
        const checks = await Promise.all(
          pendingScoped.map((order) => verifyOrderWithSafepay(order, cfg))
        );
        if (checks.some((c) => c.changed || c.reporterChecked)) {
          dirty = true;
        }
      }

      // Also verify any requested tracker that is not yet in server store (e.g., after container restart) in parallel
      const knownTrackers = new Set(scopedOrders.map((o) => o.tracker));
      const unknownTrackers = Array.from(reqTrackers).filter((t) => !knownTrackers.has(t));
      const externalResults: SafepayOrderRecord[] = [];
      if (unknownTrackers.length > 0) {
        await Promise.all(
          unknownTrackers.map(async (tracker) => {
            const nowIso = new Date().toISOString();
            const probe: SafepayOrderRecord = {
              orderId: `QD-EXT-${tracker.slice(-8).toUpperCase()}`,
              tracker,
              checkoutUrl: '',
              environment: cfg.environment,
              currency: 'PKR',
              amountPkr: 0,
              amountPaisa: 0,
              status: 'pending',
              safepayState: 'TRACKER_STARTED',
              failureReason: '',
              expiresAt: new Date(Date.now() + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS).toISOString(),
              isTestPayment: false,
              userId: authCheck.uid,
              userName: 'Participant',
              userEmail: authCheck.email,
              userPhone: '',
              prizeId: '',
              prizeTitle: 'Online Payment Order',
              ticketCount: 0,
              ticketNumbers: [],
              paymentIds: [],
              verifiedByWebhook: false,
              verifiedByReporter: false,
              webhookEventId: '',
              webhookSignatureValid: false,
              receiptHash: sha256(`${tracker}|${nowIso}`),
              createdAt: nowIso,
              updatedAt: nowIso,
              verifiedAt: '',
            };
            const check = await verifyOrderWithSafepay(probe, cfg);
            if (check.reporterChecked) {
              externalResults.push(probe);
            }
          })
        );
      }

      if (dirty) {
        saveSafepayStore(safepayStoreFile, safepayState);
      }

      res.json({
        ok: true,
        orders: [...scopedOrders, ...externalResults],
      });
    } catch (error) {
      console.error('[Safepay Sandbox] Unexpected /reconcile error:', error);
      res.status(500).json({
        error: 'Unable to reconcile payment statuses right now.',
      });
    }
  });

  // Admin list of Safepay Sandbox transactions & generated payment links
  app.get('/api/payments/safepay/transactions', async (req: Request, res: Response) => {
    const authResult = await verifyBootstrappedAdminRequest(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    // Automatically expire any pending orders that have exceeded checkout timeout before responding
    const nowMs = Date.now();
    const cfg = getSafepaySandboxEnv();
    let expiredAny = pruneExpiredHolds(nowMs);
    for (const order of safepayState.orders) {
      if (order.safepayState === 'CAPTURE_FAILED' && order.status === 'pending') {
        order.status = 'failed';
        order.updatedAt = new Date(nowMs).toISOString();
        expiredAny = true;
      } else if (
        order.apiVersion === 'v1' &&
        (order.safepayState === 'TRACKER_AUTHORIZED' || order.safepayState === 'AUTHORIZED') &&
        order.status === 'paid'
      ) {
        order.status = 'failed';
        order.safepayState = 'CAPTURE_FAILED';
        order.failureReason =
          order.failureReason ||
          'Authorized on Safepay Legacy Payments 1.0 without capture settlement (PKR 0 settled).';
        order.updatedAt = new Date(nowMs).toISOString();
        expiredAny = true;
      } else if (order.status === 'pending' && isOrderPastCheckoutTimeout(order, nowMs)) {
        order.status = 'expired';
        order.safepayState = order.safepayState === 'TRACKER_STARTED' ? 'TRACKER_EXPIRED' : order.safepayState;
        order.failureReason =
          order.failureReason || defaultFailureReasonForStatus('expired', order.purpose);
        order.updatedAt = new Date(nowMs).toISOString();
        releaseHoldsForOrder(order.orderId, order.tracker, 'expired');
        expiredAny = true;
      }
    }
    if (expiredAny) {
      saveSafepayStore(safepayStoreFile, safepayState);
    }

    const sorted = [...safepayState.orders].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    res.json({
      ok: true,
      environment: cfg.environment,
      currency: 'PKR',
      transactions: sorted,
    });
  });

  // Admin bulk-clear of Safepay Sandbox pending / unsuccessful (failed + cancelled + expired) history (NEVER deletes paid orders)
  app.post('/api/payments/safepay/transactions/clear', async (req: Request, res: Response) => {
    try {
      const authResult = await verifyBootstrappedAdminRequest(req);
      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const rawScope = String((req.body ?? {}).scope || '').trim().toLowerCase();
      if (
        rawScope !== 'pending' &&
        rawScope !== 'rejected' &&
        rawScope !== 'pending_and_rejected' &&
        rawScope !== 'paid'
      ) {
        res.status(400).json({
          error: 'Invalid clear scope. Allowed scopes: pending, rejected, pending_and_rejected, paid.',
        });
        return;
      }

      const rawTimeframe = String((req.body ?? {}).timeframe || 'all').trim().toLowerCase();
      const allowedTimeframes = [
        'all',
        'current',
        'last_week',
        'last_month',
        'older_than_week',
        'older_than_month',
      ] as const;
      type ClearTimeframe = (typeof allowedTimeframes)[number];
      if (!allowedTimeframes.includes(rawTimeframe as ClearTimeframe)) {
        res.status(400).json({
          error:
            'Invalid timeframe. Allowed timeframes: all, current, last_week, last_month, older_than_week, older_than_month.',
        });
        return;
      }
      const timeframe = rawTimeframe as ClearTimeframe;

      const nowMs = Date.now();
      const DAY_MS = 24 * 60 * 60 * 1000;
      const matchesTimeframe = (order: SafepayOrderRecord): boolean => {
        if (timeframe === 'all') return true;
        const tsRaw = order.verifiedAt || order.updatedAt || order.createdAt;
        const tsMs = new Date(tsRaw).getTime();
        if (!Number.isFinite(tsMs)) return timeframe === 'older_than_week' || timeframe === 'older_than_month';
        const ageMs = Math.max(0, nowMs - tsMs);
        if (timeframe === 'current') return ageMs <= DAY_MS;
        if (timeframe === 'last_week') return ageMs <= 7 * DAY_MS;
        if (timeframe === 'last_month') return ageMs <= 30 * DAY_MS;
        if (timeframe === 'older_than_week') return ageMs > 7 * DAY_MS;
        if (timeframe === 'older_than_month') return ageMs > 30 * DAY_MS;
        return true;
      };

      const shouldClear = (order: SafepayOrderRecord): boolean => {
        if (!matchesTimeframe(order)) return false;
        if (rawScope === 'paid') return order.status === 'paid';
        if (order.status === 'paid') return false;
        if (rawScope === 'pending') return order.status === 'pending' || order.status === 'processing';
        if (rawScope === 'rejected') {
          return (
            order.status === 'failed' ||
            order.status === 'cancelled' ||
            order.status === 'expired'
          );
        }
        return (
          order.status === 'pending' ||
          order.status === 'processing' ||
          order.status === 'failed' ||
          order.status === 'cancelled' ||
          order.status === 'expired'
        );
      };

      const clearedOrders = safepayState.orders.filter(shouldClear);
      const remainingOrders = safepayState.orders.filter((order) => !shouldClear(order));

      if (clearedOrders.length > 0) {
        safepayState.orders = remainingOrders;
        saveSafepayStore(safepayStoreFile, safepayState);
      }

      const sorted = [...safepayState.orders].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      res.json({
        ok: true,
        scope: rawScope,
        timeframe,
        clearedCount: clearedOrders.length,
        clearedOrderIds: clearedOrders.map((o) => o.orderId),
        remainingCount: sorted.length,
        transactions: sorted,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to clear Safepay history.',
      });
    }
  });

  // Admin single-record delete for Safepay Sandbox order history (including paid sandbox history)
  app.delete('/api/payments/safepay/transactions/:orderId', async (req: Request, res: Response) => {
    try {
      const authResult = await verifyBootstrappedAdminRequest(req);
      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const orderId = String(req.params.orderId || '').trim();
      if (!/^[A-Za-z0-9_-]{4,128}$/.test(orderId)) {
        res.status(400).json({ error: 'Invalid Safepay order ID format.' });
        return;
      }

      const idx = safepayState.orders.findIndex((o) => o.orderId === orderId);
      if (idx === -1) {
        res.status(404).json({ error: 'Safepay order record not found.' });
        return;
      }

      const target = safepayState.orders[idx];
      safepayState.orders.splice(idx, 1);
      if (target.status !== 'paid') {
        releaseHoldsForOrder(target.orderId, target.tracker, 'released');
      }
      saveSafepayStore(safepayStoreFile, safepayState);

      const sorted = [...safepayState.orders].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      res.json({
        ok: true,
        deletedOrderId: orderId,
        transactions: sorted,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Unable to delete payment order.',
      });
    }
  });

  // Release or consume a temporary inventory hold (and invalidate competing checkout attempts when the last ticket sells out)
  app.post('/api/payments/safepay/release-hold', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body ?? {}) as {
        orderId?: string;
        tracker?: string;
        reason?: 'consumed' | 'released' | 'sold_out';
        soldOutPrizeIds?: unknown;
      };
      const cleanOrderId = String(body.orderId || '').trim();
      const cleanTracker = String(body.tracker || '').trim();
      const matched = safepayState.orders.find(
        (o) =>
          (cleanOrderId && o.orderId === cleanOrderId) ||
          (cleanTracker && o.tracker === cleanTracker)
      );
      if (matched && !authCheck.isAdmin && matched.userId && matched.userId !== authCheck.uid) {
        res.status(403).json({ error: 'Not authorized to release this inventory hold.' });
        return;
      }

      const nextStatus = body.reason === 'consumed' || body.reason === 'sold_out' ? 'consumed' : 'released';
      const released = releaseHoldsForOrder(cleanOrderId, cleanTracker, nextStatus);
      let invalidatedCompeting = 0;

      const soldOutPrizeIds = Array.isArray(body.soldOutPrizeIds)
        ? body.soldOutPrizeIds.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 20)
        : [];
      if (body.reason === 'sold_out' && soldOutPrizeIds.length > 0) {
        const cfg = getSafepaySandboxEnv();
        invalidatedCompeting = await invalidateCompetingAttemptsForSoldOutPrizes(
          soldOutPrizeIds,
          cleanOrderId,
          cfg
        );
      }

      if (released) {
        saveSafepayStore(safepayStoreFile, safepayState);
      }
      res.json({
        ok: true,
        released,
        invalidatedCompeting,
      });
    } catch {
      res.status(500).json({ error: 'Unable to update inventory reservation.' });
    }
  });

  // Automatic provider refund/void when a late payment settles after the last ticket sold out.
  // NEVER claims refunded/cancelled unless the payment provider explicitly confirms it (2xx).
  app.post('/api/payments/safepay/cancel-or-refund', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const body = (req.body ?? {}) as {
        orderId?: string;
        tracker?: string;
        reason?: string;
      };
      const cleanOrderId = String(body.orderId || '').trim();
      const cleanTracker = String(body.tracker || '').trim();
      const reason =
        String(body.reason || 'Last ticket already sold out before payment confirmation')
          .trim()
          .slice(0, 180);

      const matched = safepayState.orders.find(
        (o) =>
          (cleanOrderId && o.orderId === cleanOrderId) ||
          (cleanTracker && o.tracker === cleanTracker)
      );
      if (!matched) {
        res.status(404).json({ error: 'Payment order not found.' });
        return;
      }
      if (!authCheck.isAdmin && matched.userId && matched.userId !== authCheck.uid) {
        res.status(403).json({ error: 'Not authorized to manage this payment order.' });
        return;
      }

      // Idempotent guard: if already refunded or pending refund, return stored honest status
      if (matched.refundStatus === 'refunded' || matched.refundStatus === 'refund_pending') {
        res.json({
          ok: true,
          refundStatus: matched.refundStatus,
          refundReference: matched.refundReference || '',
          refundMessage: matched.refundMessage || '',
          providerConfirmed: matched.refundStatus === 'refunded',
          order: matched,
        });
        return;
      }

      releaseHoldsForOrder(matched.orderId, matched.tracker, 'invalidated');
      const cfg = getSafepaySandboxEnv();
      const result = await attemptProviderCancelOrRefund({
        order: matched,
        cfg,
        reason,
      });
      saveSafepayStore(safepayStoreFile, safepayState);

      res.json({
        ok: true,
        refundStatus: result.refundStatus,
        refundReference: result.refundReference,
        refundMessage: result.refundMessage,
        providerConfirmed: result.providerConfirmed,
        order: matched,
      });
    } catch {
      res.status(500).json({ error: 'Unable to process reversal request right now.' });
    }
  });

  // Admin-only full backend payment & inventory hold history refresh (never touches customer accounts)
  app.post('/api/payments/safepay/admin-clear-all-history', async (req: Request, res: Response) => {
    try {
      const authResult = await verifyBootstrappedAdminRequest(req);
      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }
      const clearedOrdersCount = safepayState.orders.length;
      const clearedWebhooksCount = safepayState.processedWebhookEvents.length;
      const clearedHoldsCount = safepayState.inventoryHolds.length;

      safepayState.orders = [];
      safepayState.processedWebhookEvents = [];
      safepayState.inventoryHolds = [];
      saveSafepayStore(safepayStoreFile, safepayState);

      res.json({
        ok: true,
        clearedOrdersCount,
        clearedWebhooksCount,
        clearedHoldsCount,
      });
    } catch {
      res.status(500).json({ error: 'Unable to clear server payment history.' });
    }
  });

  // ============================================================================
  // MULTI-GATEWAY MANAGEMENT & CHECKOUT ENDPOINTS (SafePay + CashMaal + Volzix)
  // ============================================================================

  const buildPublicGatewayStatus = (id: PaymentGatewayId) => {
    const cfg = getEffectiveGatewayConfig(id);
    return {
      id: cfg.id,
      name: cfg.name,
      subtitle: cfg.subtitle,
      enabled: cfg.enabled,
      checkoutEnabled: cfg.checkoutEnabled,
      configured: cfg.configured,
      checkoutReady: cfg.checkoutReady,
      environment: cfg.environment,
      currency: 'PKR' as const,
      apiKeyConfigured: cfg.apiKeyConfigured,
      secretKeyConfigured: cfg.secretKeyConfigured,
      webhookConfigured: cfg.webhookConfigured,
    };
  };

  const buildAdminGatewayConfig = (id: PaymentGatewayId, req: Request) => {
    const appOrigin = sanitizeOriginUrl(undefined, req);
    const callbackUrl =
      id === 'cashmaal'
        ? resolveSharedCashmaalIpnUrl(process.env)
        : `${appOrigin}${id === 'safepay' ? '/api/payments/safepay/webhook' : '/api/payments/volzix/webhook'}`;
    return {
      ...buildPublicGatewayStatus(id),
      managedBy: 'ai_studio_secrets' as const,
      callbackUrl,
    };
  };

  // Public (non-secret) payment gateway statuses for Checkout & Wallet Top-Up UI
  app.get('/api/payments/gateways/public', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const safepay = buildPublicGatewayStatus('safepay');
    const cashmaal = buildPublicGatewayStatus('cashmaal');
    const volzix = buildPublicGatewayStatus('volzix');
    res.json({
      gateways: [safepay, cashmaal, volzix],
      byId: { safepay, cashmaal, volzix },
    });
  });

  // Admin-only non-secret gateway health overview (keys, IDs, and options live strictly in AI Studio Secrets)
  app.get('/api/admin/payment-gateways', async (req: Request, res: Response) => {
    const authCheck = await verifyBootstrappedAdminRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const safepay = buildAdminGatewayConfig('safepay', req);
    const cashmaal = buildAdminGatewayConfig('cashmaal', req);
    const volzix = buildAdminGatewayConfig('volzix', req);
    res.json({
      gateways: [safepay, cashmaal, volzix],
      byId: { safepay, cashmaal, volzix },
    });
  });

  app.put('/api/admin/payment-gateways/:gatewayId', async (req: Request, res: Response) => {
    const authCheck = await verifyBootstrappedAdminRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    res.status(403).json({
      error:
        'Gateway keys, IDs, and options are stored exclusively in AI Studio Secrets and cannot be edited from the Admin UI.',
    });
  });

  const createNonSafepayGatewaySession = async (
    gwId: 'cashmaal' | 'volzix',
    req: Request,
    res: Response
  ) => {
    let acquiredHoldOrderId = '';
    const rollbackHolds = () => {
      if (acquiredHoldOrderId) {
        if (releaseHoldsForOrder(acquiredHoldOrderId, '', 'released')) {
          saveSafepayStore(safepayStoreFile, safepayState);
        }
        acquiredHoldOrderId = '';
      }
    };
    try {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      if (!authCheck.isAdmin) {
        const maint = await getServerMaintenanceState();
        if (maint.enabled) {
          res.status(503).json({
            error:
              'Qismat Draw is currently paused for maintenance. Ticket purchases will resume once maintenance ends.',
            maintenance: true,
          });
          return;
        }
      }

      const gwCfg = getEffectiveGatewayConfig(gwId);
      if (gwId === 'cashmaal') {
        const cmCfg = resolveCashmaalConfig(process.env);
        const missingSecrets: string[] = [];
        if (!cmCfg.webIdConfigured) missingSecrets.push('CASHMAAL_WEB_ID');
        if (!cmCfg.ipnKeyConfigured) missingSecrets.push('CASHMAAL_IPN_KEY');
        if (missingSecrets.length > 0) {
          res.status(503).json({
            error: authCheck.isAdmin
              ? `CashMaal requires ${missingSecrets.join(' and ')} to be configured in AI Studio Secrets.`
              : 'CashMaal gateway is not configured yet. Please choose another payment method.',
            missingSecrets,
          });
          return;
        }
        if (!cmCfg.enabled) {
          res.status(403).json({
            error: 'CashMaal payment gateway is currently turned OFF by the administrator.',
          });
          return;
        }
      } else {
        if (!gwCfg.enabled) {
          res.status(403).json({
            error: `${gwCfg.name} payment gateway is currently turned OFF by the administrator.`,
          });
          return;
        }
        if (gwCfg.environment === 'production' && (!gwCfg.apiKeyConfigured || !gwCfg.secretKeyConfigured)) {
          res.status(503).json({
            error: authCheck.isAdmin
              ? `${gwCfg.name} live mode requires ${gwCfg.apiKeyLabel} and ${gwCfg.secretKeyLabel} to be configured in AI Studio Secrets.`
              : `${gwCfg.name} gateway is temporarily unavailable. Please choose another payment method.`,
          });
          return;
        }
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const isTestPayment = body.isTestPayment === true;
      const requestedCurrency = String(body.currency || 'PKR').trim().toUpperCase();
      if (requestedCurrency !== 'PKR') {
        res.status(400).json({ error: 'Only PKR currency is supported.' });
        return;
      }
      const rawCashmaalMethod = String(body.payMethod ?? body.paymentMethod ?? '').trim();
      const cashmaalPayMethod: CashmaalPayMethodCode =
        gwId === 'cashmaal' ? normalizeCashmaalPayMethod(rawCashmaalMethod) : '';
      if (gwId === 'cashmaal' && rawCashmaalMethod && !cashmaalPayMethod) {
        res.status(400).json({
          code: 'CASHMAAL_UNSUPPORTED_METHOD',
          error:
            'CashMaal Receive Money API supports Easypaisa (epa), JazzCash (jca), CashMaal Wallet (cm), Perfect Money (pm), and Bitcoin (btc). Direct Debit/Credit Card payments are not supported by CashMaal.',
        });
        return;
      }
      const rawPurpose = String(body.purpose || 'ticket').trim().toLowerCase();
      const purpose: SafepayOrderPurpose = rawPurpose === 'wallet_topup' ? 'wallet_topup' : 'ticket';

      const hasExplicitAmount =
        body.amountPkr !== undefined &&
        body.amountPkr !== null &&
        String(body.amountPkr).trim() !== '';
      const rawAmountPkr = hasExplicitAmount ? Number(body.amountPkr) : NaN;
      if (!Number.isFinite(rawAmountPkr) || rawAmountPkr <= 0) {
        res.status(400).json({ error: 'Please enter a valid PKR payment amount greater than 0.' });
        return;
      }
      if (purpose === 'wallet_topup' && rawAmountPkr < 100) {
        res.status(400).json({ error: 'Minimum wallet recharge amount is PKR 100.' });
        return;
      }
      const amountPaisa = Math.round(rawAmountPkr * 100);
      const amountPkr = Number((amountPaisa / 100).toFixed(2));

      const idempotencyKey = String(body.idempotencyKey || '')
        .trim()
        .replace(/[^A-Za-z0-9_:-]/g, '')
        .slice(0, 96);

      if (idempotencyKey) {
        const nowCheckMs = Date.now();
        const existingIdempotent = safepayState.orders.find(
          (o) =>
            o.gateway === gwId &&
            o.userId === authCheck.uid &&
            o.idempotencyKey === idempotencyKey &&
            (o.status === 'pending' || o.status === 'processing') &&
            !isOrderPastCheckoutTimeout(o, nowCheckMs)
        );
        if (existingIdempotent) {
          res.json({ ok: true, idempotentReplay: true, order: existingIdempotent });
          return;
        }
      }

      const userId = authCheck.uid.slice(0, 128);
      const userName = String(body.userName || 'Participant').trim().slice(0, 100) || 'Participant';
      const userEmail = String(authCheck.email || body.userEmail || '').trim().slice(0, 160);
      const userPhone = String(body.userPhone || '').trim().slice(0, 24);
      const prizeId =
        purpose === 'wallet_topup'
          ? 'wallet_topup'
          : String(body.prizeId || (isTestPayment ? 'gateway_sandbox_test' : '')).trim().slice(0, 120);
      const prizeTitle =
        purpose === 'wallet_topup'
          ? `Wallet Recharge (PKR ${amountPkr.toLocaleString('en-PK')})`
          : String(
              body.prizeTitle || `QismatDraw Ticket Order (${gwCfg.name})`
            )
              .trim()
              .slice(0, 140);
      const ticketNumbers =
        purpose === 'wallet_topup'
          ? []
          : Array.isArray(body.ticketNumbers)
            ? body.ticketNumbers.map((x) => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 100)
            : [];
      const ticketCount =
        purpose === 'wallet_topup'
          ? 0
          : Number.isFinite(Number(body.ticketCount)) && Number(body.ticketCount) > 0
            ? Math.min(100, Math.floor(Number(body.ticketCount)))
            : ticketNumbers.length;

      const orderPrefix =
        gwId === 'cashmaal'
          ? purpose === 'wallet_topup'
            ? 'QD-CM-W'
            : 'QD-CM'
          : purpose === 'wallet_topup'
            ? 'QDWV'
            : 'QDV';
      const orderId = `${orderPrefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const trackerToken = `trk_${gwId === 'cashmaal' ? 'cm' : 'vz'}_${Date.now().toString(36)}_${crypto
        .randomBytes(6)
        .toString('hex')}`;
      const assignedTicketId = `TKT-${orderId}`;

      // Acquire last-ticket temporary hold if ticket purchase
      let primaryHoldId = '';
      let holdExpiresAtIso = '';
      if (purpose === 'ticket' && !isTestPayment) {
        const rawItems = Array.isArray(body.items) ? body.items : [];
        const parsedItems: Array<{
          prizeId: string;
          quantity: number;
          totalTickets: number;
          soldTickets: number;
        }> = [];
        for (const item of rawItems.slice(0, 20)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const pId = String(rec.prizeId || '').trim().slice(0, 120);
          const qty = Math.floor(Number(rec.quantity || 0));
          const tot = Math.floor(Number(rec.totalTickets || 0));
          const sold = Math.max(0, Math.floor(Number(rec.soldTickets || 0)));
          if (pId && qty > 0 && tot > 0) {
            parsedItems.push({ prizeId: pId, quantity: Math.min(100, qty), totalTickets: tot, soldTickets: sold });
          }
        }
        if (parsedItems.length > 0) {
          const holdNowMs = Date.now();
          const holdNowIso = new Date(holdNowMs).toISOString();
          holdExpiresAtIso = new Date(holdNowMs + DEFAULT_INVENTORY_HOLD_MS).toISOString();
          pruneExpiredHolds(holdNowMs);

          const requestedPrizeSet = new Set(parsedItems.map((i) => i.prizeId));
          for (const existingHold of safepayState.inventoryHolds) {
            if (
              existingHold.status === 'active' &&
              existingHold.userId === userId &&
              requestedPrizeSet.has(existingHold.prizeId)
            ) {
              existingHold.status = 'released';
              existingHold.updatedAt = holdNowIso;
            }
          }

          for (const item of parsedItems) {
            const rawRemaining = Math.max(0, item.totalTickets - item.soldTickets);
            if (rawRemaining <= 0) {
              res.status(409).json({
                code: 'SOLD_OUT',
                prizeId: item.prizeId,
                available: 0,
                error: 'This campaign is already sold out. No tickets remain.',
              });
              return;
            }
            const otherHeldQty = safepayState.inventoryHolds
              .filter(
                (h) =>
                  h.status === 'active' &&
                  h.prizeId === item.prizeId &&
                  h.userId !== userId &&
                  Date.parse(h.expiresAt) > holdNowMs
              )
              .reduce((sum, h) => sum + h.quantity, 0);
            const effectiveAvailable = Math.max(0, rawRemaining - otherHeldQty);
            if (item.quantity > effectiveAvailable) {
              res.status(409).json({
                code: 'LAST_TICKET_HELD',
                prizeId: item.prizeId,
                available: effectiveAvailable,
                error:
                  effectiveAvailable === 0
                    ? 'The last available ticket is currently reserved in another customer’s active checkout. Please try again in a moment.'
                    : `Only ${effectiveAvailable} ticket(s) remain available right now.`,
              });
              return;
            }
          }

          for (const item of parsedItems) {
            const holdId = `HOLD-${holdNowMs}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
            if (!primaryHoldId) primaryHoldId = holdId;
            safepayState.inventoryHolds.unshift({
              holdId,
              orderId,
              tracker: trackerToken,
              userId,
              prizeId: item.prizeId,
              quantity: item.quantity,
              totalTickets: item.totalTickets,
              soldTicketsSnapshot: item.soldTickets,
              status: 'active',
              createdAt: holdNowIso,
              expiresAt: holdExpiresAtIso,
              updatedAt: holdNowIso,
            });
          }
          acquiredHoldOrderId = orderId;
          saveSafepayStore(safepayStoreFile, safepayState);
        }
      }

      const appOrigin = sanitizeOriginUrl(body.returnOrigin, req);
      const sig = signSandboxGatewayAction(gwId, orderId, trackerToken);
      let checkoutUrl = '';
      let initialGatewayState = `${gwId.toUpperCase()}_STARTED`;

      let gkdRegistered: boolean | undefined;
      let gkdRegistrationHttpStatus: number | undefined;
      if (gwId === 'cashmaal') {
        const gkdCfg = resolveGkdRouterConfig(process.env);
        const regResult = await registerCashmaalIntentWithGkd({
          config: gkdCfg,
          environment: gwCfg.environment,
          txRef: orderId,
          tracker: trackerToken,
          ticketId: assignedTicketId,
          externalOrderId: orderId,
          amountPkr,
          customerName: userName,
          customerEmail: userEmail,
          customerPhone: userPhone,
          metadata: {
            purpose,
            prizeId,
            prizeTitle,
            ticketCount,
            userId,
            ...(cashmaalPayMethod ? { pay_method: cashmaalPayMethod } : {}),
          },
          ledger: paymentWebhookLedger,
        });
        gkdRegistered = regResult.ok;
        gkdRegistrationHttpStatus = regResult.httpStatus;
        if (!regResult.ok) {
          rollbackHolds();
          console.warn('[cashmaal-gkd-register-failed]', {
            txRef: orderId,
            environment: gwCfg.environment,
            httpStatus: regResult.httpStatus,
            code: regResult.code || 'GKD_PAYMENT_REGISTRATION_FAILED',
            targetHost: gkdCfg.baseUrlHost || '(unset)',
            attempts: regResult.attempts || 1,
            error: regResult.error,
          });
          res.status(regResult.httpStatus === 503 ? 503 : 502).json({
            ok: false,
            code: regResult.code || 'GKD_PAYMENT_REGISTRATION_FAILED',
            registrationHttpStatus: regResult.httpStatus,
            error:
              'Unable to register CashMaal payment intent with the shared IPN router right now. Checkout was not started.',
            ...(authCheck.isAdmin ? { diagnostic: regResult.error } : {}),
          });
          return;
        }
        checkoutUrl = `${appOrigin}/api/payments/cashmaal/checkout-redirect?order_id=${encodeURIComponent(
          orderId
        )}&tracker=${encodeURIComponent(trackerToken)}&sig=${encodeURIComponent(sig)}`;
        initialGatewayState = 'CASHMAAL_CHECKOUT_CREATED';
      } else if (gwCfg.environment === 'sandbox') {
        checkoutUrl = `${appOrigin}/api/payments/${gwId}/sandbox-checkout?order_id=${encodeURIComponent(
          orderId
        )}&tracker=${encodeURIComponent(trackerToken)}&sig=${encodeURIComponent(sig)}`;
      } else {
        // Volzix Live API session initialization
        const volzixBase = (
          gwCfg.customBaseUrl && /^https?:\/\//i.test(gwCfg.customBaseUrl)
            ? gwCfg.customBaseUrl
            : 'https://api.volzix.com'
        ).replace(/\/+$/, '');
        const sessionPayload = JSON.stringify({
          merchant_id: gwCfg.merchantId || undefined,
          order_id: orderId,
          tracker: trackerToken,
          amount: amountPkr,
          currency: 'PKR',
          description: prizeTitle,
          customer: {
            id: userId,
            name: userName,
            email: userEmail,
            phone: userPhone,
          },
          return_url: `${appOrigin}/payment-return?safepay_status=success&gateway=volzix&order_id=${encodeURIComponent(
            orderId
          )}&tracker=${encodeURIComponent(trackerToken)}`,
          cancel_url: `${appOrigin}/payment-return?safepay_status=cancelled&gateway=volzix&order_id=${encodeURIComponent(
            orderId
          )}&tracker=${encodeURIComponent(trackerToken)}`,
          webhook_url: `${appOrigin}/api/payments/volzix/webhook`,
        });
        const vSig = crypto
          .createHmac('sha256', gwCfg.secretKey)
          .update(sessionPayload)
          .digest('hex');
        const vResp = await fetch(`${volzixBase}/v1/payments/sessions`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${gwCfg.apiKey}`,
            'X-Volzix-Api-Key': gwCfg.apiKey,
            'X-Volzix-Signature': vSig,
          },
          body: sessionPayload,
          signal: AbortSignal.timeout(12000),
        });
        const vJson = (await vResp.json().catch(() => ({}))) as {
          checkout_url?: string;
          url?: string;
          data?: { checkout_url?: string; url?: string };
          message?: string;
          error?: string;
        };
        const resolvedRemoteUrl = String(
          vJson.checkout_url || vJson.url || vJson.data?.checkout_url || vJson.data?.url || ''
        ).trim();
        if (!vResp.ok || !/^https?:\/\//i.test(resolvedRemoteUrl)) {
          rollbackHolds();
          res.status(vResp.status >= 400 && vResp.status < 500 ? vResp.status : 502).json({
            error: authCheck.isAdmin
              ? `Volzix live checkout returned ${vResp.status}: ${vJson.message || vJson.error || 'Missing checkout_url'}`
              : 'Unable to start Volzix checkout right now. Please try another payment gateway.',
          });
          return;
        }
        checkoutUrl = resolvedRemoteUrl;
        initialGatewayState = 'VOLZIX_SESSION_CREATED';
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtIso = new Date(nowMs + DEFAULT_SAFEPAY_CHECKOUT_TIMEOUT_MS).toISOString();
      const receiptHash = sha256(
        `${gwId}|${orderId}|${trackerToken}|PKR|${amountPkr}|${prizeId}|${nowIso}`
      );

      const newOrder: SafepayOrderRecord = {
        gateway: gwId,
        orderId,
        tracker: trackerToken,
        checkoutUrl,
        apiVersion: 'v3',
        checkoutFlow: 'embedded',
        environment: gwCfg.environment,
        currency: 'PKR',
        amountPkr,
        amountPaisa,
        status: 'pending',
        safepayState: initialGatewayState,
        failureReason: '',
        expiresAt: expiresAtIso,
        holdExpiresAt: holdExpiresAtIso || undefined,
        inventoryHoldId: primaryHoldId || undefined,
        idempotencyKey: idempotencyKey || undefined,
        lastCheckedAt: nowIso,
        isTestPayment,
        purpose,
        ...(gwId === 'cashmaal' && cashmaalPayMethod ? { cashmaalPayMethod } : {}),
        safepayIntent: gwId.toUpperCase(),
        topupId: '',
        userId,
        userName,
        userEmail,
        userPhone,
        prizeId,
        prizeTitle,
        ticketCount,
        ticketNumbers,
        paymentIds: [],
        verifiedByWebhook: false,
        verifiedByReporter: false,
        webhookEventId: '',
        webhookSignatureValid: false,
        gkdRegistered,
        gkdRegistrationHttpStatus,
        ticketId: assignedTicketId,
        ticketIssued: false,
        refundStatus: 'none',
        receiptHash,
        createdAt: nowIso,
        updatedAt: nowIso,
        verifiedAt: '',
      };

      safepayState.orders.unshift(newOrder);
      saveSafepayStore(safepayStoreFile, safepayState);
      acquiredHoldOrderId = '';

      res.json({ ok: true, order: newOrder });
    } catch (error) {
      rollbackHolds();
      console.error(`[${gwId}] Unexpected /create-session error:`, error);
      res.status(500).json({
        error: `Unable to start ${gwId} checkout right now. Please try again shortly.`,
      });
    }
  };

  app.post('/api/payments/cashmaal/create-session', (req: Request, res: Response) => {
    void createNonSafepayGatewaySession('cashmaal', req, res);
  });

  app.post('/api/payments/volzix/create-session', (req: Request, res: Response) => {
    void createNonSafepayGatewaySession('volzix', req, res);
  });

  // Auto-submitting HTML bridge for Official CashMaal Receive Money Web Checkout (https://www.cashmaal.com/?i=api)
  app.get('/api/payments/cashmaal/checkout-redirect', (req: Request, res: Response) => {
    const orderId = String(req.query.order_id || '').trim();
    const tracker = String(req.query.tracker || '').trim();
    const sig = String(req.query.sig || '').trim();
    const expectedSig = signSandboxGatewayAction('cashmaal', orderId, tracker);
    if (
      !orderId ||
      !tracker ||
      sig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expectedSig, 'utf8'))
    ) {
      res.status(403).send('Invalid checkout signature.');
      return;
    }
    const order = safepayState.orders.find(
      (o) => o.orderId === orderId && o.tracker === tracker && o.gateway === 'cashmaal'
    );
    if (!order) {
      res.status(404).send('CashMaal checkout order not found.');
      return;
    }
    if (order.status !== 'pending' && order.status !== 'processing') {
      res.status(409).send(`CashMaal order is already marked ${order.status}.`);
      return;
    }
    if (order.gkdRegistered === false) {
      res
        .status(409)
        .send('CashMaal payment intent was not registered with the shared IPN router.');
      return;
    }
    const cmCfg = resolveCashmaalConfig(process.env);
    if (!cmCfg.checkoutEnabled) {
      res.status(503).send('CashMaal gateway is disabled or missing CASHMAAL_WEB_ID / CASHMAAL_IPN_KEY.');
      return;
    }
    const actionUrl = (
      cmCfg.baseUrl && /^https?:\/\//i.test(cmCfg.baseUrl)
        ? cmCfg.baseUrl
        : 'https://www.cashmaal.com/Pay/'
    ).trim();
    const appOrigin = sanitizeOriginUrl(undefined, req);
    const successUrl = `${appOrigin}/payment-return?safepay_status=success&gateway=cashmaal&order_id=${encodeURIComponent(
      order.orderId
    )}&tracker=${encodeURIComponent(order.tracker)}`;
    const cancelUrl = `${appOrigin}/payment-return?safepay_status=cancelled&gateway=cashmaal&order_id=${encodeURIComponent(
      order.orderId
    )}&tracker=${encodeURIComponent(order.tracker)}`;
    const ipnUrl = resolveSharedCashmaalIpnUrl(process.env);

    const fields = buildCashmaalCheckoutFields({
      webId: cmCfg.webId,
      orderId: order.orderId,
      tracker: order.tracker,
      amountPkr: order.amountPkr,
      clientEmail: order.userEmail,
      description: order.prizeTitle,
      successUrl,
      cancelUrl,
      ipnUrl,
      payMethod: order.cashmaalPayMethod,
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(renderCashmaalCheckoutRedirectHtml({ actionUrl, fields }));
  });

  // Hosted Sandbox Checkout Page for Volzix only (CashMaal never simulates payments)
  app.get(
    '/api/payments/:gatewayId/sandbox-checkout',
    (req: Request, res: Response) => {
      const rawGw = String(req.params.gatewayId || '').trim().toLowerCase();
      if (rawGw !== 'volzix') {
        res.status(404).send('Unsupported sandbox gateway.');
        return;
      }
      const gwId = 'volzix' as const;
      const orderId = String(req.query.order_id || '').trim();
      const tracker = String(req.query.tracker || '').trim();
      const sig = String(req.query.sig || '').trim();
      const expectedSig = signSandboxGatewayAction(gwId, orderId, tracker);
      if (
        !orderId ||
        !tracker ||
        sig.length !== expectedSig.length ||
        !crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expectedSig, 'utf8'))
      ) {
        res.status(403).send('Invalid sandbox checkout signature.');
        return;
      }
      const order = safepayState.orders.find(
        (o) => o.orderId === orderId && o.tracker === tracker && o.gateway === gwId
      );
      if (!order || order.environment !== 'sandbox') {
        res.status(404).send('Sandbox checkout session not found.');
        return;
      }

      const brandTitle = 'Volzix Sandbox';
      const accentColor = '#4f46e5';

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>QismatDraw — ${escapeHtmlAttr(brandTitle)} Checkout</title>
  <style>
    body{margin:0;min-height:100vh;background:#f8fafc;font-family:system-ui,-apple-system,sans-serif;color:#0f172a;display:flex;align-items:center;justify-content:center;padding:16px}
    .card{width:100%;max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:24px;box-shadow:0 12px 32px rgba(15,23,42,.08)}
    .badge{display:inline-block;padding:4px 10px;border-radius:6px;background:${accentColor};color:#fff;font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
    h1{font-size:19px;margin:12px 0 4px}
    .sub{font-size:12px;color:#64748b;margin:0 0 18px}
    .box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;font-size:13px;margin-bottom:18px}
    .row{display:flex;justify-content:space-between;gap:12px;margin:6px 0}
    .amt{font-size:20px;font-weight:800;color:#059669}
    .btn{width:100%;border:0;border-radius:10px;padding:12px 16px;font-size:14px;font-weight:700;cursor:pointer;margin-top:8px}
    .btn-pay{background:#059669;color:#fff}
    .btn-fail{background:#fee2e2;color:#b91c1c}
    .btn-cancel{background:#f1f5f9;color:#334155}
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${escapeHtmlAttr(brandTitle)} · Test Mode</span>
    <h1>Authorize PKR Payment</h1>
    <p class="sub">Complete or test this Volzix sandbox checkout for QismatDraw.</p>
    <div class="box">
      <div class="row"><span>Order ID</span><strong>${escapeHtmlAttr(order.orderId)}</strong></div>
      <div class="row"><span>Item</span><strong>${escapeHtmlAttr(order.prizeTitle)}</strong></div>
      <div class="row" style="margin-top:10px;padding-top:10px;border-top:1px solid #e2e8f0">
        <span>Total Payable</span><span class="amt">PKR ${escapeHtmlAttr(order.amountPkr.toLocaleString('en-PK'))}</span>
      </div>
    </div>
    <form method="POST" action="/api/payments/${escapeHtmlAttr(gwId)}/sandbox-complete">
      <input type="hidden" name="order_id" value="${escapeHtmlAttr(order.orderId)}" />
      <input type="hidden" name="tracker" value="${escapeHtmlAttr(order.tracker)}" />
      <input type="hidden" name="sig" value="${escapeHtmlAttr(sig)}" />
      <button type="submit" name="outcome" value="paid" class="btn btn-pay">Confirm &amp; Complete Payment</button>
      <button type="submit" name="outcome" value="failed" class="btn btn-fail">Simulate Declined Payment</button>
      <button type="submit" name="outcome" value="cancelled" class="btn btn-cancel">Cancel &amp; Return</button>
    </form>
  </div>
</body>
</html>`);
    }
  );

  // Authenticated Sandbox Action Completion for Volzix only (CashMaal never simulates payments)
  app.post(
    '/api/payments/:gatewayId/sandbox-complete',
    express.urlencoded({ extended: false }),
    (req: Request, res: Response) => {
      const rawGw = String(req.params.gatewayId || '').trim().toLowerCase();
      if (rawGw !== 'volzix') {
        res.status(404).send('Unsupported gateway.');
        return;
      }
      const gwId = 'volzix' as const;
      const bodyObj = (req.body ?? {}) as Record<string, unknown>;
      const orderId = String(bodyObj.order_id || '').trim();
      const tracker = String(bodyObj.tracker || '').trim();
      const sig = String(bodyObj.sig || '').trim();
      const outcomeRaw = String(bodyObj.outcome || 'paid').trim().toLowerCase();
      const expectedSig = signSandboxGatewayAction(gwId, orderId, tracker);

      if (
        !orderId ||
        !tracker ||
        sig.length !== expectedSig.length ||
        !crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expectedSig, 'utf8'))
      ) {
        res.status(403).send('Invalid checkout action signature.');
        return;
      }

      const order = safepayState.orders.find(
        (o) => o.orderId === orderId && o.tracker === tracker && o.gateway === gwId
      );
      if (!order || order.environment !== 'sandbox') {
        res.status(404).send('Sandbox order not found.');
        return;
      }

      const nowIso = new Date().toISOString();
      if (order.status !== 'paid') {
        if (outcomeRaw === 'paid') {
          order.status = 'paid';
          order.safepayState = `${gwId.toUpperCase()}_SANDBOX_PAID`;
          order.verifiedByReporter = true;
          order.verifiedByWebhook = true;
          order.failureReason = '';
          order.verifiedAt = order.verifiedAt || nowIso;
        } else if (outcomeRaw === 'failed') {
          order.status = 'failed';
          order.safepayState = `${gwId.toUpperCase()}_SANDBOX_FAILED`;
          order.failureReason = defaultFailureReasonForStatus('failed', order.purpose);
          releaseHoldsForOrder(order.orderId, order.tracker, 'released');
        } else {
          order.status = 'cancelled';
          order.safepayState = 'CANCELLED_BY_CUSTOMER';
          order.failureReason = defaultFailureReasonForStatus('cancelled', order.purpose);
          releaseHoldsForOrder(order.orderId, order.tracker, 'released');
        }
        order.updatedAt = nowIso;
        saveSafepayStore(safepayStoreFile, safepayState);
        if (order.status === 'paid') {
          void triggerGharKaDastarkhwanForPaidSafepayOrder(order, 'safepay_verify');
        }
      }

      const returnStatusParam = outcomeRaw === 'cancelled' ? 'cancelled' : 'success';
      res.redirect(
        303,
        `/payment-return?safepay_status=${returnStatusParam}&gateway=${encodeURIComponent(
          gwId
        )}&order_id=${encodeURIComponent(order.orderId)}&tracker=${encodeURIComponent(
          order.tracker
        )}`
      );
    }
  );

  // CashMaal Instant Payment Notification (IPN) Callback (https://www.cashmaal.com/?i=api)
  const handleCashmaalIpn = async (req: Request, res: Response) => {
    try {
      const cfg = resolveCashmaalConfig(process.env);
      const data = {
        ...(req.query || {}),
        ...(req.body && typeof req.body === 'object' ? req.body : {}),
      } as Record<string, unknown>;

      const outcome = processCashmaalIpn({
        payload: data,
        config: cfg,
        orders: safepayState.orders,
        processedWebhookEvents: safepayState.processedWebhookEvents,
        releaseHolds: releaseHoldsForOrder,
        defaultFailureReason: defaultFailureReasonForStatus,
      });

      if (outcome.changed) {
        saveSafepayStore(safepayStoreFile, safepayState);
      }
      if (outcome.didTransitionToPaid && outcome.order) {
        const paidOrder = safepayState.orders.find((o) => o.orderId === outcome.order?.orderId);
        if (paidOrder) {
          void triggerGharKaDastarkhwanForPaidSafepayOrder(paidOrder, 'safepay_webhook');
        }
      }

      res
        .status(outcome.httpStatus)
        .type('text/plain; charset=utf-8')
        .send(outcome.body);
    } catch (error) {
      res
        .status(400)
        .type('text/plain; charset=utf-8')
        .send(error instanceof Error ? error.message : 'Invalid CashMaal IPN payload.');
    }
  };
  app.post('/api/payments/cashmaal/ipn', express.urlencoded({ extended: false }), handleCashmaalIpn);
  app.get('/api/payments/cashmaal/ipn', handleCashmaalIpn);

  const handleMultiGatewayVerify = async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyFirebaseUserRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const source = {
        ...(req.query || {}),
        ...(req.body && typeof req.body === 'object' ? req.body : {}),
      } as {
        orderId?: string;
        tracker?: string;
        returnStatus?: string;
        cmTid?: string;
        cm_tid?: string;
        CM_TID?: string;
      };
      const cleanOrderId = String(source.orderId || '').trim();
      const cleanTracker = String(source.tracker || '').trim();
      const candidateCmTid = String(source.CM_TID || source.cm_tid || source.cmTid || '').trim();
      const matched = safepayState.orders.find(
        (o) =>
          (cleanOrderId && o.orderId === cleanOrderId) ||
          (cleanTracker && o.tracker === cleanTracker)
      );
      if (!matched) {
        res.status(404).json({ error: 'Payment order session not found.' });
        return;
      }
      if (!authCheck.isAdmin && matched.userId && matched.userId !== authCheck.uid) {
        res.status(403).json({ error: 'You are not authorized to verify this payment order.' });
        return;
      }
      const sfCfg = getSafepaySandboxEnv();
      const check = await verifyOrderWithSafepay(
        matched,
        sfCfg,
        source.returnStatus,
        candidateCmTid
      );
      saveSafepayStore(safepayStoreFile, safepayState);
      if (matched.status === 'paid') {
        const callerToken = extractFirebaseIdTokenFromReq(req);
        void triggerGharKaDastarkhwanForPaidSafepayOrder(matched, 'safepay_verify', callerToken);
      }
      res.json({
        ok: true,
        verified: matched.status === 'paid',
        status: matched.status,
        safepayState: matched.safepayState,
        verifiedByReporter: matched.verifiedByReporter,
        verifiedByWebhook: matched.verifiedByWebhook,
        reporterChecked: check.reporterChecked,
        reporterError: check.reporterError || undefined,
        order: matched,
      });
    } catch {
      res.status(500).json({ error: 'Unable to verify payment status right now.' });
    }
  };
  app.post('/api/payments/cashmaal/verify', handleMultiGatewayVerify);
  app.post('/api/payments/volzix/verify', handleMultiGatewayVerify);
  app.post('/api/payments/gateways/verify', handleMultiGatewayVerify);
  app.get('/api/payments/gateways/verify', handleMultiGatewayVerify);

  // Live payment gateway remains disabled; only Safepay Sandbox testing in PKR is permitted
  app.post('/api/payments/create-stripe-session', (_req: Request, res: Response) => {
    res.status(403).json({
      error:
        'Live payments are disabled. Only Safepay Sandbox testing in PKR is permitted.',
    });
  });

  // Server-side International Debit/Credit Card Authorization (Any Country)
  app.post('/api/payments/verify-card', (req: Request, res: Response) => {
    try {
      const {
        cardNumber,
        cardholderName,
        expiryMonth,
        expiryYear,
        cvc,
        billingCountry,
        billingCurrency,
        settlementBank,
        settlementSwift,
        amountPkr,
        prizeId,
        ticketNumbers,
      } = req.body ?? {};

      const cleanDigits = String(cardNumber || '').replace(/[\s-]/g, '');
      if (!isValidLuhn(cleanDigits)) {
        res.status(400).json({ error: 'Invalid card number. Please check the digits and try again.' });
        return;
      }

      const cleanHolder = String(cardholderName || '').trim();
      if (cleanHolder.length < 2 || cleanHolder.length > 80) {
        res.status(400).json({ error: 'Cardholder name is required.' });
        return;
      }

      const mm = Number(expiryMonth);
      const yy = Number(expiryYear);
      const fullYear = yy < 100 ? 2000 + yy : yy;
      const now = new Date();
      if (
        !Number.isInteger(mm) ||
        mm < 1 ||
        mm > 12 ||
        !Number.isInteger(fullYear) ||
        fullYear < now.getFullYear() ||
        (fullYear === now.getFullYear() && mm < now.getMonth() + 1)
      ) {
        res.status(400).json({ error: 'Card expiry date is invalid or expired.' });
        return;
      }

      const cleanCvc = String(cvc || '').trim();
      if (!/^\d{3,4}$/.test(cleanCvc)) {
        res.status(400).json({ error: 'Security code (CVC/CVV) must be 3 or 4 digits.' });
        return;
      }

      const country = String(billingCountry || '').trim();
      if (country.length < 2 || country.length > 80) {
        res.status(400).json({ error: 'Billing country is required.' });
        return;
      }

      const numericAmount = Number(amountPkr);
      const isWalletTopup = String(prizeId || '').trim() === 'wallet_topup';
      if (
        !Number.isFinite(numericAmount) ||
        (isWalletTopup
          ? numericAmount < 100 || numericAmount > 10000000
          : numericAmount < 10 || numericAmount > 100000000)
      ) {
        res.status(400).json({
          error: isWalletTopup
            ? 'Wallet recharge amount must be between PKR 100 and PKR 10,000,000.'
            : 'Invalid PKR payment amount.',
        });
        return;
      }

      if (!Array.isArray(ticketNumbers) || ticketNumbers.length === 0) {
        res.status(400).json({ error: 'At least one ticket number is required.' });
        return;
      }

      const brand = detectCardBrand(cleanDigits);
      const last4 = cleanDigits.slice(-4);
      const verifiedAt = new Date().toISOString();
      const authSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
      const authorizationId = `CARD-${brand.slice(0, 4).toUpperCase()}-${authSuffix}`;
      const maskedCardSummary = `${brand} **** ${last4} (${country})`;
      const currencyTag = typeof billingCurrency === 'string' && billingCurrency.trim() ? billingCurrency.trim().slice(0, 8) : 'PKR';
      const bankTag = typeof settlementBank === 'string' && settlementBank.trim() ? settlementBank.trim().slice(0, 80) : 'Card Checkout';
      const swiftTag = typeof settlementSwift === 'string' && settlementSwift.trim() ? settlementSwift.trim().slice(0, 24) : 'CARD';
      const canonical = `${String(prizeId)}|card|${authorizationId}|${maskedCardSummary}|${numericAmount}|${currencyTag}|${bankTag}|${swiftTag}|${ticketNumbers.join(',')}|${verifiedAt}`;
      const receiptHash = sha256(canonical);

      res.json({
        valid: true,
        brand,
        last4,
        billingCountry: country,
        billingCurrency: currencyTag,
        settlementBank: bankTag,
        settlementSwift: swiftTag,
        maskedCardSummary,
        normalizedTransactionId: authorizationId,
        receiptHash,
        verifiedAt,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Card authorization failed.',
      });
    }
  });

  // Server-side PKR payment receipt signature & validation
  app.post('/api/payments/verify-receipt', (req: Request, res: Response) => {
    try {
      const { method, transactionId, senderAccount, amountPkr, prizeId, ticketNumbers } = req.body ?? {};

      if (!method || !['card', 'easypaisa', 'jazzcash', 'bank_transfer', 'raast'].includes(method)) {
        res.status(400).json({ error: 'Unsupported payment method selected.' });
        return;
      }

      const cleanTxId = typeof transactionId === 'string' ? transactionId.trim() : '';
      if (cleanTxId.length < 6 || cleanTxId.length > 80 || !/^[A-Za-z0-9\-_]+$/.test(cleanTxId)) {
        res.status(400).json({ error: 'Transaction ID must be 6–80 alphanumeric characters.' });
        return;
      }

      const cleanSender = typeof senderAccount === 'string' ? senderAccount.trim() : '';
      if (cleanSender.length < 4 || cleanSender.length > 80) {
        res.status(400).json({ error: 'Sender mobile number or IBAN is required.' });
        return;
      }

      const numericAmount = Number(amountPkr);
      const isWalletTopup = String(prizeId || '').trim() === 'wallet_topup';
      if (
        !Number.isFinite(numericAmount) ||
        (isWalletTopup
          ? numericAmount < 100 || numericAmount > 10000000
          : numericAmount < 10 || numericAmount > 100000000)
      ) {
        res.status(400).json({
          error: isWalletTopup
            ? 'Wallet recharge amount must be between PKR 100 and PKR 10,000,000.'
            : 'Invalid PKR payment amount.',
        });
        return;
      }

      if (!Array.isArray(ticketNumbers) || ticketNumbers.length === 0) {
        res.status(400).json({ error: 'At least one ticket number is required.' });
        return;
      }

      const verifiedAt = new Date().toISOString();
      const canonical = `${String(prizeId)}|${method}|${cleanTxId}|${cleanSender}|${numericAmount}|${ticketNumbers.join(',')}|${verifiedAt}`;
      const receiptHash = sha256(canonical);

      res.json({
        valid: true,
        receiptHash,
        verifiedAt,
        normalizedTransactionId: cleanTxId.toUpperCase()
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Payment receipt validation failed.'
      });
    }
  });

  // Server-side QismatDraw Wallet checkout cryptographic receipt generator
  app.post('/api/payments/verify-wallet', (req: Request, res: Response) => {
    try {
      const { userId, amountPkr, prizeId, ticketNumbers } = req.body ?? {};
      const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
      if (!cleanUserId) {
        res.status(400).json({ error: 'User ID is required for wallet payment.' });
        return;
      }

      const numericAmount = Number(amountPkr);
      if (!Number.isFinite(numericAmount) || numericAmount < 10 || numericAmount > 100000000) {
        res.status(400).json({ error: 'Invalid PKR wallet payment amount.' });
        return;
      }

      if (!Array.isArray(ticketNumbers) || ticketNumbers.length === 0) {
        res.status(400).json({ error: 'At least one ticket number is required.' });
        return;
      }

      const verifiedAt = new Date().toISOString();
      const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
      const normalizedTransactionId = `WLT-${suffix}`;
      const canonical = `${String(prizeId)}|wallet|${cleanUserId}|${normalizedTransactionId}|${numericAmount}|${ticketNumbers.join(',')}|${verifiedAt}`;
      const receiptHash = sha256(canonical);

      res.json({
        valid: true,
        receiptHash,
        verifiedAt,
        normalizedTransactionId,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Wallet payment verification failed.',
      });
    }
  });

  // Admin-authenticated server-side cryptographically secure random winner selection
  app.post('/api/draws/execute', async (req: Request, res: Response) => {
    try {
      const authCheck = await verifyBootstrappedAdminRequest(req);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      const { prizeId, eligibleTickets } = req.body ?? {};

      if (typeof prizeId !== 'string' || !prizeId.trim()) {
        res.status(400).json({ error: 'Prize ID is required.' });
        return;
      }

      if (!Array.isArray(eligibleTickets) || eligibleTickets.length === 0) {
        res.status(400).json({ error: 'No eligible confirmed tickets found for this draw.' });
        return;
      }

      const seenNumbers = new Set<string>();
      const normalizedPool: EligibleTicketInput[] = [];

      for (const item of eligibleTickets) {
        if (
          !item ||
          typeof item.id !== 'string' ||
          typeof item.ticketNumber !== 'string' ||
          typeof item.userId !== 'string' ||
          typeof item.buyerDisplayName !== 'string'
        ) {
          res.status(400).json({ error: 'Malformed eligible ticket record in draw pool.' });
          return;
        }
        if (seenNumbers.has(item.ticketNumber)) {
          res.status(400).json({ error: `Duplicate ticket number detected: ${item.ticketNumber}` });
          return;
        }
        seenNumbers.add(item.ticketNumber);
        normalizedPool.push(item);
      }

      // Sort deterministically by ticketNumber so the pool hash is independently reproducible
      normalizedPool.sort((a, b) => a.ticketNumber.localeCompare(b.ticketNumber));

      const executedAt = new Date().toISOString();
      const rawEntropySeed = crypto.randomBytes(32).toString('hex');
      const serverSeedHash = sha256(rawEntropySeed);
      const eligiblePoolSha256 = sha256(normalizedPool.map((t) => t.ticketNumber).join(','));

      // Cryptographically secure uniform random integer in [0, normalizedPool.length)
      const winningIndex = crypto.randomInt(0, normalizedPool.length);
      const winningTicket = normalizedPool[winningIndex];

      const auditDigest = sha256(
        `${prizeId}|${eligiblePoolSha256}|${serverSeedHash}|${winningIndex}|${winningTicket.ticketNumber}|${executedAt}`
      );

      res.json({
        winningIndex,
        winningTicket,
        eligibleTicketCount: normalizedPool.length,
        eligibleTicketSample: normalizedPool.slice(0, 200).map((t) => t.ticketNumber),
        eligiblePoolSha256,
        serverSeedHash,
        auditDigest,
        executedAt,
        algorithm: 'Node-CSPRNG-crypto.randomInt'
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Draw execution failed.'
      });
    }
  });

  // Independent audit digest verifier
  app.post('/api/draws/verify-audit', (req: Request, res: Response) => {
    try {
      const {
        prizeId,
        eligiblePoolSha256,
        serverSeedHash,
        winningIndex,
        winningTicketNumber,
        executedAt,
        auditDigest
      } = req.body ?? {};

      const expected = sha256(
        `${String(prizeId)}|${String(eligiblePoolSha256)}|${String(serverSeedHash)}|${String(winningIndex)}|${String(winningTicketNumber)}|${String(executedAt)}`
      );

      res.json({
        verified: expected === auditDigest,
        expectedDigest: expected,
        providedDigest: auditDigest
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Audit verification failed.'
      });
    }
  });

  // Real-Time Online Live Draw Broadcast (Server-Authoritative State + SSE Push + Viewer Presence)
  const LIVE_BROADCAST_TTL_MS = 12 * 60 * 1000;
  const LIVE_MOTION_BROADCAST_TTL_MS = 45 * 1000;
  const LIVE_REVEALED_BROADCAST_TTL_MS = 25 * 1000;
  const LIVE_COUNTDOWN_DEFAULT_START = 10;
  const LIVE_COUNTDOWN_DEFAULT_STEP_MS = 1000;
  interface ServerLiveBroadcastState {
    active: boolean;
    sessionId: string;
    prizeId: string;
    prizeTitle: string;
    prizeCode: string;
    prizeImageUrl: string;
    prizeValuePkr: number;
    phase: 'standby' | 'countdown' | 'spinning' | 'slowing' | 'revealed';
    startedAtMs: number;
    updatedAtMs: number;
    serverPhaseStartedAtMs?: number;
    countdownStartValue?: number;
    countdownStepMs?: number;
    countdownStartedAtMs?: number;
    countdownEndsAtMs?: number;
    countdownValue: number;
    spinProgress: number;
    reelWindow: Array<{ ticketNumber: string; buyerDisplayName: string } | null>;
    eligibleCount: number;
    winnerDraw: Record<string, unknown> | null;
  }

  let currentLiveBroadcast: ServerLiveBroadcastState | null = null;
  let revealedBroadcastExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownSyncTimer: ReturnType<typeof setInterval> | null = null;
  let liveScheduleRevision = 1;
  const liveDrawSseClients = new Set<Response>();

  const clearRevealedExpiryTimer = () => {
    if (revealedBroadcastExpiryTimer) {
      clearTimeout(revealedBroadcastExpiryTimer);
      revealedBroadcastExpiryTimer = null;
    }
  };

  const clearCountdownSyncTimer = () => {
    if (countdownSyncTimer) {
      clearInterval(countdownSyncTimer);
      countdownSyncTimer = null;
    }
  };

  const computeServerCountdownValue = (
    state: ServerLiveBroadcastState,
    nowMs: number
  ): number => {
    if (
      state.phase === 'countdown' &&
      typeof state.countdownStartedAtMs === 'number' &&
      typeof state.countdownStepMs === 'number' &&
      state.countdownStepMs > 0 &&
      typeof state.countdownStartValue === 'number' &&
      state.countdownStartValue > 0
    ) {
      const elapsed = Math.max(0, nowMs - state.countdownStartedAtMs);
      const step = Math.floor(elapsed / state.countdownStepMs);
      return Math.max(1, Math.min(state.countdownStartValue, state.countdownStartValue - step));
    }
    return state.countdownValue;
  };

  const getActiveLiveBroadcast = (): ServerLiveBroadcastState | null => {
    if (!currentLiveBroadcast || !currentLiveBroadcast.active) return null;
    const now = Date.now();
    if (
      currentLiveBroadcast.phase === 'countdown' &&
      typeof currentLiveBroadcast.countdownEndsAtMs === 'number' &&
      currentLiveBroadcast.countdownEndsAtMs > 0
    ) {
      if (now > currentLiveBroadcast.countdownEndsAtMs + 10000) {
        currentLiveBroadcast = null;
        clearRevealedExpiryTimer();
        clearCountdownSyncTimer();
        return null;
      }
      return {
        ...currentLiveBroadcast,
        countdownValue: computeServerCountdownValue(currentLiveBroadcast, now),
      };
    }

    const ttl =
      currentLiveBroadcast.phase === 'revealed'
        ? LIVE_REVEALED_BROADCAST_TTL_MS
        : currentLiveBroadcast.phase === 'spinning' || currentLiveBroadcast.phase === 'slowing'
          ? LIVE_MOTION_BROADCAST_TTL_MS
          : LIVE_BROADCAST_TTL_MS;
    if (now - currentLiveBroadcast.updatedAtMs > ttl) {
      currentLiveBroadcast = null;
      clearRevealedExpiryTimer();
      clearCountdownSyncTimer();
      return null;
    }
    return {
      ...currentLiveBroadcast,
      countdownValue: computeServerCountdownValue(currentLiveBroadcast, now),
    };
  };

  const getLiveDrawEnvelope = () => ({
    broadcast: getActiveLiveBroadcast(),
    viewerCount: liveDrawSseClients.size,
    serverNowMs: Date.now(),
    scheduleRevision: liveScheduleRevision,
  });

  const pushLiveBroadcastToAll = () => {
    const payload = JSON.stringify(getLiveDrawEnvelope());
    const frame = `event: state\ndata: ${payload}\n\n`;
    for (const client of Array.from(liveDrawSseClients)) {
      try {
        client.write(frame);
      } catch {
        liveDrawSseClients.delete(client);
      }
    }
  };

  const ensureCountdownSyncTimer = (sessionId: string) => {
    clearCountdownSyncTimer();
    let lastPushedDigit = -1;
    countdownSyncTimer = setInterval(() => {
      if (
        !currentLiveBroadcast ||
        !currentLiveBroadcast.active ||
        currentLiveBroadcast.sessionId !== sessionId ||
        currentLiveBroadcast.phase !== 'countdown'
      ) {
        clearCountdownSyncTimer();
        return;
      }
      const now = Date.now();
      const digit = computeServerCountdownValue(currentLiveBroadcast, now);
      if (digit !== lastPushedDigit) {
        lastPushedDigit = digit;
        currentLiveBroadcast.countdownValue = digit;
        pushLiveBroadcastToAll();
      }
      if (
        typeof currentLiveBroadcast.countdownEndsAtMs === 'number' &&
        now >= currentLiveBroadcast.countdownEndsAtMs + 2000
      ) {
        clearCountdownSyncTimer();
      }
    }, 250);
  };

  const normalizeWhatsAppDigitsServer = (phoneRaw: string): string => {
    let digits = String(phoneRaw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.length === 11 && digits.startsWith('03')) {
      digits = `92${digits.slice(1)}`;
    }
    if (digits.length < 7 || digits.length > 16) return '';
    return digits;
  };

  app.post('/api/notifications/winner-dispatch', async (req: Request, res: Response) => {
    const authResult = await verifyBootstrappedAdminRequest(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({ ok: false, error: authResult.error });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const drawId = String(body.drawId || '').trim().slice(0, 128);
    const winnerName = String(body.winnerName || 'Lucky Winner').trim().slice(0, 120) || 'Lucky Winner';
    const winnerEmail = String(body.winnerEmail || '').trim().slice(0, 160);
    const winnerPhone = String(body.winnerPhone || '').trim().slice(0, 32);
    const adminEmail = String(body.adminEmail || 'QismatDraw@gmail.com').trim().slice(0, 160) || 'QismatDraw@gmail.com';
    const adminPhone = String(body.adminPhone || '+1 660-707-8101').trim().slice(0, 32) || '+1 660-707-8101';
    const subject = String(body.subject || `Congratulations ${winnerName}! QismatDraw Winner`).trim().slice(0, 200);
    const emailText = String(body.emailText || '').trim().slice(0, 4000);
    const emailHtml = String(body.emailHtml || '').trim().slice(0, 12000);
    const whatsappText = String(body.whatsappText || emailText).trim().slice(0, 3500);

    if (!drawId || !/^[a-zA-Z0-9_-]+$/.test(drawId)) {
      res.status(400).json({ ok: false, error: 'Valid drawId is required.' });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const hasValidEmail = Boolean(
      winnerEmail &&
        emailRegex.test(winnerEmail) &&
        !winnerEmail.toLowerCase().endsWith('@phone.qismatdraw.app') &&
        !winnerEmail.toLowerCase().endsWith('@phone.qismatdraw.local')
    );
    const waDigits = normalizeWhatsAppDigitsServer(winnerPhone);

    // 1. Automatic Email delivery via Resend (when RESEND_API_KEY is configured in server secrets)
    let emailOutcome: {
      status: 'sent' | 'queued' | 'skipped' | 'failed';
      provider: string;
      messageId?: string;
      detail: string;
    };

    if (!hasValidEmail) {
      emailOutcome = {
        status: 'skipped',
        provider: 'none',
        detail: 'Winner account has no external email address on file.',
      };
    } else {
      const resendApiKey = String(process.env.RESEND_API_KEY || '').trim();
      const resendFrom =
        String(process.env.RESEND_FROM_EMAIL || '').trim() ||
        'QismatDraw <onboarding@resend.dev>';

      if (resendApiKey) {
        try {
          const resendResp = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              from: resendFrom,
              to: [winnerEmail],
              reply_to: adminEmail,
              subject,
              text: emailText || whatsappText,
              html: emailHtml || undefined,
            }),
          });
          const resendText = await resendResp.text();
          let resendData: { id?: string; message?: string; error?: { message?: string } } = {};
          try {
            resendData = resendText ? JSON.parse(resendText) : {};
          } catch {
            resendData = {};
          }
          if (resendResp.ok && resendData.id) {
            emailOutcome = {
              status: 'sent',
              provider: 'resend',
              messageId: String(resendData.id).slice(0, 160),
              detail: `Congratulation email sent to ${winnerEmail}.`,
            };
          } else {
            emailOutcome = {
              status: 'failed',
              provider: 'resend',
              detail: String(
                resendData.message || resendData.error?.message || `Email provider returned HTTP ${resendResp.status}.`
              ).slice(0, 240),
            };
          }
        } catch (err) {
          emailOutcome = {
            status: 'failed',
            provider: 'resend',
            detail: (err instanceof Error ? err.message : 'Unable to reach email provider.').slice(0, 240),
          };
        }
      } else {
        emailOutcome = {
          status: 'queued',
          provider: 'outbox',
          detail: `Congratulation email queued for ${winnerEmail} (add RESEND_API_KEY in server secrets for automatic delivery, or use Open Email).`,
        };
      }
    }

    // 2. Automatic WhatsApp delivery via Meta WhatsApp Cloud API or Twilio WhatsApp (when configured in server secrets)
    let whatsappOutcome: {
      status: 'sent' | 'ready' | 'skipped' | 'failed';
      provider: string;
      messageId?: string;
      detail: string;
    };

    if (!waDigits) {
      whatsappOutcome = {
        status: 'skipped',
        provider: 'none',
        detail: 'Winner account has no calling / WhatsApp number on file.',
      };
    } else {
      const waCloudToken = String(process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim();
      const waCloudPhoneId = String(process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '').trim();
      const twilioSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
      const twilioToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
      const twilioFrom = String(process.env.TWILIO_WHATSAPP_FROM || '').trim();

      if (waCloudToken && waCloudPhoneId && /^[0-9]+$/.test(waCloudPhoneId)) {
        try {
          const waResp = await fetch(
            `https://graph.facebook.com/v20.0/${encodeURIComponent(waCloudPhoneId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${waCloudToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: waDigits,
                type: 'text',
                text: {
                  preview_url: false,
                  body: whatsappText,
                },
              }),
            }
          );
          const waText = await waResp.text();
          let waData: { messages?: Array<{ id?: string }>; error?: { message?: string } } = {};
          try {
            waData = waText ? JSON.parse(waText) : {};
          } catch {
            waData = {};
          }
          if (waResp.ok && waData.messages?.[0]?.id) {
            whatsappOutcome = {
              status: 'sent',
              provider: 'whatsapp_cloud',
              messageId: String(waData.messages[0].id).slice(0, 160),
              detail: `WhatsApp congratulation message sent to +${waDigits}.`,
            };
          } else {
            whatsappOutcome = {
              status: 'failed',
              provider: 'whatsapp_cloud',
              detail: String(
                waData.error?.message || `WhatsApp Cloud API returned HTTP ${waResp.status}.`
              ).slice(0, 240),
            };
          }
        } catch (err) {
          whatsappOutcome = {
            status: 'failed',
            provider: 'whatsapp_cloud',
            detail: (err instanceof Error ? err.message : 'Unable to reach WhatsApp Cloud API.').slice(0, 240),
          };
        }
      } else if (twilioSid && twilioToken && twilioFrom && /^AC[a-zA-Z0-9]+$/.test(twilioSid)) {
        try {
          const formParams = new URLSearchParams();
          formParams.set('From', twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`);
          formParams.set('To', `whatsapp:+${waDigits}`);
          formParams.set('Body', whatsappText);

          const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
          const twResp = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
            {
              method: 'POST',
              headers: {
                Authorization: `Basic ${basicAuth}`,
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
              },
              body: formParams.toString(),
            }
          );
          const twText = await twResp.text();
          let twData: { sid?: string; message?: string } = {};
          try {
            twData = twText ? JSON.parse(twText) : {};
          } catch {
            twData = {};
          }
          if (twResp.ok && twData.sid) {
            whatsappOutcome = {
              status: 'sent',
              provider: 'twilio_whatsapp',
              messageId: String(twData.sid).slice(0, 160),
              detail: `WhatsApp congratulation message sent to +${waDigits}.`,
            };
          } else {
            whatsappOutcome = {
              status: 'failed',
              provider: 'twilio_whatsapp',
              detail: String(twData.message || `Twilio returned HTTP ${twResp.status}.`).slice(0, 240),
            };
          }
        } catch (err) {
          whatsappOutcome = {
            status: 'failed',
            provider: 'twilio_whatsapp',
            detail: (err instanceof Error ? err.message : 'Unable to reach Twilio WhatsApp API.').slice(0, 240),
          };
        }
      } else {
        whatsappOutcome = {
          status: 'ready',
          provider: 'whatsapp_direct',
          detail: `WhatsApp congratulation message ready for +${waDigits} (add WhatsApp Cloud API or Twilio secrets for automated push, or tap Open WhatsApp).`,
        };
      }
    }

    res.json({
      ok: true,
      drawId,
      email: emailOutcome,
      whatsapp: whatsappOutcome,
      adminContact: {
        email: adminEmail,
        phone: adminPhone,
      },
    });
  });

  // --- Account Verification 6-Digit OTP Engine (Email via Resend, SMS via Twilio, WhatsApp via Cloud/Twilio) ---
  const otpSigningSecret =
    String(process.env.OTP_SIGNING_SECRET || '').trim() ||
    crypto.randomBytes(32).toString('hex');

  interface PendingOtpChallenge {
    challengeId: string;
    channel: 'email' | 'sms' | 'whatsapp';
    target: string;
    purpose: 'register' | 'reset';
    otpHash: string;
    createdAt: number;
    expiresAt: number;
    attempts: number;
    maxAttempts: number;
  }

  const pendingOtpChallenges = new Map<string, PendingOtpChallenge>();
  const otpTargetCooldowns = new Map<string, number>();
  const otpTargetRateWindow = new Map<string, number[]>();
  const otpIpRateWindow = new Map<string, number[]>();

  const OTP_TTL_MS = 10 * 60 * 1000;
  const OTP_COOLDOWN_MS = 45 * 1000;
  const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
  const OTP_MAX_PER_TARGET_WINDOW = 5;
  const OTP_MAX_PER_IP_WINDOW = 15;
  const OTP_MAX_VERIFY_ATTEMPTS = 5;

  const pruneOtpStores = (now: number) => {
    for (const [key, item] of pendingOtpChallenges.entries()) {
      if (item.expiresAt <= now) {
        pendingOtpChallenges.delete(key);
      }
    }
    for (const [key, until] of otpTargetCooldowns.entries()) {
      if (until <= now) {
        otpTargetCooldowns.delete(key);
      }
    }
    const cutoff = now - OTP_RATE_WINDOW_MS;
    for (const [key, stamps] of otpTargetRateWindow.entries()) {
      const kept = stamps.filter((t) => t > cutoff);
      if (kept.length === 0) otpTargetRateWindow.delete(key);
      else otpTargetRateWindow.set(key, kept);
    }
    for (const [key, stamps] of otpIpRateWindow.entries()) {
      const kept = stamps.filter((t) => t > cutoff);
      if (kept.length === 0) otpIpRateWindow.delete(key);
      else otpIpRateWindow.set(key, kept);
    }
  };

  const escapeHtmlText = (raw: string): string =>
    raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const extractClientIpForOtp = (req: Request): string => {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : req.ip;
    return String(raw || 'unknown').trim().slice(0, 64) || 'unknown';
  };

  const normalizeOtpTargetServer = (
    channel: 'email' | 'sms' | 'whatsapp',
    rawTarget: string
  ): { ok: true; value: string; masked: string } | { ok: false; error: string } => {
    const trimmed = String(rawTarget || '').trim();
    if (channel === 'email') {
      const lowered = trimmed.toLowerCase().slice(0, 160);
      if (
        !lowered ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowered) ||
        lowered.endsWith('@phone.qismatdraw.app') ||
        lowered.endsWith('@phone.qismatdraw.local')
      ) {
        return { ok: false, error: 'Please enter a valid email address for OTP verification.' };
      }
      const [local, domain] = lowered.split('@');
      const maskedLocal =
        local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}***${local.slice(-1)}`;
      return { ok: true, value: lowered, masked: `${maskedLocal}@${domain}` };
    }

    const digits = normalizeWhatsAppDigitsServer(trimmed);
    if (!digits) {
      return {
        ok: false,
        error: 'Please enter a valid international mobile number with country dial code.',
      };
    }
    const e164 = `+${digits}`;
    const masked =
      digits.length > 6
        ? `+${digits.slice(0, 3)}****${digits.slice(-3)}`
        : `+${digits.slice(0, 2)}***`;
    return { ok: true, value: e164, masked };
  };

  const hashOtpChallenge = (
    challengeId: string,
    channel: string,
    target: string,
    purpose: string,
    code: string
  ): string =>
    crypto
      .createHmac('sha256', otpSigningSecret)
      .update(`${challengeId}:${channel}:${target}:${purpose}:${code}`)
      .digest('hex');

  const signOtpVerificationToken = (payload: {
    channel: 'email' | 'sms' | 'whatsapp';
    target: string;
    purpose: 'register' | 'reset';
    verifiedAt: number;
    exp: number;
  }): string => {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', otpSigningSecret)
      .update(`otp_verified:${encoded}`)
      .digest('base64url');
    return `${encoded}.${sig}`;
  };

  const getConfiguredOtpProviders = () => {
    const resendApiKey = String(process.env.RESEND_API_KEY || '').trim();
    const twilioSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
    const twilioToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
    const twilioSmsFrom = String(process.env.TWILIO_SMS_FROM || '').trim();
    const twilioWaFrom = String(process.env.TWILIO_WHATSAPP_FROM || '').trim();
    const waCloudToken = String(process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim();
    const waCloudPhoneId = String(process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '').trim();

    const hasValidTwilio = Boolean(twilioSid && twilioToken && /^AC[a-zA-Z0-9]+$/.test(twilioSid));
    return {
      email: Boolean(resendApiKey),
      sms: Boolean(hasValidTwilio && twilioSmsFrom),
      whatsapp: Boolean(
        (waCloudToken && waCloudPhoneId && /^[0-9]+$/.test(waCloudPhoneId)) ||
          (hasValidTwilio && twilioWaFrom)
      ),
    };
  };

  app.get('/api/auth/otp/providers', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json({
      ok: true,
      providers: getConfiguredOtpProviders(),
    });
  });

  app.post('/api/auth/otp/request', async (req: Request, res: Response) => {
    const now = Date.now();
    pruneOtpStores(now);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawChannel = String(body.channel || '').trim().toLowerCase();
    if (rawChannel !== 'email' && rawChannel !== 'sms' && rawChannel !== 'whatsapp') {
      res.status(400).json({ ok: false, error: 'Verification channel must be email, sms, or whatsapp.' });
      return;
    }
    const channel = rawChannel as 'email' | 'sms' | 'whatsapp';

    const rawPurpose = String(body.purpose || 'register').trim().toLowerCase();
    const purpose: 'register' | 'reset' = rawPurpose === 'reset' ? 'reset' : 'register';
    const fullName = String(body.fullName || '').trim().slice(0, 100);

    const normalized = normalizeOtpTargetServer(channel, String(body.target || ''));
    if (!normalized.ok) {
      res.status(400).json({ ok: false, error: normalized.error });
      return;
    }

    const providers = getConfiguredOtpProviders();
    if (channel === 'email' && !providers.email) {
      res.status(503).json({
        ok: false,
        code: 'EMAIL_OTP_NOT_CONFIGURED',
        error: 'Email verification code is temporarily unavailable. You can verify via email link or mobile SMS OTP.',
      });
      return;
    }
    if (channel === 'sms' && !providers.sms) {
      res.status(503).json({
        ok: false,
        code: 'SMS_OTP_NOT_CONFIGURED',
        error: 'Switching to mobile SMS verification.',
      });
      return;
    }
    if (channel === 'whatsapp' && !providers.whatsapp) {
      res.status(503).json({
        ok: false,
        code: 'WHATSAPP_OTP_NOT_CONFIGURED',
        error: 'WhatsApp verification is currently unavailable.',
      });
      return;
    }

    const targetKey = `${channel}:${normalized.value}`;
    const cooldownUntil = otpTargetCooldowns.get(targetKey) || 0;
    if (cooldownUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
      res.status(429).json({
        ok: false,
        code: 'OTP_COOLDOWN',
        retryAfterSeconds,
        error: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
      });
      return;
    }

    const clientIp = extractClientIpForOtp(req);
    const ipStamps = otpIpRateWindow.get(clientIp) || [];
    if (ipStamps.length >= OTP_MAX_PER_IP_WINDOW) {
      res.status(429).json({
        ok: false,
        code: 'OTP_RATE_LIMITED',
        error: 'Too many verification code requests from your network. Please wait a few minutes and try again.',
      });
      return;
    }

    const targetStamps = otpTargetRateWindow.get(targetKey) || [];
    if (targetStamps.length >= OTP_MAX_PER_TARGET_WINDOW) {
      res.status(429).json({
        ok: false,
        code: 'OTP_RATE_LIMITED',
        error: 'Too many OTP requests for this email/number. Please wait 15 minutes and try again.',
      });
      return;
    }

    // Enforce bounded store size
    if (pendingOtpChallenges.size > 5000) {
      const oldestKey = pendingOtpChallenges.keys().next().value;
      if (oldestKey) pendingOtpChallenges.delete(oldestKey);
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomBytes(18).toString('base64url');
    const otpHash = hashOtpChallenge(challengeId, channel, normalized.value, purpose, otpCode);
    const greetingName = fullName ? escapeHtmlText(fullName) : 'there';

    let usedProvider = '';
    try {
      if (channel === 'email') {
        const resendApiKey = String(process.env.RESEND_API_KEY || '').trim();
        const resendFrom =
          String(process.env.RESEND_FROM_EMAIL || '').trim() ||
          'QismatDraw <onboarding@resend.dev>';
        const subject =
          purpose === 'reset'
            ? `Your QismatDraw Password Reset Code: ${otpCode}`
            : `Your QismatDraw Verification Code: ${otpCode}`;
        const textBody = `Hello ${fullName || 'there'},\n\nYour 6-digit QismatDraw verification code is: ${otpCode}\n\nThis code expires in 10 minutes. For your security, never share this code with anyone.\n\nIf you did not request this code, you can safely ignore this email.`;
        const htmlBody = `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 12px;">
            <div style="font-size: 18px; font-weight: 800; color: #18181b; margin-bottom: 8px;">QismatDraw Account Verification</div>
            <p style="font-size: 14px; color: #3f3f46; line-height: 1.5; margin: 0 0 16px;">Hello ${greetingName}, use the 6-digit verification code below to verify your account:</p>
            <div style="text-align: center; background: #f4f4f5; border: 1px solid #d4d4d8; border-radius: 10px; padding: 18px 12px; margin: 16px 0;">
              <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #312ECB;">${otpCode}</span>
            </div>
            <p style="font-size: 12px; color: #71717a; line-height: 1.5; margin: 16px 0 0;">This code expires in <strong>10 minutes</strong>. Never share this code with anyone. If you did not request this verification, you can safely ignore this email.</p>
          </div>
        `.trim();

        const resendResp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            from: resendFrom,
            to: [normalized.value],
            subject,
            text: textBody,
            html: htmlBody,
          }),
        });
        const resendRaw = await resendResp.text();
        let resendJson: { id?: string; message?: string; error?: { message?: string } } = {};
        try {
          resendJson = resendRaw ? JSON.parse(resendRaw) : {};
        } catch {
          resendJson = {};
        }
        if (!resendResp.ok || !resendJson.id) {
          const detail = String(
            resendJson.message || resendJson.error?.message || `Email provider returned HTTP ${resendResp.status}.`
          ).slice(0, 220);
          res.status(502).json({
            ok: false,
            code: 'EMAIL_DELIVERY_FAILED',
            error: `Could not deliver Email OTP: ${detail}`,
          });
          return;
        }
        usedProvider = 'resend';
      } else if (channel === 'sms') {
        const twilioSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
        const twilioToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
        const twilioSmsFrom = String(process.env.TWILIO_SMS_FROM || '').trim();
        const formParams = new URLSearchParams();
        if (/^MG[a-zA-Z0-9]+$/.test(twilioSmsFrom)) {
          formParams.set('MessagingServiceSid', twilioSmsFrom);
        } else {
          formParams.set('From', twilioSmsFrom);
        }
        formParams.set('To', normalized.value);
        formParams.set(
          'Body',
          `Your QismatDraw verification code is ${otpCode}. It expires in 10 minutes. Do not share this code.`
        );
        const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
        const twResp = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${basicAuth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: formParams.toString(),
          }
        );
        const twRaw = await twResp.text();
        let twJson: { sid?: string; message?: string } = {};
        try {
          twJson = twRaw ? JSON.parse(twRaw) : {};
        } catch {
          twJson = {};
        }
        if (!twResp.ok || !twJson.sid) {
          const detail = String(twJson.message || `Twilio returned HTTP ${twResp.status}.`).slice(0, 220);
          res.status(502).json({
            ok: false,
            code: 'SMS_DELIVERY_FAILED',
            error: `Could not deliver SMS OTP: ${detail}`,
          });
          return;
        }
        usedProvider = 'twilio_sms';
      } else {
        const waDigits = normalized.value.replace(/^\+/, '');
        const waCloudToken = String(process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim();
        const waCloudPhoneId = String(process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '').trim();
        const twilioSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
        const twilioToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
        const twilioWaFrom = String(process.env.TWILIO_WHATSAPP_FROM || '').trim();
        const messageText = `Your QismatDraw verification code is ${otpCode}. It expires in 10 minutes. Do not share this code.`;

        if (waCloudToken && waCloudPhoneId && /^[0-9]+$/.test(waCloudPhoneId)) {
          const waResp = await fetch(
            `https://graph.facebook.com/v20.0/${encodeURIComponent(waCloudPhoneId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${waCloudToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: waDigits,
                type: 'text',
                text: { preview_url: false, body: messageText },
              }),
            }
          );
          const waRaw = await waResp.text();
          let waJson: { messages?: Array<{ id?: string }>; error?: { message?: string } } = {};
          try {
            waJson = waRaw ? JSON.parse(waRaw) : {};
          } catch {
            waJson = {};
          }
          if (!waResp.ok || !waJson.messages?.[0]?.id) {
            const detail = String(
              waJson.error?.message || `WhatsApp Cloud API returned HTTP ${waResp.status}.`
            ).slice(0, 220);
            res.status(502).json({
              ok: false,
              code: 'WHATSAPP_DELIVERY_FAILED',
              error: `Could not deliver WhatsApp OTP: ${detail}`,
            });
            return;
          }
          usedProvider = 'whatsapp_cloud';
        } else {
          const formParams = new URLSearchParams();
          formParams.set('From', twilioWaFrom.startsWith('whatsapp:') ? twilioWaFrom : `whatsapp:${twilioWaFrom}`);
          formParams.set('To', `whatsapp:${normalized.value}`);
          formParams.set('Body', messageText);
          const basicAuth = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
          const twResp = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
            {
              method: 'POST',
              headers: {
                Authorization: `Basic ${basicAuth}`,
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
              },
              body: formParams.toString(),
            }
          );
          const twRaw = await twResp.text();
          let twJson: { sid?: string; message?: string } = {};
          try {
            twJson = twRaw ? JSON.parse(twRaw) : {};
          } catch {
            twJson = {};
          }
          if (!twResp.ok || !twJson.sid) {
            const detail = String(twJson.message || `Twilio returned HTTP ${twResp.status}.`).slice(0, 220);
            res.status(502).json({
              ok: false,
              code: 'WHATSAPP_DELIVERY_FAILED',
              error: `Could not deliver WhatsApp OTP: ${detail}`,
            });
            return;
          }
          usedProvider = 'twilio_whatsapp';
        }
      }
    } catch (err) {
      res.status(502).json({
        ok: false,
        code: 'OTP_DELIVERY_ERROR',
        error: (err instanceof Error ? err.message : 'Unable to reach verification delivery provider.').slice(0, 220),
      });
      return;
    }

    pendingOtpChallenges.set(challengeId, {
      challengeId,
      channel,
      target: normalized.value,
      purpose,
      otpHash,
      createdAt: now,
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
      maxAttempts: OTP_MAX_VERIFY_ATTEMPTS,
    });
    otpTargetCooldowns.set(targetKey, now + OTP_COOLDOWN_MS);
    otpTargetRateWindow.set(targetKey, [...targetStamps, now]);
    otpIpRateWindow.set(clientIp, [...ipStamps, now]);

    res.json({
      ok: true,
      challengeId,
      channel,
      maskedTarget: normalized.masked,
      provider: usedProvider,
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      cooldownSeconds: Math.floor(OTP_COOLDOWN_MS / 1000),
    });
  });

  app.post('/api/auth/otp/verify', (req: Request, res: Response) => {
    const now = Date.now();
    pruneOtpStores(now);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const challengeId = String(body.challengeId || '').trim().slice(0, 64);
    const rawChannel = String(body.channel || '').trim().toLowerCase();
    const code = String(body.code || '').replace(/\s+/g, '');

    if (!challengeId || !/^[a-zA-Z0-9_-]+$/.test(challengeId)) {
      res.status(400).json({ ok: false, error: 'Invalid or missing OTP verification session. Please request a new code.' });
      return;
    }
    if (rawChannel !== 'email' && rawChannel !== 'sms' && rawChannel !== 'whatsapp') {
      res.status(400).json({ ok: false, error: 'Invalid verification channel.' });
      return;
    }
    const channel = rawChannel as 'email' | 'sms' | 'whatsapp';
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ ok: false, error: 'Please enter the 6-digit verification code.' });
      return;
    }

    const normalized = normalizeOtpTargetServer(channel, String(body.target || ''));
    if (!normalized.ok) {
      res.status(400).json({ ok: false, error: normalized.error });
      return;
    }

    const challenge = pendingOtpChallenges.get(challengeId);
    if (!challenge || challenge.expiresAt <= now) {
      if (challenge) pendingOtpChallenges.delete(challengeId);
      res.status(400).json({
        ok: false,
        code: 'OTP_EXPIRED',
        error: 'This verification code has expired. Please request a fresh 6-digit OTP.',
      });
      return;
    }

    if (challenge.channel !== channel || challenge.target !== normalized.value) {
      res.status(400).json({
        ok: false,
        code: 'OTP_TARGET_MISMATCH',
        error: 'This OTP does not match the entered email or mobile number. Please request a new code.',
      });
      return;
    }

    const candidateHash = hashOtpChallenge(
      challenge.challengeId,
      challenge.channel,
      challenge.target,
      challenge.purpose,
      code
    );
    const expectedBuf = Buffer.from(challenge.otpHash, 'hex');
    const candidateBuf = Buffer.from(candidateHash, 'hex');
    const isMatch =
      expectedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(expectedBuf, candidateBuf);

    if (!isMatch) {
      challenge.attempts += 1;
      const remaining = challenge.maxAttempts - challenge.attempts;
      if (remaining <= 0) {
        pendingOtpChallenges.delete(challengeId);
        res.status(400).json({
          ok: false,
          code: 'OTP_LOCKED',
          error: 'Too many incorrect OTP attempts. Please request a new 6-digit verification code.',
        });
        return;
      }
      res.status(400).json({
        ok: false,
        code: 'OTP_INVALID',
        remainingAttempts: remaining,
        error: `Incorrect 6-digit OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      });
      return;
    }

    pendingOtpChallenges.delete(challengeId);
    const expiresAt = now + 15 * 60 * 1000;
    const verificationToken = signOtpVerificationToken({
      channel: challenge.channel,
      target: challenge.target,
      purpose: challenge.purpose,
      verifiedAt: now,
      exp: expiresAt,
    });

    res.json({
      ok: true,
      verified: true,
      channel: challenge.channel,
      target: challenge.target,
      verificationToken,
      expiresAt,
    });
  });

  // --- Zero-PII Dual Email & Mobile Number Sign-In Alias Engine ---
  const loginAliasAesKey = crypto
    .createHash('sha256')
    .update(
      String(process.env.LOGIN_ALIAS_SECRET || '').trim() ||
        `qismatdraw-login-alias-v1:${FIREBASE_PROJECT_ID}:${FIREBASE_WEB_API_KEY}`
    )
    .digest();

  const loginAliasCachePath = path.resolve(__dirname, '.data', 'login-aliases.json');
  const loginAliasCache = new Map<
    string,
    { ownerUid: string; sealedAuthEmail: string; updatedAt: number }
  >();
  const aliasLoginFailWindow = new Map<string, number[]>();
  const ALIAS_LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const ALIAS_LOGIN_MAX_FAILS_PER_IP = 15;

  const loadLoginAliasCacheFromDisk = () => {
    try {
      if (!fs.existsSync(loginAliasCachePath)) return;
      const raw = fs.readFileSync(loginAliasCachePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<
        string,
        { ownerUid?: string; sealedAuthEmail?: string; updatedAt?: number }
      >;
      for (const [id, entry] of Object.entries(parsed || {})) {
        if (
          /^(ph|em)_[a-f0-9]{64}$/.test(id) &&
          typeof entry?.ownerUid === 'string' &&
          typeof entry?.sealedAuthEmail === 'string'
        ) {
          loginAliasCache.set(id, {
            ownerUid: entry.ownerUid,
            sealedAuthEmail: entry.sealedAuthEmail,
            updatedAt: Number(entry.updatedAt || Date.now()),
          });
        }
      }
    } catch {
      // Non-fatal: Firestore loginAliases remains authoritative
    }
  };

  const persistLoginAliasCacheToDisk = () => {
    try {
      const dir = path.dirname(loginAliasCachePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const serialized: Record<string, { ownerUid: string; sealedAuthEmail: string; updatedAt: number }> = {};
      for (const [id, entry] of loginAliasCache.entries()) {
        serialized[id] = entry;
      }
      fs.writeFileSync(loginAliasCachePath, JSON.stringify(serialized), 'utf8');
    } catch {
      // Non-fatal mirror write failure
    }
  };

  loadLoginAliasCacheFromDisk();

  const isSyntheticPhoneEmailServer = (email: string): boolean => {
    const low = email.trim().toLowerCase();
    return low.endsWith('@phone.qismatdraw.app') || low.endsWith('@phone.qismatdraw.local');
  };

  const computePhoneAliasIdServer = (rawPhone: string): string => {
    const digits = normalizeWhatsAppDigitsServer(rawPhone);
    if (!digits) return '';
    return `ph_${sha256(`qismatdraw:alias:phone:${digits}`)}`;
  };

  const computeEmailAliasIdServer = (rawEmail: string): string => {
    const lowered = String(rawEmail || '').trim().toLowerCase();
    if (!lowered || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowered) || isSyntheticPhoneEmailServer(lowered)) {
      return '';
    }
    return `em_${sha256(`qismatdraw:alias:email:${lowered}`)}`;
  };

  const sealAuthEmailForAlias = (authEmail: string): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', loginAliasAesKey, iv);
    const encrypted = Buffer.concat([cipher.update(authEmail.trim().toLowerCase(), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
  };

  const unsealAuthEmailForAlias = (sealed: string): string | null => {
    const trimmed = String(sealed || '').trim();
    if (!trimmed.startsWith('v1.') || trimmed.length < 24 || trimmed.length > 600) return null;
    const parts = trimmed.split('.');
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ciphertext = Buffer.from(parts[3], 'base64url');
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', loginAliasAesKey, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim().toLowerCase();
      if (!decrypted || !decrypted.includes('@') || decrypted.length > 160) return null;
      return decrypted;
    } catch {
      return null;
    }
  };

  app.post('/api/auth/alias/seal', async (req: Request, res: Response) => {
    const userCheck = await verifyFirebaseUserRequest(req);
    if (!userCheck.ok) {
      res.status(userCheck.status).json({ ok: false, error: userCheck.error });
      return;
    }

    const authEmail = String(userCheck.email || '').trim().toLowerCase();
    if (!authEmail || !authEmail.includes('@')) {
      res.status(400).json({ ok: false, error: 'Account does not have a password sign-in identifier to alias.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawPhone = String(body.phone || '').trim().slice(0, 32);
    const rawContactEmail = String(body.contactEmail || '').trim().slice(0, 160);

    const aliasIds = new Set<string>();
    const phoneAliasId = computePhoneAliasIdServer(rawPhone);
    if (phoneAliasId) aliasIds.add(phoneAliasId);

    const contactEmailAliasId = computeEmailAliasIdServer(rawContactEmail);
    if (contactEmailAliasId) aliasIds.add(contactEmailAliasId);

    const authEmailAliasId = computeEmailAliasIdServer(authEmail);
    if (authEmailAliasId) aliasIds.add(authEmailAliasId);

    const now = Date.now();
    const aliases: Array<{ id: string; sealedAuthEmail: string }> = [];
    for (const id of aliasIds) {
      const sealedAuthEmail = sealAuthEmailForAlias(authEmail);
      aliases.push({ id, sealedAuthEmail });
      loginAliasCache.set(id, {
        ownerUid: userCheck.uid,
        sealedAuthEmail,
        updatedAt: now,
      });
    }
    if (aliases.length > 0) {
      persistLoginAliasCacheToDisk();
    }

    res.json({
      ok: true,
      ownerUid: userCheck.uid,
      aliases,
    });
  });

  app.post('/api/auth/alias/verify-login', async (req: Request, res: Response) => {
    if (!FIREBASE_WEB_API_KEY) {
      res.status(503).json({ ok: false, error: 'Authentication service is unavailable.' });
      return;
    }

    const now = Date.now();
    const cutoff = now - ALIAS_LOGIN_WINDOW_MS;
    const clientIp = extractClientIpForOtp(req);
    const recentFails = (aliasLoginFailWindow.get(clientIp) || []).filter((t) => t > cutoff);
    if (recentFails.length >= ALIAS_LOGIN_MAX_FAILS_PER_IP) {
      res.status(429).json({
        ok: false,
        code: 'auth/too-many-requests',
        error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const identifierType = String(body.identifierType || '').trim().toLowerCase();
    const identifier = String(body.identifier || '').trim().slice(0, 160);
    const password = String(body.password || '');
    const clientSealed = String(body.sealedAuthEmail || '').trim().slice(0, 600);

    if (
      (identifierType !== 'email' && identifierType !== 'phone') ||
      !identifier ||
      !password ||
      password.length > 256
    ) {
      res.status(400).json({ ok: false, error: 'Valid email or mobile number and password are required.' });
      return;
    }

    const aliasId =
      identifierType === 'phone'
        ? computePhoneAliasIdServer(identifier)
        : computeEmailAliasIdServer(identifier);

    const recordFailure = () => {
      const updated = [...recentFails, now];
      aliasLoginFailWindow.set(clientIp, updated);
      if (aliasLoginFailWindow.size > 5000) {
        const oldest = aliasLoginFailWindow.keys().next().value;
        if (oldest) aliasLoginFailWindow.delete(oldest);
      }
    };

    const candidateSealed = clientSealed || (aliasId ? loginAliasCache.get(aliasId)?.sealedAuthEmail || '' : '');
    const resolvedAuthEmail = candidateSealed ? unsealAuthEmailForAlias(candidateSealed) : null;

    if (!resolvedAuthEmail) {
      recordFailure();
      res.status(401).json({
        ok: false,
        code: 'auth/invalid-credential',
        error: 'Invalid email, mobile number, or password.',
      });
      return;
    }

    try {
      const fbResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            email: resolvedAuthEmail,
            password,
            returnSecureToken: false,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const fbData = (await fbResp.json().catch(() => ({}))) as {
        email?: string;
        error?: { message?: string };
      };

      if (fbResp.ok && fbData.email) {
        aliasLoginFailWindow.delete(clientIp);
        res.json({
          ok: true,
          authEmail: resolvedAuthEmail,
        });
        return;
      }

      const errMsg = String(fbData.error?.message || '').toUpperCase();
      if (errMsg.includes('PASSWORD_LOGIN_DISABLED') || errMsg.includes('OPERATION_NOT_ALLOWED')) {
        res.status(400).json({
          ok: false,
          code: 'auth/operation-not-allowed',
          error:
            'Email & password sign-in is temporarily unavailable. Please continue with Google Sign-In.',
        });
        return;
      }
      if (errMsg.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
        res.status(429).json({
          ok: false,
          code: 'auth/too-many-requests',
          error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
        });
        return;
      }
      if (errMsg.includes('USER_DISABLED')) {
        res.status(403).json({
          ok: false,
          code: 'auth/user-disabled',
          error: 'This account has been disabled. Please contact support.',
        });
        return;
      }

      recordFailure();
      res.status(401).json({
        ok: false,
        code: 'auth/invalid-credential',
        error: 'Invalid email, mobile number, or password.',
      });
    } catch {
      res.status(502).json({
        ok: false,
        code: 'auth/network-request-failed',
        error: 'Unable to reach authentication service. Please try again.',
      });
    }
  });

  const passwordResetIpWindow = new Map<string, number[]>();
  const passwordResetEmailWindow = new Map<string, number[]>();
  const PASSWORD_RESET_WINDOW_MS = 15 * 60 * 1000;

  app.post('/api/auth/password-reset/send', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    if (!FIREBASE_WEB_API_KEY) {
      res.status(200).json({
        ok: false,
        fallbackToClient: true,
        code: 'auth/server-fallback-recommended',
        error: 'Using client password reset fallback.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 160);
    const clientSealed = String(body.sealedAuthEmail || '').trim().slice(0, 600);
    const rawContinueUrl = String(body.continueUrl || '').trim().slice(0, 300);
    const checkAliasOnly = body.checkAliasOnly === true;

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({
        ok: false,
        code: 'auth/invalid-email',
        error: 'Please enter a valid email address.',
      });
      return;
    }

    if (isSyntheticPhoneEmailServer(cleanEmail)) {
      res.status(400).json({
        ok: false,
        code: 'auth/phone-only-account',
        error:
          'Calling Number accounts cannot receive email reset links. Switch to "By Mobile No." to reset via 6-digit SMS OTP or current password.',
      });
      return;
    }

    const now = Date.now();
    const cutoff = now - PASSWORD_RESET_WINDOW_MS;
    const clientIp = extractClientIpForOtp(req);
    const recentIp = (passwordResetIpWindow.get(clientIp) || []).filter((t) => t > cutoff);
    if (recentIp.length >= 15) {
      res.status(429).json({
        ok: false,
        code: 'auth/too-many-requests',
        error: 'Too many password reset requests. Please wait a few minutes and try again.',
      });
      return;
    }

    const aliasId = computeEmailAliasIdServer(cleanEmail);
    const emailKey = cleanEmail.toLowerCase();
    const recentEmail = (passwordResetEmailWindow.get(emailKey) || []).filter((t) => t > cutoff);
    if (recentEmail.length >= 8) {
      res.status(429).json({
        ok: false,
        code: 'auth/too-many-requests',
        error: 'Too many reset emails requested for this address. Please wait a few minutes and check Inbox & Spam.',
      });
      return;
    }

    const candidateSealed =
      clientSealed || (aliasId ? loginAliasCache.get(aliasId)?.sealedAuthEmail || '' : '');
    const resolvedAuthEmail = candidateSealed
      ? (unsealAuthEmailForAlias(candidateSealed) || '').trim().toLowerCase()
      : null;

    if (resolvedAuthEmail && isSyntheticPhoneEmailServer(resolvedAuthEmail)) {
      res.status(400).json({
        ok: false,
        code: 'auth/phone-only-account',
        error:
          'This email is linked to a Calling Number account that signs in with mobile number + password. Switch to "By Mobile No." to reset via 6-Digit SMS OTP or Current Password, or sign in with Google.',
      });
      return;
    }

    const targetEmail = (resolvedAuthEmail || cleanEmail).trim().toLowerCase();
    const hasRemappedAlias = Boolean(resolvedAuthEmail && resolvedAuthEmail !== cleanEmail);

    // When no alias remaps to a different Firebase login email, instruct client to use the
    // exact same Firebase Web SDK sendPasswordResetEmail configuration on Android & iPhone.
    if (checkAliasOnly && !hasRemappedAlias) {
      res.json({
        ok: false,
        fallbackToClient: true,
        targetType: 'direct',
      });
      return;
    }

    let safeContinueUrl: string | undefined;
    if (rawContinueUrl.startsWith('https://')) {
      try {
        const parsed = new URL(rawContinueUrl);
        const host = parsed.hostname.toLowerCase();
        if (
          host !== 'localhost' &&
          host !== '127.0.0.1' &&
          !host.startsWith('ais-dev-') &&
          !host.startsWith('ais-pre-')
        ) {
          safeContinueUrl = parsed.origin;
        }
      } catch {
        safeContinueUrl = undefined;
      }
    }

    const dispatchFirebaseReset = async (emailAddr: string, continueUri?: string) => {
      const payload: Record<string, string> = {
        requestType: 'PASSWORD_RESET',
        email: emailAddr,
      };
      if (continueUri) {
        payload.continueUrl = continueUri;
      }
      const fbResp = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(8000),
        }
      );
      const fbData = (await fbResp.json().catch(() => ({}))) as {
        email?: string;
        error?: { message?: string };
      };
      return { ok: fbResp.ok, status: fbResp.status, data: fbData };
    };

    try {
      let result = await dispatchFirebaseReset(targetEmail, safeContinueUrl);
      if (!result.ok && safeContinueUrl) {
        const msg = String(result.data.error?.message || '').toUpperCase();
        if (
          msg.includes('UNAUTHORIZED_DOMAIN') ||
          msg.includes('INVALID_CONTINUE_URI') ||
          msg.includes('UNAUTHORIZED_CONTINUE_URI') ||
          msg.includes('MISSING_CONTINUE_URI')
        ) {
          result = await dispatchFirebaseReset(targetEmail, undefined);
        }
      }
      if (!result.ok && hasRemappedAlias) {
        const msg = String(result.data.error?.message || '').toUpperCase();
        if (msg.includes('EMAIL_NOT_FOUND') || msg.includes('INVALID_EMAIL')) {
          result = await dispatchFirebaseReset(cleanEmail, safeContinueUrl);
          if (!result.ok && safeContinueUrl) {
            result = await dispatchFirebaseReset(cleanEmail, undefined);
          }
        }
      }

      if (!result.ok) {
        const errMsg = String(result.data.error?.message || '').toUpperCase();
        if (errMsg.includes('PASSWORD_LOGIN_DISABLED') || errMsg.includes('OPERATION_NOT_ALLOWED')) {
          res.status(400).json({
            ok: false,
            code: 'auth/password-login-disabled',
            error:
              'Password reset emails are temporarily unavailable. Please sign in with Google or contact support for assistance.',
          });
          return;
        }
        if (
          errMsg.includes('TOO_MANY_ATTEMPTS_TRY_LATER') ||
          errMsg.includes('RESET_PASSWORD_EXCEED_LIMIT')
        ) {
          res.status(429).json({
            ok: false,
            code: 'auth/too-many-requests',
            error: 'Too many reset email requests. Please wait a few minutes and try again.',
          });
          return;
        }
        if (errMsg.includes('INVALID_EMAIL')) {
          res.status(400).json({
            ok: false,
            code: 'auth/invalid-email',
            error: 'Please enter a valid email address.',
          });
          return;
        }
        if (errMsg.includes('USER_DISABLED')) {
          res.status(403).json({
            ok: false,
            code: 'auth/user-disabled',
            error: 'This account has been disabled. Please contact support.',
          });
          return;
        }
        // Any other server REST failure (e.g. API key referrer restriction or transient error)
        // delegates cleanly to client Firebase SDK sendPasswordResetEmail so iPhone matches Android.
        res.status(200).json({
          ok: false,
          fallbackToClient: true,
          code: 'auth/server-fallback-recommended',
          error: 'Delegating password reset dispatch to Firebase client SDK.',
        });
        return;
      }

      passwordResetIpWindow.set(clientIp, [...recentIp, now]);
      if (passwordResetIpWindow.size > 5000) {
        const oldest = passwordResetIpWindow.keys().next().value;
        if (oldest) passwordResetIpWindow.delete(oldest);
      }
      passwordResetEmailWindow.set(emailKey, [...recentEmail, now]);
      if (passwordResetEmailWindow.size > 5000) {
        const oldest = passwordResetEmailWindow.keys().next().value;
        if (oldest) passwordResetEmailWindow.delete(oldest);
      }

      res.json({
        ok: true,
        senderAddress: FIREBASE_PROJECT_ID
          ? `noreply@${FIREBASE_PROJECT_ID}.firebaseapp.com`
          : 'noreply@firebaseapp.com',
      });
    } catch {
      res.status(200).json({
        ok: false,
        fallbackToClient: true,
        code: 'auth/network-request-failed',
        error: 'Unable to reach server reset endpoint; falling back to Firebase client SDK.',
      });
    }
  });

  // Read-only probe to verify whether Email/Password & Phone Auth sign-in are enabled in Firebase Auth.
  // Firebase sendPasswordResetEmail succeeds even when Email/Password is disabled, causing
  // every reset link to fail with "Your request to reset your password has expired or the link
  // has already been used" because accounts:resetPassword returns PASSWORD_LOGIN_DISABLED.
  let cachedPasswordProviderStatus: {
    checkedAt: number;
    emailPasswordEnabled: boolean;
    code: 'ENABLED' | 'PASSWORD_LOGIN_DISABLED' | 'UNKNOWN';
    phoneAuthEnabled: boolean;
    phoneCode: 'ENABLED' | 'OPERATION_NOT_ALLOWED' | 'UNKNOWN';
  } | null = null;
  const providerProbeIpWindow = new Map<string, number[]>();

  app.get('/api/auth/password-provider-status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    if (!FIREBASE_WEB_API_KEY) {
      res.json({
        ok: true,
        emailPasswordEnabled: true,
        code: 'UNKNOWN',
        phoneAuthEnabled: true,
        phoneCode: 'UNKNOWN',
      });
      return;
    }

    const now = Date.now();
    const forceFresh = String(req.query.fresh || '').trim() === '1';
    if (
      !forceFresh &&
      cachedPasswordProviderStatus &&
      now - cachedPasswordProviderStatus.checkedAt < 8000
    ) {
      res.json({
        ok: true,
        emailPasswordEnabled: cachedPasswordProviderStatus.emailPasswordEnabled,
        code: cachedPasswordProviderStatus.code,
        phoneAuthEnabled: cachedPasswordProviderStatus.phoneAuthEnabled,
        phoneCode: cachedPasswordProviderStatus.phoneCode,
      });
      return;
    }

    const clientIp = extractClientIpForOtp(req);
    const probeCutoff = now - 60_000;
    const recentProbes = (providerProbeIpWindow.get(clientIp) || []).filter((t) => t > probeCutoff);
    if (recentProbes.length >= 25 && cachedPasswordProviderStatus) {
      res.json({
        ok: true,
        emailPasswordEnabled: cachedPasswordProviderStatus.emailPasswordEnabled,
        code: cachedPasswordProviderStatus.code,
        phoneAuthEnabled: cachedPasswordProviderStatus.phoneAuthEnabled,
        phoneCode: cachedPasswordProviderStatus.phoneCode,
      });
      return;
    }
    providerProbeIpWindow.set(clientIp, [...recentProbes, now]);
    if (providerProbeIpWindow.size > 2000) {
      const oldest = providerProbeIpWindow.keys().next().value;
      if (oldest) providerProbeIpWindow.delete(oldest);
    }

    try {
      const [pwdProbeResp, phoneProbeResp] = await Promise.all([
        fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ oobCode: 'qismatdraw_provider_probe' }),
            signal: AbortSignal.timeout(6000),
          }
        ),
        fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ phoneNumber: '+15550000000' }),
            signal: AbortSignal.timeout(6000),
          }
        ).catch(() => null),
      ]);

      const probeData = (await pwdProbeResp.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const fbMsg = String(probeData.error?.message || '').toUpperCase();
      const disabled =
        fbMsg.includes('PASSWORD_LOGIN_DISABLED') || fbMsg.includes('OPERATION_NOT_ALLOWED');
      const code: 'ENABLED' | 'PASSWORD_LOGIN_DISABLED' | 'UNKNOWN' = disabled
        ? 'PASSWORD_LOGIN_DISABLED'
        : fbMsg.includes('INVALID_OOB_CODE') || fbMsg.includes('EXPIRED_OOB_CODE')
          ? 'ENABLED'
          : 'UNKNOWN';

      let phoneAuthEnabled = cachedPasswordProviderStatus?.phoneAuthEnabled ?? true;
      let phoneCode: 'ENABLED' | 'OPERATION_NOT_ALLOWED' | 'UNKNOWN' =
        cachedPasswordProviderStatus?.phoneCode ?? 'UNKNOWN';
      if (phoneProbeResp) {
        const phoneData = (await phoneProbeResp.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        const phoneMsg = String(phoneData.error?.message || '').toUpperCase();
        if (phoneMsg.includes('OPERATION_NOT_ALLOWED') || phoneMsg.includes('BILLING_NOT_ENABLED')) {
          phoneAuthEnabled = false;
          phoneCode = 'OPERATION_NOT_ALLOWED';
        } else if (
          phoneMsg.includes('RECAPTCHA') ||
          phoneMsg.includes('APP_CREDENTIAL') ||
          phoneMsg.includes('CLIENT_IDENTIFIER') ||
          phoneMsg.includes('CAPTCHA')
        ) {
          phoneAuthEnabled = true;
          phoneCode = 'ENABLED';
        }
      }

      cachedPasswordProviderStatus = {
        checkedAt: now,
        emailPasswordEnabled: !disabled,
        code,
        phoneAuthEnabled,
        phoneCode,
      };
      res.json({
        ok: true,
        emailPasswordEnabled: !disabled,
        code,
        phoneAuthEnabled,
        phoneCode,
      });
    } catch {
      res.json({
        ok: true,
        emailPasswordEnabled: cachedPasswordProviderStatus?.emailPasswordEnabled ?? true,
        code: cachedPasswordProviderStatus?.code ?? 'UNKNOWN',
        phoneAuthEnabled: cachedPasswordProviderStatus?.phoneAuthEnabled ?? true,
        phoneCode: cachedPasswordProviderStatus?.phoneCode ?? 'UNKNOWN',
      });
    }
  });

  app.get('/api/live-draw/state', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(getLiveDrawEnvelope());
  });

  app.get('/api/live-draw/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    liveDrawSseClients.add(res);
    pushLiveBroadcastToAll();

    const heartbeat = setInterval(() => {
      try {
        const pingPayload = JSON.stringify({
          serverNowMs: Date.now(),
          scheduleRevision: liveScheduleRevision,
        });
        res.write(`event: ping\ndata: ${pingPayload}\n\n`);
      } catch {
        clearInterval(heartbeat);
        liveDrawSseClients.delete(res);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      liveDrawSseClients.delete(res);
      pushLiveBroadcastToAll();
    });
  });

  app.post('/api/live-draw/schedule-sync', async (req: Request, res: Response) => {
    const authResult = await verifyBootstrappedAdminRequest(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const prizeId = String(body.prizeId || '').trim().slice(0, 128);
    publicPrizesListCache = null;
    if (prizeId) {
      publicPrizeCache.delete(prizeId);
    } else {
      publicPrizeCache.clear();
    }
    liveScheduleRevision += 1;
    pushLiveBroadcastToAll();
    res.json({
      ok: true,
      ...getLiveDrawEnvelope(),
    });
  });

  app.post('/api/live-draw/broadcast', async (req: Request, res: Response) => {
    const authResult = await verifyBootstrappedAdminRequest(req);
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = String(body.action || 'update').trim();

    if (action === 'end') {
      const requestedSessionId = String(body.sessionId || '').trim();
      if (
        !requestedSessionId ||
        !currentLiveBroadcast ||
        currentLiveBroadcast.sessionId === requestedSessionId
      ) {
        currentLiveBroadcast = null;
        clearRevealedExpiryTimer();
        clearCountdownSyncTimer();
      }
      publicPrizesListCache = null;
      liveScheduleRevision += 1;
      pushLiveBroadcastToAll();
      res.json({
        ok: true,
        ...getLiveDrawEnvelope(),
      });
      return;
    }

    const rawPhase = String(body.phase || 'standby').trim();
    const allowedPhases = new Set(['standby', 'countdown', 'spinning', 'slowing', 'revealed']);
    const phase = (allowedPhases.has(rawPhase) ? rawPhase : 'standby') as ServerLiveBroadcastState['phase'];

    const sessionId = String(body.sessionId || '').trim().slice(0, 80) || `live_${Date.now()}`;
    const prizeId = String(body.prizeId || '').trim().slice(0, 128);
    if (!prizeId) {
      res.status(400).json({ error: 'prizeId is required for live draw broadcast.' });
      return;
    }

    const rawReel = Array.isArray(body.reelWindow) ? body.reelWindow.slice(0, 3) : [];
    const normalizedReel: Array<{ ticketNumber: string; buyerDisplayName: string } | null> = [
      null,
      null,
      null,
    ];
    for (let i = 0; i < 3; i++) {
      const item = rawReel[i];
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const ticketNumber = String(rec.ticketNumber || '').trim().slice(0, 48);
        const buyerDisplayName = String(rec.buyerDisplayName || '').trim().slice(0, 100);
        if (ticketNumber) {
          normalizedReel[i] = { ticketNumber, buyerDisplayName };
        }
      }
    }

    const now = Date.now();
    const prevStarted =
      currentLiveBroadcast && currentLiveBroadcast.sessionId === sessionId
        ? currentLiveBroadcast.startedAtMs
        : now;

    const rawWinner =
      body.winnerDraw && typeof body.winnerDraw === 'object'
        ? (body.winnerDraw as Record<string, unknown>)
        : null;

    const isPhaseTransition =
      !currentLiveBroadcast ||
      currentLiveBroadcast.sessionId !== sessionId ||
      currentLiveBroadcast.phase !== phase;

    const prevPhaseStartedAtMs =
      !isPhaseTransition && currentLiveBroadcast?.serverPhaseStartedAtMs
        ? currentLiveBroadcast.serverPhaseStartedAtMs
        : now;

    // Anchor countdown timing strictly to server Date.now() so all online viewers
    // see the exact same 10 -> 1 countdown regardless of device clock skew or latency.
    let countdownStartValue: number | undefined;
    let countdownStepMs: number | undefined;
    let countdownStartedAtMs: number | undefined;
    let countdownEndsAtMs: number | undefined;
    let effectiveCountdownValue = Math.max(
      0,
      Math.min(10, Math.floor(Number(body.countdownValue) || 0))
    );

    if (phase === 'countdown') {
      const hasExistingAnchor =
        !isPhaseTransition &&
        currentLiveBroadcast &&
        typeof currentLiveBroadcast.countdownStartedAtMs === 'number' &&
        typeof currentLiveBroadcast.countdownStepMs === 'number' &&
        typeof currentLiveBroadcast.countdownStartValue === 'number';
      if (hasExistingAnchor && currentLiveBroadcast) {
        countdownStartValue = currentLiveBroadcast.countdownStartValue;
        countdownStepMs = currentLiveBroadcast.countdownStepMs;
        countdownStartedAtMs = currentLiveBroadcast.countdownStartedAtMs;
        countdownEndsAtMs = currentLiveBroadcast.countdownEndsAtMs;
      } else {
        const rawStart = Number(body.countdownStartValue);
        const rawStep = Number(body.countdownStepMs);
        countdownStartValue =
          Number.isFinite(rawStart) && rawStart >= 1
            ? Math.max(1, Math.min(10, Math.floor(rawStart)))
            : LIVE_COUNTDOWN_DEFAULT_START;
        countdownStepMs =
          Number.isFinite(rawStep) && rawStep >= 500
            ? Math.max(500, Math.min(2000, Math.round(rawStep)))
            : LIVE_COUNTDOWN_DEFAULT_STEP_MS;
        countdownStartedAtMs = now;
        countdownEndsAtMs = now + countdownStartValue * countdownStepMs;
      }
      effectiveCountdownValue = computeServerCountdownValue(
        {
          active: true,
          sessionId,
          prizeId,
          prizeTitle: '',
          prizeCode: '',
          prizeImageUrl: '',
          prizeValuePkr: 0,
          phase: 'countdown',
          startedAtMs: prevStarted,
          updatedAtMs: now,
          countdownStartValue,
          countdownStepMs,
          countdownStartedAtMs,
          countdownEndsAtMs,
          countdownValue: countdownStartValue || LIVE_COUNTDOWN_DEFAULT_START,
          spinProgress: 0,
          reelWindow: normalizedReel,
          eligibleCount: 0,
          winnerDraw: null,
        },
        now
      );
    } else {
      effectiveCountdownValue = 0;
    }

    currentLiveBroadcast = {
      active: true,
      sessionId,
      prizeId,
      prizeTitle: String(body.prizeTitle || 'Live Lucky Draw').trim().slice(0, 140),
      prizeCode: String(body.prizeCode || '').trim().slice(0, 20),
      prizeImageUrl: String(body.prizeImageUrl || '').trim().slice(0, 100000),
      prizeValuePkr: Math.max(0, Number(body.prizeValuePkr) || 0),
      phase,
      startedAtMs: prevStarted,
      updatedAtMs: now,
      serverPhaseStartedAtMs: prevPhaseStartedAtMs,
      countdownStartValue,
      countdownStepMs,
      countdownStartedAtMs,
      countdownEndsAtMs,
      countdownValue: effectiveCountdownValue,
      spinProgress: Math.max(0, Math.min(100, Math.round(Number(body.spinProgress) || 0))),
      reelWindow: normalizedReel,
      eligibleCount: Math.max(0, Math.floor(Number(body.eligibleCount) || 0)),
      winnerDraw: rawWinner,
    };

    if (isPhaseTransition) {
      publicPrizesListCache = null;
      publicPrizeCache.delete(prizeId);
      liveScheduleRevision += 1;
    }

    if (phase === 'countdown') {
      if (isPhaseTransition || !countdownSyncTimer) {
        ensureCountdownSyncTimer(sessionId);
      }
    } else {
      clearCountdownSyncTimer();
    }

    clearRevealedExpiryTimer();
    if (phase === 'revealed') {
      const revealedSessionId = sessionId;
      revealedBroadcastExpiryTimer = setTimeout(() => {
        if (currentLiveBroadcast && currentLiveBroadcast.sessionId === revealedSessionId) {
          currentLiveBroadcast = null;
          clearCountdownSyncTimer();
          publicPrizesListCache = null;
          liveScheduleRevision += 1;
          pushLiveBroadcastToAll();
        }
        revealedBroadcastExpiryTimer = null;
      }, LIVE_REVEALED_BROADCAST_TTL_MS);
    }

    pushLiveBroadcastToAll();
    res.json({
      ok: true,
      ...getLiveDrawEnvelope(),
    });
  });

  // --- Ghar Ka Dastarkhwan Secure Webhook Integration Routes ---
  app.post('/api/integrations/gharkadastarkhwan/dispatch', async (req: Request, res: Response) => {
    const authCheck = await verifyFirebaseUserRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const idToken = extractFirebaseIdTokenFromReq(req);
    const body = (req.body ?? {}) as { paymentId?: unknown; paymentIds?: unknown };
    const requestedIds: string[] = [];
    if (typeof body.paymentId === 'string' && body.paymentId.trim()) {
      requestedIds.push(body.paymentId.trim());
    }
    if (Array.isArray(body.paymentIds)) {
      for (const item of body.paymentIds.slice(0, 25)) {
        const s = String(item || '').trim();
        if (s && !requestedIds.includes(s)) requestedIds.push(s);
      }
    }

    if (requestedIds.length === 0) {
      res.status(400).json({ ok: false, error: 'At least one paymentId is required.' });
      return;
    }

    const results: Array<{
      paymentId: string;
      ok: boolean;
      alreadyDelivered?: boolean;
      status?: string;
      orderReference?: string;
      error?: string;
    }> = [];

    for (const paymentId of requestedIds) {
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(paymentId)) {
        results.push({ paymentId, ok: false, error: 'Invalid paymentId format.' });
        continue;
      }

      // Fast idempotency check if already delivered in persisted store
      const existingRec = gkDastarkhwanManager.findByPaymentId(paymentId);
      if (existingRec) {
        if (!authCheck.isAdmin && existingRec.userId !== authCheck.uid) {
          results.push({ paymentId, ok: false, error: 'Unauthorized payment reference.' });
          continue;
        }
        if (existingRec.status === 'delivered') {
          results.push({
            paymentId,
            ok: true,
            alreadyDelivered: true,
            status: existingRec.status,
            orderReference: existingRec.orderReference,
          });
          continue;
        }
      }

      const authSnapshot = await fetchAuthoritativePaymentSnapshotFromFirestore({
        paymentId,
        idToken,
        projectId: firebaseClientConfig.projectId,
        databaseId: firebaseClientConfig.databaseId,
        apiKey: firebaseClientConfig.apiKey,
      });

      if (!authSnapshot.ok) {
        results.push({ paymentId, ok: false, error: authSnapshot.error });
        continue;
      }

      if (!authCheck.isAdmin && authSnapshot.paymentUserId !== authCheck.uid) {
        results.push({
          paymentId,
          ok: false,
          error: 'You are not authorized to dispatch webhook events for another user.',
        });
        continue;
      }

      try {
        const dispatchOut = await gkDastarkhwanManager.dispatchConfirmedPurchase(
          authSnapshot.snapshot,
          'client_confirmed'
        );
        results.push({
          paymentId,
          ok: dispatchOut.ok,
          alreadyDelivered: dispatchOut.alreadyDelivered,
          status: dispatchOut.record.status,
          orderReference: dispatchOut.record.orderReference,
          error: dispatchOut.record.lastError || undefined,
        });
      } catch (err) {
        results.push({
          paymentId,
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to dispatch webhook.',
        });
      }
    }

    const anyOk = results.some((r) => r.ok);
    res.status(anyOk || requestedIds.length > 1 ? 200 : 409).json({
      ok: results.every((r) => r.ok),
      results,
    });
  });

  app.get('/api/admin/integrations/gharkadastarkhwan', async (req: Request, res: Response) => {
    const adminCheck = await verifyBootstrappedAdminRequest(req);
    if (!adminCheck.ok) {
      res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const summary = gkDastarkhwanManager.getAdminStatusSummary(120);
    res.json({ ok: true, ...summary });
  });

  app.get('/api/admin/integrations/payment-webhooks', async (req: Request, res: Response) => {
    const adminCheck = await verifyBootstrappedAdminRequest(req);
    if (!adminCheck.ok) {
      res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const summary = paymentWebhookLedger.getAdminSummary(process.env, 100);
    res.json({ ok: true, ...summary });
  });

  app.post('/api/admin/integrations/gharkadastarkhwan/retry', async (req: Request, res: Response) => {
    const adminCheck = await verifyBootstrappedAdminRequest(req);
    if (!adminCheck.ok) {
      res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
      return;
    }
    const paymentId = String((req.body ?? {}).paymentId || '').trim();
    if (!paymentId || !/^[a-zA-Z0-9_-]{3,128}$/.test(paymentId)) {
      res.status(400).json({ ok: false, error: 'Valid paymentId is required.' });
      return;
    }

    const existing = gkDastarkhwanManager.findByPaymentId(paymentId);
    if (existing?.status === 'delivered') {
      res.json({ ok: true, alreadyDelivered: true, record: existing });
      return;
    }

    // Re-verify latest authoritative payment status in Firestore before retrying if ID token is present
    const idToken = extractFirebaseIdTokenFromReq(req);
    if (idToken) {
      const authSnapshot = await fetchAuthoritativePaymentSnapshotFromFirestore({
        paymentId,
        idToken,
        projectId: firebaseClientConfig.projectId,
        databaseId: firebaseClientConfig.databaseId,
        apiKey: firebaseClientConfig.apiKey,
      });
      if (!authSnapshot.ok) {
        if (authSnapshot.httpStatus === 409 || authSnapshot.httpStatus === 404) {
          res.status(authSnapshot.httpStatus).json({ ok: false, error: authSnapshot.error });
          return;
        }
      } else {
        const retryResult = await gkDastarkhwanManager.dispatchConfirmedPurchase(
          authSnapshot.snapshot,
          'admin_retry'
        );
        res.json({
          ok: retryResult.ok,
          alreadyDelivered: retryResult.alreadyDelivered,
          record: retryResult.record,
        });
        return;
      }
    }

    const fallbackRetry = await gkDastarkhwanManager.retryByPaymentId(paymentId);
    if (fallbackRetry.notFound) {
      res.status(404).json({ ok: false, error: 'Integration event record not found.' });
      return;
    }
    res.json({
      ok: fallbackRetry.ok,
      alreadyDelivered: fallbackRetry.alreadyDelivered,
      record: fallbackRetry.record,
    });
  });

  app.post('/api/integrations/gharkadastarkhwan/verify-signature', async (req: Request, res: Response) => {
    const adminCheck = await verifyBootstrappedAdminRequest(req);
    if (!adminCheck.ok) {
      res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
      return;
    }
    const cfg = getGharKaDastarkhwanConfig();
    if (!cfg.secretConfigured) {
      res.status(400).json({ ok: false, error: 'GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET is not configured.' });
      return;
    }
    const body = (req.body ?? {}) as {
      rawBody?: unknown;
      timestamp?: unknown;
      signature?: unknown;
    };
    const verification = verifyGharKaDastarkhwanWebhookSignature({
      rawBody: typeof body.rawBody === 'string' ? body.rawBody : JSON.stringify(body.rawBody ?? {}),
      timestampHeader: String(body.timestamp || ''),
      signatureHeader: String(body.signature || ''),
      secret: cfg.webhookSecret,
    });
    res.status(verification.valid ? 200 : 401).json({
      ok: verification.valid,
      valid: verification.valid,
      reason: verification.reason,
    });
  });

  // Isolated Direct JazzCash / Easypaisa Mobile Wallet Verification (OTP) & Payment Authorization
  // Strictly additive; does not alter SafePay, CashMaal, Volzix, existing webhooks, or ticket generation.
  const mobileWalletDirectService = createMobileWalletDirectService();

  app.get('/api/payments/mobile-wallet-direct/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(mobileWalletDirectService.getPublicStatus());
  });

  app.post('/api/payments/mobile-wallet-direct/otp/request', async (req: Request, res: Response) => {
    const authCheck = await verifyFirebaseUserRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = await mobileWalletDirectService.requestOtp({
      userId: authCheck.uid,
      provider: body.provider,
      phone: body.phone,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/payments/mobile-wallet-direct/otp/verify', async (req: Request, res: Response) => {
    const authCheck = await verifyFirebaseUserRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = mobileWalletDirectService.verifyOtp({
      userId: authCheck.uid,
      challengeId: body.challengeId,
      provider: body.provider,
      phone: body.phone,
      code: body.code,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/payments/mobile-wallet-direct/initiate', async (req: Request, res: Response) => {
    const authCheck = await verifyFirebaseUserRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = mobileWalletDirectService.initiatePayment({
      userId: authCheck.uid,
      provider: body.provider,
      phone: body.phone,
      cnicLast6: body.cnicLast6,
      verificationToken: body.verificationToken,
      amountPkr: body.amountPkr,
      purpose: body.purpose,
      idempotencyKey: body.idempotencyKey,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/payments/mobile-wallet-direct/verify', async (req: Request, res: Response) => {
    const authCheck = await verifyFirebaseUserRequest(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = mobileWalletDirectService.verifyPaymentStatus({
      userId: authCheck.uid,
      provider: body.provider,
      orderId: body.orderId,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/payments/mobile-wallet-direct/jazzcash/callback', express.urlencoded({ extended: false }), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = mobileWalletDirectService.handleJazzCashCallback(body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  app.post('/api/payments/mobile-wallet-direct/easypaisa/postback', express.urlencoded({ extended: false }), (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const result = mobileWalletDirectService.handleEasypaisaPostBack(body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.httpStatus).json(result.body);
  });

  // 7-Day Automatic Non-Winning Ticket Cleanup Status & Execution (Admin or Cron Secret)
  const extractBearerIdToken = (req: Request): string => {
    const authHeader = String(req.headers.authorization || '').trim();
    return /^Bearer\s+/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  };

  app.get('/api/admin/ticket-cleanup/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const adminCheck = await verifyBootstrappedAdminRequest(req);
    if (!adminCheck.ok) {
      res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
      return;
    }
    const idToken = extractBearerIdToken(req);
    if (!idToken || !firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      res.status(503).json({
        ok: false,
        error: 'Firestore configuration or admin bearer token is unavailable.',
      });
      return;
    }
    try {
      const report = await buildTicketCleanupStatusReport({
        projectId: firebaseClientConfig.projectId,
        databaseId: firebaseClientConfig.databaseId,
        apiKey: firebaseClientConfig.apiKey,
        accessToken: idToken,
      });
      const cronSecret = String(process.env.TICKET_CLEANUP_CRON_SECRET || '').trim();
      res.status(200).json({
        ok: true,
        ...report,
        schedulerSecretConfigured: cronSecret.length >= 16,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load ticket cleanup status.',
      });
    }
  });

  let scheduledTicketCleanupRunning = false;
  app.post('/api/admin/ticket-cleanup/run', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const configuredCronSecret = String(process.env.TICKET_CLEANUP_CRON_SECRET || '').trim();
    const providedCronSecret = String(req.headers['x-cleanup-cron-secret'] || '').trim();
    const isCronAuthorized =
      Boolean(configuredCronSecret) &&
      verifyCleanupCronSecret(providedCronSecret, configuredCronSecret);

    let accessToken = '';
    let triggeredBy: 'admin' | 'scheduler' = 'admin';

    if (isCronAuthorized) {
      triggeredBy = 'scheduler';
      const metadataToken = await tryFetchCloudRunMetadataAccessToken();
      if (!metadataToken) {
        res.status(503).json({
          ok: false,
          error:
            'Scheduler secret verified, but server-side Firestore IAM access is unavailable in this runtime. Deploy the scheduled Cloud Function or grant roles/datastore.user to your Cloud Run service account.',
        });
        return;
      }
      accessToken = metadataToken;
    } else {
      const adminCheck = await verifyBootstrappedAdminRequest(req);
      if (!adminCheck.ok) {
        res.status(adminCheck.status).json({ ok: false, error: adminCheck.error });
        return;
      }
      accessToken = extractBearerIdToken(req);
      if (!accessToken) {
        res.status(401).json({ ok: false, error: 'Missing admin Firebase bearer token.' });
        return;
      }
    }

    if (!firebaseClientConfig.projectId || !firebaseClientConfig.apiKey) {
      res.status(503).json({ ok: false, error: 'Firestore configuration is unavailable.' });
      return;
    }

    if (scheduledTicketCleanupRunning) {
      res.status(409).json({
        ok: false,
        error: 'A ticket cleanup run is already in progress. Please retry shortly.',
      });
      return;
    }

    scheduledTicketCleanupRunning = true;
    try {
      const summary = await runScheduledTicketCleanup({
        projectId: firebaseClientConfig.projectId,
        databaseId: firebaseClientConfig.databaseId,
        apiKey: firebaseClientConfig.apiKey,
        accessToken,
      });
      res.status(200).json({
        ok: true,
        triggeredBy,
        retentionDays: TICKET_CLEANUP_DAYS,
        ...summary,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Automatic ticket cleanup failed.';
      const status = /403|permission/i.test(message) ? 503 : 502;
      res.status(status).json({ ok: false, error: message });
    } finally {
      scheduledTicketCleanupRunning = false;
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Guarantee /api/* errors ALWAYS return JSON instead of Express's default HTML error page
  app.use(
    '/api',
    (
      err: unknown,
      _req: Request,
      res: Response,
      next: (err?: unknown) => void
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof (err as { status?: unknown })?.status === 'number' &&
        (err as { status: number }).status >= 400 &&
        (err as { status: number }).status < 600
          ? (err as { status: number }).status
          : 500;
      const message =
        status === 400
          ? 'Invalid payment request payload. Please try again.'
          : 'Temporary payment server error. Please try again shortly.';
      res.status(status).json({ error: message });
    }
  );

  // Purge any previously registered Service Worker on AI Studio preview hosts (ais-dev-/ais-pre-) or dev mode
  // so stale Workbox caches never trap shared links on an infinite loading screen.
  app.get('/sw.js', (req: Request, res: Response, next) => {
    const reqHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isPreviewHost =
      reqHost.startsWith('ais-dev-') ||
      reqHost.startsWith('ais-pre-') ||
      isAiStudioHostedService();
    if (!isProduction || isPreviewHost) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.send(
        `self.addEventListener('install', () => { self.skipWaiting(); });\n` +
          `self.addEventListener('activate', (event) => {\n` +
          `  event.waitUntil(\n` +
          `    caches.keys()\n` +
          `      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))\n` +
          `      .then(() => self.registration.unregister())\n` +
          `  );\n` +
          `});\n`
      );
      return;
    }
    next();
  });

  const distPath = path.resolve(__dirname, 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distPath, 'index.html'));
  const serveBuiltDist =
    hasBuiltDist && (isProduction || isSharedPreviewService() || !isRunningUnderTsx());

  if (!serveBuiltDist) {
    app.get('/favicon.ico', (_req: Request, res: Response) => {
      const icoPath = path.resolve(__dirname, 'public', 'favicon.ico');
      if (fs.existsSync(icoPath)) {
        res.setHeader('Content-Type', 'image/x-icon');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.sendFile(icoPath);
        return;
      }
      res.status(404).end();
    });

    app.get('/manifest.webmanifest', (req: Request, res: Response) => {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'qismatdraw.ai.studio')
        .split(',')[0]
        .trim();
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json({
        id: '/',
        name: 'QismatDraw — Verified PKR Lucky Draws',
        short_name: 'QismatDraw',
        description:
          'Transparent online prize ticket selling and cryptographically auditable live lucky draw platform.',
        theme_color: '#0B227A',
        background_color: '#04145E',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        prefer_related_applications: false,
        related_applications: [
          {
            platform: 'webapp',
            url: `${proto}://${host}/manifest.webmanifest`,
          },
          {
            platform: 'play',
            id: 'app.qismatdraw.mobile',
            url: 'https://play.google.com/store/apps/details?id=app.qismatdraw.mobile',
          },
        ],
        icons: [
          { src: '/favicon-48x48.png', sizes: '48x48', type: 'image/png', purpose: 'any' },
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
    });

    const disableHmrAndWatch =
      process.env.DISABLE_HMR === 'true' || isAiStudioHostedService();

    type ViteServerInstance = Awaited<ReturnType<(typeof import('vite'))['createServer']>>;
    let viteInstance: ViteServerInstance | null = null;
    const viteReadyPromise: Promise<ViteServerInstance> = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          ...(disableHmrAndWatch
            ? { ws: false, hmr: false, watch: null }
            : { hmr: true }),
        },
        appType: 'spa',
      })
    ).then((serverInstance) => {
      viteInstance = serverInstance;
      return serverInstance;
    });
    viteReadyPromise.catch((err) => {
      console.error('Vite dev middleware initialization failed:', err);
    });

    const getVite = async (): Promise<ViteServerInstance> => {
      return viteInstance ?? (await viteReadyPromise);
    };

    // Serve both root app links (/) and any SPA route / campaign / winner share link
    // with absolute OpenGraph, Twitter Card, canonical, and bootstrap tags in dev/preview mode.
    app.get('*', async (req: Request, res: Response, next) => {
      const p = req.path;
      if (req.method === 'HEAD' && (p === '/' || p === '/index.html')) {
        res.status(200).end();
        return;
      }
      if (
        p.startsWith('/api/') ||
        p.startsWith('/@') ||
        p.startsWith('/src/') ||
        p.startsWith('/node_modules/') ||
        p.startsWith('/assets/') ||
        p.startsWith('/uploads/') ||
        p.startsWith('/__') ||
        (/\.[a-z0-9]{1,8}$/i.test(p) && !p.toLowerCase().endsWith('.html'))
      ) {
        next();
        return;
      }
      const accept = String(req.headers.accept || '').toLowerCase();
      const ua = String(req.headers['user-agent'] || '');
      const isCrawler = isSocialCrawlerUserAgent(ua);
      // Allow browsers (text/html / xhtml) and all Android/social link-preview crawlers regardless of Accept header
      if (
        !isCrawler &&
        accept &&
        !accept.includes('text/html') &&
        !accept.includes('application/xhtml+xml') &&
        !accept.includes('*/*')
      ) {
        next();
        return;
      }
      try {
        const vite = await getVite();
        if (!publicShareConfig.publicAppUrl) {
          if (isCrawler) {
            await hydrateShareConfigFromFirestore(false);
          } else {
            void hydrateShareConfigFromFirestore(false).catch(() => null);
          }
        }
        const indexPath = path.resolve(__dirname, 'index.html');
        const rawTemplate = fs.readFileSync(indexPath, 'utf8');
        const origin = resolvePublicOriginFromRequest(req);
        const sharedPrizeId = extractSharedPrizeIdFromRequest(req);
        const sharedDrawId = sharedPrizeId ? '' : extractSharedDrawIdFromRequest(req);
        const sharedPrize = sharedPrizeId
          ? await fetchPublicPrizeByIdOrCode(sharedPrizeId, 2500)
          : null;
        const sharedDraw =
          !sharedPrize && sharedDrawId ? await fetchPublicDrawById(sharedDrawId, 2500) : null;
        // Always run vite.transformIndexHtml in dev mode so real Android WebViews (WhatsApp/Facebook/Chrome)
        // always receive the React Refresh preamble and never render a blank white page.
        const baseHtml = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const withManifestHtml = /rel=["']manifest["']/i.test(baseHtml)
          ? baseHtml
          : baseHtml.replace(
              '</head>',
              '    <link rel="manifest" href="/manifest.webmanifest" />\n  </head>'
            );
        const finalHtml = injectSharedPrizeIntoHtml(
          withManifestHtml,
          origin,
          req.originalUrl,
          sharedPrize,
          sharedDraw
        );
        res.setHeader(
          'Cache-Control',
          isCrawler ? 'public, max-age=60' : 'no-cache, no-store, must-revalidate'
        );
        res.type('html').send(finalHtml);
      } catch (err) {
        console.warn('HTML transform fallback:', err instanceof Error ? err.message : err);
        next();
      }
    });
    if (disableHmrAndWatch) {
      app.get('/@vite/client', async (_req: Request, res: Response, next) => {
        try {
          const vite = await getVite();
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patched = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);/g,
            '/* HMR WebSocket disabled */'
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.send(patched);
        } catch {
          next();
        }
      });
    }
    app.use((req: Request, res: Response, next) => {
      if (viteInstance) {
        viteInstance.middlewares(req, res, next);
        return;
      }
      viteReadyPromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch((err) => next(err));
    });
  } else {
    app.use(
      express.static(distPath, {
        index: false,
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'sw.js' ||
            base === 'manifest.webmanifest' ||
            base === 'index.html' ||
            base.startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', async (req: Request, res: Response) => {
      if (req.method === 'HEAD' && (req.path === '/' || req.path === '/index.html')) {
        res.status(200).end();
        return;
      }
      if (
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/src/assets/') ||
        req.path.startsWith('/uploads/') ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/__') ||
        (/\.(?:js|mjs|cjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|json|webmanifest|mp3|wav|mp4|webm)$/i.test(
          req.path
        ))
      ) {
        res.status(404).send('Not found.');
        return;
      }
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        try {
          const ua = String(req.headers['user-agent'] || '');
          const isCrawler = isSocialCrawlerUserAgent(ua);
          if (!publicShareConfig.publicAppUrl) {
            if (isCrawler) {
              await hydrateShareConfigFromFirestore(false);
            } else {
              void hydrateShareConfigFromFirestore(false).catch(() => null);
            }
          }
          const origin = resolvePublicOriginFromRequest(req);
          const rawHtml = fs.readFileSync(indexHtml, 'utf8');
          const sharedPrizeId = extractSharedPrizeIdFromRequest(req);
          const sharedDrawId = sharedPrizeId ? '' : extractSharedDrawIdFromRequest(req);
          const sharedPrize = sharedPrizeId
            ? await fetchPublicPrizeByIdOrCode(sharedPrizeId, 2500)
            : null;
          const sharedDraw =
            !sharedPrize && sharedDrawId ? await fetchPublicDrawById(sharedDrawId, 2500) : null;
          const html = injectSharedPrizeIntoHtml(
            rawHtml,
            origin,
            req.originalUrl,
            sharedPrize,
            sharedDraw
          );
          res.setHeader(
            'Cache-Control',
            isCrawler ? 'public, max-age=60' : 'no-cache, no-store, must-revalidate'
          );
          res.type('html').send(html);
        } catch {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.sendFile(indexHtml);
        }
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const startListening = (targetPort: number, allowPort3000Fallback: boolean) => {
    const server = app.listen(targetPort, '0.0.0.0', () => {
      console.log(`QismatDraw server listening on http://0.0.0.0:${targetPort}`);
      // Defer background pre-warming slightly so cold-boot HTTP readiness checks get full CPU priority
      const warmTimer = setTimeout(() => {
        void fetchFirebasePublicCerts(false).catch(() => null);
        void hydrateShareConfigFromFirestore(false).catch(() => null);
        const bootSafepayCfg = getSafepaySandboxEnv();
        if (bootSafepayCfg.envValid && bootSafepayCfg.publicApiKeyConfigured && bootSafepayCfg.secretKeyConfigured) {
          void probeSafepayMerchantCapabilities(bootSafepayCfg, false).catch(() => null);
        }
      }, 1500);
      warmTimer.unref();
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && allowPort3000Fallback && targetPort !== 3000) {
        console.warn(`Port ${targetPort} is already in use; falling back to port 3000.`);
        startListening(3000, false);
        return;
      }
      console.error(`Server failed to bind port ${targetPort}:`, err);
      process.exit(1);
    });
  };

  startListening(PORT, true);
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});

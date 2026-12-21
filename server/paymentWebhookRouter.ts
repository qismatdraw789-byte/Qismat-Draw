import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export type PaymentWebhookGateway = 'cashmaal' | 'safepay' | 'volzix';
export type PaymentWebhookEnvironment = 'sandbox' | 'production';
export type PaymentWebhookEventStatus =
  | 'paid'
  | 'pending'
  | 'processing'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'registered'
  | 'rejected'
  | 'duplicate'
  | 'error';

export type PaymentWebhookDirection =
  | 'outbound_registration'
  | 'inbound_webhook'
  | 'api_verification';

export interface PaymentWebhookLogEntry {
  id: string;
  direction: PaymentWebhookDirection;
  gateway: PaymentWebhookGateway;
  environment: PaymentWebhookEnvironment;
  txRef: string;
  tracker: string;
  ticketId: string;
  eventId: string;
  eventType: string;
  gatewayReference: string;
  status: PaymentWebhookEventStatus;
  verified: boolean;
  verificationMethod: string;
  ticketIssued: boolean;
  amountPkr: number;
  currency: string;
  httpStatus: number;
  attempts: number;
  error: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssuedTicketLedgerRecord {
  txRef: string;
  ticketId: string;
  gateway: PaymentWebhookGateway;
  environment: PaymentWebhookEnvironment;
  eventId: string;
  gatewayReference: string;
  amountPkr: number;
  currency: string;
  issuedAt: string;
}

interface PaymentWebhookLedgerState {
  processedEventIds: Record<string, { txRef: string; status: string; recordedAt: string }>;
  gatewayReferences: Record<string, { txRef: string; gateway: PaymentWebhookGateway; recordedAt: string }>;
  issuedTicketsByTxRef: Record<string, IssuedTicketLedgerRecord>;
  issuedTicketsByTicketId: Record<string, IssuedTicketLedgerRecord>;
  logs: PaymentWebhookLogEntry[];
}

export interface GkdRouterConfig {
  baseUrl: string;
  baseUrlValid: boolean;
  baseUrlHost: string;
  baseUrlError: string;
  baseUrlIsPreviewProxy: boolean;
  apiKey: string;
  apiKeyConfigured: boolean;
  webhookSecret: string;
  webhookSecretConfigured: boolean;
  qismatWebhookSecret: string;
  qismatWebhookSecretConfigured: boolean;
  qismatApiSecret: string;
  qismatApiSecretConfigured: boolean;
  registrationConfigured: boolean;
  inboundConfigured: boolean;
  sandboxCashmaalIpnUrl: string;
}

export interface GkdRouterOrderLike {
  gateway?: string;
  orderId: string;
  tracker: string;
  environment: PaymentWebhookEnvironment;
  currency: string;
  amountPkr: number;
  amountPaisa: number;
  status: string;
  safepayState: string;
  failureReason?: string;
  lastCheckedAt?: string;
  purpose?: string;
  ticketId?: string;
  ticketNumbers?: string[];
  ticketIssued?: boolean;
  ticketIssuedAt?: string;
  verifiedByWebhook: boolean;
  verifiedByReporter: boolean;
  webhookEventId: string;
  gatewayTransactionId?: string;
  webhookSignatureValid: boolean;
  updatedAt: string;
  verifiedAt: string;
}

export const GKD_DEFAULT_SANDBOX_CASHMAAL_IPN_URL =
  'https://ghar-ka-dastarkhwan.ai.studio/api/payments/cashmaal/ipn';

const MAX_WEBHOOK_LOGS = 400;
const MAX_TIMESTAMP_SKEW_SECONDS = 300;
const REGISTRATION_PATH = '/api/integrations/qismat-draw/payments/register';

function redactSecretsFromText(text: string): string {
  const cleaned = String(text || '').trim();
  if (!cleaned) return '';
  return cleaned
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(
      /(api[_-]?key|secret|signature|token|password)\s*[:=]\s*["']?[^\s"',;]{6,}["']?/gi,
      '$1=[REDACTED]'
    )
    .slice(0, 320);
}

function isBlockedPrivateIp(host: string): boolean {
  const cleaned = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!net.isIP(cleaned)) return false;
  if (cleaned === '127.0.0.1' || cleaned === '::1') return false;
  if (cleaned === '0.0.0.0' || cleaned === '::') return true;
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  return (
    cleaned.startsWith('fc') ||
    cleaned.startsWith('fd') ||
    cleaned.startsWith('fe80') ||
    cleaned.startsWith('::ffff:169.254.') ||
    cleaned.startsWith('::ffff:10.') ||
    cleaned.startsWith('::ffff:192.168.')
  );
}

function isAiStudioPreviewHost(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase();
  return h.startsWith('ais-pre-') || h.startsWith('ais-dev-');
}

function isRealSecretEnvValue(val: string | undefined): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || trimmed.startsWith('MY_')) return '';
  return trimmed;
}

export function validateGkdBaseUrl(rawUrl: string): {
  valid: boolean;
  normalized: string;
  host: string;
  error: string;
  isPreviewProxy: boolean;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      host: '',
      error: 'GHAR_KA_DASTARKHWAN_BASE_URL is not configured.',
      isPreviewProxy: false,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalized: '',
      host: '',
      error: 'GHAR_KA_DASTARKHWAN_BASE_URL must be a valid URL.',
      isPreviewProxy: false,
    };
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  if (parsed.protocol !== 'https:' && !(isLocalHost && parsed.protocol === 'http:')) {
    return {
      valid: false,
      normalized: '',
      host: hostname,
      error: 'GHAR_KA_DASTARKHWAN_BASE_URL must use HTTPS (HTTP allowed only for localhost testing).',
      isPreviewProxy: false,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalized: '',
      host: hostname,
      error: 'GHAR_KA_DASTARKHWAN_BASE_URL must not contain embedded credentials.',
      isPreviewProxy: false,
    };
  }
  if (
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    isBlockedPrivateIp(hostname)
  ) {
    return {
      valid: false,
      normalized: '',
      host: hostname,
      error: 'GHAR_KA_DASTARKHWAN_BASE_URL cannot target private or metadata networks.',
      isPreviewProxy: false,
    };
  }
  const strippedPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/api\/integrations\/qismat-draw\/payments\/register$/i, '')
    .replace(/\/api\/payments\/cashmaal\/ipn$/i, '');
  const normalized = `${parsed.origin}${strippedPath}`.replace(/\/+$/, '');
  return {
    valid: true,
    normalized,
    host: parsed.host,
    error: '',
    isPreviewProxy: isAiStudioPreviewHost(hostname),
  };
}

export function resolveGkdRouterConfig(env: NodeJS.ProcessEnv = process.env): GkdRouterConfig {
  const rawBaseUrl = isRealSecretEnvValue(env.GHAR_KA_DASTARKHWAN_BASE_URL);
  const urlCheck = validateGkdBaseUrl(rawBaseUrl);
  const apiKey = isRealSecretEnvValue(env.GHAR_KA_DASTARKHWAN_API_KEY);
  const webhookSecret = isRealSecretEnvValue(env.GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET);
  const qismatWebhookSecret = isRealSecretEnvValue(env.QISMAT_DRAW_WEBHOOK_SECRET);
  const qismatApiSecret = isRealSecretEnvValue(env.QISMAT_DRAW_API_SECRET);

  const hasAnyInboundApiKey = Boolean(apiKey || qismatApiSecret);
  const hasAnyInboundSecret = Boolean(webhookSecret || qismatWebhookSecret);

  return {
    baseUrl: urlCheck.valid ? urlCheck.normalized : '',
    baseUrlValid: urlCheck.valid,
    baseUrlHost: urlCheck.host,
    baseUrlError: urlCheck.error,
    baseUrlIsPreviewProxy: urlCheck.isPreviewProxy,
    apiKey,
    apiKeyConfigured: Boolean(apiKey),
    webhookSecret,
    webhookSecretConfigured: Boolean(webhookSecret),
    qismatWebhookSecret,
    qismatWebhookSecretConfigured: Boolean(qismatWebhookSecret),
    qismatApiSecret,
    qismatApiSecretConfigured: Boolean(qismatApiSecret),
    registrationConfigured: Boolean(urlCheck.valid && apiKey && webhookSecret),
    inboundConfigured: Boolean(hasAnyInboundApiKey && hasAnyInboundSecret),
    sandboxCashmaalIpnUrl: urlCheck.valid
      ? `${urlCheck.normalized}/api/payments/cashmaal/ipn`
      : GKD_DEFAULT_SANDBOX_CASHMAAL_IPN_URL,
  };
}

export function signGkdRawHex(params: {
  rawBody: string;
  timestampSec: number | string;
  secret: string;
}): string {
  const signingInput = `${String(params.timestampSec).trim()}.${params.rawBody}`;
  return crypto
    .createHmac('sha256', params.secret)
    .update(signingInput, 'utf8')
    .digest('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || '').trim() : String(v || '').trim();
    }
  }
  return '';
}

export function verifyGkdInboundRequest(params: {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
  config: GkdRouterConfig;
  nowMs?: number;
  maxAgeSeconds?: number;
}): {
  ok: boolean;
  httpStatus: number;
  code: string;
  error: string;
  eventId: string;
  timestampSec: number;
} {
  if (!params.config.inboundConfigured) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'GKD_ROUTER_UNCONFIGURED',
      error:
        'Shared CashMaal webhook secrets are not configured on the server.',
      eventId: '',
      timestampSec: 0,
    };
  }

  const gkdApiKey = headerValue(params.headers, 'x-gkd-api-key');
  const authHeader = headerValue(params.headers, 'authorization');
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const presentedKey = gkdApiKey || bearerToken;
  const eventId = headerValue(params.headers, 'x-gkd-event-id');

  const allowedKeys = [
    params.config.apiKey,
    params.config.qismatApiSecret,
  ].filter(Boolean);
  const keyValid =
    presentedKey.length > 0 &&
    allowedKeys.some((expected) => timingSafeStringEqual(presentedKey, expected));

  if (!keyValid) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_API_KEY',
      error: 'Missing or invalid X-GKD-Api-Key / Bearer token.',
      eventId,
      timestampSec: 0,
    };
  }

  const tsRaw = headerValue(params.headers, 'x-gkd-timestamp');
  if (!tsRaw || !/^\d{9,13}$/.test(tsRaw)) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_TIMESTAMP',
      error: 'Missing or invalid X-GKD-Timestamp header.',
      eventId,
      timestampSec: 0,
    };
  }

  const parsedTs = Number(tsRaw);
  const tsSec = parsedTs > 1e12 ? Math.floor(parsedTs / 1000) : Math.floor(parsedTs);
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const maxSkew = params.maxAgeSeconds ?? MAX_TIMESTAMP_SKEW_SECONDS;
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > maxSkew) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'TIMESTAMP_EXPIRED',
      error: `Webhook timestamp is outside the ${maxSkew}-second replay window.`,
      eventId,
      timestampSec: tsSec,
    };
  }

  const rawSig = headerValue(params.headers, 'x-gkd-signature');
  const cleanedSig = rawSig.replace(/^sha256=/i, '').trim().toLowerCase();
  if (!cleanedSig || !/^[a-f0-9]{64}$/.test(cleanedSig)) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_SIGNATURE',
      error: 'Missing or malformed X-GKD-Signature header.',
      eventId,
      timestampSec: tsSec,
    };
  }

  const allowedSecrets = [
    params.config.webhookSecret,
    params.config.qismatWebhookSecret,
  ].filter(Boolean);
  const sigValid = allowedSecrets.some((secret) => {
    const expected = signGkdRawHex({
      rawBody: params.rawBody,
      timestampSec: tsRaw,
      secret,
    }).toLowerCase();
    return timingSafeStringEqual(cleanedSig, expected);
  });

  if (!sigValid) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'INVALID_SIGNATURE',
      error: 'Webhook HMAC-SHA256 signature verification failed.',
      eventId,
      timestampSec: tsSec,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    code: 'VERIFIED',
    error: '',
    eventId,
    timestampSec: tsSec,
  };
}

export class PaymentWebhookLedger {
  private readonly filePath: string;
  private state: PaymentWebhookLedgerState;

  constructor(storageDir: string, fileName = 'payment-webhook-ledger.json') {
    this.filePath = path.join(storageDir, fileName);
    this.state = this.load();
  }

  private emptyState(): PaymentWebhookLedgerState {
    return {
      processedEventIds: {},
      gatewayReferences: {},
      issuedTicketsByTxRef: {},
      issuedTicketsByTicketId: {},
      logs: [],
    };
  }

  private load(): PaymentWebhookLedgerState {
    try {
      if (!fs.existsSync(this.filePath)) return this.emptyState();
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PaymentWebhookLedgerState>;
      return {
        processedEventIds:
          parsed.processedEventIds && typeof parsed.processedEventIds === 'object'
            ? parsed.processedEventIds
            : {},
        gatewayReferences:
          parsed.gatewayReferences && typeof parsed.gatewayReferences === 'object'
            ? parsed.gatewayReferences
            : {},
        issuedTicketsByTxRef:
          parsed.issuedTicketsByTxRef && typeof parsed.issuedTicketsByTxRef === 'object'
            ? parsed.issuedTicketsByTxRef
            : {},
        issuedTicketsByTicketId:
          parsed.issuedTicketsByTicketId && typeof parsed.issuedTicketsByTicketId === 'object'
            ? parsed.issuedTicketsByTicketId
            : {},
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, MAX_WEBHOOK_LOGS) : [],
      };
    } catch {
      return this.emptyState();
    }
  }

  private persistAtomic(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  hasProcessedEvent(eventId: string): { txRef: string; status: string; recordedAt: string } | null {
    const key = String(eventId || '').trim();
    if (!key) return null;
    return this.state.processedEventIds[key] || null;
  }

  getGatewayReferenceOwner(
    gateway: PaymentWebhookGateway,
    gatewayReference: string
  ): { txRef: string; gateway: PaymentWebhookGateway; recordedAt: string } | null {
    const cleanRef = String(gatewayReference || '').trim();
    if (!cleanRef) return null;
    return this.state.gatewayReferences[`${gateway}:${cleanRef}`] || null;
  }

  getIssuedTicket(txRef: string, ticketId?: string): IssuedTicketLedgerRecord | null {
    const cleanTx = String(txRef || '').trim();
    if (cleanTx && this.state.issuedTicketsByTxRef[cleanTx]) {
      return this.state.issuedTicketsByTxRef[cleanTx];
    }
    const cleanTicket = String(ticketId || '').trim();
    if (cleanTicket && this.state.issuedTicketsByTicketId[cleanTicket]) {
      return this.state.issuedTicketsByTicketId[cleanTicket];
    }
    return null;
  }

  markEventProcessed(eventId: string, txRef: string, status: string): void {
    const key = String(eventId || '').trim();
    if (!key) return;
    this.state.processedEventIds[key] = {
      txRef: String(txRef || '').trim(),
      status: String(status || '').trim(),
      recordedAt: new Date().toISOString(),
    };
    this.persistAtomic();
  }

  claimTicketIssuanceAtomic(params: {
    txRef: string;
    ticketId: string;
    gateway: PaymentWebhookGateway;
    environment: PaymentWebhookEnvironment;
    eventId: string;
    gatewayReference: string;
    amountPkr: number;
    currency: string;
  }): {
    issued: boolean;
    alreadyIssued: boolean;
    conflict: boolean;
    conflictReason: string;
    record: IssuedTicketLedgerRecord | null;
  } {
    const cleanTx = String(params.txRef || '').trim();
    const cleanTicket = String(params.ticketId || cleanTx).trim();
    const cleanEvent = String(params.eventId || '').trim();
    const cleanRef = String(params.gatewayReference || '').trim();
    const refKey = cleanRef ? `${params.gateway}:${cleanRef}` : '';

    const prevEvent = cleanEvent ? this.state.processedEventIds[cleanEvent] : undefined;
    const prevRef = refKey ? this.state.gatewayReferences[refKey] : undefined;
    const prevTxTicket = this.state.issuedTicketsByTxRef[cleanTx];
    const prevIdTicket = this.state.issuedTicketsByTicketId[cleanTicket];

    if (prevRef && prevRef.txRef !== cleanTx) {
      return {
        issued: false,
        alreadyIssued: false,
        conflict: true,
        conflictReason: 'Gateway reference is already linked to a different transaction.',
        record: null,
      };
    }
    if (prevIdTicket && prevIdTicket.txRef !== cleanTx) {
      return {
        issued: false,
        alreadyIssued: false,
        conflict: true,
        conflictReason: 'Ticket ID is already issued for a different transaction.',
        record: prevIdTicket,
      };
    }
    if (prevTxTicket) {
      if (cleanEvent && !prevEvent) {
        this.state.processedEventIds[cleanEvent] = {
          txRef: cleanTx,
          status: 'paid_duplicate',
          recordedAt: new Date().toISOString(),
        };
        this.persistAtomic();
      }
      return {
        issued: false,
        alreadyIssued: true,
        conflict: false,
        conflictReason: '',
        record: prevTxTicket,
      };
    }

    const nowIso = new Date().toISOString();
    const record: IssuedTicketLedgerRecord = {
      txRef: cleanTx,
      ticketId: cleanTicket,
      gateway: params.gateway,
      environment: params.environment,
      eventId: cleanEvent,
      gatewayReference: cleanRef,
      amountPkr: params.amountPkr,
      currency: params.currency.toUpperCase(),
      issuedAt: nowIso,
    };

    const snapshot = {
      prevEvent: cleanEvent ? this.state.processedEventIds[cleanEvent] : undefined,
      prevRef: refKey ? this.state.gatewayReferences[refKey] : undefined,
    };

    this.state.issuedTicketsByTxRef[cleanTx] = record;
    this.state.issuedTicketsByTicketId[cleanTicket] = record;
    if (refKey) {
      this.state.gatewayReferences[refKey] = {
        txRef: cleanTx,
        gateway: params.gateway,
        recordedAt: nowIso,
      };
    }
    if (cleanEvent) {
      this.state.processedEventIds[cleanEvent] = {
        txRef: cleanTx,
        status: 'paid',
        recordedAt: nowIso,
      };
    }

    try {
      this.persistAtomic();
    } catch (error) {
      // Roll back in-memory mutations so retries remain consistent
      delete this.state.issuedTicketsByTxRef[cleanTx];
      delete this.state.issuedTicketsByTicketId[cleanTicket];
      if (refKey) {
        if (snapshot.prevRef) this.state.gatewayReferences[refKey] = snapshot.prevRef;
        else delete this.state.gatewayReferences[refKey];
      }
      if (cleanEvent) {
        if (snapshot.prevEvent) this.state.processedEventIds[cleanEvent] = snapshot.prevEvent;
        else delete this.state.processedEventIds[cleanEvent];
      }
      throw error;
    }

    return {
      issued: true,
      alreadyIssued: false,
      conflict: false,
      conflictReason: '',
      record,
    };
  }

  recordLog(
    entry: Omit<PaymentWebhookLogEntry, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
    }
  ): PaymentWebhookLogEntry {
    const nowIso = new Date().toISOString();
    const record: PaymentWebhookLogEntry = {
      ...entry,
      id: entry.id || `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      error: redactSecretsFromText(entry.error),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.state.logs.unshift(record);
    if (this.state.logs.length > MAX_WEBHOOK_LOGS) {
      this.state.logs.length = MAX_WEBHOOK_LOGS;
    }
    try {
      this.persistAtomic();
    } catch {
      // Logging should never break an already-completed verification response
    }
    return record;
  }

  getAdminSummary(env: NodeJS.ProcessEnv = process.env, limit = 100) {
    const cfg = resolveGkdRouterConfig(env);
    const logs = this.state.logs.slice(0, Math.max(1, Math.min(200, limit)));
    const counts = {
      total: this.state.logs.length,
      paid: 0,
      pending: 0,
      failed: 0,
      cancelled: 0,
      rejected: 0,
      duplicates: 0,
      ticketsIssued: Object.keys(this.state.issuedTicketsByTxRef).length,
      registrations: 0,
    };
    for (const item of this.state.logs) {
      if (item.direction === 'outbound_registration') counts.registrations += 1;
      if (item.status === 'paid') counts.paid += 1;
      else if (item.status === 'pending' || item.status === 'processing') counts.pending += 1;
      else if (item.status === 'failed' || item.status === 'expired' || item.status === 'error')
        counts.failed += 1;
      else if (item.status === 'cancelled') counts.cancelled += 1;
      else if (item.status === 'rejected') counts.rejected += 1;
      else if (item.status === 'duplicate') counts.duplicates += 1;
    }

    return {
      config: {
        baseUrlConfigured: cfg.baseUrlValid,
        baseUrlHost: cfg.baseUrlHost,
        baseUrlError: cfg.baseUrlError,
        baseUrlIsPreviewProxy: cfg.baseUrlIsPreviewProxy,
        gkdApiKeyConfigured: cfg.apiKeyConfigured,
        gkdWebhookSecretConfigured: cfg.webhookSecretConfigured,
        qismatWebhookSecretConfigured: cfg.qismatWebhookSecretConfigured,
        qismatApiSecretConfigured: cfg.qismatApiSecretConfigured,
        registrationConfigured: cfg.registrationConfigured,
        inboundConfigured: cfg.inboundConfigured,
        sandboxCashmaalIpnUrl: cfg.sandboxCashmaalIpnUrl,
      },
      counts,
      logs,
    };
  }
}

export async function registerCashmaalIntentWithGkd(params: {
  config: GkdRouterConfig;
  environment: PaymentWebhookEnvironment;
  txRef: string;
  tracker: string;
  ticketId: string;
  externalOrderId: string;
  amountPkr: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  metadata?: Record<string, unknown>;
  ledger?: PaymentWebhookLedger;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  error: string;
  code?: string;
  attempts?: number;
  responseId?: string;
}> {
  if (!params.txRef.startsWith('QD-CM-')) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'INVALID_TX_REF',
      error: 'CashMaal tx_ref must start with QD-CM-.',
    };
  }
  if (!params.config.registrationConfigured) {
    const missing: string[] = [];
    if (!params.config.baseUrlValid) missing.push('GHAR_KA_DASTARKHWAN_BASE_URL');
    if (!params.config.apiKeyConfigured) missing.push('GHAR_KA_DASTARKHWAN_API_KEY');
    if (!params.config.webhookSecretConfigured) missing.push('GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET');
    const error =
      params.config.baseUrlError ||
      `Shared CashMaal router credentials missing: ${missing.join(', ')}.`;
    params.ledger?.recordLog({
      direction: 'outbound_registration',
      gateway: 'cashmaal',
      environment: params.environment,
      txRef: params.txRef,
      tracker: params.tracker,
      ticketId: params.ticketId,
      eventId: '',
      eventType: 'payment.register',
      gatewayReference: '',
      status: 'error',
      verified: false,
      verificationMethod: 'gkd_register_api',
      ticketIssued: false,
      amountPkr: params.amountPkr,
      currency: 'PKR',
      httpStatus: 503,
      attempts: 1,
      error,
    });
    return { ok: false, httpStatus: 503, code: 'GKD_ROUTER_UNCONFIGURED', error, attempts: 1 };
  }

  const endpointUrl = `${params.config.baseUrl}${REGISTRATION_PATH}`;
  const urlCheck = validateGkdBaseUrl(params.config.baseUrl);
  if (!urlCheck.valid) {
    return { ok: false, httpStatus: 503, code: 'GKD_ROUTER_UNCONFIGURED', error: urlCheck.error };
  }

  const bodyObj = {
    origin_app: 'qismat_draw',
    gateway: 'cashmaal',
    environment: params.environment,
    tx_ref: params.txRef,
    tracker: params.tracker,
    ticket_id: params.ticketId,
    external_order_id: params.externalOrderId,
    amount_pkr: Number(params.amountPkr.toFixed(2)),
    currency: 'PKR',
    customer_name: String(params.customerName || 'Participant').trim().slice(0, 120),
    customer_email: String(params.customerEmail || '').trim().slice(0, 160),
    customer_phone: String(params.customerPhone || '').trim().slice(0, 32),
    metadata: params.metadata || {},
  };
  const rawBody = JSON.stringify(bodyObj);
  const doFetch = params.fetchImpl ?? fetch;
  const maxAttempts = 2;
  let lastHttpStatus = 502;
  let lastCode = 'GKD_PAYMENT_REGISTRATION_FAILED';
  let lastError = 'Unable to reach Ghar Ka Dastarkhwan registration API.';
  let attemptsDone = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsDone = attempt;
    const timestampSec = Math.floor(Date.now() / 1000);
    const signature = signGkdRawHex({
      rawBody,
      timestampSec,
      secret: params.config.webhookSecret,
    });

    let shouldRetry = false;
    try {
      const resp = await doFetch(endpointUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-GKD-Api-Key': params.config.apiKey,
          'X-GKD-Timestamp': String(timestampSec),
          'X-GKD-Signature': signature,
        },
        body: rawBody,
        signal: AbortSignal.timeout(params.timeoutMs ?? 12000),
      });

      const location = String(resp.headers.get('location') || '').trim();
      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();

      if (resp.status >= 300 && resp.status < 400) {
        const isCookieGate =
          location.includes('__cookie_check.html') ||
          urlCheck.isPreviewProxy;
        lastHttpStatus = resp.status;
        lastCode = isCookieGate ? 'GKD_PREVIEW_COOKIE_GATE' : 'GKD_UNEXPECTED_REDIRECT';
        lastError = isCookieGate
          ? `Shared router (${urlCheck.host}) returned HTTP ${resp.status} redirecting to /__cookie_check.html (AI Studio preview cookie gate). Configure GHAR_KA_DASTARKHWAN_BASE_URL to the deployed public HTTPS backend URL (not an ais-pre-* or ais-dev-* preview URL).`
          : `Shared router (${urlCheck.host}) returned unexpected HTTP ${resp.status} redirect instead of JSON.`;
        break;
      }

      const text = await resp.text().catch(() => '');
      const trimmedText = text.trim();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        /^<!doctype\s+html/i.test(trimmedText) ||
        /^<html[\s>]/i.test(trimmedText);

      let parsedId = '';
      let parsedErr = '';
      let parsedJson: Record<string, unknown> | null = null;
      if (trimmedText && !looksLikeHtml) {
        try {
          parsedJson = JSON.parse(trimmedText) as Record<string, unknown>;
          parsedId = String(parsedJson.intent_id || parsedJson.id || '').trim();
          parsedErr = String(parsedJson.error || parsedJson.message || '').trim();
        } catch {
          parsedErr = trimmedText.slice(0, 200);
        }
      }

      const isOkStatus = resp.status === 200 || resp.status === 201;
      if (isOkStatus && looksLikeHtml) {
        lastHttpStatus = 502;
        lastCode = 'GKD_INVALID_RESPONSE';
        lastError = urlCheck.isPreviewProxy
          ? `Shared router (${urlCheck.host}) returned an HTML page instead of JSON (preview proxy or SPA fallback). Use the deployed public HTTPS backend URL.`
          : `Shared router (${urlCheck.host}) returned HTML instead of JSON for ${REGISTRATION_PATH}. Confirm the route exists on Ghar Ka Dastarkhwan.`;
        break;
      }

      if (isOkStatus && parsedJson && parsedJson.ok === false) {
        lastHttpStatus = 502;
        lastCode = 'GKD_PAYMENT_REGISTRATION_FAILED';
        lastError = redactSecretsFromText(
          parsedErr || 'Shared CashMaal router rejected registration payload.'
        );
        break;
      }

      if (isOkStatus) {
        params.ledger?.recordLog({
          direction: 'outbound_registration',
          gateway: 'cashmaal',
          environment: params.environment,
          txRef: params.txRef,
          tracker: params.tracker,
          ticketId: params.ticketId,
          eventId: parsedId,
          eventType: 'payment.register',
          gatewayReference: parsedId,
          status: 'registered',
          verified: true,
          verificationMethod: 'gkd_register_api',
          ticketIssued: false,
          amountPkr: bodyObj.amount_pkr,
          currency: 'PKR',
          httpStatus: resp.status,
          attempts: attempt,
          error: '',
        });

        return {
          ok: true,
          httpStatus: resp.status,
          error: '',
          attempts: attempt,
          responseId: parsedId || undefined,
        };
      }

      lastHttpStatus = resp.status;
      if (resp.status === 401 || resp.status === 403) {
        lastCode = 'GKD_AUTH_FAILED';
        lastError = redactSecretsFromText(
          parsedErr ||
            `Shared router authentication failed (HTTP ${resp.status}). Verify GHAR_KA_DASTARKHWAN_API_KEY and GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET match on both apps.`
        );
      } else if (resp.status === 404) {
        lastCode = 'GKD_ROUTE_NOT_FOUND';
        lastError = redactSecretsFromText(
          parsedErr ||
            `Endpoint ${REGISTRATION_PATH} was not found on ${urlCheck.host} (HTTP 404).`
        );
      } else {
        lastCode = 'GKD_PAYMENT_REGISTRATION_FAILED';
        lastError = redactSecretsFromText(
          parsedErr || `Shared CashMaal router returned HTTP ${resp.status}.`
        );
        if (resp.status === 502 || resp.status === 503 || resp.status === 504) {
          shouldRetry = attempt < maxAttempts;
        }
      }
    } catch (err) {
      const errObj = err as Error & { cause?: { code?: string; message?: string } };
      const causeMsg = String(errObj?.cause?.message || errObj?.cause?.code || '').trim();
      const baseMsg = err instanceof Error ? err.message : 'Unable to reach Ghar Ka Dastarkhwan registration API.';
      lastHttpStatus = 502;
      if (/redirect/i.test(`${baseMsg} ${causeMsg}`)) {
        lastCode = urlCheck.isPreviewProxy ? 'GKD_PREVIEW_COOKIE_GATE' : 'GKD_UNEXPECTED_REDIRECT';
        lastError = urlCheck.isPreviewProxy
          ? `Shared router (${urlCheck.host}) redirected the server-to-server request (AI Studio preview cookie gate). Use the deployed public HTTPS backend URL.`
          : `Shared router (${urlCheck.host}) returned an unexpected redirect.`;
        shouldRetry = false;
      } else {
        lastCode = 'GKD_PAYMENT_REGISTRATION_FAILED';
        lastError = redactSecretsFromText(
          causeMsg && !baseMsg.includes(causeMsg) ? `${baseMsg} (${causeMsg})` : baseMsg
        );
        shouldRetry = attempt < maxAttempts;
      }
    }

    if (shouldRetry) {
      await new Promise((r) => setTimeout(r, 250));
      continue;
    }
    break;
  }

  params.ledger?.recordLog({
    direction: 'outbound_registration',
    gateway: 'cashmaal',
    environment: params.environment,
    txRef: params.txRef,
    tracker: params.tracker,
    ticketId: params.ticketId,
    eventId: '',
    eventType: 'payment.register',
    gatewayReference: '',
    status: 'error',
    verified: false,
    verificationMethod: 'gkd_register_api',
    ticketIssued: false,
    amountPkr: bodyObj.amount_pkr,
    currency: 'PKR',
    httpStatus: lastHttpStatus,
    attempts: attemptsDone,
    error: lastError,
  });

  return {
    ok: false,
    httpStatus: lastHttpStatus,
    code: lastCode,
    attempts: attemptsDone,
    error: lastError,
  };
}

export function processGkdCashmaalWebhook(params: {
  payload: Record<string, unknown>;
  headerEventId: string;
  orders: GkdRouterOrderLike[];
  ledger: PaymentWebhookLedger;
  releaseHolds: (orderId: string, tracker: string, reason: 'released' | 'expired') => void;
  defaultFailureReason: (status: 'failed' | 'cancelled' | 'expired', purpose?: string) => string;
}): {
  httpStatus: number;
  changed: boolean;
  didIssueTicket: boolean;
  body: Record<string, unknown>;
} {
  const p = params.payload;
  const sourceApp = String(p.source_app || '').trim().toLowerCase();
  const originApp = String(p.origin_app || '').trim().toLowerCase();
  const gateway = String(p.gateway || '').trim().toLowerCase();
  const environment = String(p.environment || '').trim().toLowerCase() as PaymentWebhookEnvironment;
  const txRef = String(p.tx_ref || '').trim();
  const tracker = String(p.tracker || '').trim();
  const ticketId = String(p.ticket_id || txRef).trim();
  const eventId = String(params.headerEventId || p.event_id || '').trim();
  const eventType = String(p.event_type || 'payment.updated').trim();
  const paymentStatus = String(p.payment_status || '').trim().toLowerCase();
  const gatewayReference = String(p.gateway_reference || '').trim();
  const rawAmount = p.amount_pkr;
  const incomingAmount =
    typeof rawAmount === 'number' || typeof rawAmount === 'string' ? Number(rawAmount) : NaN;
  const currency = String(p.currency || '').trim().toUpperCase();
  const verifiedByServerIpn = p.verified_by_server_ipn === true;
  const issueTicketAllowed = p.issue_ticket_allowed === true;

  const reject = (
    httpStatus: number,
    code: string,
    error: string,
    status: PaymentWebhookEventStatus = 'rejected'
  ) => {
    params.ledger.recordLog({
      direction: 'inbound_webhook',
      gateway: 'cashmaal',
      environment: environment === 'production' ? 'production' : 'sandbox',
      txRef,
      tracker,
      ticketId,
      eventId,
      eventType,
      gatewayReference,
      status,
      verified: false,
      verificationMethod: 'gkd_hmac_v2',
      ticketIssued: false,
      amountPkr: Number.isFinite(incomingAmount) ? incomingAmount : 0,
      currency: currency || 'PKR',
      httpStatus,
      attempts: 1,
      error,
    });
    return {
      httpStatus,
      changed: false,
      didIssueTicket: false,
      body: { ok: false, received: false, code, error },
    };
  };

  if (sourceApp !== 'ghar_ka_dastarkhwan' || originApp !== 'qismat_draw' || gateway !== 'cashmaal') {
    return reject(
      400,
      'INVALID_ROUTING_METADATA',
      'Expected source_app=ghar_ka_dastarkhwan, origin_app=qismat_draw, and gateway=cashmaal.'
    );
  }
  if (environment !== 'sandbox' && environment !== 'production') {
    return reject(400, 'INVALID_ENVIRONMENT', 'environment must be "sandbox" or "production".');
  }
  if (!txRef || !txRef.startsWith('QD-CM-')) {
    return reject(400, 'INVALID_TX_REF', 'tx_ref must be a valid QD-CM- reference.');
  }
  if (!['paid', 'pending', 'failed', 'cancelled'].includes(paymentStatus)) {
    return reject(
      400,
      'INVALID_PAYMENT_STATUS',
      'payment_status must be one of paid, pending, failed, or cancelled.'
    );
  }
  if (!Number.isFinite(incomingAmount) || incomingAmount <= 0) {
    return reject(400, 'INVALID_AMOUNT', 'amount_pkr must be a positive finite number.');
  }
  if (currency !== 'PKR') {
    return reject(400, 'CURRENCY_MISMATCH', 'currency must be PKR.');
  }

  // Event ID deduplication: acknowledge replays with HTTP 200 without re-issuing tickets
  if (eventId) {
    const existingEvent = params.ledger.hasProcessedEvent(eventId);
    if (existingEvent) {
      params.ledger.recordLog({
        direction: 'inbound_webhook',
        gateway: 'cashmaal',
        environment,
        txRef,
        tracker,
        ticketId,
        eventId,
        eventType,
        gatewayReference,
        status: 'duplicate',
        verified: true,
        verificationMethod: 'gkd_hmac_v2',
        ticketIssued: false,
        amountPkr: incomingAmount,
        currency,
        httpStatus: 200,
        attempts: 1,
        error: 'Duplicate event_id ignored.',
      });
      return {
        httpStatus: 200,
        changed: false,
        didIssueTicket: false,
        body: {
          ok: true,
          received: true,
          duplicate: true,
          event_id: eventId,
          tx_ref: existingEvent.txRef,
          ticket_issued: false,
        },
      };
    }
  }

  const order = params.orders.find(
    (o) =>
      o.gateway === 'cashmaal' &&
      (o.orderId === txRef || (tracker && o.tracker === tracker))
  );
  if (!order) {
    return reject(404, 'ORDER_NOT_FOUND', `No CashMaal order found for tx_ref ${txRef}.`);
  }
  if (order.orderId !== txRef) {
    return reject(409, 'TX_REF_MISMATCH', 'tx_ref does not match the recorded order.');
  }
  if (tracker && order.tracker !== tracker) {
    return reject(409, 'TRACKER_MISMATCH', 'tracker does not match the recorded order.');
  }
  if (order.environment !== environment) {
    return reject(
      409,
      'ENVIRONMENT_MISMATCH',
      `Environment mismatch: order is ${order.environment}, webhook is ${environment}.`
    );
  }
  if (order.currency.toUpperCase() !== currency) {
    return reject(
      400,
      'CURRENCY_MISMATCH',
      `Currency mismatch: expected ${order.currency}, received ${currency}.`
    );
  }
  if (Math.abs(Number(incomingAmount.toFixed(2)) - Number(order.amountPkr.toFixed(2))) > 0.001) {
    return reject(
      400,
      'AMOUNT_MISMATCH',
      `Amount mismatch: expected PKR ${order.amountPkr.toFixed(2)}, received PKR ${incomingAmount.toFixed(2)}.`
    );
  }

  // Prevent cross-order reuse of the same gateway_reference / CM_TID
  if (gatewayReference) {
    const owner = params.ledger.getGatewayReferenceOwner('cashmaal', gatewayReference);
    if (owner && owner.txRef !== order.orderId) {
      return reject(
        409,
        'GATEWAY_REF_CONFLICT',
        'gateway_reference is already bound to a different CashMaal order.'
      );
    }
  }

  const nowIso = new Date().toISOString();
  order.lastCheckedAt = nowIso;
  order.updatedAt = nowIso;
  order.webhookSignatureValid = true;
  if (eventId) order.webhookEventId = eventId;
  if (gatewayReference && !order.gatewayTransactionId) {
    order.gatewayTransactionId = gatewayReference;
  }

  if (paymentStatus === 'pending') {
    if (order.status !== 'paid') {
      order.safepayState = 'CASHMAAL_PENDING';
    }
    if (eventId) params.ledger.markEventProcessed(eventId, order.orderId, 'pending');
    params.ledger.recordLog({
      direction: 'inbound_webhook',
      gateway: 'cashmaal',
      environment,
      txRef: order.orderId,
      tracker: order.tracker,
      ticketId,
      eventId,
      eventType,
      gatewayReference,
      status: 'pending',
      verified: verifiedByServerIpn,
      verificationMethod: 'gkd_hmac_v2',
      ticketIssued: false,
      amountPkr: order.amountPkr,
      currency: order.currency,
      httpStatus: 200,
      attempts: 1,
      error: '',
    });
    return {
      httpStatus: 200,
      changed: true,
      didIssueTicket: false,
      body: {
        ok: true,
        received: true,
        status: order.status,
        tx_ref: order.orderId,
        ticket_issued: false,
      },
    };
  }

  if (paymentStatus === 'failed' || paymentStatus === 'cancelled') {
    if (order.status !== 'paid') {
      order.status = paymentStatus;
      order.safepayState =
        paymentStatus === 'cancelled' ? 'CASHMAAL_CANCELLED' : 'CASHMAAL_FAILED';
      order.failureReason = params.defaultFailureReason(paymentStatus, order.purpose);
      params.releaseHolds(order.orderId, order.tracker, 'released');
    }
    if (eventId) params.ledger.markEventProcessed(eventId, order.orderId, paymentStatus);
    params.ledger.recordLog({
      direction: 'inbound_webhook',
      gateway: 'cashmaal',
      environment,
      txRef: order.orderId,
      tracker: order.tracker,
      ticketId,
      eventId,
      eventType,
      gatewayReference,
      status: paymentStatus,
      verified: verifiedByServerIpn,
      verificationMethod: 'gkd_hmac_v2',
      ticketIssued: false,
      amountPkr: order.amountPkr,
      currency: order.currency,
      httpStatus: 200,
      attempts: 1,
      error: '',
    });
    return {
      httpStatus: 200,
      changed: true,
      didIssueTicket: false,
      body: {
        ok: true,
        received: true,
        status: order.status,
        tx_ref: order.orderId,
        ticket_issued: false,
      },
    };
  }

  // payment_status === 'paid': strictly require BOTH server IPN verification AND issue_ticket_allowed
  if (!verifiedByServerIpn || !issueTicketAllowed) {
    return reject(
      400,
      'PAYMENT_NOT_AUTHORITATIVE',
      'Paid events require verified_by_server_ipn=true and issue_ticket_allowed=true before issuing tickets.'
    );
  }

  const claim = params.ledger.claimTicketIssuanceAtomic({
    txRef: order.orderId,
    ticketId: order.ticketId || ticketId,
    gateway: 'cashmaal',
    environment,
    eventId,
    gatewayReference,
    amountPkr: order.amountPkr,
    currency: order.currency,
  });

  if (claim.conflict) {
    return reject(409, 'DUPLICATE_REFERENCE_CONFLICT', claim.conflictReason);
  }

  order.status = 'paid';
  order.safepayState = 'CASHMAAL_VERIFIED_IPN';
  order.failureReason = '';
  order.verifiedByWebhook = true;
  order.verifiedByReporter = true;
  order.verifiedAt = order.verifiedAt || nowIso;
  order.ticketIssued = true;
  order.ticketIssuedAt = order.ticketIssuedAt || claim.record?.issuedAt || nowIso;
  order.ticketId = order.ticketId || claim.record?.ticketId || ticketId;

  params.ledger.recordLog({
    direction: 'inbound_webhook',
    gateway: 'cashmaal',
    environment,
    txRef: order.orderId,
    tracker: order.tracker,
    ticketId: order.ticketId,
    eventId,
    eventType,
    gatewayReference,
    status: claim.alreadyIssued ? 'duplicate' : 'paid',
    verified: true,
    verificationMethod: 'gkd_hmac_v2',
    ticketIssued: claim.issued,
    amountPkr: order.amountPkr,
    currency: order.currency,
    httpStatus: 200,
    attempts: 1,
    error: claim.alreadyIssued ? 'Ticket already issued for this order (idempotent replay).' : '',
  });

  return {
    httpStatus: 200,
    changed: true,
    didIssueTicket: claim.issued,
    body: {
      ok: true,
      received: true,
      duplicate: claim.alreadyIssued,
      status: 'paid',
      tx_ref: order.orderId,
      ticket_id: order.ticketId,
      ticket_issued: claim.issued,
      already_issued: claim.alreadyIssued,
    },
  };
}

export async function verifyVolzixOrderStatusFromApi(params: {
  baseUrl: string;
  apiKey: string;
  secretKey: string;
  environment: PaymentWebhookEnvironment;
  orderId: string;
  tracker: string;
  expectedAmountPkr: number;
  expectedCurrency?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  status: 'paid' | 'pending' | 'processing' | 'failed' | 'cancelled' | 'expired';
  rawState: string;
  amountMismatch: boolean;
  currencyMismatch: boolean;
  error: string;
}> {
  if (!params.apiKey || !params.secretKey) {
    return {
      ok: false,
      status: 'pending',
      rawState: '',
      amountMismatch: false,
      currencyMismatch: false,
      error: 'Volzix API credentials are not configured for direct status verification.',
    };
  }
  const cleanBase = (params.baseUrl || 'https://api.volzix.com').replace(/\/+$/, '');
  const endpoint = `${cleanBase}/v1/payments/orders/${encodeURIComponent(params.orderId)}`;
  const doFetch = params.fetchImpl ?? fetch;
  try {
    const resp = await doFetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        'X-Volzix-Api-Key': params.apiKey,
        'X-Volzix-Environment': params.environment,
      },
      signal: AbortSignal.timeout(params.timeoutMs ?? 10000),
    });
    if (!resp.ok) {
      return {
        ok: false,
        status: 'pending',
        rawState: '',
        amountMismatch: false,
        currencyMismatch: false,
        error: `Volzix status API returned HTTP ${resp.status}.`,
      };
    }
    const json = (await resp.json().catch(() => ({}))) as {
      status?: string;
      environment?: string;
      amount?: number | string;
      currency?: string;
      data?: {
        status?: string;
        environment?: string;
        amount?: number | string;
        currency?: string;
      };
    };
    const node = json.data || json;
    const rawState = String(node.status || '').trim().toUpperCase();
    const reportedEnv = String(node.environment || '').trim().toLowerCase();
    if (reportedEnv && reportedEnv !== params.environment) {
      return {
        ok: false,
        status: 'failed',
        rawState: rawState || 'ENV_MISMATCH',
        amountMismatch: false,
        currencyMismatch: false,
        error: `Volzix environment mismatch: expected ${params.environment}, API returned ${reportedEnv}.`,
      };
    }
    const expectedCurrency = (params.expectedCurrency || 'PKR').toUpperCase();
    const reportedCurrency = String(node.currency || '').trim().toUpperCase();
    if (reportedCurrency && reportedCurrency !== expectedCurrency) {
      return {
        ok: false,
        status: 'failed',
        rawState: rawState || 'CURRENCY_MISMATCH',
        amountMismatch: false,
        currencyMismatch: true,
        error: `Volzix currency mismatch: expected ${expectedCurrency}, API returned ${reportedCurrency}.`,
      };
    }
    if (node.amount !== undefined && node.amount !== null && String(node.amount).trim() !== '') {
      const incoming = Number(node.amount);
      if (
        !Number.isFinite(incoming) ||
        Math.abs(Number(incoming.toFixed(2)) - Number(params.expectedAmountPkr.toFixed(2))) > 0.01
      ) {
        return {
          ok: false,
          status: 'failed',
          rawState: rawState || 'AMOUNT_MISMATCH',
          amountMismatch: true,
          currencyMismatch: false,
          error: `Volzix amount mismatch: expected ${params.expectedAmountPkr.toFixed(2)}, API returned ${String(node.amount)}.`,
        };
      }
    }

    let mapped: 'paid' | 'pending' | 'processing' | 'failed' | 'cancelled' | 'expired' = 'pending';
    if (['PAID', 'COMPLETED', 'SUCCESS', 'SUCCEEDED', 'CAPTURED', 'SETTLED'].includes(rawState)) {
      mapped = 'paid';
    } else if (['PROCESSING', 'AUTHORIZED', 'IN_PROGRESS'].includes(rawState)) {
      mapped = 'processing';
    } else if (['CANCELLED', 'CANCELED', 'VOIDED'].includes(rawState)) {
      mapped = 'cancelled';
    } else if (['EXPIRED', 'TIMEOUT'].includes(rawState)) {
      mapped = 'expired';
    } else if (['FAILED', 'DECLINED', 'REJECTED', 'ERROR'].includes(rawState)) {
      mapped = 'failed';
    }

    return {
      ok: true,
      status: mapped,
      rawState: rawState || 'PENDING',
      amountMismatch: false,
      currencyMismatch: false,
      error: '',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'pending',
      rawState: '',
      amountMismatch: false,
      currencyMismatch: false,
      error: redactSecretsFromText(
        err instanceof Error ? err.message : 'Unable to reach Volzix status API.'
      ),
    };
  }
}

export function validateGatewayPayloadAmountAndCurrency(params: {
  expectedAmountPkr: number;
  expectedCurrency?: string;
  incomingAmount?: unknown;
  incomingCurrency?: unknown;
}): { ok: boolean; error: string } {
  const expectedCurr = String(params.expectedCurrency || 'PKR').toUpperCase();
  if (
    params.incomingCurrency !== undefined &&
    params.incomingCurrency !== null &&
    String(params.incomingCurrency).trim() !== ''
  ) {
    const incomingCurr = String(params.incomingCurrency).trim().toUpperCase();
    if (incomingCurr !== expectedCurr) {
      return {
        ok: false,
        error: `Currency mismatch: expected ${expectedCurr}, received ${incomingCurr}.`,
      };
    }
  }
  if (
    params.incomingAmount !== undefined &&
    params.incomingAmount !== null &&
    String(params.incomingAmount).trim() !== ''
  ) {
    const num = Number(params.incomingAmount);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, error: 'Incoming webhook amount is invalid.' };
    }
    const expectedPaisa = Math.round(params.expectedAmountPkr * 100);
    const matchesMajor = Math.abs(Math.round(num * 100) - expectedPaisa) <= 1;
    const matchesPaisa = Math.abs(Math.round(num) - expectedPaisa) <= 1;
    if (!matchesMajor && !matchesPaisa) {
      return {
        ok: false,
        error: `Amount mismatch: expected ${params.expectedAmountPkr.toFixed(2)} ${expectedCurr}.`,
      };
    }
  }
  return { ok: true, error: '' };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export type GharKaDastarkhwanDeliveryStatus =
  | 'pending'
  | 'retrying'
  | 'delivered'
  | 'failed'
  | 'skipped';

export type GharKaDastarkhwanTriggerSource =
  | 'client_confirmed'
  | 'safepay_verify'
  | 'safepay_webhook'
  | 'safepay_wallet'
  | 'admin_retry'
  | 'startup_resume';

export interface GharKaDastarkhwanWebhookPayload {
  event: 'ticket_purchase.confirmed';
  eventId: string;
  orderReference: string;
  paymentId: string;
  safepayOrderId: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  ticketId: string;
  ticketNumber: string;
  ticketIds: string[];
  ticketNumbers: string[];
  ticketCount: number;
  prizeId: string;
  prizeTitle: string;
  amount: number;
  amountPkr: number;
  currency: 'PKR';
  transactionReference: string;
  paymentMethod: string;
  paymentStatus: 'confirmed';
  rawPaymentStatus: 'paid' | 'verified';
  purchasedAt: string;
  purchasedAtPkt: string;
  purchasedAtEpochMs: number;
  event_id: string;
  order_reference: string;
  payment_id: string;
  payment_reference: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  ticket_id: string;
  ticket_number: string;
  ticket_ids: string[];
  ticket_numbers: string[];
  ticket_count: number;
  prize_id: string;
  prize_title: string;
  amount_pkr: number;
  transaction_reference: string;
  payment_method: string;
  payment_status: 'confirmed';
  purchased_at: string;
}

export interface GharKaDastarkhwanWebhookRecord {
  id: string;
  paymentId: string;
  orderReference: string;
  safepayOrderId: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  ticketId: string;
  ticketNumber: string;
  ticketIds: string[];
  ticketNumbers: string[];
  ticketCount: number;
  prizeId: string;
  prizeTitle: string;
  amountPkr: number;
  currency: 'PKR';
  transactionReference: string;
  paymentMethod: string;
  rawPaymentStatus: 'paid' | 'verified';
  purchasedAt: string;
  purchasedAtPkt: string;
  purchasedAtEpochMs: number;
  status: GharKaDastarkhwanDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string;
  nextRetryAt: string;
  deliveredAt: string;
  lastHttpStatus: number;
  lastError: string;
  responseSnippet: string;
  triggerSource: GharKaDastarkhwanTriggerSource;
  createdAt: string;
  updatedAt: string;
}

interface PersistedWebhookStore {
  events: GharKaDastarkhwanWebhookRecord[];
}

export interface ConfirmedTicketSnapshotInput {
  paymentId: string;
  safepayOrderId?: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  ticketIds: string[];
  ticketNumbers: string[];
  ticketCount: number;
  prizeId: string;
  prizeTitle: string;
  amountPkr: number;
  transactionReference: string;
  paymentMethod: string;
  rawPaymentStatus: 'paid' | 'verified';
  purchasedAt?: string;
}

export interface GharKaDastarkhwanPublicStatusSummary {
  configured: boolean;
  urlConfigured: boolean;
  urlValid: boolean;
  urlHost: string;
  maskedUrl: string;
  secretConfigured: boolean;
  apiKeyConfigured: boolean;
  configError: string;
  counts: {
    total: number;
    delivered: number;
    retrying: number;
    pending: number;
    failed: number;
    skipped: number;
  };
  events: GharKaDastarkhwanWebhookRecord[];
}

const DEFAULT_MAX_ATTEMPTS = 5;
const RETRY_DELAYS_MS = [2_000, 10_000, 30_000, 120_000];
const MAX_STORED_EVENTS = 1000;
const REQUEST_TIMEOUT_MS = 10_000;

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return false; // Explicitly allowed only for local dev HTTP/HTTPS endpoints
  }
  if (
    host === '0.0.0.0' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (ipVersion === 6) {
    if (
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return true;
    }
  }
  return false;
}

export function getGharKaDastarkhwanConfig(): {
  webhookUrl: string;
  webhookSecret: string;
  apiKey: string;
  urlConfigured: boolean;
  urlValid: boolean;
  urlHost: string;
  maskedUrl: string;
  secretConfigured: boolean;
  apiKeyConfigured: boolean;
  configured: boolean;
  configError: string;
} {
  const rawUrl = String(process.env.GHAR_KA_DASTARKHWAN_WEBHOOK_URL || '').trim();
  const webhookSecret = cleanInboundEnvCredential(process.env.QISMAT_DRAW_WEBHOOK_SECRET);
  const apiKey = String(process.env.GHAR_KA_DASTARKHWAN_API_KEY || '').trim();

  if (!rawUrl) {
    return {
      webhookUrl: '',
      webhookSecret,
      apiKey,
      urlConfigured: false,
      urlValid: false,
      urlHost: '',
      maskedUrl: '',
      secretConfigured: Boolean(webhookSecret),
      apiKeyConfigured: Boolean(apiKey),
      configured: false,
      configError:
        'GHAR_KA_DASTARKHWAN_WEBHOOK_URL is not configured in server environment variables.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      webhookUrl: '',
      webhookSecret,
      apiKey,
      urlConfigured: true,
      urlValid: false,
      urlHost: '',
      maskedUrl: '',
      secretConfigured: Boolean(webhookSecret),
      apiKeyConfigured: Boolean(apiKey),
      configured: false,
      configError: 'GHAR_KA_DASTARKHWAN_WEBHOOK_URL is not a valid URL.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocalDev = host === 'localhost' || host === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDev)) {
    return {
      webhookUrl: '',
      webhookSecret,
      apiKey,
      urlConfigured: true,
      urlValid: false,
      urlHost: host,
      maskedUrl: `${parsed.protocol}//${parsed.host}/...`,
      secretConfigured: Boolean(webhookSecret),
      apiKeyConfigured: Boolean(apiKey),
      configured: false,
      configError: 'GHAR_KA_DASTARKHWAN_WEBHOOK_URL must use HTTPS.',
    };
  }

  if (isPrivateOrBlockedHostname(host)) {
    return {
      webhookUrl: '',
      webhookSecret,
      apiKey,
      urlConfigured: true,
      urlValid: false,
      urlHost: host,
      maskedUrl: `${parsed.protocol}//${parsed.host}/...`,
      secretConfigured: Boolean(webhookSecret),
      apiKeyConfigured: Boolean(apiKey),
      configured: false,
      configError: 'Webhook URL host is restricted for SSRF protection.',
    };
  }

  if (!webhookSecret || webhookSecret.length < 16) {
    return {
      webhookUrl: parsed.toString(),
      webhookSecret,
      apiKey,
      urlConfigured: true,
      urlValid: true,
      urlHost: parsed.host,
      maskedUrl: maskWebhookUrl(parsed),
      secretConfigured: Boolean(webhookSecret),
      apiKeyConfigured: Boolean(apiKey),
      configured: false,
      configError:
        'QISMAT_DRAW_WEBHOOK_SECRET must be configured (at least 16 characters) for HMAC-SHA256 signing.',
    };
  }

  return {
    webhookUrl: parsed.toString(),
    webhookSecret,
    apiKey,
    urlConfigured: true,
    urlValid: true,
    urlHost: parsed.host,
    maskedUrl: maskWebhookUrl(parsed),
    secretConfigured: true,
    apiKeyConfigured: Boolean(apiKey),
    configured: true,
    configError: '',
  };
}

function maskWebhookUrl(parsed: URL): string {
  const pathSegments = parsed.pathname.split('/').filter(Boolean);
  const pathSummary =
    pathSegments.length === 0
      ? '/'
      : pathSegments.length === 1
        ? `/${pathSegments[0].slice(0, 14)}${pathSegments[0].length > 14 ? '...' : ''}`
        : `/${pathSegments[0]}/.../${pathSegments[pathSegments.length - 1].slice(0, 12)}`;
  return `${parsed.origin}${pathSummary}`;
}

function redactSecrets(text: string, secret: string, apiKey: string): string {
  let out = String(text || '').trim();
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join('[REDACTED_KEY]');
  }
  return out.slice(0, 320);
}

export function isSyntheticEmail(email: string): boolean {
  const lower = String(email || '').trim().toLowerCase();
  return (
    !lower ||
    lower.endsWith('@phone.qismatdraw.app') ||
    lower.endsWith('@phone.qismatdraw.local')
  );
}

function formatPktTimestamp(date: Date): string {
  try {
    return date.toLocaleString('en-PK', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }) + ' PKT';
  } catch {
    return date.toISOString();
  }
}

export function signGharKaDastarkhwanPayload(params: {
  rawBody: string;
  timestampSec: string;
  secret: string;
}): string {
  const signingInput = `${params.timestampSec}.${params.rawBody}`;
  const hex = crypto
    .createHmac('sha256', params.secret)
    .update(signingInput, 'utf8')
    .digest('hex');
  return `sha256=${hex}`;
}

export function verifyGharKaDastarkhwanWebhookSignature(params: {
  rawBody: string;
  timestampHeader: string;
  signatureHeader: string;
  secret: string;
  nowMs?: number;
  maxAgeSeconds?: number;
}): { valid: boolean; reason?: string } {
  const secret = String(params.secret || '').trim();
  if (!secret) {
    return { valid: false, reason: 'Webhook secret is not configured.' };
  }

  const tsRaw = String(params.timestampHeader || '').trim();
  const tsNum = Number(tsRaw);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid webhook timestamp.' };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const maxAge = params.maxAgeSeconds ?? 300;
  if (Math.abs(nowSec - tsNum) > maxAge) {
    return { valid: false, reason: 'Webhook timestamp is outside the allowed replay window.' };
  }

  const providedRaw = String(params.signatureHeader || '').trim();
  const providedHex = providedRaw.replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { valid: false, reason: 'Malformed HMAC-SHA256 signature header.' };
  }

  const expectedHeader = signGharKaDastarkhwanPayload({
    rawBody: params.rawBody,
    timestampSec: tsRaw,
    secret,
  });
  const expectedHex = expectedHeader.replace(/^sha256=/i, '').toLowerCase();

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch.' };
  }

  const match = crypto.timingSafeEqual(providedBuf, expectedBuf);
  return match ? { valid: true } : { valid: false, reason: 'Signature verification failed.' };
}

function cleanInboundEnvCredential(val: string | undefined): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || trimmed.startsWith('MY_')) return '';
  return trimmed;
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getGharKaDastarkhwanInboundAuthConfig(
  env: Record<string, string | undefined> = process.env
): {
  webhookSecret: string;
  apiKey: string;
  secretConfigured: boolean;
  apiKeyConfigured: boolean;
  configured: boolean;
  configError: string;
} {
  const webhookSecret = cleanInboundEnvCredential(env.GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET);
  const apiKey = cleanInboundEnvCredential(env.GHAR_KA_DASTARKHWAN_API_KEY);
  const secretConfigured = webhookSecret.length >= 16;
  const apiKeyConfigured = apiKey.length > 0;
  const configured = secretConfigured && apiKeyConfigured;

  let configError = '';
  if (!secretConfigured) {
    configError =
      'GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET must be configured (at least 16 characters) for inbound HMAC-SHA256 verification.';
  } else if (!apiKeyConfigured) {
    configError =
      'GHAR_KA_DASTARKHWAN_API_KEY must be configured for inbound webhook authentication.';
  }

  return {
    webhookSecret,
    apiKey,
    secretConfigured,
    apiKeyConfigured,
    configured,
    configError,
  };
}

export function verifyGharKaDastarkhwanApiKey(params: {
  apiKeyHeader?: string;
  authorizationHeader?: string;
  expectedApiKey: string;
}): { valid: boolean; reason?: string } {
  const expectedApiKey = String(params.expectedApiKey || '').trim();
  if (!expectedApiKey) {
    return { valid: false, reason: 'GHAR_KA_DASTARKHWAN_API_KEY is not configured.' };
  }

  const apiKeyHeader = String(params.apiKeyHeader || '').trim();
  const authHeader = String(params.authorizationHeader || '').trim();
  const bearerToken = /^bearer\s+/i.test(authHeader)
    ? authHeader.replace(/^bearer\s+/i, '').trim()
    : '';

  if (!apiKeyHeader && !bearerToken) {
    return { valid: false, reason: 'Missing Ghar Ka Dastarkhwan API key.' };
  }

  if (apiKeyHeader && !timingSafeEqualUtf8(apiKeyHeader, expectedApiKey)) {
    return { valid: false, reason: 'Invalid Ghar Ka Dastarkhwan API key.' };
  }

  if (bearerToken && !timingSafeEqualUtf8(bearerToken, expectedApiKey)) {
    return { valid: false, reason: 'Invalid Ghar Ka Dastarkhwan bearer API key.' };
  }

  return { valid: true };
}

export function buildGharKaDastarkhwanPayload(
  record: GharKaDastarkhwanWebhookRecord
): GharKaDastarkhwanWebhookPayload {
  return {
    event: 'ticket_purchase.confirmed',
    eventId: record.id,
    orderReference: record.orderReference,
    paymentId: record.paymentId,
    safepayOrderId: record.safepayOrderId || null,
    customerName: record.customerName,
    customerEmail: record.customerEmail,
    customerPhone: record.customerPhone,
    ticketId: record.ticketId,
    ticketNumber: record.ticketNumber,
    ticketIds: [...record.ticketIds],
    ticketNumbers: [...record.ticketNumbers],
    ticketCount: record.ticketCount,
    prizeId: record.prizeId,
    prizeTitle: record.prizeTitle,
    amount: record.amountPkr,
    amountPkr: record.amountPkr,
    currency: 'PKR',
    transactionReference: record.transactionReference,
    paymentMethod: record.paymentMethod,
    paymentStatus: 'confirmed',
    rawPaymentStatus: record.rawPaymentStatus,
    purchasedAt: record.purchasedAt,
    purchasedAtPkt: record.purchasedAtPkt,
    purchasedAtEpochMs: record.purchasedAtEpochMs,
    event_id: record.id,
    order_reference: record.orderReference,
    payment_id: record.paymentId,
    payment_reference: record.transactionReference || record.paymentId || record.orderReference,
    customer_name: record.customerName,
    customer_email: record.customerEmail,
    customer_phone: record.customerPhone,
    ticket_id: record.ticketId || record.ticketNumber || record.paymentId,
    ticket_number: record.ticketNumber,
    ticket_ids: [...record.ticketIds],
    ticket_numbers: [...record.ticketNumbers],
    ticket_count: record.ticketCount,
    prize_id: record.prizeId,
    prize_title: record.prizeTitle,
    amount_pkr: record.amountPkr,
    transaction_reference: record.transactionReference,
    payment_method: record.paymentMethod,
    payment_status: 'confirmed',
    purchased_at: record.purchasedAt,
  };
}

export function parseFirestoreDocFieldValue(val: unknown): unknown {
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
    return Array.isArray(vals) ? vals.map(parseFirestoreDocFieldValue) : [];
  }
  if ('mapValue' in v && v.mapValue && typeof v.mapValue === 'object') {
    const fields = (v.mapValue as { fields?: Record<string, unknown> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = parseFirestoreDocFieldValue(fv);
    }
    return out;
  }
  return undefined;
}

export class GharKaDastarkhwanWebhookManager {
  private readonly storePath: string;
  private state: PersistedWebhookStore;
  private readonly inFlightPaymentIds = new Set<string>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(storeDir: string) {
    this.storePath = path.join(storeDir, 'gk-dastarkhwan-webhooks.json');
    this.state = this.loadStore();
  }

  private loadStore(): PersistedWebhookStore {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedWebhookStore>;
        if (Array.isArray(parsed.events)) {
          return {
            events: parsed.events.slice(0, MAX_STORED_EVENTS),
          };
        }
      }
    } catch (err) {
      console.warn(
        '[GharKaDastarkhwan] Non-fatal store load warning:',
        err instanceof Error ? err.message : err
      );
    }
    return { events: [] };
  }

  private saveStore(): void {
    try {
      const dir = path.dirname(this.storePath);
      fs.mkdirSync(dir, { recursive: true });
      const trimmed: PersistedWebhookStore = {
        events: this.state.events.slice(0, MAX_STORED_EVENTS),
      };
      const tmpPath = `${this.storePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.storePath);
    } catch (err) {
      console.warn(
        '[GharKaDastarkhwan] Non-fatal store write warning:',
        err instanceof Error ? err.message : err
      );
    }
  }

  public resumePendingRetries(): void {
    const now = Date.now();
    for (const rec of this.state.events) {
      if (rec.status === 'pending' || rec.status === 'retrying') {
        const nextMs = Date.parse(rec.nextRetryAt || '');
        const delayMs =
          Number.isFinite(nextMs) && nextMs > now ? Math.min(nextMs - now, 120_000) : 1500;
        this.scheduleRetry(rec.paymentId, delayMs);
      }
    }
  }

  public findByPaymentId(paymentId: string): GharKaDastarkhwanWebhookRecord | undefined {
    const cleanId = String(paymentId || '').trim();
    if (!cleanId) return undefined;
    return this.state.events.find((e) => e.paymentId === cleanId);
  }

  public getAdminStatusSummary(limit = 100): GharKaDastarkhwanPublicStatusSummary {
    const cfg = getGharKaDastarkhwanConfig();
    const sorted = [...this.state.events].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const counts = {
      total: sorted.length,
      delivered: 0,
      retrying: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
    };
    for (const rec of sorted) {
      counts[rec.status] += 1;
    }
    return {
      configured: cfg.configured,
      urlConfigured: cfg.urlConfigured,
      urlValid: cfg.urlValid,
      urlHost: cfg.urlHost,
      maskedUrl: cfg.maskedUrl,
      secretConfigured: cfg.secretConfigured,
      apiKeyConfigured: cfg.apiKeyConfigured,
      configError: cfg.configError,
      counts,
      events: sorted.slice(0, Math.max(1, Math.min(250, limit))),
    };
  }

  private clearRetryTimer(paymentId: string): void {
    const existing = this.retryTimers.get(paymentId);
    if (existing) {
      clearTimeout(existing);
      this.retryTimers.delete(paymentId);
    }
  }

  private scheduleRetry(paymentId: string, delayMs: number): void {
    this.clearRetryTimer(paymentId);
    const timer = setTimeout(() => {
      this.retryTimers.delete(paymentId);
      void this.executeDelivery(paymentId, 'startup_resume').catch(() => undefined);
    }, Math.max(500, delayMs));
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.retryTimers.set(paymentId, timer);
  }

  private upsertRecord(
    snapshot: ConfirmedTicketSnapshotInput,
    triggerSource: GharKaDastarkhwanTriggerSource
  ): { record: GharKaDastarkhwanWebhookRecord; alreadyDelivered: boolean } {
    const cleanPaymentId = snapshot.paymentId.trim().slice(0, 128);
    const existing = this.findByPaymentId(cleanPaymentId);
    if (existing) {
      if (existing.status === 'delivered') {
        return { record: existing, alreadyDelivered: true };
      }
      // Enrich missing email/phone/ticket details if a follow-up trigger provides them while not delivered yet
      if (!existing.customerEmail && snapshot.customerEmail && !isSyntheticEmail(snapshot.customerEmail)) {
        existing.customerEmail = snapshot.customerEmail.trim().slice(0, 160);
      }
      if (!existing.customerPhone && snapshot.customerPhone) {
        existing.customerPhone = snapshot.customerPhone.trim().slice(0, 32);
      }
      if (!existing.customerName || existing.customerName === 'Participant') {
        if (snapshot.customerName?.trim()) {
          existing.customerName = snapshot.customerName.trim().slice(0, 120);
        }
      }
      if (existing.ticketIds.length === 0 && snapshot.ticketIds.length > 0) {
        existing.ticketIds = snapshot.ticketIds.slice(0, 100);
        existing.ticketId = existing.ticketIds[0] || '';
      }
      if (existing.ticketNumbers.length === 0 && snapshot.ticketNumbers.length > 0) {
        existing.ticketNumbers = snapshot.ticketNumbers.slice(0, 100);
        existing.ticketNumber = existing.ticketNumbers[0] || '';
        existing.ticketCount = existing.ticketNumbers.length;
      }
      if (snapshot.safepayOrderId && !existing.safepayOrderId) {
        existing.safepayOrderId = snapshot.safepayOrderId.trim().slice(0, 128);
      }
      existing.updatedAt = new Date().toISOString();
      this.saveStore();
      return { record: existing, alreadyDelivered: false };
    }

    const parsedDate = snapshot.purchasedAt ? new Date(snapshot.purchasedAt) : new Date();
    const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const nowIso = new Date().toISOString();
    const cleanTicketIds = snapshot.ticketIds.map((t) => String(t).trim()).filter(Boolean).slice(0, 100);
    const cleanTicketNumbers = snapshot.ticketNumbers
      .map((t) => String(t).trim())
      .filter(Boolean)
      .slice(0, 100);
    const safeEmail = isSyntheticEmail(snapshot.customerEmail)
      ? ''
      : snapshot.customerEmail.trim().slice(0, 160);

    const record: GharKaDastarkhwanWebhookRecord = {
      id: `gkd_evt_${cleanPaymentId}`,
      paymentId: cleanPaymentId,
      orderReference: `QD-ORD-${cleanPaymentId}`,
      safepayOrderId: String(snapshot.safepayOrderId || '').trim().slice(0, 128),
      userId: String(snapshot.userId || '').trim().slice(0, 128),
      customerName: String(snapshot.customerName || 'Participant').trim().slice(0, 120) || 'Participant',
      customerEmail: safeEmail,
      customerPhone: String(snapshot.customerPhone || '').trim().slice(0, 32),
      ticketId: cleanTicketIds[0] || cleanPaymentId,
      ticketNumber: cleanTicketNumbers[0] || '',
      ticketIds: cleanTicketIds,
      ticketNumbers: cleanTicketNumbers,
      ticketCount: Math.max(1, Number(snapshot.ticketCount || cleanTicketNumbers.length || 1)),
      prizeId: String(snapshot.prizeId || '').trim().slice(0, 128),
      prizeTitle: String(snapshot.prizeTitle || 'QismatDraw Ticket').trim().slice(0, 160),
      amountPkr: Math.max(0, Number(snapshot.amountPkr || 0)),
      currency: 'PKR',
      transactionReference: String(snapshot.transactionReference || cleanPaymentId).trim().slice(0, 128),
      paymentMethod: String(snapshot.paymentMethod || 'unknown').trim().slice(0, 48),
      rawPaymentStatus: snapshot.rawPaymentStatus,
      purchasedAt: safeDate.toISOString(),
      purchasedAtPkt: formatPktTimestamp(safeDate),
      purchasedAtEpochMs: safeDate.getTime(),
      status: 'pending',
      attempts: 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      lastAttemptAt: '',
      nextRetryAt: '',
      deliveredAt: '',
      lastHttpStatus: 0,
      lastError: '',
      responseSnippet: '',
      triggerSource,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.state.events.unshift(record);
    if (this.state.events.length > MAX_STORED_EVENTS) {
      this.state.events = this.state.events.slice(0, MAX_STORED_EVENTS);
    }
    this.saveStore();
    return { record, alreadyDelivered: false };
  }

  public async dispatchConfirmedPurchase(
    snapshot: ConfirmedTicketSnapshotInput,
    triggerSource: GharKaDastarkhwanTriggerSource
  ): Promise<{
    ok: boolean;
    alreadyDelivered: boolean;
    inFlight?: boolean;
    record: GharKaDastarkhwanWebhookRecord;
  }> {
    if (snapshot.rawPaymentStatus !== 'paid' && snapshot.rawPaymentStatus !== 'verified') {
      throw new Error('Only confirmed payments (paid/verified) may trigger Ghar Ka Dastarkhwan.');
    }
    if (!snapshot.paymentId || !Number.isFinite(snapshot.amountPkr) || snapshot.amountPkr <= 0) {
      throw new Error('Valid confirmed ticket payment details are required.');
    }

    const { record, alreadyDelivered } = this.upsertRecord(snapshot, triggerSource);
    if (alreadyDelivered || record.status === 'delivered') {
      return { ok: true, alreadyDelivered: true, record };
    }

    if (this.inFlightPaymentIds.has(record.paymentId)) {
      return { ok: true, alreadyDelivered: false, inFlight: true, record };
    }

    // Reset attempt counter when an administrator explicitly requests a manual retry after failure
    if (triggerSource === 'admin_retry' && record.status === 'failed') {
      record.attempts = 0;
      record.status = 'pending';
      record.lastError = '';
      record.nextRetryAt = '';
      record.updatedAt = new Date().toISOString();
      this.saveStore();
    }

    const updated = await this.executeDelivery(record.paymentId, triggerSource);
    return {
      ok: updated.status === 'delivered',
      alreadyDelivered: false,
      record: updated,
    };
  }

  public async retryByPaymentId(
    paymentId: string
  ): Promise<{
    ok: boolean;
    alreadyDelivered: boolean;
    notFound?: boolean;
    record?: GharKaDastarkhwanWebhookRecord;
  }> {
    const record = this.findByPaymentId(paymentId);
    if (!record) {
      return { ok: false, alreadyDelivered: false, notFound: true };
    }
    if (record.status === 'delivered') {
      return { ok: true, alreadyDelivered: true, record };
    }
    if (this.inFlightPaymentIds.has(record.paymentId)) {
      return { ok: true, alreadyDelivered: false, record };
    }
    record.attempts = 0;
    record.status = 'pending';
    record.lastError = '';
    record.nextRetryAt = '';
    record.triggerSource = 'admin_retry';
    record.updatedAt = new Date().toISOString();
    this.saveStore();

    const updated = await this.executeDelivery(record.paymentId, 'admin_retry');
    return {
      ok: updated.status === 'delivered',
      alreadyDelivered: false,
      record: updated,
    };
  }

  private async executeDelivery(
    paymentId: string,
    triggerSource: GharKaDastarkhwanTriggerSource
  ): Promise<GharKaDastarkhwanWebhookRecord> {
    const record = this.findByPaymentId(paymentId);
    if (!record) {
      throw new Error(`Webhook event record not found for payment ${paymentId}.`);
    }
    if (record.status === 'delivered') {
      return record;
    }
    if (this.inFlightPaymentIds.has(paymentId)) {
      return record;
    }

    this.clearRetryTimer(paymentId);
    this.inFlightPaymentIds.add(paymentId);

    try {
      const cfg = getGharKaDastarkhwanConfig();
      const nowIso = new Date().toISOString();
      record.triggerSource = triggerSource;

      if (!cfg.configured) {
        record.status = 'failed';
        record.lastAttemptAt = nowIso;
        record.nextRetryAt = '';
        record.lastHttpStatus = 0;
        record.lastError = cfg.configError || 'Ghar Ka Dastarkhwan webhook is not configured.';
        record.updatedAt = nowIso;
        this.saveStore();
        console.error(
          `[GharKaDastarkhwan] Delivery skipped for ${record.orderReference}: ${record.lastError}`
        );
        return record;
      }

      const payload = buildGharKaDastarkhwanPayload(record);
      const rawBody = JSON.stringify(payload);
      const timestampSec = String(Math.floor(Date.now() / 1000));
      const signature = signGharKaDastarkhwanPayload({
        rawBody,
        timestampSec,
        secret: cfg.webhookSecret,
      });
      const signatureHex = signature.replace(/^sha256=/i, '');

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'QismatDraw-Webhook/1.0',
        'X-Webhook-Event': 'ticket_purchase.confirmed',
        'X-Webhook-Event-Id': record.id,
        'X-Webhook-Idempotency-Key': record.orderReference,
        'X-Webhook-Timestamp': timestampSec,
        'X-Webhook-Signature': signature,
        'X-QismatDraw-Signature': signature,
        'X-Qismat-Event-Id': record.id,
        'X-Qismat-Timestamp': timestampSec,
        'X-Qismat-Signature': signatureHex,
        'X-GKD-Event-Id': record.id,
        'X-GKD-Timestamp': timestampSec,
        'X-GKD-Signature': signatureHex,
      };
      if (cfg.apiKey) {
        headers.Authorization = `Bearer ${cfg.apiKey}`;
        headers['X-API-Key'] = cfg.apiKey;
        headers['X-GKD-Api-Key'] = cfg.apiKey;
      }

      record.attempts += 1;
      record.lastAttemptAt = nowIso;
      record.updatedAt = nowIso;

      let httpStatus = 0;
      let responseText = '';
      let errorMsg = '';
      let retryable = false;

      try {
        const resp = await fetch(cfg.webhookUrl, {
          method: 'POST',
          headers,
          body: rawBody,
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        httpStatus = resp.status;
        responseText = await resp.text().catch(() => '');

        if (resp.ok) {
          const deliveredAt = new Date().toISOString();
          record.status = 'delivered';
          record.deliveredAt = deliveredAt;
          record.nextRetryAt = '';
          record.lastHttpStatus = httpStatus;
          record.lastError = '';
          record.responseSnippet = redactSecrets(responseText, cfg.webhookSecret, cfg.apiKey).slice(
            0,
            240
          );
          record.updatedAt = deliveredAt;
          this.saveStore();
          return record;
        }

        retryable = httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
        errorMsg = `Webhook endpoint returned HTTP ${httpStatus}${
          responseText ? `: ${responseText.slice(0, 140)}` : ''
        }`;
      } catch (err) {
        retryable = true;
        errorMsg = err instanceof Error ? err.message : 'Network timeout contacting webhook receiver.';
      }

      record.lastHttpStatus = httpStatus;
      record.lastError = redactSecrets(errorMsg, cfg.webhookSecret, cfg.apiKey);
      record.responseSnippet = redactSecrets(responseText, cfg.webhookSecret, cfg.apiKey).slice(
        0,
        240
      );

      if (retryable && record.attempts < record.maxAttempts) {
        const delayIdx = Math.min(record.attempts - 1, RETRY_DELAYS_MS.length - 1);
        const delayMs = RETRY_DELAYS_MS[delayIdx] ?? 120_000;
        record.status = 'retrying';
        record.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
        record.updatedAt = new Date().toISOString();
        this.saveStore();
        this.scheduleRetry(record.paymentId, delayMs);
      } else {
        record.status = 'failed';
        record.nextRetryAt = '';
        record.updatedAt = new Date().toISOString();
        this.saveStore();
        console.error(
          `[GharKaDastarkhwan] Delivery failed for ${record.orderReference} (attempt ${record.attempts}/${record.maxAttempts}): ${record.lastError}`
        );
      }

      return record;
    } finally {
      this.inFlightPaymentIds.delete(paymentId);
    }
  }
}

export async function fetchAuthoritativePaymentSnapshotFromFirestore(params: {
  paymentId: string;
  idToken: string;
  projectId: string;
  databaseId: string;
  apiKey: string;
}): Promise<
  | {
      ok: true;
      paymentUserId: string;
      status: string;
      snapshot: ConfirmedTicketSnapshotInput;
    }
  | { ok: false; httpStatus: number; error: string }
> {
  const { paymentId, idToken, projectId, databaseId, apiKey } = params;
  if (!projectId || !apiKey) {
    return { ok: false, httpStatus: 503, error: 'Firestore configuration is unavailable.' };
  }
  const cleanPaymentId = String(paymentId || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(cleanPaymentId)) {
    return { ok: false, httpStatus: 400, error: 'Invalid paymentId format.' };
  }

  const baseDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId || '(default)')}/documents`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${idToken}`,
  };

  let payResp: globalThis.Response;
  try {
    payResp = await fetch(
      `${baseDocUrl}/payments/${encodeURIComponent(cleanPaymentId)}?key=${encodeURIComponent(apiKey)}`,
      { headers, signal: AbortSignal.timeout(8000) }
    );
  } catch {
    return { ok: false, httpStatus: 502, error: 'Unable to reach Firestore to verify payment.' };
  }

  if (payResp.status === 404) {
    return { ok: false, httpStatus: 404, error: 'Payment record not found.' };
  }
  if (!payResp.ok) {
    return {
      ok: false,
      httpStatus: payResp.status === 401 || payResp.status === 403 ? 403 : 502,
      error: 'Unable to verify payment record permissions.',
    };
  }

  const payDoc = (await payResp.json().catch(() => ({}))) as {
    fields?: Record<string, unknown>;
    updateTime?: string;
    createTime?: string;
  };
  const fields = payDoc.fields || {};
  const str = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'string' ? v.trim() : '';
  };
  const num = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const strArr = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return Array.isArray(v)
      ? v.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
  };

  const paymentStatus = str('status').toLowerCase();
  const paymentUserId = str('userId');
  if (!paymentUserId) {
    return { ok: false, httpStatus: 400, error: 'Payment record is missing userId.' };
  }

  if (paymentStatus !== 'paid' && paymentStatus !== 'verified') {
    return {
      ok: false,
      httpStatus: 409,
      error: `Payment status is "${paymentStatus || 'unknown'}". Only paid or verified payments can trigger Ghar Ka Dastarkhwan.`,
    };
  }

  const amountPkr = num('amountPkr');
  if (amountPkr <= 0) {
    return { ok: false, httpStatus: 400, error: 'Payment amount must be greater than zero.' };
  }

  let customerEmail = '';
  let customerName = str('userName');
  let customerPhone = str('userPhone');

  try {
    const userResp = await fetch(
      `${baseDocUrl}/users/${encodeURIComponent(paymentUserId)}?key=${encodeURIComponent(apiKey)}`,
      { headers, signal: AbortSignal.timeout(6000) }
    );
    if (userResp.ok) {
      const userDoc = (await userResp.json().catch(() => ({}))) as {
        fields?: Record<string, unknown>;
      };
      const uf = userDoc.fields || {};
      const uStr = (k: string) => {
        const v = parseFirestoreDocFieldValue(uf[k]);
        return typeof v === 'string' ? v.trim() : '';
      };
      const profileEmail = uStr('email');
      if (profileEmail && !isSyntheticEmail(profileEmail)) {
        customerEmail = profileEmail;
      }
      if (uStr('displayName')) {
        customerName = uStr('displayName');
      }
      if (uStr('phone')) {
        customerPhone = uStr('phone');
      }
    }
  } catch {
    // Non-blocking: fall back to payment record fields if user lookup fails transiently
  }

  const ticketIds = strArr('ticketIds');
  const ticketNumbers = strArr('ticketNumbers');
  const updatedAtRaw = str('updatedAt') || str('createdAt') || payDoc.updateTime || payDoc.createTime;

  return {
    ok: true,
    paymentUserId,
    status: paymentStatus,
    snapshot: {
      paymentId: str('id') || cleanPaymentId,
      safepayOrderId: str('safepayOrderId') || undefined,
      userId: paymentUserId,
      customerName: customerName || 'Participant',
      customerEmail,
      customerPhone,
      ticketIds,
      ticketNumbers,
      ticketCount: Math.max(1, num('ticketCount') || ticketNumbers.length || 1),
      prizeId: str('prizeId'),
      prizeTitle: str('prizeTitle') || 'QismatDraw Ticket',
      amountPkr,
      transactionReference: str('transactionId') || cleanPaymentId,
      paymentMethod: str('method') || 'unknown',
      rawPaymentStatus: paymentStatus as 'paid' | 'verified',
      purchasedAt: updatedAtRaw || new Date().toISOString(),
    },
  };
}

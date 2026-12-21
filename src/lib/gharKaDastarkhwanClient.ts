import { auth } from './firebase';

export type GharKaDastarkhwanDeliveryStatus =
  | 'pending'
  | 'retrying'
  | 'delivered'
  | 'failed'
  | 'skipped';

export interface GharKaDastarkhwanWebhookLogEntry {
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
  triggerSource: string;
  createdAt: string;
  updatedAt: string;
}

export interface GharKaDastarkhwanIntegrationSummary {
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
  events: GharKaDastarkhwanWebhookLogEntry[];
}

async function getFirebaseAuthTokenSafe(): Promise<string> {
  const user = auth.currentUser;
  if (!user) return '';
  try {
    return await user.getIdToken();
  } catch {
    return '';
  }
}

/**
 * Non-blocking webhook dispatch trigger for CONFIRMED ticket payments only ('paid' or 'verified').
 * Server re-reads Firestore authoritatively, enforces idempotency per paymentId, signs with HMAC-SHA256,
 * and schedules automatic exponential-backoff retries if the receiver is temporarily unreachable.
 */
export async function notifyGharKaDastarkhwanPaymentConfirmed(
  paymentIdOrIds: string | string[]
): Promise<void> {
  const ids = (Array.isArray(paymentIdOrIds) ? paymentIdOrIds : [paymentIdOrIds])
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  if (ids.length === 0) return;

  const idToken = await getFirebaseAuthTokenSafe();
  if (!idToken) return;

  try {
    await fetch('/api/integrations/gharkadastarkhwan/dispatch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Firebase-Auth': idToken,
      },
      body: JSON.stringify(
        ids.length === 1 ? { paymentId: ids[0] } : { paymentIds: ids.slice(0, 25) }
      ),
    });
  } catch {
    // Never break ticket purchasing UX if external integration dispatch hits a transient network error
  }
}

export async function fetchGharKaDastarkhwanIntegrationStatus(): Promise<GharKaDastarkhwanIntegrationSummary> {
  const idToken = await getFirebaseAuthTokenSafe();
  if (!idToken) {
    throw new Error('Admin sign-in is required to view integration status.');
  }
  const resp = await fetch('/api/admin/integrations/gharkadastarkhwan', {
    method: 'GET',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'X-Firebase-Auth': idToken,
    },
  });
  const data = (await resp.json().catch(() => ({}))) as Partial<GharKaDastarkhwanIntegrationSummary> & {
    ok?: boolean;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unable to load Ghar Ka Dastarkhwan integration status.');
  }
  return {
    configured: Boolean(data.configured),
    urlConfigured: Boolean(data.urlConfigured),
    urlValid: Boolean(data.urlValid),
    urlHost: data.urlHost || '',
    maskedUrl: data.maskedUrl || '',
    secretConfigured: Boolean(data.secretConfigured),
    apiKeyConfigured: Boolean(data.apiKeyConfigured),
    configError: data.configError || '',
    counts: data.counts || {
      total: 0,
      delivered: 0,
      retrying: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
    },
    events: Array.isArray(data.events) ? data.events : [],
  };
}

export async function retryGharKaDastarkhwanWebhookEvent(paymentId: string): Promise<{
  ok: boolean;
  alreadyDelivered?: boolean;
  record?: GharKaDastarkhwanWebhookLogEntry;
}> {
  const idToken = await getFirebaseAuthTokenSafe();
  if (!idToken) {
    throw new Error('Admin sign-in is required to retry integration events.');
  }
  const resp = await fetch('/api/admin/integrations/gharkadastarkhwan/retry', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Firebase-Auth': idToken,
    },
    body: JSON.stringify({ paymentId }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    alreadyDelivered?: boolean;
    record?: GharKaDastarkhwanWebhookLogEntry;
    error?: string;
  };
  if (!resp.ok && !data.record) {
    throw new Error(data.error || 'Unable to retry webhook delivery.');
  }
  return {
    ok: Boolean(data.ok),
    alreadyDelivered: Boolean(data.alreadyDelivered),
    record: data.record,
  };
}

export interface PaymentWebhookAuditEntry {
  id: string;
  direction: 'outbound_registration' | 'inbound_webhook' | 'api_verification';
  gateway: 'cashmaal' | 'safepay' | 'volzix';
  environment: 'sandbox' | 'production';
  txRef: string;
  tracker: string;
  ticketId: string;
  eventId: string;
  eventType: string;
  gatewayReference: string;
  status: string;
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

export interface PaymentWebhookAuditSummary {
  config: {
    baseUrlConfigured: boolean;
    baseUrlHost: string;
    baseUrlError: string;
    baseUrlIsPreviewProxy?: boolean;
    gkdApiKeyConfigured: boolean;
    gkdWebhookSecretConfigured: boolean;
    qismatWebhookSecretConfigured: boolean;
    qismatApiSecretConfigured: boolean;
    registrationConfigured: boolean;
    inboundConfigured: boolean;
    sandboxCashmaalIpnUrl: string;
  };
  counts: {
    total: number;
    paid: number;
    pending: number;
    failed: number;
    cancelled: number;
    rejected: number;
    duplicates: number;
    ticketsIssued: number;
    registrations: number;
  };
  logs: PaymentWebhookAuditEntry[];
}

export async function fetchPaymentWebhookLogs(): Promise<PaymentWebhookAuditSummary> {
  const idToken = await getFirebaseAuthTokenSafe();
  if (!idToken) {
    throw new Error('Admin sign-in is required to view payment webhook logs.');
  }
  const resp = await fetch('/api/admin/integrations/payment-webhooks', {
    method: 'GET',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'X-Firebase-Auth': idToken,
    },
  });
  const data = (await resp.json().catch(() => ({}))) as Partial<PaymentWebhookAuditSummary> & {
    ok?: boolean;
    error?: string;
  };
  if (!resp.ok || !data.ok || !data.config || !data.counts) {
    throw new Error(data.error || 'Unable to load payment webhook logs.');
  }
  return {
    config: data.config,
    counts: data.counts,
    logs: Array.isArray(data.logs) ? data.logs : [],
  };
}


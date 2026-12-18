import { auth } from './firebase';
import { getDynamicStatusBarColor } from './appearanceTheme';
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
} from './mobileSessionBridge';
import type {
  SafepayConfigStatus,
  SafepayOrderPurpose,
  SafepayOrderRecord,
  SafepayPaymentMethodId,
  SafepayRefundStatus,
  SafepayTxStatus,
} from '../types/draw';

export type SafepayClearScope = 'pending' | 'rejected' | 'pending_and_rejected' | 'paid';

export type SafepayClearTimeframe =
  | 'all'
  | 'current'
  | 'last_week'
  | 'last_month'
  | 'older_than_week'
  | 'older_than_month';

async function getUserAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => undefined);
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to continue with online checkout.');
  }
  const token = await user.getIdToken(forceRefresh);
  // Use X-Firebase-Auth instead of Authorization: Bearer so Google Cloud Run / AI Studio
  // frontend auth proxies do not intercept the Firebase JWT as an IAP credential.
  return {
    'X-Firebase-Auth': token,
  };
}

function isRetryableGatewayResponse(resp: Response): boolean {
  if (resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504) {
    return true;
  }
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  // Preview/Cloud Run proxy pages or unexpected HTML error responses should be retried cleanly
  if (contentType.includes('text/html')) {
    return true;
  }
  return false;
}

async function fetchWithUserAuthRetry(
  url: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
): Promise<Response> {
  let forceRefresh = false;
  let lastResp: Response | null = null;
  let lastErr: unknown = null;

  const nativeWrapper = isRunningInsideNativeWrapper();
  const maxAttempts = nativeWrapper ? 2 : 3;
  const timeoutMs = nativeWrapper ? 8000 : 15000;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), timeoutMs)
        : null;
    try {
      const authHeaders = await getUserAuthHeaders(forceRefresh);
      const resp = await fetch(url, {
        ...init,
        signal: init.signal || controller?.signal,
        cache: 'no-store',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
          ...(init.headers || {}),
          ...authHeaders,
        },
      });
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (resp.status === 401 && !forceRefresh) {
        forceRefresh = true;
        continue;
      }
      if (isRetryableGatewayResponse(resp) && attempt < maxAttempts - 1) {
        lastResp = resp;
        const backoffMs = resp.status === 429 ? (attempt === 0 ? 700 : 1400) : attempt === 0 ? 350 : 850;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      return resp;
    } catch (err) {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      lastErr = err;
      if (err instanceof Error && err.message.includes('Please sign in')) {
        throw err;
      }
      // Inside a native APK, a CORS/proxy block throws TypeError immediately — don't stall across 3 retries.
      if (nativeWrapper && err instanceof TypeError && attempt >= 0) {
        throw err;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 400 : 900));
        continue;
      }
      throw err;
    }
  }
  if (lastResp) return lastResp;
  throw lastErr instanceof Error ? lastErr : new Error('Network error');
}

function normalizeSafepayNetworkError(err: unknown, actionLabel: string): Error {
  const detail = err instanceof Error ? err.message : 'Network error';
  if (detail.includes('Please sign in')) {
    return new Error(detail);
  }
  const lower = detail.toLowerCase();
  const isNetworkLike =
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('abort') ||
    lower.includes('timeout') ||
    lower.includes('network error');

  if (isNetworkLike && isRunningInsideNativeWrapper()) {
    return new Error(
      `Online checkout server is currently unreachable from the mobile app to ${actionLabel}. Use Wallet Balance, switch to Manual Transfer, or complete online payment via the web link.`
    );
  }
  if (isNetworkLike) {
    return new Error(`Unable to reach the payment server to ${actionLabel} (${detail}).`);
  }
  return err instanceof Error ? err : new Error(`Unable to ${actionLabel}.`);
}

async function parseJsonSafe<T>(resp: Response, fallbackMsg: string): Promise<T> {
  const text = await resp.text();
  if (!text.trim()) {
    throw new Error(`${fallbackMsg} (Empty response, HTTP ${resp.status || 0}). Please try again.`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const trimmedLower = text.trimStart().slice(0, 400).toLowerCase();
    if (
      resp.url.includes('__cookie_check') ||
      text.includes('__cookie_check') ||
      text.includes('_aistudio-iframe.js') ||
      trimmedLower.startsWith('<!doctype html') ||
      trimmedLower.startsWith('<html')
    ) {
      throw new Error('Preview session refreshed. Please reload the page and try again.');
    }
    const statusHint = resp.status ? ` (HTTP ${resp.status})` : '';
    throw new Error(`${fallbackMsg}${statusHint}. Please try again.`);
  }
}

let cachedPublicSafepayConfig: { data: SafepayConfigStatus; expiresAtMs: number } | null = null;
let publicSafepayConfigInFlight: Promise<SafepayConfigStatus> | null = null;

export function prewarmSafepayConfig(): void {
  if (typeof window === 'undefined') return;
  if (cachedPublicSafepayConfig && cachedPublicSafepayConfig.expiresAtMs > Date.now()) return;
  void fetchSafepayConfig(false, false).catch(() => undefined);
}

export async function fetchSafepayConfig(
  forceRefresh = false,
  includeAdminAuth = false
): Promise<SafepayConfigStatus> {
  if (!forceRefresh && !includeAdminAuth) {
    if (cachedPublicSafepayConfig && cachedPublicSafepayConfig.expiresAtMs > Date.now()) {
      return cachedPublicSafepayConfig.data;
    }
    if (publicSafepayConfigInFlight) {
      return publicSafepayConfigInFlight;
    }
  }

  const runFetch = async (): Promise<SafepayConfigStatus> => {
    const url = forceRefresh
      ? '/api/payments/safepay/config?refresh=1'
      : '/api/payments/safepay/config';
    let resp: Response | null = null;
    try {
      if (includeAdminAuth) {
        resp = await fetchWithUserAuthRetry(url, {
          headers: { Accept: 'application/json' },
        });
      } else {
        const nativeWrapper = isRunningInsideNativeWrapper();
        const probeAttempts = 2;
        const probeTimeoutMs = nativeWrapper ? 6500 : 8000;
        for (let attempt = 0; attempt < probeAttempts; attempt++) {
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer =
            controller && typeof window !== 'undefined'
              ? window.setTimeout(() => controller.abort(), probeTimeoutMs)
              : null;
          try {
            resp = await fetch(url, {
              cache: 'no-store',
              credentials: 'include',
              signal: controller?.signal,
              headers: {
                Accept: 'application/json',
                'Cache-Control': 'no-cache',
              },
            });
          } finally {
            if (timer !== null) window.clearTimeout(timer);
          }
          if (!isRetryableGatewayResponse(resp) || attempt === probeAttempts - 1) break;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }
    } catch (networkErr) {
      throw normalizeSafepayNetworkError(networkErr, 'check online checkout status');
    }
    const finalResp = resp!;
    const data = await parseJsonSafe<SafepayConfigStatus & { error?: string }>(
      finalResp,
      'Unable to inspect online checkout status.'
    );
    if (!finalResp.ok) {
      throw new Error(data.error || `Unable to inspect online checkout status (HTTP ${finalResp.status}).`);
    }
    if (!includeAdminAuth && data.configured) {
      cachedPublicSafepayConfig = {
        data,
        expiresAtMs: Date.now() + 5 * 60 * 1000,
      };
    }
    return data;
  };

  if (!forceRefresh && !includeAdminAuth) {
    publicSafepayConfigInFlight = runFetch().finally(() => {
      publicSafepayConfigInFlight = null;
    });
    return publicSafepayConfigInFlight;
  }

  return runFetch();
}

export interface CreateSafepaySessionInput {
  amountPkr?: number;
  isTestPayment?: boolean;
  purpose?: SafepayOrderPurpose;
  paymentMethod?: SafepayPaymentMethodId;
  idempotencyKey?: string;
  items?: Array<{
    prizeId: string;
    quantity: number;
    totalTickets: number;
    soldTickets: number;
  }>;
  userId?: string;
  userName?: string;
  userEmail?: string;
  userPhone?: string;
  prizeId?: string;
  prizeTitle?: string;
  ticketCount?: number;
  ticketNumbers?: string[];
  returnOrigin?: string;
}

export async function createSafepaySession(
  input: CreateSafepaySessionInput
): Promise<SafepayOrderRecord> {
  const origin =
    input.returnOrigin ||
    (isRunningInsideNativeWrapper()
      ? resolveMobileBackendOrigin()
      : typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : '');
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/create-session', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...input,
        currency: 'PKR',
        returnOrigin: origin,
      }),
    });
  } catch (networkErr) {
    throw normalizeSafepayNetworkError(networkErr, 'start online checkout');
  }
  const data = await parseJsonSafe<{
    ok?: boolean;
    order?: SafepayOrderRecord;
    error?: string;
    code?: string;
    available?: number;
  }>(resp, 'Unable to initialize online checkout session.');
  if (!resp.ok || !data.order) {
    const statusHint = resp.status ? ` (HTTP ${resp.status})` : '';
    const err = new Error(
      data.error || `Unable to initialize online checkout session${statusHint}. Please try again.`
    ) as Error & { code?: string; available?: number; httpStatus?: number };
    if (data.code) err.code = data.code;
    if (typeof data.available === 'number') err.available = data.available;
    err.httpStatus = resp.status;
    throw err;
  }
  return data.order;
}

export async function releaseInventoryHold(params: {
  orderId?: string;
  tracker?: string;
  reason?: 'consumed' | 'released' | 'sold_out';
  soldOutPrizeIds?: string[];
}): Promise<{ ok: boolean; released: boolean; invalidatedCompeting: number }> {
  try {
    const resp = await fetchWithUserAuthRetry('/api/payments/safepay/release-hold', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
    const data = await parseJsonSafe<{
      ok?: boolean;
      released?: boolean;
      invalidatedCompeting?: number;
    }>(resp, 'Unable to update ticket reservation.');
    return {
      ok: Boolean(resp.ok && data.ok),
      released: Boolean(data.released),
      invalidatedCompeting: Number(data.invalidatedCompeting || 0),
    };
  } catch {
    return { ok: false, released: false, invalidatedCompeting: 0 };
  }
}

export interface OversoldRefundResult {
  ok: boolean;
  refundStatus: SafepayRefundStatus;
  refundReference: string;
  refundMessage: string;
  providerConfirmed: boolean;
  order?: SafepayOrderRecord;
}

export async function requestOversoldRefundOrCancel(params: {
  orderId?: string;
  tracker?: string;
  reason?: string;
}): Promise<OversoldRefundResult> {
  try {
    const resp = await fetchWithUserAuthRetry('/api/payments/safepay/cancel-or-refund', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
    const data = await parseJsonSafe<Partial<OversoldRefundResult> & { error?: string }>(
      resp,
      'Unable to submit automatic reversal request.'
    );
    if (!resp.ok) {
      return {
        ok: false,
        refundStatus: 'refund_failed',
        refundReference: '',
        refundMessage:
          data.error ||
          'Automatic reversal could not be confirmed by the payment provider. Flagged for priority support refund.',
        providerConfirmed: false,
      };
    }
    return {
      ok: true,
      refundStatus: data.refundStatus || 'refund_failed',
      refundReference: data.refundReference || '',
      refundMessage:
        data.refundMessage ||
        'Reversal request recorded. Support will confirm settlement if required.',
      providerConfirmed: Boolean(data.providerConfirmed),
      order: data.order,
    };
  } catch {
    return {
      ok: false,
      refundStatus: 'refund_failed',
      refundReference: '',
      refundMessage:
        'Automatic reversal could not be confirmed due to a network error. Flagged for priority support refund.',
      providerConfirmed: false,
    };
  }
}

export async function adminClearAllSafepayHistory(): Promise<{
  ok: boolean;
  clearedOrdersCount: number;
  clearedWebhooksCount: number;
  clearedHoldsCount: number;
}> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/admin-clear-all-history', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'clear payment history');
  }
  const data = await parseJsonSafe<{
    ok?: boolean;
    clearedOrdersCount?: number;
    clearedWebhooksCount?: number;
    clearedHoldsCount?: number;
    error?: string;
  }>(resp, 'Unable to clear server payment history.');
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to clear server payment history.');
  }
  return {
    ok: true,
    clearedOrdersCount: Number(data.clearedOrdersCount || 0),
    clearedWebhooksCount: Number(data.clearedWebhooksCount || 0),
    clearedHoldsCount: Number(data.clearedHoldsCount || 0),
  };
}

export async function linkSafepayPaymentIds(params: {
  orderId: string;
  tracker?: string;
  paymentIds?: string[];
  ticketNumbers?: string[];
  topupId?: string;
}): Promise<SafepayOrderRecord | null> {
  try {
    const resp = await fetchWithUserAuthRetry('/api/payments/safepay/link-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
    const data = await parseJsonSafe<{ order?: SafepayOrderRecord }>(
      resp,
      'Unable to link payment records to checkout order.'
    );
    return data.order || null;
  } catch {
    return null;
  }
}

export interface VerifySafepayResult {
  ok: boolean;
  verified: boolean;
  status: SafepayTxStatus;
  safepayState: string;
  verifiedByReporter: boolean;
  verifiedByWebhook: boolean;
  reporterChecked: boolean;
  reporterError?: string;
  order: SafepayOrderRecord;
}

export async function verifySafepayPayment(params: {
  orderId?: string;
  tracker?: string;
  returnStatus?: string;
}): Promise<VerifySafepayResult> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'verify online payment status');
  }
  const data = await parseJsonSafe<VerifySafepayResult & { error?: string }>(
    resp,
    'Unable to verify online payment status.'
  );
  if (!resp.ok || !data.order) {
    throw new Error(data.error || 'Unable to verify online payment status.');
  }
  return data;
}

export async function reconcileSafepayOrders(params?: {
  trackers?: string[];
  orderIds?: string[];
}): Promise<SafepayOrderRecord[]> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/reconcile', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params || {}),
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'reconcile payment statuses');
  }
  const data = await parseJsonSafe<{
    ok?: boolean;
    orders?: SafepayOrderRecord[];
    error?: string;
  }>(resp, 'Unable to reconcile payment statuses.');
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to reconcile payment statuses.');
  }
  return Array.isArray(data.orders) ? data.orders : [];
}

export async function fetchSafepayTransactions(): Promise<SafepayOrderRecord[]> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/transactions', {
      headers: {
        Accept: 'application/json',
      },
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'load online gateway transactions');
  }
  const data = await parseJsonSafe<{
    ok?: boolean;
    transactions?: SafepayOrderRecord[];
    error?: string;
  }>(resp, 'Unable to load online gateway transactions.');
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to load online gateway transactions.');
  }
  return Array.isArray(data.transactions) ? data.transactions : [];
}

export interface ClearSafepayHistoryResult {
  ok: boolean;
  scope: SafepayClearScope;
  timeframe?: SafepayClearTimeframe;
  clearedCount: number;
  clearedOrderIds: string[];
  remainingCount: number;
  transactions: SafepayOrderRecord[];
}

export async function clearSafepayHistory(
  scope: SafepayClearScope,
  timeframe: SafepayClearTimeframe = 'all'
): Promise<ClearSafepayHistoryResult> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/transactions/clear', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ scope, timeframe }),
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'clear gateway payment history');
  }
  const data = await parseJsonSafe<ClearSafepayHistoryResult & { error?: string }>(
    resp,
    'Unable to clear gateway payment history.'
  );
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to clear gateway payment history.');
  }
  return {
    ok: true,
    scope: data.scope || scope,
    timeframe: data.timeframe || timeframe,
    clearedCount: Number(data.clearedCount || 0),
    clearedOrderIds: Array.isArray(data.clearedOrderIds) ? data.clearedOrderIds : [],
    remainingCount: Number(data.remainingCount || 0),
    transactions: Array.isArray(data.transactions) ? data.transactions : [],
  };
}

export async function deleteSafepayOrder(orderId: string): Promise<SafepayOrderRecord[]> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry(
      `/api/payments/safepay/transactions/${encodeURIComponent(orderId)}`,
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
        },
      }
    );
  } catch (err) {
    throw normalizeSafepayNetworkError(err, 'remove payment order from history');
  }
  const data = await parseJsonSafe<{
    ok?: boolean;
    transactions?: SafepayOrderRecord[];
    error?: string;
  }>(resp, 'Unable to remove payment order from history.');
  if (!resp.ok) {
    throw new Error(data.error || 'Unable to remove payment order from history.');
  }
  return Array.isArray(data.transactions) ? data.transactions : [];
}

export interface SafepayWalletPayResult {
  ok: boolean;
  step: 'authorized' | 'captured';
  rail?: 'easypaisa' | 'payfast';
  requiresOtp?: boolean;
  requiresCnic?: boolean;
  requestId?: string;
  phoneDisplay?: string;
  environment?: 'sandbox' | 'production';
  message?: string;
  paid?: boolean;
  status?: SafepayTxStatus;
  safepayState?: string;
  order?: SafepayOrderRecord;
}

export async function submitSafepayWalletPayment(params: {
  action: 'authorize' | 'capture';
  orderId: string;
  tracker: string;
  phone?: string;
  cnic?: string;
  otp?: string;
}): Promise<SafepayWalletPayResult> {
  let resp: Response;
  try {
    resp = await fetchWithUserAuthRetry('/api/payments/safepay/wallet-pay', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    });
  } catch (err) {
    throw normalizeSafepayNetworkError(
      err,
      params.action === 'authorize'
        ? 'authorize mobile wallet payment'
        : 'complete mobile wallet payment'
    );
  }
  const data = await parseJsonSafe<
    SafepayWalletPayResult & {
      error?: string;
      code?: string;
      requiresCnic?: boolean;
      rail?: 'easypaisa' | 'payfast';
      order?: SafepayOrderRecord;
    }
  >(
    resp,
    params.action === 'authorize'
      ? 'Unable to send mobile wallet payment request.'
      : 'Unable to complete mobile wallet payment.'
  );
  if (!resp.ok || !data.ok) {
    const err = new Error(
      data.error ||
        (params.action === 'authorize'
          ? 'Unable to authorize mobile wallet payment.'
          : 'Unable to complete mobile wallet payment.')
    ) as Error & {
      code?: string;
      requiresCnic?: boolean;
      rail?: 'easypaisa' | 'payfast';
      order?: SafepayOrderRecord;
    };
    if (data.code) err.code = data.code;
    if (data.requiresCnic) err.requiresCnic = true;
    if (data.rail) err.rail = data.rail;
    if (data.order) err.order = data.order;
    throw err;
  }
  return data;
}

/**
 * Validates that a Safepay checkout URL belongs strictly to official Safepay origins.
 */
export function isTrustedSafepayCheckoutUrl(checkoutUrl: string): boolean {
  if (!checkoutUrl) return false;
  try {
    const parsed = new URL(checkoutUrl);
    return (
      parsed.origin === 'https://sandbox.api.getsafepay.com' ||
      parsed.origin === 'https://api.getsafepay.com'
    );
  } catch {
    return false;
  }
}

export function isTrustedHostedCheckoutUrl(checkoutUrl: string): boolean {
  if (!checkoutUrl) return false;
  if (checkoutUrl.startsWith('/api/payments/')) return true;
  if (isTrustedSafepayCheckoutUrl(checkoutUrl)) return true;
  try {
    const parsed = new URL(checkoutUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'cashmaal.com' ||
      host.endsWith('.cashmaal.com') ||
      host === 'cmaal.com' ||
      host.endsWith('.cmaal.com') ||
      host === 'volzix.com' ||
      host.endsWith('.volzix.com')
    ) {
      return parsed.protocol === 'https:';
    }
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return parsed.pathname.startsWith('/api/payments/');
    }
    const mobileOrigin = resolveMobileBackendOrigin();
    if (mobileOrigin && parsed.origin === mobileOrigin) {
      return parsed.pathname.startsWith('/api/payments/');
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Automatically opens Hosted Checkout immediately without an intermediate confirmation screen.
 * Allows only official verified checkout origins (SafePay, CashMaal, Volzix, or signed server bridge).
 */
export function redirectToSafepayCheckout(checkoutUrl: string): boolean {
  if (typeof window === 'undefined' || !isTrustedHostedCheckoutUrl(checkoutUrl)) return false;

  if (isRunningInsideNativeWrapper()) {
    try {
      const cap = (
        window as unknown as {
          Capacitor?: {
            Plugins?: {
              Browser?: {
                open?: (opts: {
                  url: string;
                  presentationStyle?: 'fullscreen' | 'popover';
                  toolbarColor?: string;
                }) => Promise<void>;
              };
            };
          };
        }
      ).Capacitor;
      if (cap?.Plugins?.Browser?.open) {
        const dynamicToolbarColor = getDynamicStatusBarColor();
        void cap.Plugins.Browser.open({
          url: checkoutUrl,
          presentationStyle: 'popover',
          ...(dynamicToolbarColor ? { toolbarColor: dynamicToolbarColor } : {}),
        });
        return true;
      }
    } catch {
      // Fall through to standard navigation
    }
  }

  // Never navigate window.top (protects embedded Preview shells on mobile from jumping tabs).
  if (window.top && window.top !== window) {
    const userActivation = (
      navigator as Navigator & { userActivation?: { isActive?: boolean } }
    ).userActivation;
    const canOpenNewWindow = !userActivation || userActivation.isActive !== false;

    if (canOpenNewWindow && typeof document !== 'undefined' && document.body) {
      try {
        const link = document.createElement('a');
        link.href = checkoutUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return true;
      } catch {
        // Fall through to current frame navigation
      }
    }

    try {
      window.location.assign(checkoutUrl);
      return true;
    } catch {
      return false;
    }
  }

  try {
    window.location.assign(checkoutUrl);
    return true;
  } catch {
    return false;
  }
}

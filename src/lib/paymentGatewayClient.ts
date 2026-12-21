import { auth } from './firebase';
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
} from './mobileSessionBridge';
import type {
  GatewayPublicStatus,
  PaymentGatewayId,
  SafepayOrderPurpose,
  SafepayOrderRecord,
} from '../types/draw';

async function getAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => undefined);
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to continue.');
  }
  const token = await user.getIdToken(forceRefresh);
  return {
    'X-Firebase-Auth': token,
  };
}

async function fetchAuthedJson<T>(
  url: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> },
  fallbackMsg: string
): Promise<T> {
  let forceRefresh = false;
  let lastError: Error | null = null;
  const maxAttempts = isRunningInsideNativeWrapper() ? 2 : 3;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const authHeaders = await getAuthHeaders(forceRefresh);
      const resp = await fetch(url, {
        ...init,
        cache: 'no-store',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
          ...(init.headers || {}),
          ...authHeaders,
        },
      });
      if (resp.status === 401 && !forceRefresh) {
        forceRefresh = true;
        continue;
      }
      const raw = await resp.text();
      let parsed: (T & { error?: string; ok?: boolean }) | null = null;
      try {
        parsed = raw ? (JSON.parse(raw) as T & { error?: string; ok?: boolean }) : null;
      } catch {
        parsed = null;
      }
      if (!resp.ok || !parsed) {
        throw new Error(
          parsed?.error || `${fallbackMsg} (HTTP ${resp.status}).`
        );
      }
      return parsed;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(fallbackMsg);
      if (err instanceof Error && err.message.includes('Please sign in')) {
        throw err;
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
    }
  }
  throw lastError || new Error(fallbackMsg);
}

export async function fetchPublicPaymentGateways(): Promise<GatewayPublicStatus[]> {
  const resp = await fetch('/api/payments/gateways/public', {
    cache: 'no-store',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  });
  const text = await resp.text();
  if (!resp.ok || !text) {
    throw new Error(`Unable to fetch available payment gateways (HTTP ${resp.status}).`);
  }
  const data = JSON.parse(text) as { ok?: boolean; gateways?: GatewayPublicStatus[]; error?: string };
  if (!Array.isArray(data.gateways)) {
    throw new Error(data.error || 'Unable to load payment gateways.');
  }
  return data.gateways;
}

export interface CreateMultiGatewaySessionInput {
  amountPkr: number;
  purpose: SafepayOrderPurpose;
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
  payMethod?: 'epa' | 'jca' | 'cm' | 'pm' | 'btc' | '';
  returnOrigin?: string;
}

export async function createMultiGatewayCheckoutSession(
  gatewayId: 'cashmaal' | 'volzix',
  input: CreateMultiGatewaySessionInput
): Promise<SafepayOrderRecord> {
  const origin =
    input.returnOrigin ||
    (isRunningInsideNativeWrapper()
      ? resolveMobileBackendOrigin()
      : typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : '');

  const data = await fetchAuthedJson<{ ok: boolean; order: SafepayOrderRecord; error?: string }>(
    `/api/payments/${gatewayId}/create-session`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...input,
        currency: 'PKR',
        returnOrigin: origin,
      }),
    },
    `Unable to start ${gatewayId === 'cashmaal' ? 'CashMaal' : 'Volzix'} checkout`
  );
  if (!data.ok || !data.order) {
    throw new Error(data.error || `Unable to create ${gatewayId} checkout session.`);
  }
  return data.order;
}

export async function verifyMultiGatewayPayment(
  gatewayId: PaymentGatewayId,
  params: { orderId?: string; tracker?: string; returnStatus?: string }
): Promise<{
  ok: boolean;
  verified: boolean;
  status: SafepayOrderRecord['status'];
  order: SafepayOrderRecord;
}> {
  const endpoint =
    gatewayId === 'cashmaal'
      ? '/api/payments/cashmaal/verify'
      : gatewayId === 'volzix'
        ? '/api/payments/volzix/verify'
        : '/api/payments/safepay/verify';
  return fetchAuthedJson<{
    ok: boolean;
    verified: boolean;
    status: SafepayOrderRecord['status'];
    order: SafepayOrderRecord;
  }>(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    'Unable to verify gateway payment'
  );
}

/**
 * Validates checkout URLs for SafePay, CashMaal, Volzix, or our server's signed sandbox/redirect endpoints.
 */
export function isTrustedGatewayCheckoutUrl(checkoutUrl: string): boolean {
  if (!checkoutUrl) return false;
  if (checkoutUrl.startsWith('/api/payments/')) {
    return true;
  }
  try {
    const parsed = new URL(checkoutUrl);
    if (
      parsed.origin === 'https://sandbox.api.getsafepay.com' ||
      parsed.origin === 'https://api.getsafepay.com'
    ) {
      return true;
    }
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

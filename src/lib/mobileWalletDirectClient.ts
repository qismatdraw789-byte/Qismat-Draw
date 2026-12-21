import { auth } from './firebase';

export type DirectWalletProvider = 'jazzcash' | 'easypaisa';

export interface DirectWalletProviderStatus {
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
  smsVerificationProvider: string | null;
  missingSmsCredentials: string[];
  readyForPayment: boolean;
  pendingConfiguration: boolean;
}

export interface DirectWalletStatusResponse {
  ok: boolean;
  providers: {
    jazzcash: DirectWalletProviderStatus;
    easypaisa: DirectWalletProviderStatus;
  };
  otpExpirySeconds: number;
  resendCooldownSeconds: number;
  maxVerifyAttempts: number;
  note: string;
}

export interface DirectWalletOtpRequestResponse {
  ok: boolean;
  code?: string;
  challengeId?: string;
  phoneMasked?: string;
  phoneE164?: string;
  otpProvider?: string;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  retryAfterSeconds?: number;
  missingCredentials?: string[];
  error?: string;
}

export interface DirectWalletOtpVerifyResponse {
  ok: boolean;
  code?: string;
  verified?: boolean;
  provider?: DirectWalletProvider;
  phoneE164?: string;
  phoneMasked?: string;
  verificationToken?: string;
  expiresInSeconds?: number;
  remainingAttempts?: number;
  paymentVerified?: false;
  note?: string;
  error?: string;
}

export interface DirectWalletInitiateResponse {
  ok: boolean;
  code?: string;
  intentId?: string;
  apiVersion?: string;
  status?: string;
  paid?: boolean;
  ticketsIssued?: boolean;
  missingCredentials?: string[];
  error?: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function normalizePakistanMobileClient(raw: string): {
  valid: boolean;
  e164: string;
  display: string;
} {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\s()-]+/g, '');
  let national = '';
  if (/^\+923\d{9}$/.test(cleaned)) national = cleaned.slice(3);
  else if (/^923\d{9}$/.test(cleaned)) national = cleaned.slice(2);
  else if (/^00923\d{9}$/.test(cleaned)) national = cleaned.slice(4);
  else if (/^03\d{9}$/.test(cleaned)) national = cleaned.slice(1);
  else if (/^3\d{9}$/.test(cleaned)) national = cleaned;
  if (!national) {
    return { valid: false, e164: '', display: '' };
  }
  return {
    valid: true,
    e164: `+92${national}`,
    display: `+92 ${national.slice(0, 3)} ${national.slice(3)}`,
  };
}

export async function fetchMobileWalletDirectStatus(): Promise<DirectWalletStatusResponse> {
  const resp = await fetch('/api/payments/mobile-wallet-direct/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error('Unable to load direct mobile wallet status.');
  }
  return (await resp.json()) as DirectWalletStatusResponse;
}

export async function requestMobileWalletDirectOtp(params: {
  provider: DirectWalletProvider;
  phone: string;
}): Promise<DirectWalletOtpRequestResponse> {
  const resp = await fetch('/api/payments/mobile-wallet-direct/otp/request', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(params),
  });
  return (await resp.json()) as DirectWalletOtpRequestResponse;
}

export async function verifyMobileWalletDirectOtp(params: {
  provider: DirectWalletProvider;
  challengeId: string;
  phone: string;
  code: string;
}): Promise<DirectWalletOtpVerifyResponse> {
  const resp = await fetch('/api/payments/mobile-wallet-direct/otp/verify', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(params),
  });
  return (await resp.json()) as DirectWalletOtpVerifyResponse;
}

export async function initiateMobileWalletDirectPayment(params: {
  provider: DirectWalletProvider;
  phone: string;
  cnicLast6?: string;
  verificationToken?: string;
  amountPkr: number;
  purpose: 'ticket' | 'wallet_topup';
  idempotencyKey: string;
}): Promise<DirectWalletInitiateResponse> {
  const resp = await fetch('/api/payments/mobile-wallet-direct/initiate', {
    method: 'POST',
    headers: await getAuthHeaders(),
    body: JSON.stringify(params),
  });
  return (await resp.json()) as DirectWalletInitiateResponse;
}

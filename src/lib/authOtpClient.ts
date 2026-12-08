export type ServerOtpChannel = 'email' | 'sms' | 'whatsapp';

export interface OtpProviderAvailability {
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
}

export interface RequestOtpSuccess {
  ok: true;
  challengeId: string;
  channel: ServerOtpChannel;
  maskedTarget: string;
  provider: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
}

export interface RequestOtpFailure {
  ok: false;
  code?: string;
  retryAfterSeconds?: number;
  error: string;
}

export type RequestOtpResult = RequestOtpSuccess | RequestOtpFailure;

export interface VerifyOtpSuccess {
  ok: true;
  verified: true;
  channel: ServerOtpChannel;
  target: string;
  verificationToken: string;
  expiresAt: number;
}

export interface VerifyOtpFailure {
  ok: false;
  code?: string;
  remainingAttempts?: number;
  error: string;
}

export type VerifyOtpResult = VerifyOtpSuccess | VerifyOtpFailure;

export interface EmailPasswordProviderStatus {
  emailPasswordEnabled: boolean;
  code: 'ENABLED' | 'PASSWORD_LOGIN_DISABLED' | 'UNKNOWN';
  phoneAuthEnabled: boolean;
  phoneCode: 'ENABLED' | 'OPERATION_NOT_ALLOWED' | 'UNKNOWN';
}

export async function fetchEmailPasswordProviderStatus(
  fresh = false
): Promise<EmailPasswordProviderStatus> {
  const fallback: EmailPasswordProviderStatus = {
    emailPasswordEnabled: true,
    code: 'UNKNOWN',
    phoneAuthEnabled: true,
    phoneCode: 'UNKNOWN',
  };
  try {
    const resp = await fetch(
      `/api/auth/password-provider-status${fresh ? '?fresh=1' : ''}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      }
    );
    if (!resp.ok) return fallback;
    const data = (await resp.json().catch(() => ({}))) as Partial<EmailPasswordProviderStatus> & {
      ok?: boolean;
    };
    return {
      emailPasswordEnabled: data.emailPasswordEnabled !== false,
      code:
        data.code === 'ENABLED' || data.code === 'PASSWORD_LOGIN_DISABLED'
          ? data.code
          : 'UNKNOWN',
      phoneAuthEnabled: data.phoneAuthEnabled !== false,
      phoneCode:
        data.phoneCode === 'ENABLED' || data.phoneCode === 'OPERATION_NOT_ALLOWED'
          ? data.phoneCode
          : 'UNKNOWN',
    };
  } catch {
    return fallback;
  }
}

export async function fetchOtpProviderAvailability(): Promise<OtpProviderAvailability> {
  try {
    const resp = await fetch('/api/auth/otp/providers', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { email: false, sms: false, whatsapp: false };
    }
    const data = (await resp.json()) as { ok?: boolean; providers?: Partial<OtpProviderAvailability> };
    return {
      email: Boolean(data.providers?.email),
      sms: Boolean(data.providers?.sms),
      whatsapp: Boolean(data.providers?.whatsapp),
    };
  } catch {
    return { email: false, sms: false, whatsapp: false };
  }
}

export async function requestAccountVerificationOtp(params: {
  channel: ServerOtpChannel;
  target: string;
  fullName?: string;
  purpose?: 'register' | 'reset';
}): Promise<RequestOtpResult> {
  try {
    const resp = await fetch('/api/auth/otp/request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        channel: params.channel,
        target: params.target,
        fullName: params.fullName || '',
        purpose: params.purpose || 'register',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      challengeId?: string;
      channel?: ServerOtpChannel;
      maskedTarget?: string;
      provider?: string;
      expiresInSeconds?: number;
      cooldownSeconds?: number;
      code?: string;
      retryAfterSeconds?: number;
      error?: string;
    };
    if (resp.ok && data.ok && data.challengeId) {
      return {
        ok: true,
        challengeId: data.challengeId,
        channel: data.channel || params.channel,
        maskedTarget: data.maskedTarget || params.target,
        provider: data.provider || 'server',
        expiresInSeconds: Number(data.expiresInSeconds || 600),
        cooldownSeconds: Number(data.cooldownSeconds || 45),
      };
    }
    return {
      ok: false,
      code: data.code,
      retryAfterSeconds: data.retryAfterSeconds,
      error: data.error || `Could not send verification OTP (HTTP ${resp.status}).`,
    };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Unable to reach the verification server. Please check your connection and try again.',
    };
  }
}

export async function verifyAccountVerificationOtp(params: {
  challengeId: string;
  channel: ServerOtpChannel;
  target: string;
  code: string;
}): Promise<VerifyOtpResult> {
  try {
    const resp = await fetch('/api/auth/otp/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      verified?: boolean;
      channel?: ServerOtpChannel;
      target?: string;
      verificationToken?: string;
      expiresAt?: number;
      code?: string;
      remainingAttempts?: number;
      error?: string;
    };
    if (resp.ok && data.ok && data.verified && data.verificationToken) {
      return {
        ok: true,
        verified: true,
        channel: data.channel || params.channel,
        target: data.target || params.target,
        verificationToken: data.verificationToken,
        expiresAt: Number(data.expiresAt || Date.now() + 900000),
      };
    }
    return {
      ok: false,
      code: data.code,
      remainingAttempts: data.remainingAttempts,
      error: data.error || 'Verification code could not be confirmed. Please try again.',
    };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Unable to reach the verification server. Please try again.',
    };
  }
}

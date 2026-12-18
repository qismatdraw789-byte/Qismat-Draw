import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RecaptchaVerifier,
  type ApplicationVerifier,
  type ConfirmationResult,
} from 'firebase/auth';
import { Eye, EyeOff, KeyRound, Lock, Mail, MessageSquare, Phone } from 'lucide-react';
import {
  detectDefaultCountryIso,
  parsePhoneToCountryAndNational,
  validateInternationalCallingNumber,
} from '../lib/callingCodes';
import { fetchEmailPasswordProviderStatus } from '../lib/authOtpClient';
import { auth } from '../lib/firebase';
import { isSyntheticPhoneAuthEmail } from '../lib/formatters';
import type { UserProfile } from '../types/draw';
import { CallingNumberInput } from './CallingNumberInput';

export interface SelfPasswordResetPayload {
  method: 'email' | 'phone';
  action: 'send_email' | 'update_password';
  emailInput?: string;
  callingNumberInput?: string;
  currentPassword?: string;
  newPassword?: string;
}

interface PasswordResetPanelProps {
  user: UserProfile;
  authProvider?: 'google' | 'password' | 'phone';
  roleLabel?: 'Client' | 'Administrator';
  onResetPassword: (req: SelfPasswordResetPayload) => Promise<string>;
  onSendOwnPhoneOtp?: (
    callingNumber: string,
    verifier: ApplicationVerifier
  ) => Promise<ConfirmationResult>;
  onConfirmOwnPhoneOtp?: (
    confirmation: ConfirmationResult,
    otpCode: string,
    newPassword: string,
    callingNumber: string
  ) => Promise<string>;
}

function formatPanelOtpError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';

  if (code === 'auth/invalid-verification-code') {
    return 'Incorrect 6-digit SMS OTP code. Please check your SMS and try again.';
  }
  if (code === 'auth/code-expired') {
    return 'This SMS OTP code has expired. Tap "Change number / Resend" and request a new code.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'SMS OTP verification is temporarily unavailable. Please switch to "Current Password" to update your password.';
  }
  if (code === 'auth/billing-not-enabled') {
    return 'SMS OTP verification is temporarily unavailable. Please switch to "Current Password" to update immediately.';
  }
  if (code === 'auth/captcha-check-failed' || code === 'auth/invalid-app-credential') {
    return 'Security verification failed. Please refresh the page and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Unable to complete verification from this address. Please refresh the page and try again.';
  }
  if (code === 'auth/credential-already-in-use') {
    return 'This calling number is already linked to another account. Use Sign In → Forgot Password → 6-Digit SMS OTP while signed out to update it directly.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'Please sign out, sign back in, and retry Phone OTP verification.';
  }
  return err instanceof Error ? err.message : 'Failed to process SMS OTP verification.';
}

export function PasswordResetPanel({
  user,
  authProvider = 'password',
  roleLabel = 'Client',
  onResetPassword,
  onSendOwnPhoneOtp,
  onConfirmOwnPhoneOtp,
}: PasswordResetPanelProps) {
  const firebaseAuthEmail = (auth.currentUser?.email || '').trim();
  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData.some((p) => p.providerId === 'password')
  );
  const hasRealFirebaseAuthEmail = Boolean(
    firebaseAuthEmail && !isSyntheticPhoneAuthEmail(firebaseAuthEmail)
  );
  const realProfileEmail = hasRealFirebaseAuthEmail
    ? firebaseAuthEmail
    : user.email && !isSyntheticPhoneAuthEmail(user.email)
      ? user.email
      : '';

  const [method, setMethod] = useState<'email' | 'phone'>(
    hasRealFirebaseAuthEmail ? 'email' : 'phone'
  );
  const [emailInput, setEmailInput] = useState(realProfileEmail);

  const initialParsed = parsePhoneToCountryAndNational(
    user.phone || '',
    detectDefaultCountryIso()
  );
  const [phoneCountryIso, setPhoneCountryIso] = useState(initialParsed.iso);
  const [phoneNational, setPhoneNational] = useState(initialParsed.national);

  const [phoneAuthEnabled, setPhoneAuthEnabled] = useState(false);
  const otpAvailable = Boolean(onSendOwnPhoneOtp && onConfirmOwnPhoneOtp && phoneAuthEnabled);
  const [phoneVerifyMode, setPhoneVerifyMode] = useState<'otp' | 'password'>('password');
  const [otpConfirmation, setOtpConfirmation] = useState<ConfirmationResult | null>(null);
  const [otpSentTo, setOtpSentTo] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const [busyAction, setBusyAction] = useState<'send_email' | 'send_otp' | 'update' | null>(null);
  const [resetEmailCooldown, setResetEmailCooldown] = useState(0);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

  const clearRecaptcha = useCallback(() => {
    if (recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // Ignore clear errors if widget was already torn down
      }
      recaptchaVerifierRef.current = null;
    }
    if (recaptchaContainerRef.current) {
      recaptchaContainerRef.current.innerHTML = '';
    }
  }, []);

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, [clearRecaptcha]);

  useEffect(() => {
    let active = true;
    void fetchEmailPasswordProviderStatus(false).then((status) => {
      if (!active) return;
      setPhoneAuthEnabled(status.phoneAuthEnabled);
      if (status.phoneAuthEnabled && onSendOwnPhoneOtp && onConfirmOwnPhoneOtp) {
        setPhoneVerifyMode('otp');
      } else {
        setPhoneVerifyMode('password');
      }
    });
    return () => {
      active = false;
    };
  }, [onSendOwnPhoneOtp, onConfirmOwnPhoneOtp]);

  useEffect(() => {
    setEmailInput(user.email && !isSyntheticPhoneAuthEmail(user.email) ? user.email : '');
    const parsed = parsePhoneToCountryAndNational(user.phone || '', detectDefaultCountryIso());
    setPhoneCountryIso(parsed.iso);
    setPhoneNational(parsed.national);
  }, [user.uid, user.email, user.phone]);

  useEffect(() => {
    if (resetEmailCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResetEmailCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetEmailCooldown]);

  const handleSendResetEmail = async () => {
    setNotice(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setNotice({ kind: 'error', text: 'Please enter a valid email address.' });
      return;
    }
    if (resetEmailCooldown > 0) {
      setNotice({
        kind: 'error',
        text: `Please wait ${resetEmailCooldown}s before sending another reset email (requesting too quickly invalidates the previous link).`,
      });
      return;
    }
    setBusyAction('send_email');
    try {
      const msg = await onResetPassword({
        method: 'email',
        action: 'send_email',
        emailInput: cleanEmail,
      });
      setResetEmailCooldown(45);
      setNotice({ kind: 'success', text: msg });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to send password reset email.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendOtp = async () => {
    if (!onSendOwnPhoneOtp) return;
    setNotice(null);
    let validPhone = '';
    try {
      validPhone = validateInternationalCallingNumber(phoneCountryIso, phoneNational).e164;
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Please enter a valid calling number.',
      });
      return;
    }

    const containerEl = recaptchaContainerRef.current;
    if (!containerEl) {
      setNotice({ kind: 'error', text: 'Verification widget is not ready. Please retry.' });
      return;
    }

    setBusyAction('send_otp');
    clearRecaptcha();
    try {
      const verifier = new RecaptchaVerifier(auth, containerEl, { size: 'invisible' });
      recaptchaVerifierRef.current = verifier;
      const confirmation = await onSendOwnPhoneOtp(validPhone, verifier);
      setOtpConfirmation(confirmation);
      setOtpSentTo(validPhone);
      setOtpCode('');
      setNotice({
        kind: 'success',
        text: `6-digit SMS OTP sent to ${validPhone}. Enter the code below along with your new password.`,
      });
    } catch (err) {
      clearRecaptcha();
      setNotice({ kind: 'error', text: formatPanelOtpError(err) });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const isPhoneOtpStep = method === 'phone' && phoneVerifyMode === 'otp' && otpAvailable;

    if (isPhoneOtpStep && !otpConfirmation) {
      await handleSendOtp();
      return;
    }

    if (newPassword.length < 6) {
      setNotice({ kind: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setNotice({ kind: 'error', text: 'New password and confirmation do not match.' });
      return;
    }

    if (isPhoneOtpStep && otpConfirmation && onConfirmOwnPhoneOtp) {
      const cleanOtp = otpCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanOtp)) {
        setNotice({ kind: 'error', text: 'Please enter the 6-digit SMS OTP code.' });
        return;
      }
      let validPhone = otpSentTo;
      if (!validPhone) {
        try {
          validPhone = validateInternationalCallingNumber(phoneCountryIso, phoneNational).e164;
        } catch (err) {
          setNotice({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Please enter a valid calling number.',
          });
          return;
        }
      }
      setBusyAction('update');
      try {
        const msg = await onConfirmOwnPhoneOtp(
          otpConfirmation,
          cleanOtp,
          newPassword,
          validPhone
        );
        clearRecaptcha();
        setOtpConfirmation(null);
        setOtpSentTo('');
        setOtpCode('');
        setNewPassword('');
        setConfirmPassword('');
        setNotice({ kind: 'success', text: msg });
      } catch (err) {
        setNotice({ kind: 'error', text: formatPanelOtpError(err) });
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (authProvider === 'password' && !currentPassword) {
      setNotice({ kind: 'error', text: 'Please enter your current password.' });
      return;
    }

    let validPhone = '';
    if (method === 'phone') {
      try {
        validPhone = validateInternationalCallingNumber(phoneCountryIso, phoneNational).e164;
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Please enter a valid calling number.',
        });
        return;
      }
    } else if (!emailInput.trim() || !emailInput.includes('@')) {
      setNotice({ kind: 'error', text: 'Please enter your registered email address.' });
      return;
    }

    setBusyAction('update');
    try {
      const msg = await onResetPassword({
        method,
        action: 'update_password',
        emailInput: method === 'email' ? emailInput.trim() : undefined,
        callingNumberInput: method === 'phone' ? validPhone : undefined,
        currentPassword: authProvider === 'password' ? currentPassword : undefined,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice({ kind: 'success', text: msg });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update password.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const busy = busyAction !== null;
  const isPhoneOtpActive = method === 'phone' && phoneVerifyMode === 'otp' && otpAvailable;

  return (
    <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-zinc-900 font-bold text-base">
            <KeyRound className="w-4 h-4 text-[var(--qd-accent)]" />
            Reset {roleLabel} Password (By Email or Calling Number OTP)
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            Reset your password via Email link or directly via 6-digit SMS OTP / current password.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 max-w-sm">
        <button
          type="button"
          onClick={() => {
            setMethod('email');
            clearRecaptcha();
            setOtpConfirmation(null);
            setNotice(null);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
            method === 'email'
              ? 'border-[var(--qd-accent)] bg-[var(--qd-accent-soft)] text-[var(--qd-accent)]'
              : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <Mail className="w-3.5 h-3.5" />
          By Email
        </button>
        <button
          type="button"
          onClick={() => {
            setMethod('phone');
            setNotice(null);
          }}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
            method === 'phone'
              ? 'border-[var(--qd-accent)] bg-[var(--qd-accent-soft)] text-[var(--qd-accent)]'
              : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <Phone className="w-3.5 h-3.5" />
          By Calling Number
        </button>
      </div>

      <form onSubmit={handleUpdatePassword} className="space-y-4">
        {method === 'email' ? (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-700">
              Account Email ID
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                required
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="flex-1 px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
              />
              {hasRealFirebaseAuthEmail && (
                <button
                  type="button"
                  disabled={busy || resetEmailCooldown > 0}
                  onClick={handleSendResetEmail}
                  className="px-4 py-2.5 border border-[var(--qd-accent)] text-[var(--qd-accent)] hover:bg-[var(--qd-accent-soft)] disabled:opacity-60 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {busyAction === 'send_email'
                    ? 'Sending Link...'
                    : resetEmailCooldown > 0
                      ? `Resend in ${resetEmailCooldown}s`
                      : 'Send Reset Email Link'}
                </button>
              )}
            </div>
            {!hasRealFirebaseAuthEmail ? (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                This account signs in using your Calling Number rather than an Email login. Switch to <strong>By Calling Number</strong> above to reset your password via 6-digit SMS OTP or Current Password.
              </p>
            ) : !hasPasswordProvider && authProvider === 'google' ? (
              <p className="text-[11px] text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] rounded-lg px-3 py-2">
                You signed in with Google. You can click <strong>Send Reset Email Link</strong> above or enter a new password below and tap <strong>Reset Password via Email</strong> to set a password.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            {otpAvailable && authProvider !== 'phone' && (
              <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => {
                    setPhoneVerifyMode('otp');
                    setNotice(null);
                  }}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    phoneVerifyMode === 'otp'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  6-Digit SMS OTP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhoneVerifyMode('password');
                    clearRecaptcha();
                    setOtpConfirmation(null);
                    setNotice(null);
                  }}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                    phoneVerifyMode === 'password'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Current Password
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700">
                Registered Calling Number (All Countries)
              </label>
              <CallingNumberInput
                countryIso={phoneCountryIso}
                nationalNumber={phoneNational}
                onChangeCountryIso={setPhoneCountryIso}
                onChangeNationalNumber={setPhoneNational}
                disabled={busy || (isPhoneOtpActive && Boolean(otpConfirmation))}
              />
              {!user.phone?.trim() && (
                <p className="text-[11px] text-zinc-500">
                  No calling number saved yet — verifying will also save this calling number on your account.
                </p>
              )}
            </div>
            <div ref={recaptchaContainerRef} />
          </div>
        )}

        {isPhoneOtpActive ? (
          otpConfirmation ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-zinc-700">
                    6-Digit SMS OTP
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      clearRecaptcha();
                      setOtpConfirmation(null);
                      setOtpSentTo('');
                      setOtpCode('');
                      setNotice(null);
                    }}
                    className="text-[11px] font-semibold text-[var(--qd-accent)] hover:underline cursor-pointer"
                  >
                    Resend
                  </button>
                </div>
                <div className="relative">
                  <MessageSquare className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full pl-8 pr-3 py-2 text-sm font-mono-tabular tracking-widest border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  New Password
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  autoComplete="new-password"
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    className="w-full px-3.5 pr-9 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords((p) => !p)}
                    aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-500">
              We will text a 6-digit verification code to your calling number so you can set a new password without needing your old one.
            </p>
          )
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {authProvider === 'password' ? (
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Current Password
                </label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    autoComplete="current-password"
                    className="w-full pl-8 pr-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                  />
                </div>
              </div>
            ) : authProvider === 'google' ? (
              <div className="sm:col-span-3 text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-lg p-3">
                Signed in via Google. Confirming below will open a quick Google verification popup to set or reset a password on your account.
              </div>
            ) : (
              <div className="sm:col-span-3 text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-lg p-3">
                Signed in via Phone SMS OTP. Switch to <strong>By Calling Number</strong> above to verify a 6-digit SMS OTP and set a password for your account.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                New Password
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 6 characters"
                autoComplete="new-password"
                className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Confirm New Password
              </label>
              <div className="relative">
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  autoComplete="new-password"
                  className="w-full px-3.5 pr-9 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswords((p) => !p)}
                  aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {notice && (
          <div
            className={`text-xs font-medium px-3 py-2 rounded-lg border ${
              notice.kind === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {notice.text}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-semibold rounded-lg cursor-pointer"
        >
          {busyAction === 'send_otp'
            ? 'Sending 6-Digit SMS OTP...'
            : busyAction === 'update'
              ? 'Updating Password...'
              : isPhoneOtpActive
                ? otpConfirmation
                  ? 'Verify 6-Digit OTP & Update Password'
                  : 'Send 6-Digit SMS OTP'
                : method === 'phone'
                  ? 'Reset Password via Calling Number'
                  : 'Reset Password via Email'}
        </button>
      </form>
    </div>
  );
}

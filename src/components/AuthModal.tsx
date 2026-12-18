import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RecaptchaVerifier,
  type ApplicationVerifier,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  fetchEmailPasswordProviderStatus,
  fetchOtpProviderAvailability,
  requestAccountVerificationOtp,
  verifyAccountVerificationOtp,
  type EmailPasswordProviderStatus,
  type OtpProviderAvailability,
} from '../lib/authOtpClient';
import {
  detectDefaultCountryIso,
  validateInternationalCallingNumber,
} from '../lib/callingCodes';
import { applyAuthPersistence, auth } from '../lib/firebase';
import { BrandLogo } from './BrandLogo';
import { CallingNumberInput } from './CallingNumberInput';
import { PWAInstallButton } from './PWAInstallButton';
import type { Prize } from '../types/draw';

const REMEMBER_ME_STORAGE_KEY = 'qismatdraw_remember_me';
const REMEMBERED_LOGIN_STORAGE_KEY = 'qismatdraw_remembered_login';

interface RememberedLoginInfo {
  authMethod: 'email' | 'phone';
  email?: string;
  countryIso?: string;
  callingNumber?: string;
}

function readRememberMePreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(REMEMBER_ME_STORAGE_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

function readRememberedLoginInfo(): RememberedLoginInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(REMEMBERED_LOGIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedLoginInfo>;
    if (parsed && (parsed.authMethod === 'email' || parsed.authMethod === 'phone')) {
      return {
        authMethod: parsed.authMethod,
        email: typeof parsed.email === 'string' ? parsed.email : undefined,
        countryIso: typeof parsed.countryIso === 'string' ? parsed.countryIso : undefined,
        callingNumber: typeof parsed.callingNumber === 'string' ? parsed.callingNumber : undefined,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function persistRememberedLogin(remember: boolean, info?: RememberedLoginInfo): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMEMBER_ME_STORAGE_KEY, remember ? 'true' : 'false');
    if (remember && info) {
      window.localStorage.setItem(REMEMBERED_LOGIN_STORAGE_KEY, JSON.stringify(info));
    } else if (!remember) {
      window.localStorage.removeItem(REMEMBERED_LOGIN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface AuthPromoContext {
  prize?: Prize | null;
  quantity?: number;
  isCartCheckout?: boolean;
  formatMoney?: (amountPkr: number) => string;
}

interface RegistrationVerificationMeta {
  channel: 'email' | 'sms' | 'whatsapp' | 'firebase_email_link' | 'direct';
  verificationToken?: string;
}

interface AuthModalProps {
  isOpen: boolean;
  inline?: boolean;
  initialMode: 'login' | 'register' | 'calling-number';
  initialAuthMethod?: 'email' | 'phone';
  initialEmail?: string;
  initialCountryIso?: string;
  initialCallingNumber?: string;
  initialResetOobCode?: string;
  promoContext?: AuthPromoContext | null;
  onClose: () => void;
  onSignOut?: () => void;
  onGoogleSignIn: () => Promise<{ needsCallingNumber: boolean }>;
  onEmailSignIn: (email: string, password: string) => Promise<{ needsCallingNumber: boolean }>;
  onPhoneSignIn: (callingNumber: string, password: string) => Promise<void>;
  onEmailRegister: (
    fullName: string,
    callingNumber: string,
    email: string,
    password: string,
    verificationMeta?: RegistrationVerificationMeta
  ) => Promise<void>;
  onPhoneRegister: (
    fullName: string,
    callingNumber: string,
    password: string,
    optionalEmail?: string,
    verificationMeta?: RegistrationVerificationMeta
  ) => Promise<void>;
  onSendRegisterPhoneOtp?: (
    callingNumber: string,
    verifier: ApplicationVerifier
  ) => Promise<ConfirmationResult>;
  onCompletePhoneOtpRegister?: (params: {
    confirmation: ConfirmationResult;
    otpCode: string;
    fullName: string;
    callingNumber: string;
    authMethod: 'email' | 'phone';
    email: string;
    optionalEmail?: string;
    password: string;
  }) => Promise<void>;
  onSaveCallingNumber: (callingNumber: string) => Promise<void>;
  onPasswordReset: (email: string) => Promise<void>;
  onConfirmEmailResetCode?: (rawCodeOrUrl: string, newPassword: string) => Promise<string>;
  onPhonePasswordReset: (
    callingNumber: string,
    currentPassword: string,
    newPassword: string
  ) => Promise<void>;
  onSendPhoneResetOtp?: (
    callingNumber: string,
    verifier: ApplicationVerifier
  ) => Promise<ConfirmationResult>;
  onConfirmPhoneResetOtp?: (
    confirmation: ConfirmationResult,
    otpCode: string,
    newPassword: string,
    callingNumber: string
  ) => Promise<string>;
}

function formatAuthError(
  err: unknown,
  authMethod: 'email' | 'phone',
  isOtpFlow = false
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';

  if (code === 'auth/expired-action-code') {
    return 'This reset link or code has expired (some email scanners pre-open reset links automatically). Request a fresh reset email and open only the newest one, or reset using 6-digit SMS OTP.';
  }
  if (code === 'auth/invalid-action-code') {
    return 'This password reset code is invalid or was already used. Request a new reset email or switch to "By Calling Number" → 6-Digit SMS OTP.';
  }
  if (code === 'auth/invalid-verification-code') {
    return 'Incorrect 6-digit SMS OTP code. Please check the SMS message on your phone and try again.';
  }
  if (code === 'auth/code-expired') {
    return 'This SMS OTP code has expired. Tap "Resend OTP" to request a fresh 6-digit code.';
  }
  if (code === 'auth/missing-phone-number' || code === 'auth/invalid-phone-number') {
    return 'Please enter a valid international calling number with country dial code.';
  }
  if (code === 'auth/billing-not-enabled') {
    return 'SMS verification is temporarily unavailable. Please switch to Email verification or sign in with Google.';
  }
  if (code === 'auth/quota-exceeded') {
    return 'SMS verification limit reached temporarily. Please try again later or verify using Email.';
  }
  if (code === 'auth/captcha-check-failed' || code === 'auth/invalid-app-credential') {
    return 'Security verification failed. Please refresh the page and try again.';
  }
  if (code === 'auth/unauthorized-domain' || code === 'auth/unauthorized-continue-uri') {
    return 'Unable to complete verification from this address. Please refresh and try again.';
  }
  if (code === 'auth/phone-only-account') {
    return err instanceof Error && err.message
      ? err.message
      : 'This account signs in with Calling Number. Switch to "By Mobile No." to reset via 6-digit SMS OTP or Current Password.';
  }
  if (code === 'auth/password-login-disabled' || code === 'auth/admin-only-operation') {
    return 'Email & Mobile Password sign-in/sign-up is not active yet. Please tap "Continue with Google" below for instant access.';
  }
  if (code === 'auth/operation-not-allowed') {
    if (isOtpFlow) {
      return 'SMS OTP verification is not active yet. Please verify by Email or tap "Continue with Google" below.';
    }
    return 'Email & Mobile Password sign-in/sign-up is not active yet. Please tap "Continue with Google" below for instant access.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return authMethod === 'phone'
      ? 'Invalid mobile number or password. Check your country code & password, or sign in with your registered Email ID.'
      : 'Invalid email ID or password. Check your details, or sign in with your registered Mobile Number.';
  }
  if (code === 'auth/email-already-in-use') {
    return authMethod === 'phone'
      ? 'This calling number or recovery email is already registered. Switch to Login to sign in, or leave Recovery Email blank for a mobile-only account.'
      : 'An account with this email ID already exists. Switch to Login → By Email to sign in.';
  }
  if (code === 'auth/credential-already-in-use') {
    return 'This phone number or email is already linked to an existing account. Please sign in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Please choose at least 6 characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled. Please contact support.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while reaching the authentication server. Please check your internet connection and retry.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in was closed before completing. Tap Continue with Google to try again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'A sign-in window is already open. Please complete sign-in there or try again.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in method. Please sign in with Google or your original method.';
  }
  if (code === 'auth/missing-continue-uri') {
    return 'Verification redirect configuration is unavailable right now. Please tap "Continue with Google" below.';
  }
  if (code === 'auth/web-storage-unsupported') {
    return 'Browser storage is blocked in this window. Please open QismatDraw in Chrome or Safari and try again.';
  }
  if (code === 'auth/internal-error') {
    return 'Authentication service encountered a temporary error. Please try again in a moment.';
  }
  if (err instanceof Error && err.message) {
    const upper = err.message.toUpperCase();
    if (upper.includes('PASSWORD_LOGIN_DISABLED') || upper.includes('ADMIN_ONLY_OPERATION')) {
      return 'Email & Mobile Password sign-in/sign-up is not active yet. Please tap "Continue with Google" below for instant access.';
    }
    if (!err.message.startsWith('Firebase: Error (')) {
      return err.message;
    }
  }
  return 'Authentication failed. Please try again.';
}

export function AuthModal({
  isOpen,
  inline = false,
  initialMode,
  initialAuthMethod = 'email',
  initialEmail = '',
  initialCountryIso = '',
  initialCallingNumber = '',
  initialResetOobCode = '',
  promoContext = null,
  onClose,
  onSignOut,
  onGoogleSignIn,
  onEmailSignIn,
  onPhoneSignIn,
  onEmailRegister,
  onPhoneRegister,
  onSendRegisterPhoneOtp,
  onCompletePhoneOtpRegister,
  onSaveCallingNumber,
  onPasswordReset,
  onConfirmEmailResetCode,
  onPhonePasswordReset,
  onSendPhoneResetOtp,
  onConfirmPhoneResetOtp,
}: AuthModalProps) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<'login' | 'register' | 'calling-number' | 'reset'>(initialMode);
  const [authMethod, setAuthMethod] = useState<'email' | 'phone'>('email');
  const [fullName, setFullName] = useState('');
  const [countryIso, setCountryIso] = useState<string>(() => detectDefaultCountryIso());
  const [callingNumber, setCallingNumber] = useState('');
  const [email, setEmail] = useState('');
  const [optionalEmail, setOptionalEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState<boolean>(readRememberMePreference);

  // New-user OTP & Firebase provider verification state
  const [otpProviders, setOtpProviders] = useState<OtpProviderAvailability>({
    email: false,
    sms: false,
    whatsapp: false,
  });
  const [fbProviders, setFbProviders] = useState<EmailPasswordProviderStatus>({
    emailPasswordEnabled: true,
    code: 'UNKNOWN',
    phoneAuthEnabled: true,
    phoneCode: 'UNKNOWN',
  });
  const [registerVerifyChannel, setRegisterVerifyChannel] = useState<'direct' | 'email' | 'mobile'>('email');
  const [registerStep, setRegisterStep] = useState<'details' | 'otp'>('details');
  const [regOtpMode, setRegOtpMode] = useState<'server_email' | 'server_sms' | 'firebase_sms' | null>(null);
  const [regOtpChallengeId, setRegOtpChallengeId] = useState('');
  const [regOtpTarget, setRegOtpTarget] = useState('');
  const [regOtpMaskedTarget, setRegOtpMaskedTarget] = useState('');
  const [regOtpCode, setRegOtpCode] = useState('');
  const [regPhoneConfirmation, setRegPhoneConfirmation] = useState<ConfirmationResult | null>(null);
  const [regOtpCooldown, setRegOtpCooldown] = useState(0);
  const [emailOtpUnavailable, setEmailOtpUnavailable] = useState(false);

  // Email reset code/link confirmation state
  const [emailResetStep, setEmailResetStep] = useState<'request' | 'confirm'>('request');
  const [emailResetCodeInput, setEmailResetCodeInput] = useState('');
  const [resetEmailCooldown, setResetEmailCooldown] = useState(0);
  const [resetEmailSentTo, setResetEmailSentTo] = useState('');
  const [phoneOnlyResetHint, setPhoneOnlyResetHint] = useState(false);

  // Phone OTP reset state
  const [phoneResetFlow, setPhoneResetFlow] = useState<'otp' | 'password'>('password');
  const [phoneOtpConfirmation, setPhoneOtpConfirmation] = useState<ConfirmationResult | null>(null);
  const [phoneOtpSentTo, setPhoneOtpSentTo] = useState('');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');

  const [loadingMethod, setLoadingMethod] = useState<
    'submit' | 'google' | 'reset' | 'phone' | 'otp_resend' | 'fallback_link' | null
  >(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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

  const resetRegisterOtpState = useCallback(() => {
    clearRecaptcha();
    setRegisterStep('details');
    setRegOtpMode(null);
    setRegOtpChallengeId('');
    setRegOtpTarget('');
    setRegOtpMaskedTarget('');
    setRegOtpCode('');
    setRegPhoneConfirmation(null);
    setEmailOtpUnavailable(false);
  }, [clearRecaptcha]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void Promise.all([
      fetchOtpProviderAvailability(),
      fetchEmailPasswordProviderStatus(true),
    ]).then(([otpAvail, fbStatus]) => {
      if (!active) return;
      setOtpProviders(otpAvail);
      setFbProviders(fbStatus);
      const smsAvailable = otpAvail.sms || fbStatus.phoneAuthEnabled;
      if (!smsAvailable) {
        setRegisterVerifyChannel((prev) =>
          prev === 'mobile' ? (authMethod === 'phone' ? 'direct' : 'email') : prev
        );
      }
      if (!fbStatus.phoneAuthEnabled) {
        setPhoneResetFlow((prev) => (prev === 'otp' ? 'password' : prev));
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, authMethod]);

  useEffect(() => {
    if (regOtpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setRegOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [regOtpCooldown]);

  useEffect(() => {
    if (resetEmailCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResetEmailCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetEmailCooldown]);

  useEffect(() => {
    if (isOpen) {
      resetRegisterOtpState();
      setPhoneOtpConfirmation(null);
      setPhoneOtpSentTo('');
      setPhoneOtpCode('');
      setResetEmailSentTo('');
      setPhoneOnlyResetHint(false);
      setError('');
      setPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      if (initialResetOobCode) {
        setMode('reset');
        setAuthMethod('email');
        setEmailResetStep('confirm');
        setEmailResetCodeInput(initialResetOobCode);
        setNotice('Reset code detected from your link. Enter your new password below to complete the reset.');
      } else {
        setMode(initialMode);
        const savedRemember = readRememberMePreference();
        setRememberMe(savedRemember);
        const savedLogin = savedRemember ? readRememberedLoginInfo() : null;
        const hasExplicitPrefill = Boolean(initialEmail || initialCallingNumber);

        const resolvedAuthMethod =
          !hasExplicitPrefill && initialMode === 'login' && savedLogin
            ? savedLogin.authMethod
            : initialAuthMethod;
        setAuthMethod(resolvedAuthMethod);
        const smsActive = otpProviders.sms || fbProviders.phoneAuthEnabled;
        setRegisterVerifyChannel(
          resolvedAuthMethod === 'phone' ? (smsActive ? 'mobile' : 'direct') : 'email'
        );
        setPhoneResetFlow(fbProviders.phoneAuthEnabled ? 'otp' : 'password');
        if (initialCountryIso) {
          setCountryIso(initialCountryIso);
        } else if (!hasExplicitPrefill && savedLogin?.countryIso) {
          setCountryIso(savedLogin.countryIso);
        }
        if (initialCallingNumber) {
          setCallingNumber(initialCallingNumber);
        } else if (!hasExplicitPrefill && savedLogin?.callingNumber) {
          setCallingNumber(savedLogin.callingNumber);
        }
        if (initialEmail) {
          setEmail(initialEmail);
        } else if (!hasExplicitPrefill && savedLogin?.email) {
          setEmail(savedLogin.email);
        }
        setEmailResetStep('request');
        setEmailResetCodeInput('');
        setNotice('');
      }
    } else {
      resetRegisterOtpState();
    }
  }, [
    isOpen,
    initialMode,
    initialAuthMethod,
    initialEmail,
    initialCountryIso,
    initialCallingNumber,
    initialResetOobCode,
    otpProviders.sms,
    fbProviders.phoneAuthEnabled,
    resetRegisterOtpState,
  ]);

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, [clearRecaptcha]);

  useEffect(() => {
    if (!isOpen || inline) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, inline, onClose]);

  if (!isOpen) return null;

  const smsOtpAvailable = otpProviders.sms || fbProviders.phoneAuthEnabled;

  const validateRegisterInputs = (verifyChannel: 'direct' | 'email' | 'mobile') => {
    if (fullName.trim().length < 2) {
      throw new Error('Please enter your full name (at least 2 characters).');
    }
    const { e164: validPhone } = validateInternationalCallingNumber(countryIso, callingNumber);
    const activeEmail = (authMethod === 'email' ? email : optionalEmail).trim();
    const needsEmail = authMethod === 'email' || verifyChannel === 'email';
    if (needsEmail && (!activeEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(activeEmail))) {
      throw new Error('Please enter a valid email address for your account.');
    }
    if (!needsEmail && activeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(activeEmail)) {
      throw new Error('Please enter a valid recovery email address, or leave it blank.');
    }
    if (password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }
    return { validPhone, activeEmail };
  };

  const dispatchRegisterOtp = async (verifyChannel: 'email' | 'mobile') => {
    const { validPhone, activeEmail } = validateRegisterInputs(verifyChannel);
    setEmailOtpUnavailable(false);

    if (verifyChannel === 'email') {
      const otpResp = await requestAccountVerificationOtp({
        channel: 'email',
        target: activeEmail,
        fullName: fullName.trim(),
        purpose: 'register',
      });
      if (!otpResp.ok) {
        if (otpResp.code === 'EMAIL_OTP_NOT_CONFIGURED') {
          setEmailOtpUnavailable(true);
          setError('');
          setNotice(
            'Choose Mobile SMS OTP or tap Verify via Email Link below to finish creating your account.'
          );
          return false;
        }
        if (otpResp.retryAfterSeconds) {
          setRegOtpCooldown(otpResp.retryAfterSeconds);
        }
        throw new Error(otpResp.error);
      }

      setRegOtpMode('server_email');
      setRegOtpChallengeId(otpResp.challengeId);
      setRegOtpTarget(activeEmail.toLowerCase());
      setRegOtpMaskedTarget(otpResp.maskedTarget);
      setRegOtpCode('');
      setRegPhoneConfirmation(null);
      setRegisterStep('otp');
      setRegOtpCooldown(otpResp.cooldownSeconds || 45);
      setNotice(
        `6-digit verification OTP sent to ${otpResp.maskedTarget}. Check your Inbox or Spam/Junk folder and enter the code below.`
      );
      return true;
    }

    // Mobile Number OTP: prefer server Twilio SMS if configured, otherwise Firebase Phone Auth SMS OTP
    if (otpProviders.sms) {
      const smsResp = await requestAccountVerificationOtp({
        channel: 'sms',
        target: validPhone,
        fullName: fullName.trim(),
        purpose: 'register',
      });
      if (smsResp.ok) {
        setRegOtpMode('server_sms');
        setRegOtpChallengeId(smsResp.challengeId);
        setRegOtpTarget(validPhone);
        setRegOtpMaskedTarget(smsResp.maskedTarget);
        setRegOtpCode('');
        setRegPhoneConfirmation(null);
        setRegisterStep('otp');
        setRegOtpCooldown(smsResp.cooldownSeconds || 45);
        setNotice(`6-digit SMS OTP sent to ${smsResp.maskedTarget}. Enter the code below to verify your account.`);
        return true;
      }
      if (smsResp.code !== 'SMS_OTP_NOT_CONFIGURED') {
        if (smsResp.retryAfterSeconds) setRegOtpCooldown(smsResp.retryAfterSeconds);
        throw new Error(smsResp.error);
      }
    }

    if (!fbProviders.phoneAuthEnabled) {
      throw Object.assign(new Error('SMS OTP verification is not active yet.'), {
        code: 'auth/operation-not-allowed',
      });
    }
    if (!onSendRegisterPhoneOtp) {
      throw new Error('Mobile SMS OTP service is not configured.');
    }
    const containerEl = recaptchaContainerRef.current;
    if (!containerEl) {
      throw new Error('Security verification container is not ready. Please try again.');
    }
    clearRecaptcha();
    const verifier = new RecaptchaVerifier(auth, containerEl, { size: 'invisible' });
    recaptchaVerifierRef.current = verifier;
    try {
      const confirmation = await onSendRegisterPhoneOtp(validPhone, verifier);
      setRegOtpMode('firebase_sms');
      setRegPhoneConfirmation(confirmation);
      setRegOtpChallengeId('');
      setRegOtpTarget(validPhone);
      setRegOtpMaskedTarget(validPhone);
      setRegOtpCode('');
      setRegisterStep('otp');
      setRegOtpCooldown(45);
      setNotice(`6-digit SMS OTP sent to ${validPhone}. Enter the code below to complete account verification.`);
      return true;
    } catch (smsErr) {
      clearRecaptcha();
      throw smsErr;
    }
  };

  const handleFallbackFirebaseEmailLinkRegister = async () => {
    setError('');
    setNotice('');
    setLoadingMethod('fallback_link');
    try {
      const { validPhone, activeEmail } = validateRegisterInputs('email');
      if (authMethod === 'email') {
        await onEmailRegister(fullName, validPhone, activeEmail, password, {
          channel: 'firebase_email_link',
        });
      } else {
        await onPhoneRegister(fullName, validPhone, password, activeEmail, {
          channel: 'firebase_email_link',
        });
      }
      setPassword('');
      resetRegisterOtpState();
      onClose();
    } catch (err) {
      setError(formatAuthError(err, authMethod));
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleResendRegisterOtp = async () => {
    if (regOtpCooldown > 0) return;
    setError('');
    setNotice('');
    setLoadingMethod('otp_resend');
    const otpChannel: 'email' | 'mobile' = registerVerifyChannel === 'mobile' ? 'mobile' : 'email';
    try {
      await dispatchRegisterOtp(otpChannel);
    } catch (err) {
      setError(formatAuthError(err, authMethod, otpChannel === 'mobile'));
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoadingMethod('submit');
    const isMobileOtp = mode === 'register' && registerVerifyChannel === 'mobile';
    try {
      if (mode === 'register') {
        if (!fbProviders.emailPasswordEnabled) {
          throw Object.assign(new Error('Email/Password sign-up is currently disabled.'), {
            code: 'auth/admin-only-operation',
          });
        }
        if (registerStep === 'details') {
          if (
            registerVerifyChannel === 'direct' ||
            (registerVerifyChannel === 'mobile' && !smsOtpAvailable)
          ) {
            const { validPhone, activeEmail } = validateRegisterInputs('direct');
            if (authMethod === 'email') {
              await onEmailRegister(fullName, validPhone, activeEmail, password, {
                channel: 'firebase_email_link',
              });
            } else {
              await onPhoneRegister(fullName, validPhone, password, activeEmail, {
                channel: activeEmail ? 'firebase_email_link' : 'direct',
              });
            }
            setPassword('');
            resetRegisterOtpState();
            onClose();
            return;
          }
          if (registerVerifyChannel === 'email' && !otpProviders.email) {
            const { validPhone, activeEmail } = validateRegisterInputs('email');
            if (authMethod === 'email') {
              await onEmailRegister(fullName, validPhone, activeEmail, password, {
                channel: 'firebase_email_link',
              });
            } else {
              await onPhoneRegister(fullName, validPhone, password, activeEmail, {
                channel: 'firebase_email_link',
              });
            }
            setPassword('');
            resetRegisterOtpState();
            onClose();
            return;
          }
          await dispatchRegisterOtp(registerVerifyChannel);
          return;
        }

        const cleanCode = regOtpCode.replace(/\s+/g, '');
        if (!/^\d{6}$/.test(cleanCode)) {
          throw new Error('Please enter the 6-digit verification OTP code.');
        }

        const { validPhone, activeEmail } = validateRegisterInputs(registerVerifyChannel);

        if (regOtpMode === 'firebase_sms') {
          if (!regPhoneConfirmation || !onCompletePhoneOtpRegister) {
            throw new Error('SMS OTP session expired. Please request a fresh 6-digit code.');
          }
          await onCompletePhoneOtpRegister({
            confirmation: regPhoneConfirmation,
            otpCode: cleanCode,
            fullName,
            callingNumber: validPhone,
            authMethod,
            email: authMethod === 'email' ? activeEmail : '',
            optionalEmail: authMethod === 'phone' ? optionalEmail : '',
            password,
          });
        } else if (regOtpMode === 'server_email' || regOtpMode === 'server_sms') {
          const channel = regOtpMode === 'server_email' ? 'email' : 'sms';
          const verifyResp = await verifyAccountVerificationOtp({
            challengeId: regOtpChallengeId,
            channel,
            target: regOtpTarget,
            code: cleanCode,
          });
          if (!verifyResp.ok) {
            throw new Error(verifyResp.error);
          }
          if (authMethod === 'email') {
            await onEmailRegister(fullName, validPhone, activeEmail, password, {
              channel,
              verificationToken: verifyResp.verificationToken,
            });
          } else {
            await onPhoneRegister(fullName, validPhone, password, activeEmail || optionalEmail, {
              channel,
              verificationToken: verifyResp.verificationToken,
            });
          }
        } else {
          throw new Error('Verification session expired. Please request a new OTP code.');
        }

        resetRegisterOtpState();
      } else {
        if (!fbProviders.emailPasswordEnabled) {
          throw Object.assign(new Error('Email/Password sign-in is currently disabled.'), {
            code: 'auth/password-login-disabled',
          });
        }
        await applyAuthPersistence(rememberMe);
        if (authMethod === 'email') {
          const result = await onEmailSignIn(email, password);
          persistRememberedLogin(rememberMe, {
            authMethod: 'email',
            email: email.trim(),
          });
          if (result.needsCallingNumber) {
            setPassword('');
            setMode('calling-number');
            setNotice('Signed in! Please add your calling number below so we can call you with winning prize details.');
            return;
          }
        } else {
          const { e164: validPhone } = validateInternationalCallingNumber(countryIso, callingNumber);
          await onPhoneSignIn(validPhone, password);
          persistRememberedLogin(rememberMe, {
            authMethod: 'phone',
            countryIso,
            callingNumber: callingNumber.trim(),
          });
        }
      }
      setPassword('');
      onClose();
    } catch (err) {
      setError(formatAuthError(err, authMethod, isMobileOtp));
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleCallingNumberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoadingMethod('phone');
    try {
      const { e164: validPhone } = validateInternationalCallingNumber(countryIso, callingNumber);
      await onSaveCallingNumber(validPhone);
      onClose();
    } catch (err) {
      setError(formatAuthError(err, 'phone'));
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setPhoneOnlyResetHint(false);
    setLoadingMethod('reset');
    const isOtpFlow = authMethod === 'phone' && phoneResetFlow === 'otp';
    try {
      if (authMethod === 'email') {
        if (emailResetStep === 'confirm') {
          if (!onConfirmEmailResetCode) {
            throw new Error('In-app reset code confirmation is not configured.');
          }
          if (!emailResetCodeInput.trim()) {
            throw new Error('Please paste the reset code or full link from your email.');
          }
          if (newPassword.length < 6) {
            throw new Error('New password must be at least 6 characters.');
          }
          if (newPassword !== confirmNewPassword) {
            throw new Error('New password and confirmation do not match.');
          }
          const msg = await onConfirmEmailResetCode(emailResetCodeInput, newPassword);
          setNewPassword('');
          setConfirmNewPassword('');
          setEmailResetCodeInput('');
          setEmailResetStep('request');
          setMode('login');
          setNotice(msg);
          return;
        }

        const cleanResetEmail = email.trim().toLowerCase();
        if (!cleanResetEmail || !cleanResetEmail.includes('@')) {
          throw new Error('Please enter a valid email address to receive your reset link.');
        }
        if (resetEmailCooldown > 0) {
          throw new Error(`Please wait ${resetEmailCooldown}s before requesting another reset email (requesting too quickly invalidates the previous link).`);
        }
        await onPasswordReset(cleanResetEmail);
        setEmail(cleanResetEmail);
        setResetEmailSentTo(cleanResetEmail);
        setResetEmailCooldown(45);
        setNotice(
          `Password reset email requested for ${cleanResetEmail}. Check your Inbox, Spam/Junk, and Promotions folders.`
        );
      } else if (phoneResetFlow === 'otp') {
        const { e164: validPhone } = validateInternationalCallingNumber(countryIso, callingNumber);

        if (!phoneOtpConfirmation) {
          if (!fbProviders.phoneAuthEnabled) {
            throw Object.assign(new Error('SMS OTP verification is not active yet.'), {
              code: 'auth/operation-not-allowed',
            });
          }
          if (!onSendPhoneResetOtp) {
            throw new Error('SMS OTP service is not configured.');
          }
          const containerEl = recaptchaContainerRef.current;
          if (!containerEl) {
            throw new Error('Security verification container is not ready. Please try again.');
          }
          clearRecaptcha();
          const verifier = new RecaptchaVerifier(auth, containerEl, {
            size: 'invisible',
          });
          recaptchaVerifierRef.current = verifier;
          try {
            const confirmation = await onSendPhoneResetOtp(validPhone, verifier);
            setPhoneOtpConfirmation(confirmation);
            setPhoneOtpSentTo(validPhone);
            setPhoneOtpCode('');
            setNotice(`6-digit SMS OTP sent to ${validPhone}. Enter the code and set your new password.`);
          } catch (otpSendErr) {
            clearRecaptcha();
            throw otpSendErr;
          }
        } else {
          if (!onConfirmPhoneResetOtp) {
            throw new Error('SMS OTP confirmation is not configured.');
          }
          const cleanOtp = phoneOtpCode.replace(/\s+/g, '');
          if (!/^\d{6}$/.test(cleanOtp)) {
            throw new Error('Please enter the 6-digit OTP code sent via SMS.');
          }
          if (newPassword.length < 6) {
            throw new Error('New password must be at least 6 characters.');
          }
          if (newPassword !== confirmNewPassword) {
            throw new Error('New password and confirmation do not match.');
          }
          await onConfirmPhoneResetOtp(
            phoneOtpConfirmation,
            cleanOtp,
            newPassword,
            phoneOtpSentTo || validPhone
          );
          clearRecaptcha();
          setPhoneOtpConfirmation(null);
          setPhoneOtpSentTo('');
          setPhoneOtpCode('');
          setNewPassword('');
          setConfirmNewPassword('');
          onClose();
        }
      } else {
        const { e164: validPhone } = validateInternationalCallingNumber(countryIso, callingNumber);
        if (!password) {
          throw new Error('Please enter your current password.');
        }
        if (newPassword.length < 6) {
          throw new Error('New password must be at least 6 characters.');
        }
        if (newPassword !== confirmNewPassword) {
          throw new Error('New password and confirmation do not match.');
        }
        await onPhonePasswordReset(validPhone, password, newPassword);
        setPassword('');
        setNewPassword('');
        setConfirmNewPassword('');
        onClose();
      }
    } catch (err) {
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (errCode === 'auth/phone-only-account') {
        setPhoneOnlyResetHint(true);
      }
      setError(formatAuthError(err, authMethod, isOtpFlow));
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleGoogleContinue = async () => {
    setError('');
    setNotice('');
    setLoadingMethod('google');
    try {
      await applyAuthPersistence(mode === 'login' ? rememberMe : true);
      if (mode === 'login') {
        persistRememberedLogin(rememberMe);
      }
      const result = await onGoogleSignIn();
      if (result.needsCallingNumber) {
        setMode('calling-number');
        setNotice('Signed in with Google! Please add your calling number below so we can contact you with winning prize details.');
      } else {
        onClose();
      }
    } catch (err) {
      setError(formatAuthError(err, 'email'));
    } finally {
      setLoadingMethod(null);
    }
  };

  const busy = loadingMethod !== null;

  void promoContext;

  const headerActionTitle =
    mode === 'calling-number'
      ? 'CALLING NUMBER'
      : mode === 'reset'
        ? 'RESET PASSWORD'
        : mode === 'login'
          ? 'LOGIN'
          : registerStep === 'otp'
            ? 'VERIFY OTP'
            : 'SIGN UP NOW';

  const wrapCard = (node: React.ReactNode) => {
    if (inline) {
      return <>{node}</>;
    }
    return (
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-[2px] flex flex-col items-center justify-end sm:justify-center p-3 sm:p-4 overflow-y-auto"
      >
        <div className="w-full max-w-[430px] flex flex-col items-center my-auto">
          {node}
          <p className="mt-3 text-center text-[11px] sm:text-xs text-white/90 leading-relaxed px-4">
            Sign in with Email or Mobile Number &amp; Password, or create your Qismat Draw account.
          </p>
        </div>
      </div>
    );
  };

  const cardContent = (
    <div
      role={inline ? undefined : 'dialog'}
      aria-modal={inline ? undefined : true}
      aria-label="Qismat Draw Login and Sign Up"
      className={
        inline
          ? 'bg-white border border-zinc-200 rounded-[28px] w-full flex flex-col overflow-hidden shadow-sm'
          : 'bg-white rounded-[28px] w-full max-h-[86dvh] flex flex-col overflow-hidden shadow-2xl'
      }
    >
      {/* Top Coral-Rose Brand Header with Qismat Draw */}
      <div className="shrink-0 relative bg-gradient-to-br from-[#FF2A6D] via-[#FA265A] to-[#F43F5E] px-5 sm:px-6 pt-3.5 pb-5 text-center">
        <div className="flex items-center justify-end gap-2 mb-1.5 min-h-[36px]">
          <PWAInstallButton variant="auth-corner" />
          {!inline ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close authentication window"
              title="Close window"
              className="min-h-[36px] min-w-[36px] rounded-full bg-black/15 hover:bg-black/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          ) : onSignOut ? (
            <button
              type="button"
              onClick={onSignOut}
              className="text-xs font-semibold text-white/95 hover:text-white underline cursor-pointer"
            >
              Sign Out
            </button>
          ) : null}
        </div>

        <div className="inline-flex items-center justify-center gap-2">
          <BrandLogo size="sm" showWordmark={false} />
          <h2 className="font-display font-black tracking-tight leading-none text-white text-[26px] sm:text-[30px]">
            Qismat Draw
          </h2>
        </div>

        <div className="mt-1.5 font-display font-black tracking-tight leading-none text-white text-[26px] sm:text-[30px]">
          WIN
        </div>

        <div className="mt-1.5 font-display font-black uppercase tracking-tight leading-none text-zinc-950 text-[22px] sm:text-[26px]">
          {headerActionTitle}
        </div>
      </div>

      <div className={inline ? 'p-5 sm:p-6' : 'flex-1 overflow-y-auto px-5 sm:px-6 pt-5 pb-6'}>
        {/* Single Window Login & Sign Up Switcher */}
        {mode !== 'calling-number' && mode !== 'reset' && !(mode === 'register' && registerStep === 'otp') && (
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F1F2F4] rounded-2xl mb-3.5">
            <button
              type="button"
              onClick={() => {
                resetRegisterOtpState();
                setMode('login');
                setError('');
                setNotice('');
              }}
              className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-zinc-950 text-white shadow-sm'
                  : 'text-zinc-700 hover:text-zinc-950'
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => {
                resetRegisterOtpState();
                setMode('register');
                setError('');
                setNotice('');
              }}
              className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-zinc-950 text-white shadow-sm'
                  : 'text-zinc-700 hover:text-zinc-950'
              }`}
            >
              Sign Up
            </button>
          </div>
        )}

        {/* Email / Mobile Method Toggle right on the same page */}
        {mode !== 'calling-number' && !(mode === 'register' && registerStep === 'otp') && (
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F1F2F4] rounded-2xl mb-4">
            <button
              type="button"
              onClick={() => {
                setAuthMethod('email');
                if (mode === 'register') {
                  setRegisterVerifyChannel('email');
                  setEmailOtpUnavailable(false);
                }
                clearRecaptcha();
                setPhoneOtpConfirmation(null);
                setPhoneOnlyResetHint(false);
                setError('');
                setNotice('');
              }}
              className={`min-h-[44px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                authMethod === 'email'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              By Email
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMethod('phone');
                if (mode === 'register') {
                  setRegisterVerifyChannel(smsOtpAvailable ? 'mobile' : 'direct');
                  setEmailOtpUnavailable(false);
                }
                setPhoneOnlyResetHint(false);
                setError('');
                setNotice('');
              }}
              className={`min-h-[44px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                authMethod === 'phone'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              <Phone className="w-3.5 h-3.5 shrink-0" />
              By Mobile No.
            </button>
          </div>
        )}

        {(mode === 'calling-number' || mode === 'reset' || (mode === 'register' && registerStep === 'otp')) && (
          <p className="text-xs text-zinc-600 leading-relaxed mb-4">
            {mode === 'calling-number'
              ? 'Enter an active calling number so our prize team can call you if your ticket wins.'
              : mode === 'reset'
                ? fbProviders.phoneAuthEnabled
                  ? 'Reset your password via Email link, 6-digit SMS OTP, or Current Password.'
                  : 'Reset your password via Email link or your registered Calling Number & Current Password.'
                : 'Enter the 6-digit verification OTP sent to your selected channel to activate your account.'}
          </p>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed space-y-2">
            <div>{error}</div>
            {phoneOnlyResetHint && mode === 'reset' && authMethod === 'email' && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod('phone');
                    setPhoneResetFlow(fbProviders.phoneAuthEnabled ? 'otp' : 'password');
                    setPhoneOnlyResetHint(false);
                    setError('');
                    setNotice('');
                  }}
                  className="px-2.5 py-1 rounded-md bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold cursor-pointer"
                >
                  Switch to By Mobile No.
                </button>
                <button
                  type="button"
                  onClick={handleGoogleContinue}
                  disabled={busy}
                  className="px-2.5 py-1 rounded-md bg-white border border-red-300 hover:bg-red-100 text-red-800 text-[11px] font-bold cursor-pointer"
                >
                  Continue with Google
                </button>
              </div>
            )}
          </div>
        )}

        {notice && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
            {notice}
          </div>
        )}

        {!fbProviders.emailPasswordEnabled &&
          mode !== 'calling-number' &&
          !(mode === 'register' && registerStep === 'otp') &&
          !error && (
            <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] sm:text-xs text-amber-900 leading-relaxed">
              <strong>Instant Sign-In Available:</strong> Email &amp; Mobile Password login/sign-up is not enabled yet. Tap{' '}
              <strong>{mode === 'register' ? 'Sign Up with Google' : 'Continue with Google'}</strong> below for immediate access.
            </div>
          )}

        {mode === 'calling-number' ? (
          <form onSubmit={handleCallingNumberSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Calling Number — All Countries Supported
              </label>
              <CallingNumberInput
                countryIso={countryIso}
                nationalNumber={callingNumber}
                onChangeCountryIso={setCountryIso}
                onChangeNationalNumber={setCallingNumber}
                disabled={busy}
              />
              <p className="text-[11px] text-zinc-500 mt-1.5">
                Select any country code so our prize team can call you with winning ticket confirmation and prize delivery.
              </p>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold rounded-lg transition-colors cursor-pointer"
            >
              {loadingMethod === 'phone' ? 'Saving Calling Number...' : 'Save Calling Number & Continue'}
            </button>
          </form>
        ) : mode === 'reset' ? (
          <>
          <form onSubmit={handleResetPasswordSubmit} className="space-y-3.5">
            {authMethod === 'email' ? (
              emailResetStep === 'request' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Account Email ID (Admin or Client) <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        inputMode="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-1.5 leading-relaxed">
                      We will send a fresh reset link to your email. Open only the latest email — if you registered with your <strong>Mobile Number</strong> instead of Email, switch to <strong>By Mobile No.</strong> above.
                    </p>
                  </div>

                  {resetEmailSentTo && (
                    <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-3 text-[11px] text-zinc-700 space-y-2">
                      <p className="font-semibold text-zinc-900">Not seeing the email after 1–2 minutes?</p>
                      <ul className="list-disc pl-4 space-y-1 text-zinc-600">
                        <li>
                          Check <strong>Spam / Junk</strong>, <strong>Promotions</strong>, and <strong>All Mail</strong> — search for <strong className="break-all">noreply@gen-lang-client-0388443457.firebaseapp.com</strong> or <strong>firebaseapp</strong>.
                        </li>
                        <li>
                          If your account was created with <strong>Mobile Number</strong> or <strong>Google</strong>, Firebase will not send an email password reset link. Use one of the instant options below instead:
                        </li>
                      </ul>
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAuthMethod('phone');
                            setPhoneResetFlow(fbProviders.phoneAuthEnabled ? 'otp' : 'password');
                            setError('');
                            setNotice('');
                          }}
                          className="px-2.5 py-1 rounded-md bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-semibold cursor-pointer"
                        >
                          {fbProviders.phoneAuthEnabled ? 'Reset via 6-Digit SMS OTP' : 'Reset via Mobile No.'}
                        </button>
                        <button
                          type="button"
                          onClick={handleGoogleContinue}
                          disabled={busy}
                          className="px-2.5 py-1 rounded-md bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-[11px] font-semibold cursor-pointer"
                        >
                          Sign In with Google
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Email Reset Code or Full Reset Link <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={emailResetCodeInput}
                        onChange={(e) => setEmailResetCodeInput(e.target.value)}
                        placeholder="Paste oobCode or full https://...oobCode=... URL"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono-tabular border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        New Password <span className="text-red-600">*</span>
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        autoComplete="new-password"
                        className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Confirm Password <span className="text-red-600">*</span>
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Repeat new password"
                        autoComplete="new-password"
                        className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                  >
                    {showPassword ? 'Hide passwords' : 'Show passwords'}
                  </button>
                </div>
              )
            ) : (
              <>
                {fbProviders.phoneAuthEnabled && (
                  <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg w-fit">
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneResetFlow('otp');
                        setError('');
                        setNotice('');
                      }}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                        phoneResetFlow === 'otp'
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      6-Digit SMS OTP
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneResetFlow('password');
                        clearRecaptcha();
                        setPhoneOtpConfirmation(null);
                        setError('');
                        setNotice('');
                      }}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                        phoneResetFlow === 'password'
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Current Password
                    </button>
                  </div>
                )}

                {phoneResetFlow === 'otp' && !fbProviders.phoneAuthEnabled && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 leading-relaxed">
                    Use your current password below to set a new password, or switch to{' '}
                    <strong>By Email</strong> if you added a recovery email.
                  </p>
                )}

                {phoneResetFlow === 'otp' ? (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Calling Number — All Countries Supported <span className="text-red-600">*</span>
                      </label>
                      <CallingNumberInput
                        countryIso={countryIso}
                        nationalNumber={callingNumber}
                        onChangeCountryIso={setCountryIso}
                        onChangeNationalNumber={setCallingNumber}
                        disabled={busy || Boolean(phoneOtpConfirmation)}
                      />
                    </div>

                    {phoneOtpConfirmation && (
                      <>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-semibold text-zinc-700">
                              6-Digit SMS OTP Code <span className="text-red-600">*</span>
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                clearRecaptcha();
                                setPhoneOtpConfirmation(null);
                                setPhoneOtpSentTo('');
                                setPhoneOtpCode('');
                                setError('');
                                setNotice('');
                              }}
                              className="text-[11px] font-semibold text-[var(--qd-accent)] hover:underline cursor-pointer"
                            >
                              Change number / Resend
                            </button>
                          </div>
                          <div className="relative">
                            <MessageSquare className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              required
                              maxLength={6}
                              value={phoneOtpCode}
                              onChange={(e) =>
                                setPhoneOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                              }
                              placeholder="Enter 6-digit OTP"
                              className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono-tabular tracking-widest border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              New Password <span className="text-red-600">*</span>
                            </label>
                            <input
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Min 6 characters"
                              autoComplete="new-password"
                              className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700 mb-1">
                              Confirm Password <span className="text-red-600">*</span>
                            </label>
                            <input
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              value={confirmNewPassword}
                              onChange={(e) => setConfirmNewPassword(e.target.value)}
                              placeholder="Repeat new password"
                              autoComplete="new-password"
                              className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                        >
                          {showPassword ? 'Hide passwords' : 'Show passwords'}
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Registered Calling Number (All Countries) <span className="text-red-600">*</span>
                      </label>
                      <CallingNumberInput
                        countryIso={countryIso}
                        nationalNumber={callingNumber}
                        onChangeCountryIso={setCountryIso}
                        onChangeNationalNumber={setCallingNumber}
                        disabled={busy}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Current Password <span className="text-red-600">*</span>
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter current password"
                        autoComplete="current-password"
                        className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          New Password <span className="text-red-600">*</span>
                        </label>
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Min 6 characters"
                          autoComplete="new-password"
                          className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Confirm Password <span className="text-red-600">*</span>
                        </label>
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Repeat new password"
                          autoComplete="new-password"
                          className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                    >
                      {showPassword ? 'Hide passwords' : 'Show passwords'}
                    </button>
                  </>
                )}
              </>
            )}

            <button
              type="submit"
              disabled={
                busy ||
                (authMethod === 'email' && emailResetStep === 'request' && resetEmailCooldown > 0)
              }
              className="w-full py-3 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold rounded-lg transition-colors cursor-pointer"
            >
              {loadingMethod === 'reset'
                ? 'Processing...'
                : authMethod === 'email'
                  ? emailResetStep === 'confirm'
                    ? 'Verify Code & Reset Password'
                    : resetEmailCooldown > 0
                      ? `Resend Reset Email in ${resetEmailCooldown}s`
                      : resetEmailSentTo
                        ? 'Resend Password Reset Email'
                        : 'Send Password Reset Email'
                  : phoneResetFlow === 'otp'
                    ? phoneOtpConfirmation
                      ? 'Verify 6-Digit OTP & Reset Password'
                      : 'Send 6-Digit SMS OTP'
                    : 'Reset Password with Calling Number'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  clearRecaptcha();
                  setPhoneOtpConfirmation(null);
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className="text-xs font-semibold text-[var(--qd-accent)] hover:underline cursor-pointer"
              >
                Back to Sign In
              </button>
              {authMethod === 'email' ? (
                onConfirmEmailResetCode && (
                  <button
                    type="button"
                    onClick={() => {
                      setEmailResetStep((prev) => (prev === 'request' ? 'confirm' : 'request'));
                      setError('');
                      setNotice('');
                    }}
                    className="text-[11px] font-semibold text-zinc-600 hover:text-zinc-900 hover:underline cursor-pointer"
                  >
                    {emailResetStep === 'request'
                      ? 'Have a reset code / link? Enter here'
                      : 'Request a new reset email instead'}
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    clearRecaptcha();
                    setPhoneOtpConfirmation(null);
                    setAuthMethod('email');
                    setError('');
                    setNotice('');
                  }}
                  className="text-[11px] text-zinc-600 hover:text-zinc-900 hover:underline cursor-pointer"
                >
                  Reset via Email instead?
                </button>
              )}
            </div>
          </form>

          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-zinc-200" />
            </div>
            <div className="relative flex justify-center text-[11px] uppercase">
              <span className="bg-white px-3 text-zinc-400 font-semibold">or</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleGoogleContinue}
            disabled={busy}
            className="w-full min-h-[46px] py-2.5 px-4 bg-white hover:bg-zinc-50 border border-zinc-300 disabled:opacity-60 text-zinc-900 text-sm font-semibold rounded-full transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-[#FF2A6D]" />
            {loadingMethod === 'google' ? 'Verifying with Google...' : 'Continue with Google'}
          </button>
          </>
        ) : (
          <>
            {mode === 'register' && registerStep === 'otp' ? (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] px-3.5 py-3 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[var(--qd-accent)] shrink-0 mt-0.5" />
                  <div className="text-xs text-zinc-700 leading-relaxed">
                    <div className="font-semibold text-zinc-900">
                      {registerVerifyChannel === 'email'
                        ? 'Email OTP Verification'
                        : 'Mobile Number SMS OTP Verification'}
                    </div>
                    <div>
                      Code sent to{' '}
                      <span className="font-mono-tabular font-semibold text-zinc-900">
                        {regOtpMaskedTarget || regOtpTarget}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-zinc-700">
                      6-Digit Verification OTP <span className="text-red-600">*</span>
                    </label>
                    <button
                      type="button"
                      disabled={busy || regOtpCooldown > 0}
                      onClick={handleResendRegisterOtp}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--qd-accent)] hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      {loadingMethod === 'otp_resend'
                        ? 'Sending...'
                        : regOtpCooldown > 0
                          ? `Resend in ${regOtpCooldown}s`
                          : 'Resend OTP'}
                    </button>
                  </div>
                  <div className="relative">
                    <MessageSquare className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      maxLength={6}
                      autoFocus
                      value={regOtpCode}
                      onChange={(e) => setRegOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Enter 6-digit OTP"
                      className="w-full pl-9 pr-3.5 py-3 text-base font-mono-tabular tracking-[0.3em] border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                    />
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1.5">
                    {registerVerifyChannel === 'email'
                      ? 'Check Inbox and Spam/Junk folder. Code is valid for 10 minutes.'
                      : 'Check your SMS messages. Code is valid for 10 minutes.'}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={busy || regOtpCode.length !== 6}
                  className="w-full py-3 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold rounded-lg transition-colors cursor-pointer"
                >
                  {loadingMethod === 'submit'
                    ? 'Verifying & Creating Account...'
                    : 'Verify 6-Digit OTP & Create Account'}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    resetRegisterOtpState();
                    setError('');
                    setNotice('');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Edit details or change verification method
                </button>
              </form>
            ) : (
              <>
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  {mode === 'register' && (
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Full Name
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          minLength={2}
                          maxLength={100}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Ahmed Khan"
                          className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>
                  )}

                  {authMethod === 'email' && (
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Email ID <span className="text-red-600">*</span>
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>
                  )}

                  {(mode === 'register' || authMethod === 'phone') && (
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Calling Number (All Countries) <span className="text-red-600">*</span>{' '}
                        <span className="font-normal text-zinc-500">
                          {authMethod === 'phone'
                            ? '(used to sign in & receive winner call)'
                            : '(for SMS OTP & winning prize notifications)'}
                        </span>
                      </label>
                      <CallingNumberInput
                        countryIso={countryIso}
                        nationalNumber={callingNumber}
                        onChangeCountryIso={setCountryIso}
                        onChangeNationalNumber={setCallingNumber}
                        disabled={busy}
                      />
                    </div>
                  )}

                  {mode === 'register' && authMethod === 'phone' && (
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        {registerVerifyChannel === 'email' ? (
                          <>
                            Verification &amp; Recovery Email <span className="text-red-600">*</span>
                          </>
                        ) : (
                          <>
                            Recovery Email <span className="font-normal text-zinc-500">(Optional)</span>
                          </>
                        )}
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required={registerVerifyChannel === 'email'}
                          autoComplete="email"
                          inputMode="email"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={optionalEmail}
                          onChange={(e) => setOptionalEmail(e.target.value)}
                          placeholder={
                            registerVerifyChannel === 'email'
                              ? 'you@example.com (receives 6-digit OTP)'
                              : 'you@example.com (for receipts & alerts)'
                          }
                          className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-zinc-700">
                        Password
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            clearRecaptcha();
                            setPhoneOtpConfirmation(null);
                            setPhoneOtpSentTo('');
                            setPhoneOtpCode('');
                            setEmailResetStep('request');
                            setEmailResetCodeInput('');
                            setResetEmailSentTo('');
                            setPhoneResetFlow(fbProviders.phoneAuthEnabled ? 'otp' : 'password');
                            setMode('reset');
                            setError('');
                            setNotice('');
                            setNewPassword('');
                            setConfirmNewPassword('');
                          }}
                          disabled={busy}
                          className="text-[11px] font-semibold text-[var(--qd-accent)] hover:underline cursor-pointer"
                        >
                          Forgot / Reset password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? 'Minimum 6 characters' : 'Enter your password'}
                        className="w-full pl-9 pr-10 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {mode === 'register' && (authMethod === 'phone' || otpProviders.email || smsOtpAvailable) && (
                    <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-zinc-800">
                          {authMethod === 'phone' ? 'Sign-Up Method' : 'Account Verification Method'}
                        </span>
                        <span className="text-[10px] font-semibold text-[var(--qd-accent)]">
                          {authMethod === 'phone' && registerVerifyChannel === 'direct' ? 'Instant' : 'Ready'}
                        </span>
                      </div>
                      <div
                        className={`grid gap-2 ${
                          authMethod === 'phone' && smsOtpAvailable
                            ? 'grid-cols-3'
                            : 'grid-cols-2'
                        }`}
                      >
                        {authMethod === 'phone' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRegisterVerifyChannel('direct');
                              setEmailOtpUnavailable(false);
                              setError('');
                              setNotice('');
                            }}
                            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              registerVerifyChannel === 'direct'
                                ? 'border-[var(--qd-accent)] bg-white text-[var(--qd-accent)] shadow-2xs'
                                : 'border-zinc-200 bg-transparent text-zinc-600 hover:text-zinc-900'
                            }`}
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>Mobile &amp; Password</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRegisterVerifyChannel('email');
                            setEmailOtpUnavailable(false);
                            setError('');
                            setNotice('');
                          }}
                          className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                            registerVerifyChannel === 'email'
                              ? 'border-[var(--qd-accent)] bg-white text-[var(--qd-accent)] shadow-2xs'
                              : 'border-zinc-200 bg-transparent text-zinc-600 hover:text-zinc-900'
                          }`}
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span>{otpProviders.email ? 'Email OTP' : 'Verify Email'}</span>
                        </button>
                        {smsOtpAvailable && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRegisterVerifyChannel('mobile');
                              setEmailOtpUnavailable(false);
                              setError('');
                              setNotice('');
                            }}
                            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              registerVerifyChannel === 'mobile'
                                ? 'border-[var(--qd-accent)] bg-white text-[var(--qd-accent)] shadow-2xs'
                                : 'border-zinc-200 bg-transparent text-zinc-600 hover:text-zinc-900'
                            }`}
                          >
                            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                            <span>Mobile OTP</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 leading-snug">
                        {registerVerifyChannel === 'direct'
                          ? 'Create your account directly with your mobile number and password — sign in anytime without OTP.'
                          : registerVerifyChannel === 'email'
                            ? otpProviders.email
                              ? 'We will send a 6-digit verification code to your email address.'
                              : 'Creates your account immediately and sends a verification email link so you can log in with Email or Mobile.'
                            : 'We will send a 6-digit SMS verification code to your mobile number.'}
                      </p>
                    </div>
                  )}

                  {mode === 'register' && emailOtpUnavailable && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2.5">
                      <p className="text-[11px] text-amber-900 leading-relaxed">
                        Choose an instant verification option right now:
                      </p>
                      <div
                        className={`grid grid-cols-1 ${
                          smsOtpAvailable ? 'sm:grid-cols-2' : ''
                        } gap-2`}
                      >
                        {smsOtpAvailable && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setRegisterVerifyChannel('mobile');
                              setEmailOtpUnavailable(false);
                              setError('');
                              setNotice('');
                              setLoadingMethod('submit');
                              try {
                                await dispatchRegisterOtp('mobile');
                              } catch (err) {
                                setError(formatAuthError(err, authMethod, true));
                              } finally {
                                setLoadingMethod(null);
                              }
                            }}
                            className="py-2 px-3 bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-950 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                          >
                            Use Mobile SMS OTP
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleFallbackFirebaseEmailLinkRegister}
                          className="py-2 px-3 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                        >
                          {loadingMethod === 'fallback_link'
                            ? 'Creating Account...'
                            : 'Verify via Email Link'}
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === 'login' && (
                    <label className="flex items-center justify-between gap-3 py-1.5 px-0.5 cursor-pointer select-none">
                      <span className="text-sm font-medium text-zinc-700">
                        {t('auth.rememberMe')}
                      </span>
                      <span className="relative inline-flex items-center justify-center shrink-0">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          disabled={busy}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setRememberMe(next);
                            persistRememberedLogin(next);
                          }}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={`w-5 h-5 rounded-[5px] flex items-center justify-center border transition-colors ${
                            rememberMe
                              ? 'bg-[#00A88F] border-[#00A88F] text-white'
                              : 'bg-white border-zinc-300 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                      </span>
                    </label>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[50px] py-3 px-4 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-60 text-white text-sm font-display font-black uppercase tracking-wide rounded-full transition-colors cursor-pointer active:scale-[0.99]"
                  >
                    {loadingMethod === 'submit'
                      ? mode === 'login'
                        ? 'Signing In...'
                        : registerVerifyChannel === 'direct'
                          ? 'Creating Account...'
                          : registerVerifyChannel === 'email'
                            ? otpProviders.email
                              ? 'Sending Email OTP...'
                              : 'Creating Account...'
                            : 'Sending Mobile OTP...'
                      : mode === 'login'
                        ? authMethod === 'phone'
                          ? 'Login with Mobile & Password'
                          : 'Login with Email & Password'
                        : registerVerifyChannel === 'direct'
                          ? 'Sign Up with Mobile & Password'
                          : registerVerifyChannel === 'email'
                            ? otpProviders.email
                              ? 'Send 6-Digit Email OTP'
                              : 'Sign Up with Email & Password'
                            : 'Send 6-Digit Mobile OTP'}
                  </button>
                </form>

                <div className="relative my-4">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-zinc-200" />
                  </div>
                  <div className="relative flex justify-center text-[11px] uppercase">
                    <span className="bg-white px-3 text-zinc-400 font-semibold">or</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleContinue}
                  disabled={busy}
                  className="w-full min-h-[46px] py-2.5 px-4 bg-white hover:bg-zinc-50 border border-zinc-300 disabled:opacity-60 text-zinc-900 text-sm font-semibold rounded-full transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-[#FF2A6D]" />
                  {loadingMethod === 'google'
                    ? 'Verifying with Google...'
                    : mode === 'login'
                      ? 'Continue with Google'
                      : 'Sign Up with Google'}
                </button>
              </>
            )}
          </>
        )}

        <div ref={recaptchaContainerRef} />
      </div>
    </div>
  );

  return wrapCard(cardContent);
}

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FlaskConical,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { SafepayOrderRecord } from '../types/draw';
import {
  isTrustedSafepayCheckoutUrl,
  redirectToSafepayCheckout,
  submitSafepayWalletPayment,
} from '../lib/safepayClient';
import { isRunningInsideNativeWrapper } from '../lib/mobileSessionBridge';
import { formatPkr } from '../lib/formatters';

export interface DirectMobileWalletFallbackConfig {
  accountTitle: string;
  accountNumber: string;
  onSubmitDirectPayment: (params: {
    senderPhone: string;
    cnic?: string;
    transactionId: string;
  }) => Promise<void>;
}

interface SafepayMobileWalletPanelProps {
  order: SafepayOrderRecord;
  defaultPhone?: string;
  onPaymentCaptured: () => void;
  onOrderUpdated?: (updatedOrder: SafepayOrderRecord) => void;
  directMobileFallback?: DirectMobileWalletFallbackConfig;
}

function extractPakistaniMobile(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (/^03\d{9}$/.test(digits)) return digits;
  if (/^923\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  if (/^00923\d{9}$/.test(digits)) return `0${digits.slice(4)}`;
  if (/^3\d{9}$/.test(digits)) return `0${digits}`;
  return '';
}

export function SafepayMobileWalletPanel({
  order,
  defaultPhone = '',
  onPaymentCaptured,
  onOrderUpdated,
  directMobileFallback,
}: SafepayMobileWalletPanelProps) {
  const isDirectMobileMode = Boolean(directMobileFallback);
  const isEasypaisa = order.paymentMethod === 'easypaisa';
  const methodName = isEasypaisa ? 'Easypaisa' : 'JazzCash';
  const isSandbox = !isDirectMobileMode && order.environment === 'sandbox';

  const initialNeedsCnic =
    !isEasypaisa ||
    (!isDirectMobileMode && order.environment === 'sandbox') ||
    String(order.safepayIntent || '').toUpperCase() === 'PAYFAST';

  const [phone, setPhone] = useState(
    () => extractPakistaniMobile(defaultPhone) || extractPakistaniMobile(order.userPhone) || ''
  );
  const [cnic, setCnic] = useState('');
  const [needsCnic, setNeedsCnic] = useState(initialNeedsCnic);
  const [activeTracker, setActiveTracker] = useState(order.tracker);
  const [activeCheckoutUrl, setActiveCheckoutUrl] = useState(order.checkoutUrl || '');
  const [step, setStep] = useState<'input' | 'confirm' | 'paid'>(
    order.status === 'paid' ? 'paid' : 'input'
  );
  const [requiresOtp, setRequiresOtp] = useState(false);
  const [otp, setOtp] = useState('');
  const [directTid, setDirectTid] = useState('');
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [requestId, setRequestId] = useState('');
  const [authorizedPhone, setAuthorizedPhone] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');
  const [wasDeclined, setWasDeclined] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyLockRef = useRef(false);

  const lastOrderResetKeyRef = useRef(
    `${order.orderId}:${order.paymentMethod || ''}:${isDirectMobileMode ? 'direct' : 'gateway'}`
  );

  // Reset form ONLY when a genuinely new order/method/mode is loaded — never wipe CNIC, step, or error
  // when the SAME order receives an in-place status/phone/intent update after Authorize or Capture.
  useEffect(() => {
    const resetKey = `${order.orderId}:${order.paymentMethod || ''}:${isDirectMobileMode ? 'direct' : 'gateway'}`;
    if (lastOrderResetKeyRef.current === resetKey) {
      return;
    }
    lastOrderResetKeyRef.current = resetKey;
    const nextIsEasypaisa = order.paymentMethod === 'easypaisa';
    const nextNeedsCnic =
      !nextIsEasypaisa ||
      (!isDirectMobileMode && order.environment === 'sandbox') ||
      String(order.safepayIntent || '').toUpperCase() === 'PAYFAST';
    setPhone(
      extractPakistaniMobile(defaultPhone) || extractPakistaniMobile(order.userPhone) || ''
    );
    setCnic('');
    setNeedsCnic(nextNeedsCnic);
    setActiveTracker(order.tracker);
    setActiveCheckoutUrl(order.checkoutUrl || '');
    setStep(order.status === 'paid' ? 'paid' : 'input');
    setRequiresOtp(false);
    setOtp('');
    setDirectTid('');
    setCopiedAccount(false);
    setRequestId('');
    setAuthorizedPhone('');
    setStatusMessage('');
    setError('');
    setWasDeclined(false);
    busyLockRef.current = false;
    setBusy(false);
  }, [order.orderId, order.paymentMethod, order.environment, order.safepayIntent, order.tracker, order.checkoutUrl, order.status, order.userPhone, defaultPhone, isDirectMobileMode]);

  // Keep tracker, checkout URL, and terminal 'paid' state synced on the same order without clearing inputs
  useEffect(() => {
    if (order.tracker && order.tracker !== activeTracker) {
      setActiveTracker(order.tracker);
    }
    if (order.checkoutUrl && order.checkoutUrl !== activeCheckoutUrl) {
      setActiveCheckoutUrl(order.checkoutUrl);
    }
    if (order.status === 'paid' && step !== 'paid') {
      setStep('paid');
    }
  }, [order.tracker, order.checkoutUrl, order.status, activeTracker, activeCheckoutUrl, step]);

  const copyEscrowAccount = async (val: string) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedAccount(true);
      window.setTimeout(() => setCopiedAccount(false), 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const brandBg = isEasypaisa ? 'bg-[#00A859]' : 'bg-[#D71920]';
  const brandButton = isEasypaisa
    ? 'bg-[#00A859] hover:bg-[#00924d]'
    : 'bg-[#D71920] hover:bg-[#bd151b]';
  const brandSoft = isEasypaisa
    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
    : 'bg-rose-50 border-rose-200 text-rose-950';

  const handleFillSandboxTest = () => {
    setPhone(isEasypaisa ? '03451111111' : '03021111111');
    if (needsCnic) {
      setCnic('4210112345671');
    }
    setError('');
    setWasDeclined(false);
  };

  const handleAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busyLockRef.current) return;
    const normalizedPhone = extractPakistaniMobile(phone);
    if (!normalizedPhone) {
      setError(
        `Please enter a valid 11-digit Pakistani ${methodName} mobile number (e.g., ${isEasypaisa ? '03451111111' : '03021111111'} or +923001234567).`
      );
      return;
    }
    const cleanCnic = cnic.replace(/\D/g, '');
    if (needsCnic && !/^\d{13}$/.test(cleanCnic)) {
      setError('Please enter a valid 13-digit CNIC number (digits only, e.g., 4210112345671).');
      return;
    }
    if (isDirectMobileMode && directMobileFallback) {
      setError('');
      setWasDeclined(false);
      setAuthorizedPhone(normalizedPhone);
      setStatusMessage(
        `Send ${formatPkr(order.amountPkr)} from your ${methodName} app (${normalizedPhone}) to the official QismatDraw ${methodName} account below, then enter your Transaction ID (TID) to confirm right here inside the app.`
      );
      setStep('confirm');
      return;
    }

    busyLockRef.current = true;
    setError('');
    setWasDeclined(false);
    setBusy(true);
    try {
      const res = await submitSafepayWalletPayment({
        action: 'authorize',
        orderId: order.orderId,
        tracker: activeTracker,
        phone: normalizedPhone,
        ...(needsCnic ? { cnic: cleanCnic } : {}),
      });

      if (res.order) {
        onOrderUpdated?.(res.order);
      }
      if (res.order?.tracker) {
        setActiveTracker(res.order.tracker);
      }
      if (res.order?.checkoutUrl) {
        setActiveCheckoutUrl(res.order.checkoutUrl);
      }

      if (res.step === 'captured' && res.paid) {
        setStep('paid');
        onPaymentCaptured();
        return;
      }

      setRequestId(res.requestId || '');
      setAuthorizedPhone(res.phoneDisplay || phone.trim());
      setRequiresOtp(Boolean(res.requiresOtp));
      setStatusMessage(
        res.message ||
          `Payment request sent to your ${methodName} account. Confirm below to complete.`
      );
      if (res.requiresOtp && isSandbox) {
        setOtp('999999');
      }
      setStep('confirm');
    } catch (err) {
      const typedErr = err as Error & { requiresCnic?: boolean };
      if (typedErr.requiresCnic) {
        setNeedsCnic(true);
        if (isSandbox && !cnic.trim()) {
          setCnic('4210112345671');
        }
      }
      setError(
        err instanceof Error
          ? err.message
          : `Unable to initiate ${methodName} payment request. Please try again.`
      );
    } finally {
      busyLockRef.current = false;
      setBusy(false);
    }
  };

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busyLockRef.current) return;

    if (isDirectMobileMode && directMobileFallback) {
      const cleanTid = directTid.replace(/\s+/g, '').trim().toUpperCase();
      if (!/^[A-Z0-9-]{6,40}$/.test(cleanTid)) {
        setError(
          `Please enter a valid ${methodName} Transaction ID / TID (6 to 40 letters or digits) from your ${methodName} SMS or receipt.`
        );
        return;
      }
      busyLockRef.current = true;
      setError('');
      setBusy(true);
      try {
        await directMobileFallback.onSubmitDirectPayment({
          senderPhone: authorizedPhone || extractPakistaniMobile(phone),
          ...(needsCnic ? { cnic: cnic.replace(/\D/g, '') } : {}),
          transactionId: cleanTid,
        });
        setStep('paid');
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : `Unable to submit ${methodName} payment. Please check your TID and try again.`
        );
      } finally {
        busyLockRef.current = false;
        setBusy(false);
      }
      return;
    }

    busyLockRef.current = true;
    setError('');
    setWasDeclined(false);
    setBusy(true);
    try {
      const res = await submitSafepayWalletPayment({
        action: 'capture',
        orderId: order.orderId,
        tracker: activeTracker,
        ...(requiresOtp ? { otp: otp.replace(/\D/g, '') || '999999' } : {}),
      });

      if (res.order) {
        onOrderUpdated?.(res.order);
      }

      if (res.paid || res.status === 'paid') {
        setStep('paid');
        onPaymentCaptured();
        return;
      }

      // Trigger parent polling/verification right away even if Safepay Reporter is still finalizing
      onPaymentCaptured();
    } catch (err) {
      const typedErr = err as Error & { code?: string; order?: SafepayOrderRecord };
      if (typedErr.order) {
        onOrderUpdated?.(typedErr.order);
      }
      if (
        typedErr.code === 'AUTH_SESSION_EXPIRED' ||
        typedErr.code === 'WALLET_CAPTURE_DECLINED'
      ) {
        setStep('input');
        setOtp('');
        setWasDeclined(typedErr.code === 'WALLET_CAPTURE_DECLINED');
      }
      setError(
        err instanceof Error
          ? err.message
          : `Unable to complete ${methodName} payment. Please try again.`
      );
    } finally {
      busyLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#F7F7FA] p-3.5 sm:p-4">
      <div className="max-w-md mx-auto space-y-3">
        {isSandbox && (
          <div className="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <FlaskConical className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
              <div className="text-xs text-sky-950 leading-snug">
                <div className="font-bold">Safepay Sandbox Test Mode</div>
                <div className="text-sky-800 mt-0.5">
                  Testing {methodName} on Safepay Sandbox (Legacy PayFast rail). Note: PayFast Sandbox frequently declines capture (002/999) with PKR 0 settled — use Card or Google Pay for instant Payments 2.0 settlement.
                </div>
              </div>
            </div>
            {step === 'input' && (
              <button
                type="button"
                onClick={handleFillSandboxTest}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-bold transition-colors cursor-pointer"
              >
                {needsCnic ? 'Use Test Account' : 'Use Test No.'}
              </button>
            )}
          </div>
        )}

        {/* Payment Summary Card */}
        <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`inline-flex items-center justify-center w-10 h-10 rounded-xl text-xs font-black text-white shrink-0 ${brandBg}`}
              >
                {isEasypaisa ? 'EP' : 'JC'}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-zinc-950 leading-tight">
                  {methodName} Mobile Wallet
                </div>
                <div className="text-xs text-zinc-500 leading-tight mt-0.5">
                  {isDirectMobileMode ? 'Direct App Transfer · Offline Fallback' : 'Powered by Safepay Gateway'}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                Total Payable
              </div>
              <div className="text-base font-extrabold text-zinc-950 font-mono-tabular">
                {formatPkr(order.amountPkr)}
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2 text-xs text-zinc-600">
            <span className="truncate">{order.prizeTitle}</span>
            <span className="font-mono-tabular text-[11px] text-zinc-500 shrink-0">
              {order.orderId}
            </span>
          </div>
        </div>

        {/* Interactive Step Form */}
        {step === 'paid' ? (
          <div className="bg-white border border-emerald-200 rounded-2xl p-5 text-center space-y-2.5 shadow-xs">
            <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="text-sm font-extrabold text-emerald-950">
              {isDirectMobileMode
                ? `${methodName} Payment Submitted`
                : `${methodName} Payment Verified`}
            </div>
            <p className="text-xs text-zinc-600 leading-relaxed">
              {isDirectMobileMode
                ? `${formatPkr(order.amountPkr)} submitted via ${methodName} (${order.orderId}). Opening your receipt now...`
                : `${formatPkr(order.amountPkr)} settled through Safepay (${order.orderId}). Finalizing your order now...`}
            </p>
          </div>
        ) : step === 'input' ? (
          <form
            onSubmit={handleAuthorize}
            className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-4 shadow-xs"
          >
            <div className="space-y-1">
              <label
                htmlFor="safepay-wallet-phone"
                className="block text-xs font-bold text-zinc-800"
              >
                {methodName} Registered Mobile Number
              </label>
              <div className="relative">
                <Smartphone className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="safepay-wallet-phone"
                  type="tel"
                  inputMode="tel"
                  required
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setError('');
                  }}
                  placeholder="03XX XXXXXXX"
                  className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono-tabular text-zinc-950 bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)] focus:ring-2 focus:ring-[var(--qd-accent-soft)]"
                />
              </div>
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Enter your 11-digit Pakistani mobile number registered with {methodName} (e.g.,{' '}
                <span className="font-mono-tabular font-semibold text-zinc-700">
                  {isEasypaisa ? '03451111111' : '03021111111'}
                </span>
                ).
              </p>
            </div>

            {needsCnic && (
              <div className="space-y-1">
                <label
                  htmlFor="safepay-wallet-cnic"
                  className="block text-xs font-bold text-zinc-800"
                >
                  CNIC Number (13 digits)
                </label>
                <input
                  id="safepay-wallet-cnic"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={15}
                  value={cnic}
                  onChange={(e) => {
                    setCnic(e.target.value.replace(/[^\d-]/g, '').slice(0, 15));
                    setError('');
                  }}
                  placeholder="4210112345671"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular text-zinc-950 bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)] focus:ring-2 focus:ring-[var(--qd-accent-soft)]"
                />
                <p className="text-[11px] text-zinc-500">
                  Required by Safepay PayFast rail to verify wallet ownership.
                </p>
              </div>
            )}

            <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-3 py-2.5 flex items-start gap-2 text-[11px] text-zinc-600 leading-relaxed">
              <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                {isDirectMobileMode
                  ? `Complete the transfer inside your ${methodName} app and submit your TID here.`
                  : `QismatDraw never asks for your ${methodName} MPIN or wallet PIN. Payment is authorized securely through Safepay.`}
              </span>
            </div>

            {error && (
              <div
                className={`rounded-xl border px-3 py-2.5 space-y-2 text-xs leading-snug ${
                  wasDeclined && isSandbox
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      wasDeclined && isSandbox ? 'text-amber-600' : 'text-rose-600'
                    }`}
                  />
                  <span>{error}</span>
                </div>
                {wasDeclined &&
                  !isSandbox &&
                  !isRunningInsideNativeWrapper() &&
                  isTrustedSafepayCheckoutUrl(activeCheckoutUrl) && (
                    <div className="pl-6">
                      <button
                        type="button"
                        onClick={() => {
                          redirectToSafepayCheckout(activeCheckoutUrl);
                        }}
                        className="inline-flex items-center gap-1 font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Safepay Hosted Checkout Page</span>
                      </button>
                    </div>
                  )}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className={`w-full py-3 px-4 rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 ${brandButton}`}
            >
              {busy ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Sending {methodName} Request...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    Send Payment Request · {formatPkr(order.amountPkr)}
                  </span>
                </>
              )}
            </button>
          </form>
        ) : (
          <form
            onSubmit={handleCapture}
            className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-4 shadow-xs"
          >
            <div className={`rounded-xl border p-3.5 space-y-1.5 ${brandSoft}`}>
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isDirectMobileMode
                    ? `Complete ${methodName} Transfer (${authorizedPhone})`
                    : `Payment Request Sent to ${authorizedPhone}`}
                </span>
              </div>
              <p className="text-xs leading-relaxed opacity-90">{statusMessage}</p>
              {requestId && (
                <div className="text-[11px] font-mono-tabular opacity-75 pt-0.5 break-all">
                  Safepay Request ID: {requestId}
                </div>
              )}
            </div>

            {isDirectMobileMode && directMobileFallback && (
              <div className="space-y-3">
                <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-zinc-500">
                      {methodName} ({directMobileFallback.accountTitle})
                    </div>
                    <div className="text-sm font-extrabold font-mono-tabular text-zinc-950">
                      {directMobileFallback.accountNumber}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyEscrowAccount(directMobileFallback.accountNumber)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-zinc-300 text-xs font-bold text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                  >
                    {copiedAccount ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedAccount ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="safepay-direct-tid"
                    className="block text-xs font-bold text-zinc-800"
                  >
                    {methodName} Transaction ID (TID)
                  </label>
                  <input
                    id="safepay-direct-tid"
                    type="text"
                    required
                    maxLength={40}
                    value={directTid}
                    onChange={(e) => {
                      setDirectTid(e.target.value.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 40));
                      setError('');
                    }}
                    placeholder="e.g. TID 1234567890"
                    className="w-full px-3.5 py-2.5 text-sm font-mono-tabular font-bold text-zinc-950 bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)] focus:ring-2 focus:ring-[var(--qd-accent-soft)]"
                  />
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    After sending {formatPkr(order.amountPkr)} in your {methodName} app, paste the TID from your receipt SMS to confirm without leaving the app.
                  </p>
                </div>
              </div>
            )}

            {!isDirectMobileMode && requiresOtp && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="safepay-wallet-otp"
                    className="block text-xs font-bold text-zinc-800"
                  >
                    {isSandbox ? 'Sandbox Confirmation Code' : 'Verification OTP (if requested)'}
                  </label>
                  {isSandbox && (
                    <button
                      type="button"
                      onClick={() => setOtp('999999')}
                      className="text-[11px] font-bold text-sky-700 hover:underline cursor-pointer"
                    >
                      Use 999999
                    </button>
                  )}
                </div>
                <input
                  id="safepay-wallet-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value.replace(/\D/g, '').slice(0, 8));
                    setError('');
                  }}
                  placeholder="999999"
                  className="w-full px-3.5 py-2.5 text-base tracking-[0.25em] text-center font-mono-tabular font-bold text-zinc-950 bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)] focus:ring-2 focus:ring-[var(--qd-accent-soft)]"
                />
                <p className="text-[11px] text-zinc-500">
                  {isSandbox
                    ? 'Prefilled with Safepay Sandbox code 999999. Tap Confirm below to complete.'
                    : 'JazzCash approves via MPIN prompt on your phone. Leave 999999 or enter the SMS OTP if received.'}
                </p>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-800 leading-snug">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <button
                type="submit"
                disabled={busy}
                className={`w-full py-3 px-4 rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 ${brandButton}`}
              >
                {busy ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Verifying & Completing...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm & Complete Payment</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setStep('input');
                  setOtp('');
                  setError('');
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
              >
                Change Mobile Number
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

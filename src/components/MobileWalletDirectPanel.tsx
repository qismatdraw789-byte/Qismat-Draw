import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  fetchMobileWalletDirectStatus,
  initiateMobileWalletDirectPayment,
  normalizePakistanMobileClient,
  requestMobileWalletDirectOtp,
  verifyMobileWalletDirectOtp,
  type DirectWalletProvider,
  type DirectWalletStatusResponse,
} from '../lib/mobileWalletDirectClient';
import { formatPkr } from '../lib/formatters';

interface MobileWalletDirectPanelProps {
  amountPkr: number;
  defaultPhone?: string;
  isAuthenticated: boolean;
  isAdmin?: boolean;
  purpose?: 'ticket' | 'wallet_topup';
  onRequireAuth?: () => void;
}

function JazzCashLogo({ className = 'h-7 w-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 112 36" role="img" aria-label="JazzCash" className={className}>
      <rect x="0" y="0" width="112" height="36" rx="8" fill="#1A1A1A" />
      <circle cx="19" cy="18" r="10.5" fill="#D71920" />
      <path d="M13 21.5c3.5-7 9-8.5 12-6.5-2.5 5-7 8-12 6.5z" fill="#FFCB05" />
      <text
        x="35"
        y="22.5"
        fill="#FFFFFF"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontSize="13.5"
        fontWeight="800"
        letterSpacing="-0.3"
      >
        Jazz<tspan fill="#FFCB05">Cash</tspan>
      </text>
    </svg>
  );
}

function EasypaisaLogo({ className = 'h-7 w-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 0 118 36" role="img" aria-label="easypaisa" className={className}>
      <rect x="0" y="0" width="118" height="36" rx="8" fill="#FFFFFF" stroke="#E4E4E7" strokeWidth="1" />
      <circle cx="18" cy="18" r="9.5" fill="#00A859" />
      <text
        x="18"
        y="22.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontSize="13.5"
        fontWeight="900"
      >
        e
      </text>
      <text
        x="33"
        y="22.5"
        fill="#00A859"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontSize="14"
        fontWeight="800"
        letterSpacing="-0.3"
      >
        easypaisa
      </text>
    </svg>
  );
}

export function MobileWalletDirectPanel({
  amountPkr,
  defaultPhone = '',
  isAuthenticated,
  isAdmin = false,
  purpose = 'ticket',
  onRequireAuth,
}: MobileWalletDirectPanelProps) {
  const [statusData, setStatusData] = useState<DirectWalletStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [selectedProvider, setSelectedProvider] = useState<DirectWalletProvider | null>(null);
  const [phoneInput, setPhoneInput] = useState(defaultPhone);
  const [cnicLast6, setCnicLast6] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [phoneMasked, setPhoneMasked] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [verificationToken, setVerificationToken] = useState('');
  const [verifiedPhone, setVerifiedPhone] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState(0);
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [busy, setBusy] = useState<'otp_send' | 'otp_verify' | 'pay' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    let active = true;
    fetchMobileWalletDirectStatus()
      .then((res) => {
        if (active) setStatusData(res);
      })
      .catch(() => {
        if (active) setStatusData(null);
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!otpExpiresAt && !resendAvailableAt) return;
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [otpExpiresAt, resendAvailableAt]);

  const activeProviderStatus = useMemo(() => {
    if (!selectedProvider || !statusData) return null;
    return statusData.providers[selectedProvider];
  }, [selectedProvider, statusData]);

  const normalizedPhone = useMemo(
    () => normalizePakistanMobileClient(phoneInput),
    [phoneInput]
  );

  const needsCnicLast6 = Boolean(activeProviderStatus?.requiresCnicLast6);
  const cnicValid = !needsCnicLast6 || /^\d{6}$/.test(cnicLast6);
  const otpSecondsLeft = otpExpiresAt > nowSec ? otpExpiresAt - nowSec : 0;
  const resendSecondsLeft = resendAvailableAt > nowSec ? resendAvailableAt - nowSec : 0;
  const isPhoneVerified = Boolean(verificationToken && verifiedPhone);

  const handleSelectProvider = (provider: DirectWalletProvider) => {
    if (selectedProvider === provider) {
      setSelectedProvider(null);
      return;
    }
    setSelectedProvider(provider);
    setCnicLast6('');
    setChallengeId('');
    setOtpCode('');
    setVerificationToken('');
    setVerifiedPhone('');
    setOtpExpiresAt(0);
    setResendAvailableAt(0);
    setErrorMsg('');
    setInfoMsg('');
  };

  const handleSendOptionalSmsOtp = async () => {
    if (!selectedProvider) return;
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }
    if (!normalizedPhone.valid) {
      setErrorMsg('Enter a valid Pakistani mobile number (+92 3XX XXXXXXX).');
      return;
    }
    setBusy('otp_send');
    setErrorMsg('');
    setInfoMsg('');
    try {
      const res = await requestMobileWalletDirectOtp({
        provider: selectedProvider,
        phone: normalizedPhone.e164,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Optional SMS verification is unavailable.');
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      setChallengeId(res.challengeId || '');
      setPhoneMasked(res.phoneMasked || normalizedPhone.display);
      setOtpCode('');
      setOtpExpiresAt(now + (res.expiresInSeconds || 300));
      setResendAvailableAt(now + (res.resendCooldownSeconds || 60));
      setInfoMsg(`Verification SMS sent to ${res.phoneMasked || normalizedPhone.display}.`);
    } catch {
      setErrorMsg('Network error while requesting SMS code.');
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyOptionalSmsOtp = async () => {
    if (!selectedProvider || !challengeId || !/^\d{6}$/.test(otpCode.trim())) return;
    setBusy('otp_verify');
    setErrorMsg('');
    setInfoMsg('');
    try {
      const res = await verifyMobileWalletDirectOtp({
        provider: selectedProvider,
        challengeId,
        phone: normalizedPhone.e164,
        code: otpCode.trim(),
      });
      if (!res.ok || !res.verified || !res.verificationToken) {
        setErrorMsg(res.error || 'OTP verification failed.');
        return;
      }
      setVerificationToken(res.verificationToken);
      setVerifiedPhone(res.phoneMasked || normalizedPhone.display);
      setChallengeId('');
      setOtpCode('');
      setOtpExpiresAt(0);
      setInfoMsg('Phone verified via SMS. Official wallet payment authorization is still required.');
    } catch {
      setErrorMsg('Network error while verifying SMS code.');
    } finally {
      setBusy(null);
    }
  };

  const handleProceedPayment = async () => {
    if (!selectedProvider || !normalizedPhone.valid || !cnicValid) return;
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }
    setBusy('pay');
    setErrorMsg('');
    setInfoMsg('');
    try {
      const idempotencyKey = `mwd_${selectedProvider}_${Date.now()}_${Math.random()
        .toString(36)
        .slice(2, 10)}`;
      const res = await initiateMobileWalletDirectPayment({
        provider: selectedProvider,
        phone: normalizedPhone.e164,
        ...(needsCnicLast6 ? { cnicLast6 } : {}),
        ...(verificationToken ? { verificationToken } : {}),
        amountPkr,
        purpose,
        idempotencyKey,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Official merchant gateway is not enabled yet.');
        return;
      }
      setInfoMsg(
        'Authorization request sent to your wallet app. Tickets issue strictly after verified payment confirmation.'
      );
    } catch {
      setErrorMsg('Unable to start wallet authorization right now.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pt-3 mt-3 border-t border-zinc-200 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Smartphone className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
          <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-700">
            Direct Merchant Wallet API
          </span>
        </div>
        <span className="text-[10px] font-semibold text-zinc-500 shrink-0">
          {loadingStatus ? 'Checking...' : 'Official Auth Flow'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {(['jazzcash', 'easypaisa'] as DirectWalletProvider[]).map((prov) => {
          const st = statusData?.providers[prov];
          const isSelected = selectedProvider === prov;
          const isReady = Boolean(st?.readyForPayment);
          return (
            <button
              key={prov}
              type="button"
              onClick={() => handleSelectProvider(prov)}
              className={`p-2.5 rounded-xl text-left transition-all cursor-pointer flex flex-col gap-2 bg-white ${
                isSelected
                  ? prov === 'jazzcash'
                    ? 'border-2 border-[#D71920] bg-rose-50/30'
                    : 'border-2 border-[#00A859] bg-emerald-50/30'
                  : 'border border-zinc-200 hover:border-zinc-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 w-full">
                {prov === 'jazzcash' ? (
                  <JazzCashLogo className="h-6 w-auto max-w-[96px]" />
                ) : (
                  <EasypaisaLogo className="h-6 w-auto max-w-[100px]" />
                )}
              </div>
              <div className="flex items-center justify-between gap-1">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-zinc-900">
                    {prov === 'jazzcash' ? 'JazzCash' : 'Easypaisa'}
                  </div>
                  <div className="text-[9.5px] text-zinc-500 truncate">
                    {prov === 'jazzcash' ? 'MWallet v2.0' : 'MA REST v4'}
                  </div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold whitespace-nowrap shrink-0 ${
                    isReady
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {loadingStatus ? '...' : isReady ? 'Ready' : 'Pending'}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {selectedProvider && (
        <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-zinc-900">
              {selectedProvider === 'jazzcash'
                ? 'JazzCash MWallet REST API v2.0'
                : 'Easypaisa MA REST API v4'}
            </div>
            {isPhoneVerified && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                <CheckCircle2 className="w-3 h-3" />
                SMS Verified
              </span>
            )}
          </div>

          {activeProviderStatus && (
            <p className="text-[11px] text-zinc-600 leading-relaxed">
              {activeProviderStatus.authorizationModel}
            </p>
          )}

          {activeProviderStatus?.pendingConfiguration && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                <span>Disabled Pending Official Merchant Setup</span>
              </div>
              <p className="leading-relaxed">
                This direct {activeProviderStatus.label} gateway remains disabled until official merchant credentials and API specifications are provided. Existing CashMaal and SafePay checkout options are unaffected.
              </p>
              {isAdmin && (
                <p className="font-mono-tabular text-[10px] text-amber-900 pt-0.5 break-words">
                  Required secrets:{' '}
                  {[
                    ...activeProviderStatus.missingMerchantCredentials,
                    ...(!activeProviderStatus.enabled
                      ? [
                          activeProviderStatus.provider === 'jazzcash'
                            ? 'JAZZCASH_ENABLED'
                            : 'EASYPAISA_ENABLED',
                        ]
                      : []),
                  ].join(', ')}
                </p>
              )}
            </div>
          )}

          {/* Pakistani mobile number (+92) */}
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-zinc-700">
              Registered Wallet Mobile Number (+92)
            </label>
            <input
              type="tel"
              inputMode="tel"
              disabled={busy !== null}
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value);
                setErrorMsg('');
              }}
              placeholder="+92 300 1234567"
              className="w-full px-3 py-2 rounded-lg bg-white border border-zinc-300 text-xs font-mono-tabular text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900/15 disabled:bg-zinc-100"
            />
            {phoneInput.trim().length > 0 && !normalizedPhone.valid && (
              <p className="text-[10.5px] text-rose-700 font-medium">
                Enter a valid Pakistani mobile number starting with +92 3XX or 03XX.
              </p>
            )}
            {normalizedPhone.valid && (
              <p className="text-[10.5px] text-zinc-500 font-mono-tabular">
                Formatted: {normalizedPhone.display}
              </p>
            )}
          </div>

          {/* Last 6 CNIC digits for official JazzCash MWallet v2.0 */}
          {needsCnicLast6 && (
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-zinc-700">
                Last 6 Digits of CNIC (Required by JazzCash MWallet v2.0)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                disabled={busy !== null}
                value={cnicLast6}
                onChange={(e) => {
                  setCnicLast6(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setErrorMsg('');
                }}
                placeholder="123456"
                className="w-full px-3 py-2 rounded-lg bg-white border border-zinc-300 text-xs font-mono-tabular tracking-[0.2em] text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
              />
              {cnicLast6.length > 0 && !cnicValid && (
                <p className="text-[10.5px] text-rose-700 font-medium">
                  Enter exactly the last 6 digits of your CNIC (do not enter all 13 digits).
                </p>
              )}
            </div>
          )}

          {/* Optional SMS phone verification (explicitly separate from wallet APIs) */}
          {activeProviderStatus?.smsVerificationConfigured && !isPhoneVerified && (
            <div className="p-2.5 rounded-lg bg-white border border-zinc-200 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-zinc-700">
                  Optional SMS Phone Check (Third-Party Provider)
                </span>
                <button
                  type="button"
                  disabled={busy !== null || !normalizedPhone.valid || resendSecondsLeft > 0}
                  onClick={() => void handleSendOptionalSmsOtp()}
                  className="px-2.5 py-1 rounded-md bg-zinc-900 text-white text-[10.5px] font-bold cursor-pointer disabled:opacity-45 inline-flex items-center gap-1"
                >
                  {busy === 'otp_send' ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : resendSecondsLeft > 0 ? (
                    <>
                      <Clock className="w-3 h-3" />
                      <span>{resendSecondsLeft}s</span>
                    </>
                  ) : (
                    <span>{challengeId ? 'Resend SMS' : 'Send SMS Code'}</span>
                  )}
                </button>
              </div>
              {challengeId && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    disabled={busy !== null || otpSecondsLeft === 0}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={`6-digit code (${phoneMasked})`}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-zinc-300 text-xs font-mono-tabular text-center"
                  />
                  <button
                    type="button"
                    disabled={busy !== null || otpCode.length !== 6 || otpSecondsLeft === 0}
                    onClick={() => void handleVerifyOptionalSmsOtp()}
                    className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-45 inline-flex items-center gap-1"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Verify</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={
              busy !== null ||
              !normalizedPhone.valid ||
              !cnicValid ||
              !activeProviderStatus?.readyForPayment
            }
            onClick={() => void handleProceedPayment()}
            className="w-full py-2.5 px-3 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
          >
            {busy === 'pay' ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <>
                <Lock className="w-3.5 h-3.5" />
                <span>
                  Authorize with {selectedProvider === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} ·{' '}
                  {formatPkr(amountPkr)}
                </span>
              </>
            )}
          </button>

          {errorMsg && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}
          {infoMsg && (
            <div className="p-2 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900">
              {infoMsg}
            </div>
          )}

          <p className="text-[10px] text-zinc-500 leading-relaxed flex items-start gap-1.5">
            <Lock className="w-3 h-3 shrink-0 mt-0.5 text-zinc-400" />
            <span>
              Never enter your JazzCash or Easypaisa MPIN or password here. You approve payment directly inside your wallet app/USSD prompt, and tickets issue only after server-verified payment confirmation.
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

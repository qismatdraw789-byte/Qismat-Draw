import { useEffect, useRef, useState } from 'react';
import type { ApplicationVerifier, ConfirmationResult } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowUpRight,
  Bell,
  Check,
  Clock,
  Copy,
  CreditCard,
  Film,
  Mail,
  Phone,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Ticket as TicketIcon,
  Trash2,
  Trophy,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { useLanguage } from '../contexts/LanguageContext';
import {
  ALL_COUNTRIES,
} from '../lib/currencies';
import { auth, db } from '../lib/firebase';
import { syncUserLoginAliases } from '../lib/loginAliasService';
import {
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_HREF,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from '../lib/supportConfig';
import {
  detectDefaultCountryIso,
  parsePhoneToCountryAndNational,
  validateInternationalCallingNumber,
} from '../lib/callingCodes';
import {
  autoConfirmGatewayPayment,
  autoConfirmGatewayWalletTopup,
  autoRejectGatewayWalletTopup,
  autoReleaseGatewayPayment,
  clearAlertsHistoryByAdmin,
  clearPaymentHistoryByAdmin,
  DEFAULT_PAYMENT_SETTINGS,
  HISTORY_AUTO_CLEAR_DAYS,
  isBootstrappedAdminEmail,
  markNotificationRead,
  updatePaymentSettingFields,
  submitWalletTopupRequest,
  updateDrawClaimStatus,
  updateUserProfile,
  upsertUserAppUpdateStatus,
} from '../lib/drawService';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
  resolveMobileBackendOrigin,
  subscribeNativeBrowserReturn,
} from '../lib/mobileSessionBridge';
import {
  createSafepaySession,
  fetchSafepayConfig,
  linkSafepayPaymentIds,
  redirectToSafepayCheckout,
  verifySafepayPayment,
} from '../lib/safepayClient';
import {
  createMultiGatewayCheckoutSession,
  fetchPublicPaymentGateways,
  isTrustedGatewayCheckoutUrl,
} from '../lib/paymentGatewayClient';
import { SafepayMobileWalletPanel } from './SafepayMobileWalletPanel';
import {
  copyTextToClipboard,
  formatPkr,
  formatPktDateTime,
  isSyntheticPhoneAuthEmail,
} from '../lib/formatters';
import { CallingNumberInput } from './CallingNumberInput';
import {
  PasswordResetPanel,
  type SelfPasswordResetPayload,
} from './PasswordResetPanel';
import {
  getPushPermissionState,
  openNativeAppNotificationSettings,
  requestAppPushPermission,
  sendTestPushNotification,
  subscribePushStateChanges,
  type PushPermissionState,
} from '../lib/pushNotificationService';
import {
  APP_BUILD_ID,
  INSTALLED_MOBILE_APP_VERSION,
  applyWebAppUpdateSafely,
  computeUniversalUpdateState,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getNativeCapacitorAppVersionAsync,
  markPendingUpdateVerification,
  openAndroidPlayStorePage,
  startGooglePlayInAppUpdateFlow,
  triggerAutomaticAppUpdate,
  type AppVersionApiResponse,
  type IosStoreLookupResult,
  type MobileAppConfig,
  type UniversalUpdateState,
} from '../lib/mobileAppConfig';
import type {
  AppNotification,
  AppReleaseSettings,
  DrawResult,
  GatewayPublicStatus,
  Payment,
  PaymentSettings,
  Prize,
  SafepayConfigStatus,
  SafepayOrderRecord,
  SafepayPaymentMethodId,
  Ticket,
  UserProfile,
  WalletTopup,
  WalletTopupMethod,
  WalletTransaction,
  WinnerMediaItem,
} from '../types/draw';
import { CountdownTimer } from './CountdownTimer';
import { EntriesView } from './EntriesView';
import { WinnerClipReplayModal } from './WinnerClipReplayModal';
import { WinnerVideoCard } from './WinnerVideoCard';

export type DashTab =
  | 'tickets'
  | 'wallet'
  | 'payments'
  | 'upcoming'
  | 'wins'
  | 'notifications'
  | 'profile';

interface UserDashboardProps {
  user: UserProfile;
  isAdmin?: boolean;
  authProvider?: 'google' | 'password' | 'phone';
  prizes: Prize[];
  tickets: Ticket[];
  payments: Payment[];
  draws: DrawResult[];
  winnerMedia?: WinnerMediaItem[];
  notifications: AppNotification[];
  walletTopups?: WalletTopup[];
  walletTransactions?: WalletTransaction[];
  paymentSettings?: PaymentSettings;
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  appVersionInfo?: AppVersionApiResponse | null;
  iosStoreLookup?: IosStoreLookupResult | null;
  swUpdateAvailable?: boolean;
  universalUpdateState?: UniversalUpdateState;
  updateSuccessBanner?: { version: string; previousVersion: string; message: string } | null;
  requestedTab?: DashTab | null;
  onRequestedTabConsumed?: () => void;
  requestedTopup?: {
    amountPkr: number;
    method: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast';
    autoStartSafepay?: boolean;
  } | null;
  onRequestedTopupConsumed?: () => void;
  formatMoney?: (amountPkr: number) => string;
  onOpenWinnersWindow?: () => void;
  onOpenCustomerSupport?: () => void;
  onBrowsePrizes?: () => void;
  onBuyMorePrize?: (prize: Prize) => void;
  onResetPassword?: (req: SelfPasswordResetPayload) => Promise<string>;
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
  onRemoveAccount?: (password?: string) => Promise<void>;
  publicShareOrigin?: string;
}

type WalletTopupUiMethod = WalletTopupMethod | 'google_pay';

export function UserDashboard({
  user,
  isAdmin = false,
  authProvider = 'password',
  prizes,
  tickets,
  payments,
  draws,
  winnerMedia = [],
  notifications,
  walletTopups = [],
  walletTransactions = [],
  paymentSettings = DEFAULT_PAYMENT_SETTINGS,
  appRelease = null,
  appVersionInfo: externalVersionInfo = null,
  iosStoreLookup: externalIosLookup = null,
  swUpdateAvailable = false,
  universalUpdateState: externalUpdateState,
  updateSuccessBanner = null,
  requestedTab = null,
  onRequestedTabConsumed,
  requestedTopup = null,
  onRequestedTopupConsumed,
  formatMoney = formatPkr,
  onOpenWinnersWindow,
  onOpenCustomerSupport,
  onBrowsePrizes,
  onBuyMorePrize,
  onResetPassword,
  onSendOwnPhoneOtp,
  onConfirmOwnPhoneOtp,
  onRemoveAccount,
  publicShareOrigin = '',
}: UserDashboardProps) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<DashTab>(requestedTab || 'tickets');
  const [replayWinDraw, setReplayWinDraw] = useState<DrawResult | null>(null);
  const tabScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Partial<Record<DashTab, HTMLButtonElement | null>>>({});

  const handleSelectTab = (nextTab: DashTab) => {
    setTab(nextTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const initialParsedPhone = parsePhoneToCountryAndNational(
    user.phone || '',
    detectDefaultCountryIso()
  );
  const [phoneCountryIso, setPhoneCountryIso] = useState(initialParsedPhone.iso);
  const [phoneNational, setPhoneNational] = useState(initialParsedPhone.national);
  const [city, setCity] = useState(user.city || '');
  const [address, setAddress] = useState(user.address || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const [claimNotesMap, setClaimNotesMap] = useState<Record<string, string>>({});
  const [submittingClaimId, setSubmittingClaimId] = useState('');
  const [claimNotice, setClaimNotice] = useState<{
    drawId: string;
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [notifError, setNotifError] = useState('');
  const [alertsNotice, setAlertsNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmClearPayments, setConfirmClearPayments] = useState(false);
  const [confirmClearAlerts, setConfirmClearAlerts] = useState(false);
  const [clearingHistoryKey, setClearingHistoryKey] = useState<'payments' | 'alerts' | null>(null);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [removePassword, setRemovePassword] = useState('');
  const [removeAcknowledged, setRemoveAcknowledged] = useState(false);
  const [removingAccount, setRemovingAccount] = useState(false);
  const [removeError, setRemoveError] = useState('');

  useEffect(() => {
    setDisplayName(user.displayName || '');
    const parsed = parsePhoneToCountryAndNational(
      user.phone || '',
      detectDefaultCountryIso()
    );
    setPhoneCountryIso(parsed.iso);
    setPhoneNational(parsed.national);
    setCity(user.city || '');
    setAddress(user.address || '');
  }, [user.uid, user.displayName, user.phone, user.city, user.address]);

  // Wallet Top-Up State
  const [topupAmountPkr, setTopupAmountPkr] = useState('1000');
  const [topupMethod, setTopupMethod] = useState<WalletTopupUiMethod>(() => {
    if (paymentSettings.showCard !== false) return 'card';
    if (paymentSettings.showGooglePay !== false && paymentSettings.showSafepay !== false) {
      return 'google_pay';
    }
    if (paymentSettings.showJazzcash !== false) return 'jazzcash';
    if (paymentSettings.showEasypaisa !== false) return 'easypaisa';
    if (paymentSettings.showRaast !== false) return 'raast';
    if (paymentSettings.showBankTransfer !== false) return 'bank_transfer';
    return 'card';
  });
  const [manualTopupFallback, setManualTopupFallback] = useState(false);
  const [topupCountry, setTopupCountry] = useState('Pakistan');
  const [topupCustomCountry, setTopupCustomCountry] = useState('');
  const [topupCardholderName, setTopupCardholderName] = useState(user.displayName || '');
  const [topupCardNumber, setTopupCardNumber] = useState('');
  const [topupExpiryMonth, setTopupExpiryMonth] = useState('');
  const [topupExpiryYear, setTopupExpiryYear] = useState('');
  const [topupCvc, setTopupCvc] = useState('');
  const [topupTransactionId, setTopupTransactionId] = useState('');
  const [topupSenderAccount, setTopupSenderAccount] = useState(user.phone || '');
  const [topupReceiptNote, setTopupReceiptNote] = useState('');
  const [topupCopiedField, setTopupCopiedField] = useState('');
  const [submittingTopup, setSubmittingTopup] = useState(false);
  const submittingTopupLockRef = useRef(false);
  const [topupNotice, setTopupNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [walletSafepayConfig, setWalletSafepayConfig] = useState<SafepayConfigStatus | null>(null);
  const [walletSafepayUnreachable, setWalletSafepayUnreachable] = useState(false);
  const [publicGateways, setPublicGateways] = useState<GatewayPublicStatus[]>([]);
  const [manageWalletMethodsOpen, setManageWalletMethodsOpen] = useState(false);
  const [togglingWalletMethodKey, setTogglingWalletMethodKey] = useState<string | null>(null);
  const [nativeTopupOpenedUrl, setNativeTopupOpenedUrl] = useState('');
  const pendingAutoStartTopupRef = useRef<{
    amountPkr: number;
    method: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast';
  } | null>(null);
  const [walletSafepaySession, setWalletSafepaySession] = useState<{
    order: SafepayOrderRecord;
    topupId: string;
    method: WalletTopupUiMethod;
    isDirectMobileOffline?: boolean;
  } | null>(null);
  const [walletIframeLoaded, setWalletIframeLoaded] = useState(false);
  const [walletIframeSettling, setWalletIframeSettling] = useState(false);
  const [walletPaymentConfirmedOnServer, setWalletPaymentConfirmedOnServer] = useState(false);
  const [walletSecondsLeft, setWalletSecondsLeft] = useState<number>(600);
  const [walletVerifyingNow, setWalletVerifyingNow] = useState(false);
  const [walletVerifyStatus, setWalletVerifyStatus] = useState('');
  const [verifyingTopupId, setVerifyingTopupId] = useState<string | null>(null);
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);
  const [paymentVerifyNotice, setPaymentVerifyNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [pushState, setPushState] = useState<PushPermissionState>(() => getPushPermissionState());
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState<string>('');
  const [pushActionHint, setPushActionHint] = useState<{
    needsNewTab?: boolean;
    needsAppSettings?: boolean;
  }>({});
  const [dashMobileConfig, setDashMobileConfig] = useState<MobileAppConfig | null>(null);
  const [dashVersionInfo, setDashVersionInfo] = useState<AppVersionApiResponse | null>(
    externalVersionInfo
  );
  const [dashIosLookup, setDashIosLookup] = useState<IosStoreLookupResult | null>(
    externalIosLookup
  );
  const [dashNativeVer, setDashNativeVer] = useState('');
  const [dashServerConfigChecked, setDashServerConfigChecked] = useState(false);

  useEffect(() => {
    setPushState(getPushPermissionState());
    return subscribePushStateChanges((nextState) => {
      setPushState(nextState);
    });
  }, []);

  useEffect(() => {
    let active = true;
    void getNativeCapacitorAppVersionAsync().then((ver) => {
      if (active && ver) setDashNativeVer(ver);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (externalUpdateState) {
      setDashServerConfigChecked(true);
      return;
    }
    let active = true;
    const forceFetch = tab === 'notifications' || tab === 'profile';
    void Promise.allSettled([
      fetchMobileAppConfig(forceFetch),
      fetchAppVersionInfo(forceFetch),
      fetchIosStoreLookup(),
    ]).then(([cfgRes, verRes, iosRes]) => {
      if (!active) return;
      if (cfgRes.status === 'fulfilled') setDashMobileConfig(cfgRes.value);
      if (verRes.status === 'fulfilled' && verRes.value) setDashVersionInfo(verRes.value);
      if (iosRes.status === 'fulfilled' && iosRes.value) setDashIosLookup(iosRes.value);
      setDashServerConfigChecked(true);
    });
    return () => {
      active = false;
    };
  }, [tab, externalUpdateState]);

  const appUpdateInfo =
    externalUpdateState ||
    computeUniversalUpdateState({
      installedVersion: dashNativeVer || undefined,
      currentBuildId: APP_BUILD_ID,
      appRelease,
      legacyPaymentSettings: {
        androidLatestVersion: paymentSettings.androidLatestVersion,
        androidUpdateUrl: paymentSettings.androidUpdateUrl,
        androidUpdateNotes: paymentSettings.androidUpdateNotes,
        forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
        publicShareOrigin: paymentSettings.publicShareOrigin || publicShareOrigin,
      },
      appVersionInfo: externalVersionInfo || dashVersionInfo,
      mobileAppConfig: dashMobileConfig,
      iosStoreLookup: externalIosLookup || dashIosLookup,
      swUpdateAvailable,
      serverConfigChecked: dashServerConfigChecked,
    });

  const handleOpenAppUpdate = async () => {
    void upsertUserAppUpdateStatus({
      userId: user.uid,
      userEmail: user.email,
      platform: appUpdateInfo.platform,
      installedVersion: appUpdateInfo.installedVersion,
      targetVersion: appUpdateInfo.latestVersion,
      buildId: APP_BUILD_ID,
      publishedReleaseId: appUpdateInfo.publishedReleaseId,
      status: 'updating',
    });

    if (appUpdateInfo.destination === 'web_sw_refresh') {
      await applyWebAppUpdateSafely({
        targetVersion: appUpdateInfo.latestVersion,
        targetBuildId: (externalVersionInfo || dashVersionInfo)?.webBuildId,
        publishedReleaseId: appUpdateInfo.publishedReleaseId,
      });
      return;
    }

    if (appUpdateInfo.destination === 'app_store') {
      markPendingUpdateVerification({
        targetVersion: appUpdateInfo.latestVersion,
        previousVersion: appUpdateInfo.installedVersion,
        platform: 'ios',
        publishedReleaseId: appUpdateInfo.publishedReleaseId,
      });
      await openExternalUrlInBrowser(appUpdateInfo.iosAppStoreUrl || appUpdateInfo.updatePageUrl);
      return;
    }

    markPendingUpdateVerification({
      targetVersion: appUpdateInfo.latestVersion,
      previousVersion: appUpdateInfo.installedVersion,
      platform: 'android',
      publishedReleaseId: appUpdateInfo.publishedReleaseId,
    });

    if (appUpdateInfo.destination === 'play_in_app_or_store') {
      const playRes = await startGooglePlayInAppUpdateFlow(appUpdateInfo.isMandatory);
      if (playRes === 'started') return;
      if (openAndroidPlayStorePage(appUpdateInfo.playStoreUrl)) return;
      if (appUpdateInfo.androidChannel === 'play_store') return;
    }

    const res = await triggerAutomaticAppUpdate({
      updateInfo: {
        hasUpdate: appUpdateInfo.hasUpdate,
        latestVersion: appUpdateInfo.latestVersion,
        installedVersion: appUpdateInfo.installedVersion,
        hostedApkVersion: appUpdateInfo.hostedApkVersion,
        updateUrl: appUpdateInfo.updatePageUrl,
        directApkUrl: appUpdateInfo.directApkUrl,
        hasCustomUpdateUrl: Boolean(appRelease?.androidApkUrl || paymentSettings.androidUpdateUrl),
        hasExternalUpdateUrl: Boolean(
          appUpdateInfo.directApkUrl &&
            !appUpdateInfo.directApkUrl.includes('/downloads/qismatdraw.apk')
        ),
        staleServerApkMismatch: appUpdateInfo.staleServerApkMismatch,
        releaseNotes: appUpdateInfo.releaseNotes,
        isForced: appUpdateInfo.isMandatory,
      },
      isNative: isRunningInsideNativeWrapper(),
      openExternalUrl: openExternalUrlInBrowser,
    });
    if (!res.started && res.mode !== 'native_permission_needed' && res.fallbackUrl) {
      await openExternalUrlInBrowser(res.fallbackUrl);
    }
  };

  const handleEnablePushAlerts = async () => {
    setPushBusy(true);
    setPushNotice('');
    setPushActionHint({});
    try {
      const res = await requestAppPushPermission();
      setPushState(res.state);
      setPushNotice(res.message);
      setPushActionHint({
        needsNewTab: res.needsNewTab,
        needsAppSettings: res.needsAppSettings,
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushBusy(true);
    try {
      const ok = await sendTestPushNotification();
      setPushNotice(
        ok
          ? 'Test notification sent! Check your device or browser notification tray.'
          : 'Unable to display test notification right now. Check browser/device notification settings.'
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleAdminClearPaymentHistory = async () => {
    if (!isAdmin) return;
    setClearingHistoryKey('payments');
    setConfirmClearPayments(false);
    setPaymentVerifyNotice(null);
    try {
      const res = await clearPaymentHistoryByAdmin(user.uid, user.email);
      setPaymentVerifyNotice({
        kind: 'success',
        text:
          res.totalDeleted > 0
            ? `Cleared ${res.deletedPaymentsCount} payment history record(s). Wallet payments and saved payment details remain intact.`
            : 'No finalized payment history to clear.',
      });
    } catch (err) {
      setPaymentVerifyNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to clear payment history.',
      });
    } finally {
      setClearingHistoryKey(null);
    }
  };

  const handleAdminClearAlertsHistory = async () => {
    if (!isAdmin) return;
    setClearingHistoryKey('alerts');
    setConfirmClearAlerts(false);
    setAlertsNotice(null);
    setNotifError('');
    try {
      const res = await clearAlertsHistoryByAdmin(user.uid, user.email);
      setAlertsNotice({
        kind: 'success',
        text:
          res.deletedAlertsCount > 0
            ? `Cleared ${res.deletedAlertsCount} alert notification(s) from history.`
            : 'No alerts history to clear.',
      });
    } catch (err) {
      setAlertsNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to clear alerts history.',
      });
    } finally {
      setClearingHistoryKey(null);
    }
  };
  const walletPollRef = useRef<
    ((returnStatus?: string, manualTrigger?: boolean) => Promise<void>) | null
  >(null);
  const walletFullScreenRef = useRef(false);
  const walletAttemptNonceRef = useRef(0);
  const walletSessionRef = useRef<{
    order: SafepayOrderRecord;
    topupId: string;
    method: WalletTopupUiMethod;
    isDirectMobileOffline?: boolean;
  } | null>(null);
  const pendingTopupCreateRef = useRef<{
    tracker: string;
    promise: Promise<string | null>;
  } | null>(null);
  const activeTopupMetaRef = useRef<{
    tracker: string;
    amountPkr: number;
    method: WalletTopupUiMethod;
    methodLabel: string;
  } | null>(null);
  const latestWalletPropsRef = useRef({ user, isAdmin, formatMoney });
  latestWalletPropsRef.current = { user, isAdmin, formatMoney };

  useEffect(() => {
    walletSessionRef.current = walletSafepaySession;
    if (!walletSafepaySession) {
      walletFullScreenRef.current = false;
      setWalletPaymentConfirmedOnServer(false);
      setWalletVerifyStatus('');
      setWalletVerifyingNow(false);
    }
  }, [walletSafepaySession]);

  useEffect(() => {
    if (tab !== 'wallet') return;
    let active = true;
    void fetchSafepayConfig()
      .then((cfg) => {
        if (active) {
          setWalletSafepayConfig(cfg);
          setWalletSafepayUnreachable(false);
        }
      })
      .catch(() => {
        if (active) {
          setWalletSafepayConfig(null);
          setWalletSafepayUnreachable(true);
        }
      });
    void fetchPublicPaymentGateways()
      .then((gateways) => {
        if (active) {
          setPublicGateways(gateways);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [tab]);

  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      onRequestedTabConsumed?.();
    }
  }, [requestedTab, onRequestedTabConsumed]);

  useEffect(() => {
    if (!requestedTopup) return;
    setTab('wallet');
    setTopupAmountPkr(String(Math.max(100, Math.round(requestedTopup.amountPkr || 1000))));
    setTopupMethod(requestedTopup.method);
    setManualTopupFallback(false);
    setTopupNotice(null);
    if (requestedTopup.autoStartSafepay) {
      pendingAutoStartTopupRef.current = {
        amountPkr: Math.max(100, Math.round(requestedTopup.amountPkr || 1000)),
        method: requestedTopup.method,
      };
    }
    onRequestedTopupConsumed?.();
  }, [requestedTopup, onRequestedTopupConsumed]);

  useEffect(() => {
    const container = tabScrollContainerRef.current;
    const button = tabButtonRefs.current[tab];
    if (!container || !button) return;
    const containerRect = container.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const targetLeft =
      container.scrollLeft +
      (buttonRect.left - containerRect.left) -
      container.clientWidth / 2 +
      buttonRect.width / 2;
    container.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: 'smooth',
    });
  }, [tab]);

  const toSafepayTopupMethodId = (m: WalletTopupUiMethod): SafepayPaymentMethodId | null => {
    if (m === 'card' || m === 'google_pay' || m === 'jazzcash' || m === 'easypaisa' || m === 'raast') {
      return m;
    }
    return null;
  };

  const toFirestoreTopupMethod = (m: WalletTopupUiMethod): WalletTopupMethod =>
    m === 'google_pay' ? 'card' : m;

  const isTopupMethodEnabledOnSafepay = (m: WalletTopupUiMethod): boolean => {
    const spId = toSafepayTopupMethodId(m);
    if (!spId) return false;
    if (!walletSafepayConfig) return true;
    if (!walletSafepayConfig.configured) return false;
    if (!walletSafepayConfig.paymentMethods) return true;
    return Boolean(walletSafepayConfig.paymentMethods[spId]?.enabled);
  };

  const topupMethodsAll: Array<{ id: WalletTopupUiMethod; label: string; subtitle: string }> = [
    { id: 'card', label: 'Card Payment', subtitle: 'Visa · Mastercard' },
    { id: 'google_pay', label: 'Google Pay', subtitle: 'Fast Checkout' },
    { id: 'jazzcash', label: 'JazzCash', subtitle: 'Mobile Wallet' },
    { id: 'easypaisa', label: 'Easypaisa', subtitle: 'Mobile Wallet' },
    { id: 'raast', label: 'Raast', subtitle: 'Instant Bank Pay' },
    { id: 'cashmaal', label: 'CashMaal', subtitle: 'CashMaal PKR Gateway' },
    { id: 'volzix', label: 'Volzix', subtitle: 'Volzix Digital Gateway' },
    { id: 'bank_transfer', label: 'Bank IBFT', subtitle: 'Manual Transfer' },
  ];

  const isWalletMultiGatewayReady = (gwId: 'cashmaal' | 'volzix'): boolean => {
    const gw = publicGateways.find((g) => g.id === gwId);
    return Boolean(gw?.checkoutReady);
  };

  const walletSafepayPublic = publicGateways.find((g) => g.id === 'safepay');
  const walletSafepayActive =
    !walletSafepayUnreachable &&
    (walletSafepayPublic ? walletSafepayPublic.enabled : paymentSettings.showSafepay !== false) &&
    (walletSafepayConfig === null || walletSafepayConfig.configured);

  const isAdminTopupOptionEnabled = (id: WalletTopupUiMethod): boolean => {
    switch (id) {
      case 'safepay':
      case 'card':
        return paymentSettings.showCard !== false;
      case 'google_pay':
        return paymentSettings.showGooglePay !== false && paymentSettings.showSafepay !== false;
      case 'jazzcash':
        return paymentSettings.showJazzcash !== false;
      case 'easypaisa':
        return paymentSettings.showEasypaisa !== false;
      case 'raast':
        return paymentSettings.showRaast !== false;
      case 'cashmaal':
        return paymentSettings.showCashmaal === true;
      case 'volzix':
        return paymentSettings.showVolzix === true;
      case 'bank_transfer':
        return paymentSettings.showBankTransfer !== false;
    }
  };

  const handleAdminToggleWalletMethod = async (
    key:
      | 'showSafepay'
      | 'showCashmaal'
      | 'showVolzix'
      | 'showCard'
      | 'showGooglePay'
      | 'showJazzcash'
      | 'showEasypaisa'
      | 'showRaast'
      | 'showBankTransfer',
    nextEnabled: boolean
  ) => {
    if (!isAdmin) return;
    setTogglingWalletMethodKey(key);
    setTopupNotice(null);
    try {
      await updatePaymentSettingFields(
        { [key]: nextEnabled },
        user.uid,
        user.email,
        paymentSettings,
        { verifyFromServer: true }
      );
    } catch (err) {
      setTopupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to update payment option.',
      });
    } finally {
      setTogglingWalletMethodKey(null);
    }
  };

  const visibleTopupMethods = topupMethodsAll.filter((m) => {
    if (isAdmin) return true;
    switch (m.id) {
      case 'safepay':
        return paymentSettings.showSafepay !== false && walletSafepayActive;
      case 'card':
        return (
          paymentSettings.showCard !== false &&
          (walletSafepayActive ? isTopupMethodEnabledOnSafepay('card') : true)
        );
      case 'google_pay':
        return (
          paymentSettings.showGooglePay !== false &&
          ((walletSafepayActive && isTopupMethodEnabledOnSafepay('google_pay')) ||
            (isRunningInsideNativeWrapper() &&
              walletSafepayUnreachable &&
              paymentSettings.showSafepay !== false))
        );
      case 'jazzcash':
        return (
          paymentSettings.showJazzcash !== false &&
          (walletSafepayActive ? isTopupMethodEnabledOnSafepay('jazzcash') : true)
        );
      case 'easypaisa':
        return (
          paymentSettings.showEasypaisa !== false &&
          (walletSafepayActive ? isTopupMethodEnabledOnSafepay('easypaisa') : true)
        );
      case 'raast':
        return (
          paymentSettings.showRaast !== false &&
          (walletSafepayActive ? isTopupMethodEnabledOnSafepay('raast') : true)
        );
      case 'cashmaal':
        return paymentSettings.showCashmaal === true && isWalletMultiGatewayReady('cashmaal');
      case 'volzix':
        return paymentSettings.showVolzix === true && isWalletMultiGatewayReady('volzix');
      case 'bank_transfer':
        return paymentSettings.showBankTransfer !== false;
    }
  });

  const isNativeTopupSafepayWalletHandoff =
    isRunningInsideNativeWrapper() &&
    walletSafepayUnreachable &&
    paymentSettings.showSafepay !== false &&
    !manualTopupFallback &&
    (topupMethod === 'google_pay' || topupMethod === 'raast');

  const isNativeTopupInAppMobileWallet =
    isRunningInsideNativeWrapper() &&
    walletSafepayUnreachable &&
    paymentSettings.showSafepay !== false &&
    !manualTopupFallback &&
    (topupMethod === 'jazzcash' || topupMethod === 'easypaisa');

  const isTopupUsingMultiGateway =
    (topupMethod === 'cashmaal' || topupMethod === 'volzix') &&
    isWalletMultiGatewayReady(topupMethod);

  const isTopupUsingSafepay =
    !walletSafepayUnreachable &&
    paymentSettings.showSafepay !== false &&
    !manualTopupFallback &&
    toSafepayTopupMethodId(topupMethod) !== null &&
    (walletSafepayConfig === null ||
      (walletSafepayConfig.configured && isTopupMethodEnabledOnSafepay(topupMethod)));

  useEffect(() => {
    if (
      visibleTopupMethods.length > 0 &&
      !visibleTopupMethods.some((m) => m.id === topupMethod)
    ) {
      setTopupMethod(visibleTopupMethods[0].id);
    }
  }, [
    isAdmin,
    topupMethod,
    walletSafepayConfig,
    walletSafepayUnreachable,
    publicGateways,
    paymentSettings.showCard,
    paymentSettings.showGooglePay,
    paymentSettings.showSafepay,
    paymentSettings.showCashmaal,
    paymentSettings.showVolzix,
    paymentSettings.showEasypaisa,
    paymentSettings.showJazzcash,
    paymentSettings.showBankTransfer,
    paymentSettings.showRaast,
  ]);

  const activeWalletOrderId = walletSafepaySession?.order.orderId || '';
  const activeWalletTracker = walletSafepaySession?.order.tracker || '';
  const isDirectMobileTopupOffline = Boolean(
    walletSafepaySession?.isDirectMobileOffline ||
      activeWalletTracker.startsWith('direct_mobile_')
  );

  useEffect(() => {
    if (!activeWalletOrderId || !activeWalletTracker || isDirectMobileTopupOffline) return;
    return subscribeNativeBrowserReturn(() => {
      void walletPollRef.current?.(undefined, false);
    });
  }, [activeWalletOrderId, activeWalletTracker, isDirectMobileTopupOffline]);

  // Server-side Safepay verification & automatic wallet credit after payment verification
  useEffect(() => {
    if (!activeWalletOrderId || !activeWalletTracker || isDirectMobileTopupOffline) return;
    const initialSession = walletSessionRef.current;
    if (!initialSession || initialSession.isDirectMobileOffline) return;
    const order = initialSession.order;
    let active = true;
    let inFlight = false;
    let settled = false;

    const clearPendingStorage = () => {
      const storageGetters = [
        () => window.localStorage,
        () => window.sessionStorage,
      ];
      for (const getStorage of storageGetters) {
        try {
          const storage = getStorage();
          const raw = storage.getItem('qismat_pending_checkout');
          if (!raw) continue;
          const parsed = JSON.parse(raw) as { orderId?: string; tracker?: string };
          if (parsed.orderId === order.orderId || parsed.tracker === order.tracker) {
            storage.removeItem('qismat_pending_checkout');
          }
        } catch {
          // Ignore storage errors
        }
      }
    };

    const resolveTopupDoc = async (
      fallbackTopupId?: string
    ): Promise<WalletTopup | null> => {
      let topupId = '';
      if (
        pendingTopupCreateRef.current &&
        pendingTopupCreateRef.current.tracker === order.tracker
      ) {
        try {
          const createdId = await pendingTopupCreateRef.current.promise;
          if (createdId) topupId = createdId;
        } catch {
          // Fall back to ref/order/Firestore lookup
        }
      }
      if (!topupId) {
        topupId = walletSessionRef.current?.topupId || fallbackTopupId || '';
      }
      if (topupId) {
        const snap = await getDoc(doc(db, 'walletTopups', topupId));
        if (snap.exists()) {
          return { id: snap.id, ...(snap.data() as Omit<WalletTopup, 'id'>) };
        }
      }
      // Fallback: look up this user's Firestore walletTopups directly by safepayOrderId or tracker
      const currentUid = latestWalletPropsRef.current.user.uid;
      try {
        const q = query(collection(db, 'walletTopups'), where('userId', '==', currentUid));
        const snaps = await getDocs(q);
        for (const d of snaps.docs) {
          const data = { id: d.id, ...(d.data() as Omit<WalletTopup, 'id'>) };
          if (
            (order.orderId && data.safepayOrderId === order.orderId) ||
            (order.tracker && data.transactionId === order.tracker)
          ) {
            return data;
          }
        }
      } catch {
        // Ignore fallback query error
      }
      return null;
    };

    let dynamicExpiryMs = (() => {
      const parsedExp = order.expiresAt ? Date.parse(order.expiresAt) : Number.NaN;
      if (!Number.isNaN(parsedExp)) return parsedExp;
      const parsedCreated = order.createdAt ? Date.parse(order.createdAt) : Number.NaN;
      return !Number.isNaN(parsedCreated)
        ? parsedCreated + 10 * 60 * 1000
        : Date.now() + 10 * 60 * 1000;
    })();

    let serverConfirmedPaid = false;
    let pendingFollowUp: { returnStatus?: string; manualTrigger: boolean } | null = null;
    let retryTimerId: number | null = null;
    let settlingFastLoopId: number | null = null;
    let activeAutoVerifyInterval: number | null = null;
    let expiryChecked = false;
    let settlingStarted = false;

    const stopAllWalletPollingTimers = () => {
      if (retryTimerId !== null) {
        window.clearTimeout(retryTimerId);
        retryTimerId = null;
      }
      if (settlingFastLoopId !== null) {
        window.clearInterval(settlingFastLoopId);
        settlingFastLoopId = null;
      }
      if (activeAutoVerifyInterval !== null) {
        window.clearInterval(activeAutoVerifyInterval);
        activeAutoVerifyInterval = null;
      }
    };

    const pollOnce = async (
      returnStatus?: string,
      manualTrigger = false
    ): Promise<'settled' | 'pending'> => {
      if (!active || settled) return 'settled';
      if (inFlight) {
        if (returnStatus || manualTrigger) {
          pendingFollowUp = {
            returnStatus: returnStatus || pendingFollowUp?.returnStatus,
            manualTrigger: manualTrigger || Boolean(pendingFollowUp?.manualTrigger),
          };
        }
        return 'pending';
      }
      inFlight = true;
      if (manualTrigger) {
        setWalletVerifyingNow(true);
        setWalletVerifyStatus(
          serverConfirmedPaid
            ? 'Payment confirmed! Retrying wallet balance credit...'
            : 'Checking payment status with server...'
        );
      }
      try {
        const res = await verifySafepayPayment({
          orderId: order.orderId,
          tracker: order.tracker,
          ...(returnStatus ? { returnStatus } : {}),
        });
        if (!active || settled) return 'settled';

        // Sync server-extended expiry (e.g. during mobile 3D Secure / bank verification)
        if (res.order?.expiresAt) {
          const serverExp = Date.parse(res.order.expiresAt);
          if (!Number.isNaN(serverExp) && serverExp > dynamicExpiryMs) {
            dynamicExpiryMs = serverExp;
          }
        }

        const {
          user: liveUser,
          isAdmin: liveIsAdmin,
          formatMoney: liveFormatMoney,
        } = latestWalletPropsRef.current;

        if (res.verified && res.status === 'paid') {
          serverConfirmedPaid = true;
          stopAllWalletPollingTimers();
          setWalletPaymentConfirmedOnServer(true);
          setWalletIframeSettling(true);
          setWalletVerifyStatus('Payment confirmed! Crediting your wallet balance...');

          let topupDoc = await resolveTopupDoc(res.order.topupId);

          // If server confirmed PAID but background top-up record creation failed transiently, recover it now
          if (!topupDoc) {
            try {
              const meta =
                activeTopupMetaRef.current && activeTopupMetaRef.current.tracker === order.tracker
                  ? activeTopupMetaRef.current
                  : null;
              const fallbackMethod: WalletTopupMethod = meta
                ? toFirestoreTopupMethod(meta.method)
                : res.order.gateway === 'cashmaal' || res.order.gateway === 'volzix'
                  ? res.order.gateway
                  : res.order.paymentMethod === 'jazzcash' ||
                      res.order.paymentMethod === 'easypaisa' ||
                      res.order.paymentMethod === 'raast'
                    ? res.order.paymentMethod
                    : 'card';
              const fallbackLabel =
                meta?.methodLabel ||
                (res.order.gateway === 'cashmaal'
                  ? 'CashMaal'
                  : res.order.gateway === 'volzix'
                    ? 'Volzix'
                    : res.order.paymentMethod === 'google_pay'
                      ? 'Google Pay'
                      : fallbackMethod === 'card'
                        ? 'Card Payment'
                        : fallbackMethod);
              const fallbackAmount = Math.round(meta?.amountPkr || res.order.amountPkr || 0);
              if (fallbackAmount >= 100) {
                const created = await submitWalletTopupRequest({
                  user: liveUser,
                  amountPkr: fallbackAmount,
                  method: fallbackMethod,
                  transactionId: order.tracker,
                  senderAccount: `${fallbackLabel} (PKR)`,
                  receiptNote: `Online Wallet Recharge ${order.orderId}`,
                  safepaySession: {
                    orderId: order.orderId,
                    tracker: order.tracker,
                    checkoutUrl: order.checkoutUrl,
                    receiptHash: order.tracker,
                  },
                });
                void linkSafepayPaymentIds({
                  orderId: order.orderId,
                  tracker: order.tracker,
                  topupId: created.topupId,
                });
                const freshSnap = await getDoc(doc(db, 'walletTopups', created.topupId));
                if (freshSnap.exists()) {
                  topupDoc = {
                    id: freshSnap.id,
                    ...(freshSnap.data() as Omit<WalletTopup, 'id'>),
                  };
                }
              }
            } catch (recoverErr) {
              const detail =
                recoverErr instanceof Error
                  ? recoverErr.message
                  : 'Unable to record your wallet recharge.';
              setWalletVerifyStatus(
                `Payment was verified, but wallet record sync failed (${detail}). Tap "Check Again" to retry.`
              );
              return 'pending';
            }
          }

          if (!topupDoc) {
            setWalletVerifyStatus(
              'Payment was verified, waiting for wallet recharge record to finish syncing. Tap "Check Again" to credit your balance.'
            );
            return 'pending';
          }

          if (
            res.order.currency !== 'PKR' ||
            Math.abs(Number(topupDoc.amountPkr) - Number(res.order.amountPkr)) > 0.01 ||
            (topupDoc.safepayOrderId && topupDoc.safepayOrderId !== res.order.orderId)
          ) {
            settled = true;
            stopAllWalletPollingTimers();
            clearPendingStorage();
            if (active) {
              setWalletIframeSettling(false);
              setWalletVerifyStatus('');
              setTopupNotice({
                kind: 'error',
                text: 'Payment details (amount, currency, or order ID) did not match your recharge request. Please contact support.',
              });
            }
            return 'settled';
          }

          let creditedBalance = Number(liveUser.walletBalancePkr || 0) + res.order.amountPkr;

          if (topupDoc.status === 'pending') {
            let confirmError: unknown = null;
            let confirmSucceeded = false;
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                const out = await autoConfirmGatewayWalletTopup({
                  topup: topupDoc,
                  actorUid: liveUser.uid,
                  actorEmail: liveUser.email,
                  isAdmin: liveIsAdmin,
                });
                if (!out.confirmed) {
                  throw new Error('Wallet balance update did not complete.');
                }
                creditedBalance = out.newBalancePkr;
                confirmSucceeded = true;
                break;
              } catch (err) {
                confirmError = err;
                if (attempt < 2) {
                  await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
                }
              }
            }
            if (!confirmSucceeded) {
              let detail = 'Unable to credit wallet balance right now.';
              if (confirmError instanceof Error && confirmError.message) {
                try {
                  const parsed = JSON.parse(confirmError.message) as { error?: string };
                  detail = parsed?.error || confirmError.message;
                } catch {
                  detail = confirmError.message;
                }
              }
              setWalletVerifyStatus(
                `Payment was verified, but wallet credit failed (${detail}). Tap "Check Again" to retry.`
              );
              return 'pending';
            }
          } else if (topupDoc.status === 'approved') {
            creditedBalance = Number(liveUser.walletBalancePkr || 0);
          } else {
            setWalletVerifyStatus(
              `Wallet recharge record is currently marked ${topupDoc.status}. Tap "Check Again" to refresh.`
            );
            return 'pending';
          }

          settled = true;
          clearPendingStorage();

          if (!active) return 'settled';
          setWalletSafepaySession(null);
          setWalletIframeSettling(false);
          setWalletVerifyStatus('');
          setTopupNotice({
            kind: 'success',
            text: `Wallet recharged! ${liveFormatMoney(res.order.amountPkr)} verified (Ref ${res.order.tracker}) and credited automatically. New balance: ${liveFormatMoney(creditedBalance)}.`,
          });
          return 'settled';
        } else if (res.status === 'processing') {
          return 'pending';
        } else if (
          res.status === 'failed' ||
          res.status === 'cancelled' ||
          res.status === 'expired'
        ) {
          if (
            (order.checkoutFlow === 'direct_wallet' ||
              order.paymentMethod === 'easypaisa' ||
              order.paymentMethod === 'jazzcash') &&
            res.status === 'failed' &&
            res.order?.safepayState === 'CAPTURE_FAILED'
          ) {
            // Keep mobile wallet panel open so user can review decline message and retry with a fresh authorization
            return 'pending';
          }
          settled = true;
          clearPendingStorage();

          const reasonText =
            res.status === 'cancelled'
              ? 'Wallet recharge was cancelled before completion.'
              : res.status === 'expired'
                ? 'Wallet recharge session expired before payment completed.'
                : 'Wallet recharge payment failed. No funds were added.';

          const topupDoc = await resolveTopupDoc(res.order.topupId);
          if (topupDoc && topupDoc.status === 'pending') {
            try {
              await autoRejectGatewayWalletTopup({
                topup: topupDoc,
                reason: reasonText,
                actorUid: liveUser.uid,
                actorEmail: liveUser.email,
                isAdmin: liveIsAdmin,
              });
            } catch {
              // Ignore non-blocking cleanup errors
            }
          }

          if (!active) return 'settled';
          walletAttemptNonceRef.current += 1;
          setWalletSafepaySession(null);
          setWalletIframeSettling(false);
          setWalletVerifyStatus('');
          setTopupNotice({
            kind: 'error',
            text: reasonText,
          });
          return 'settled';
        }

        if (manualTrigger) {
          setWalletVerifyStatus(
            'Payment is still pending confirmation. Complete payment in the checkout window — your wallet will credit automatically once confirmed.'
          );
        }
        return 'pending';
      } catch (err) {
        if (manualTrigger) {
          setWalletVerifyStatus(
            err instanceof Error
              ? err.message
              : 'Unable to check payment right now. Retrying automatically...'
          );
        }
        return 'pending';
      } finally {
        inFlight = false;
        if (manualTrigger && active) {
          setWalletVerifyingNow(false);
        }
        if (pendingFollowUp && active && !settled && !serverConfirmedPaid) {
          const next = pendingFollowUp;
          pendingFollowUp = null;
          void pollOnce(next.returnStatus, next.manualTrigger);
        } else {
          pendingFollowUp = null;
        }
      }
    };

    const startFastVerifyLoop = (returnStatus?: string) => {
      if (!active || settled || serverConfirmedPaid) return;
      settlingStarted = true;
      if (retryTimerId !== null) {
        window.clearTimeout(retryTimerId);
        retryTimerId = null;
      }
      if (settlingFastLoopId !== null) {
        window.clearInterval(settlingFastLoopId);
        settlingFastLoopId = null;
      }
      void pollOnce(returnStatus);
      settlingFastLoopId = window.setInterval(() => {
        if (!active || settled || serverConfirmedPaid) {
          if (settlingFastLoopId !== null) {
            window.clearInterval(settlingFastLoopId);
            settlingFastLoopId = null;
          }
          return;
        }
        void pollOnce(returnStatus);
      }, 2000);
    };

    const verifyNowAndKeepChecking = async (returnStatus?: string, manualTrigger = false) => {
      if (!active || settled) return;
      const outcome = await pollOnce(returnStatus, manualTrigger);
      if (!active || settled || outcome === 'settled' || serverConfirmedPaid) return;
      if (returnStatus || manualTrigger) {
        startFastVerifyLoop(returnStatus);
      }
    };

    walletPollRef.current = verifyNowAndKeepChecking;

    const isDirectWalletPoll =
      order.checkoutFlow === 'direct_wallet' ||
      order.paymentMethod === 'easypaisa' ||
      order.paymentMethod === 'jazzcash';

    // Auto-verify active wallet recharge (gentle 8s for direct mobile wallets to avoid gateway rate limits; 2.5s for embedded iframe)
    activeAutoVerifyInterval = window.setInterval(
      () => {
        if (!active || settled || settlingStarted || serverConfirmedPaid) return;
        void pollOnce();
      },
      isDirectWalletPoll ? 8000 : 2500
    );

    const handleWindowFocusOrVisible = () => {
      if (!active || settled || serverConfirmedPaid) return;
      if (document.visibilityState === 'hidden') return;
      void pollOnce();
    };
    window.addEventListener('focus', handleWindowFocusOrVisible);
    window.addEventListener('pageshow', handleWindowFocusOrVisible);
    document.addEventListener('visibilitychange', handleWindowFocusOrVisible);

    const isCardNoTimer =
      order.paymentMethod === 'card' || order.paymentMethod === 'google_pay';
    const syncCountdown = () => {
      if (isCardNoTimer) return;
      const remaining = Math.max(0, Math.ceil((dynamicExpiryMs - Date.now()) / 1000));
      setWalletSecondsLeft(remaining);
      if (remaining === 0 && !expiryChecked && !settled && !serverConfirmedPaid) {
        expiryChecked = true;
        void pollOnce();
      }
    };
    syncCountdown();
    const countdownId = isCardNoTimer ? null : window.setInterval(syncCountdown, 1000);

    const handleWalletReturnSignal = (payload: {
      type?: string;
      status?: string;
      orderId?: string;
      tracker?: string;
    } | null | undefined) => {
      if (!active || settled) return;
      if (!payload || payload.type !== 'QISMAT_SAFEPAY_RETURN') return;
      if (payload.tracker && payload.tracker !== order.tracker) return;
      if (payload.orderId && payload.orderId !== order.orderId) return;
      setWalletIframeSettling(true);
      if (!serverConfirmedPaid) {
        startFastVerifyLoop(payload.status === 'cancelled' ? 'cancelled' : 'success');
      }
    };

    const handleGatewayMessage = (event: MessageEvent) => {
      if (settled) return;
      const origin = String(event.origin || '').toLowerCase();
      const allowedReturnOrigins = [window.location.origin.toLowerCase()];
      if (isRunningInsideNativeWrapper()) {
        const mobileApiOrigin = resolveMobileBackendOrigin().toLowerCase();
        if (mobileApiOrigin) allowedReturnOrigins.push(mobileApiOrigin);
      }
      if (allowedReturnOrigins.includes(origin)) {
        handleWalletReturnSignal(
          event.data as
            | { type?: string; status?: string; orderId?: string; tracker?: string }
            | null
            | undefined
        );
        return;
      }
      if (!origin.includes('getsafepay.com')) return;
      const raw =
        typeof event.data === 'string'
          ? event.data.toLowerCase()
          : JSON.stringify(event.data || '').toLowerCase();
      if (
        raw.includes('paid') ||
        raw.includes('success') ||
        raw.includes('complete') ||
        raw.includes('ended') ||
        raw.includes('authorized') ||
        raw.includes('verified') ||
        raw.includes('cancel') ||
        raw.includes('fail')
      ) {
        if (!serverConfirmedPaid) {
          void pollOnce();
          if (retryTimerId !== null) window.clearTimeout(retryTimerId);
          retryTimerId = window.setTimeout(() => {
            retryTimerId = null;
            if (!active || settled || serverConfirmedPaid) return;
            void pollOnce();
          }, 1200);
        }
      }
    };

    const handleStorageSignal = (event: StorageEvent) => {
      if (event.key !== 'qismat_payment_return_signal' || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as {
          type?: string;
          status?: string;
          orderId?: string;
          tracker?: string;
        };
        handleWalletReturnSignal(parsed);
      } catch {
        // Ignore malformed storage signals
      }
    };

    let broadcastChannel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        broadcastChannel = new BroadcastChannel('qismat_payment_return');
        broadcastChannel.onmessage = (ev) => {
          handleWalletReturnSignal(
            ev.data as
              | { type?: string; status?: string; orderId?: string; tracker?: string }
              | null
              | undefined
          );
        };
      }
    } catch {
      broadcastChannel = null;
    }

    window.addEventListener('message', handleGatewayMessage);
    window.addEventListener('storage', handleStorageSignal);

    return () => {
      active = false;
      walletPollRef.current = null;
      stopAllWalletPollingTimers();
      if (countdownId !== null) window.clearInterval(countdownId);
      if (broadcastChannel) {
        try {
          broadcastChannel.close();
        } catch {
          // Ignore close errors
        }
      }
      window.removeEventListener('focus', handleWindowFocusOrVisible);
      window.removeEventListener('pageshow', handleWindowFocusOrVisible);
      document.removeEventListener('visibilitychange', handleWindowFocusOrVisible);
      window.removeEventListener('message', handleGatewayMessage);
      window.removeEventListener('storage', handleStorageSignal);
    };
  }, [activeWalletOrderId, activeWalletTracker, user.uid]);

  // Auto-verify any pending Safepay wallet recharge when returning to the Wallet tab or window
  // (e.g., after paying in Full Screen or a mobile wallet app and closing the modal).
  const pendingSafepayTopupsSig = walletTopups
    .filter(
      (tp) =>
        tp.status === 'pending' &&
        Boolean(tp.safepayOrderId) &&
        /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(tp.transactionId || '')
    )
    .map((tp) => tp.id)
    .join(',');

  const walletTopupsRef = useRef(walletTopups);
  walletTopupsRef.current = walletTopups;

  useEffect(() => {
    if (!pendingSafepayTopupsSig || activeWalletOrderId) return;
    let active = true;
    let checking = false;

    const syncPendingTopups = async () => {
      if (!active || checking || walletSessionRef.current) return;
      const pendingList = walletTopupsRef.current.filter(
        (tp) =>
          tp.status === 'pending' &&
          Boolean(tp.safepayOrderId) &&
          /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(tp.transactionId || '')
      );
      if (pendingList.length === 0) return;
      checking = true;
      try {
        const {
          user: liveUser,
          isAdmin: liveIsAdmin,
          formatMoney: liveFormatMoney,
        } = latestWalletPropsRef.current;

        for (const tp of pendingList.slice(0, 3)) {
          if (!active) break;
          try {
            const res = await verifySafepayPayment({
              orderId: tp.safepayOrderId,
              tracker: tp.transactionId,
            });
            if (!active) break;
            if (res.verified && res.status === 'paid') {
              const out = await autoConfirmGatewayWalletTopup({
                topup: tp,
                actorUid: liveUser.uid,
                actorEmail: liveUser.email,
                isAdmin: liveIsAdmin,
              });
              if (active && out.confirmed) {
                setTopupNotice({
                  kind: 'success',
                  text: `Wallet recharged! ${liveFormatMoney(tp.amountPkr)} verified automatically (Ref ${tp.transactionId}). New balance: ${liveFormatMoney(out.newBalancePkr)}.`,
                });
              }
            } else if (
              res.status === 'failed' ||
              res.status === 'cancelled' ||
              res.status === 'expired'
            ) {
              await autoRejectGatewayWalletTopup({
                topup: tp,
                reason:
                  res.order.failureReason ||
                  (res.status === 'cancelled'
                    ? 'Wallet recharge was cancelled before completion.'
                    : res.status === 'expired'
                      ? 'Wallet recharge session expired before payment completed.'
                      : 'Wallet recharge payment failed.'),
                actorUid: liveUser.uid,
                actorEmail: liveUser.email,
                isAdmin: liveIsAdmin,
              });
            }
          } catch {
            // Non-blocking background check
          }
        }
      } finally {
        checking = false;
      }
    };

    void syncPendingTopups();
    const intervalId = window.setInterval(() => {
      void syncPendingTopups();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') {
        void syncPendingTopups();
      }
    };
    window.addEventListener('focus', onVisible);
    window.addEventListener('pageshow', onVisible);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('pageshow', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pendingSafepayTopupsSig, activeWalletOrderId]);

  const handleVerifyPendingTopupRow = async (tp: WalletTopup) => {
    if (verifyingTopupId) return;
    setVerifyingTopupId(tp.id);
    setTopupNotice(null);
    try {
      const res = await verifySafepayPayment({
        orderId: tp.safepayOrderId,
        tracker: tp.transactionId,
      });
      if (res.verified && res.status === 'paid') {
        const out = await autoConfirmGatewayWalletTopup({
          topup: tp,
          actorUid: user.uid,
          actorEmail: user.email,
          isAdmin,
        });
        if (!out.confirmed) {
          throw new Error('Wallet balance update did not complete. Please try again.');
        }
        setTopupNotice({
          kind: 'success',
          text: `Wallet recharged! ${formatMoney(tp.amountPkr)} verified (Ref ${tp.transactionId}). New balance: ${formatMoney(out.newBalancePkr)}.`,
        });
      } else if (res.status === 'processing') {
        setTopupNotice({
          kind: 'error',
          text: `Payment ${tp.transactionId} is currently in bank verification (Processing). Your wallet will credit automatically once confirmed.`,
        });
      } else if (
        res.status === 'failed' ||
        res.status === 'cancelled' ||
        res.status === 'expired'
      ) {
        const reasonText =
          res.order.failureReason ||
          (res.status === 'cancelled'
            ? 'Wallet recharge was cancelled before completion.'
            : res.status === 'expired'
              ? 'Wallet recharge session expired before payment completed.'
              : 'Wallet recharge payment failed.');
        await autoRejectGatewayWalletTopup({
          topup: tp,
          reason: reasonText,
          actorUid: user.uid,
          actorEmail: user.email,
          isAdmin,
        });
        setTopupNotice({ kind: 'error', text: reasonText });
      } else {
        setTopupNotice({
          kind: 'error',
          text: `Payment ${tp.transactionId} is still pending confirmation. Your wallet will credit automatically once confirmed.`,
        });
      }
    } catch (err) {
      setTopupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to verify wallet recharge right now.',
      });
    } finally {
      setVerifyingTopupId(null);
    }
  };

  const handleVerifyPendingPaymentRow = async (pay: Payment) => {
    if (verifyingPaymentId) return;
    setVerifyingPaymentId(pay.id);
    setPaymentVerifyNotice(null);
    try {
      const baseTracker = pay.transactionId.replace(/-\d+$/, '');
      const res = await verifySafepayPayment({
        orderId: pay.safepayOrderId,
        tracker: baseTracker,
      });
      if (res.verified && res.status === 'paid') {
        const confirmOut = await autoConfirmGatewayPayment({
          payment: pay,
          actorUid: user.uid,
          actorEmail: user.email,
          isAdmin,
        });
        if (!confirmOut.confirmed) {
          throw new Error('Ticket confirmation did not complete. Please try again.');
        }
        setPaymentVerifyNotice({
          kind: 'success',
          text: `Payment verified! Your tickets (${pay.ticketNumbers.join(', ')}) for ${pay.prizeTitle} are now confirmed.`,
        });
      } else if (res.status === 'processing') {
        setPaymentVerifyNotice({
          kind: 'error',
          text: `Payment ${pay.transactionId} is currently in bank verification (Processing). Please check again shortly.`,
        });
      } else if (
        res.status === 'failed' ||
        res.status === 'cancelled' ||
        res.status === 'expired'
      ) {
        const reasonText =
          res.order.failureReason ||
          (res.status === 'cancelled'
            ? 'Payment was cancelled before completion.'
            : res.status === 'expired'
              ? 'Unpaid ticket reservation expired before payment completed.'
              : 'Payment failed.');
        await autoReleaseGatewayPayment({
          payment: pay,
          reason: reasonText,
          targetStatus: res.status,
          actorUid: user.uid,
          actorEmail: user.email,
          isAdmin,
        });
        setPaymentVerifyNotice({ kind: 'error', text: reasonText });
      } else {
        setPaymentVerifyNotice({
          kind: 'error',
          text: `Payment ${pay.transactionId} is still pending confirmation.`,
        });
      }
    } catch (err) {
      setPaymentVerifyNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to verify payment right now.',
      });
    } finally {
      setVerifyingPaymentId(null);
    }
  };

  const visibleTickets = tickets.filter((t) => t.status !== 'cancelled');
  const confirmedTickets = visibleTickets.filter((t) => t.status === 'confirmed' || t.status === 'won');
  const pendingTickets = visibleTickets.filter((t) => t.status === 'pending');
  const myWins = draws.filter((d) => d.winnerUserId === user.uid);
  const visibleNotifications = notifications.filter((n) => n.type !== 'referral_reward');
  const unreadCount = visibleNotifications.filter((n) => !n.read).length;

  const walletBalancePkr = Math.max(0, Number(user.walletBalancePkr ?? 0));
  const pendingTopupsTotalPkr = walletTopups
    .filter((t) => t.status === 'pending')
    .reduce((sum, t) => sum + t.amountPkr, 0);

  const myUpcomingDraws = prizes.filter(
    (p) =>
      p.status !== 'completed' &&
      p.status !== 'cancelled' &&
      confirmedTickets.some((t) => t.prizeId === p.id)
  );

  const totalSpentPkr = payments
    .filter((p) => p.status === 'paid' || p.status === 'verified')
    .reduce((acc, p) => acc + p.amountPkr, 0);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (cleanName.length < 2) {
      setProfileNotice({
        kind: 'error',
        text: 'Full name must be at least 2 characters.',
      });
      return;
    }

    let validE164Phone = '';
    try {
      validE164Phone = validateInternationalCallingNumber(phoneCountryIso, phoneNational).e164;
    } catch (err) {
      setProfileNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Please enter a valid calling number.',
      });
      return;
    }

    setSavingProfile(true);
    setProfileNotice(null);
    try {
      await updateUserProfile(user.uid, {
        displayName: cleanName,
        phone: validE164Phone,
        city,
        address,
      });
      void syncUserLoginAliases(auth.currentUser, validE164Phone, user.email);
      setProfileNotice({ kind: 'success', text: 'Profile saved successfully.' });
    } catch (err) {
      setProfileNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSubmitClaim = async (draw: DrawResult) => {
    setSubmittingClaimId(draw.id);
    setClaimNotice(null);
    try {
      const notes =
        claimNotesMap[draw.id]?.trim() ||
        `Delivery to ${user.displayName}, Phone: ${user.phone || 'See profile'}, City: ${user.city || 'Pakistan'}, Address: ${user.address || 'Provided upon call'}`;
      await updateDrawClaimStatus(draw, 'claim_submitted', notes, user.uid, user.email, false);
      setClaimNotice({
        drawId: draw.id,
        kind: 'success',
        text: 'Prize claim submitted! Our team will contact you shortly.',
      });
    } catch (err) {
      setClaimNotice({
        drawId: draw.id,
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit prize claim right now.',
      });
    } finally {
      setSubmittingClaimId('');
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    setNotifError('');
    try {
      await markNotificationRead(notificationId);
    } catch (err) {
      setNotifError(
        err instanceof Error ? err.message : 'Unable to mark notification as read.'
      );
    }
  };

  const handleCopyWalletField = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setTopupCopiedField(key);
      window.setTimeout(() => setTopupCopiedField(''), 1800);
    }
  };

  const buildNativeTopupSafepayUrl = (
    amountNum: number,
    targetMethod: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast'
  ): string => {
    const base = resolveMobileBackendOrigin() || window.location.origin;
    const params = new URLSearchParams();
    params.set('mobile_checkout', '1');
    params.set('purpose', 'wallet_topup');
    params.set('method', targetMethod);
    params.set('amount', String(amountNum));
    return `${base}/?${params.toString()}`;
  };

  const startTopupSafepayOrder = async (
    amountNum: number,
    targetMethod: WalletTopupUiMethod
  ) => {
    const isCashmaalEasypaisa =
      targetMethod === 'easypaisa' &&
      paymentSettings.showSafepay === false &&
      paymentSettings.showCashmaal === true &&
      isWalletMultiGatewayReady('cashmaal') &&
      !manualTopupFallback;
    const isExternalMultiGateway =
      targetMethod === 'cashmaal' || targetMethod === 'volzix' || isCashmaalEasypaisa;
    const spMethodId = toSafepayTopupMethodId(targetMethod);
    if ((!isExternalMultiGateway && !spMethodId) || submittingTopupLockRef.current) return;
    submittingTopupLockRef.current = true;
    setSubmittingTopup(true);
    try {
      const targetGatewayId: 'cashmaal' | 'volzix' = isCashmaalEasypaisa
        ? 'cashmaal'
        : (targetMethod as 'cashmaal' | 'volzix');
      const idempotencyKey = `wtop_${user.uid}_${isExternalMultiGateway ? `${targetGatewayId}${isCashmaalEasypaisa ? '_epa' : ''}` : spMethodId}_${amountNum}_n${walletAttemptNonceRef.current}_${Math.floor(Date.now() / 15000)}`.slice(0, 96);
      const order = isExternalMultiGateway
        ? await createMultiGatewayCheckoutSession(targetGatewayId, {
            purpose: 'wallet_topup',
            amountPkr: amountNum,
            ...(isCashmaalEasypaisa ? { payMethod: 'epa' as const } : {}),
            userId: user.uid,
            userName: user.displayName,
            userEmail: user.email,
            userPhone: user.phone,
            idempotencyKey,
          })
        : await createSafepaySession({
            purpose: 'wallet_topup',
            paymentMethod: spMethodId!,
            amountPkr: amountNum,
            isTestPayment: false,
            userId: user.uid,
            userName: user.displayName,
            userEmail: user.email,
            userPhone: user.phone,
            idempotencyKey,
          });

      setWalletSafepayUnreachable(false);
      walletFullScreenRef.current = false;
      setWalletIframeLoaded(false);
      setWalletIframeSettling(false);
      const methodLabel =
        topupMethodsAll.find((m) => m.id === targetMethod)?.label || targetMethod;
      const firestoreTopupMethod = toFirestoreTopupMethod(targetMethod);
      activeTopupMetaRef.current = {
        tracker: order.tracker,
        amountPkr: amountNum,
        method: targetMethod,
        methodLabel,
      };
      const initialSession = {
        order,
        topupId: '',
        method: targetMethod,
      };
      walletSessionRef.current = initialSession;
      setWalletSafepaySession(initialSession);
      submittingTopupLockRef.current = false;
      setSubmittingTopup(false);
      const createTopupPromise = submitWalletTopupRequest({
        user,
        amountPkr: amountNum,
        method: firestoreTopupMethod,
        transactionId: order.tracker,
        senderAccount: `${methodLabel} (PKR)`,
        receiptNote: `Online Wallet Recharge ${order.orderId}`,
        safepaySession: {
          orderId: order.orderId,
          tracker: order.tracker,
          checkoutUrl: order.checkoutUrl,
          receiptHash: order.tracker,
        },
      })
        .then((res) => {
          void linkSafepayPaymentIds({
            orderId: order.orderId,
            tracker: order.tracker,
            topupId: res.topupId,
          });
          try {
            const payload = JSON.stringify({
              orderId: order.orderId,
              tracker: order.tracker,
              purpose: 'wallet_topup',
              topupId: res.topupId,
              uiMethod: targetMethod,
              createdAt: Date.now(),
            });
            window.sessionStorage.setItem('qismat_pending_checkout', payload);
            window.localStorage.setItem('qismat_pending_checkout', payload);
          } catch {
            // Ignore storage restrictions
          }
          setWalletSafepaySession((prev) => {
            if (!prev || prev.order.tracker !== order.tracker) return prev;
            const updated = { ...prev, topupId: res.topupId };
            walletSessionRef.current = updated;
            return updated;
          });
          return res.topupId;
        })
        .catch((err) => {
          setWalletSafepaySession((prev) =>
            prev && prev.order.tracker === order.tracker ? null : prev
          );
          setTopupNotice({
            kind: 'error',
            text:
              err instanceof Error
                ? err.message
                : 'Unable to record wallet recharge session.',
          });
          return null;
        });

      pendingTopupCreateRef.current = {
        tracker: order.tracker,
        promise: createTopupPromise,
      };
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : 'Unable to open secure checkout for wallet recharge.';
      if (/unreachable|unable to reach|failed to fetch|preview session refreshed|network/i.test(errMsg)) {
        setWalletSafepayUnreachable(true);
        if (
          isRunningInsideNativeWrapper() &&
          paymentSettings.showSafepay !== false &&
          (targetMethod === 'jazzcash' || targetMethod === 'easypaisa')
        ) {
          openInAppDirectTopupMobileWallet(amountNum, targetMethod);
          submittingTopupLockRef.current = false;
          setSubmittingTopup(false);
          return;
        }
        if (
          isRunningInsideNativeWrapper() &&
          paymentSettings.showSafepay !== false &&
          (targetMethod === 'google_pay' || targetMethod === 'raast')
        ) {
          const handoffUrl = buildNativeTopupSafepayUrl(amountNum, targetMethod);
          setNativeTopupOpenedUrl(handoffUrl);
          const displayLabel = targetMethod === 'google_pay' ? 'Google Pay' : 'Raast';
          setTopupNotice({
            kind: 'success',
            text: `Opened Safepay ${displayLabel} Checkout in your secure browser. Return here after paying — your wallet balance updates automatically.`,
          });
          void openExternalUrlInBrowser(handoffUrl);
          submittingTopupLockRef.current = false;
          setSubmittingTopup(false);
          return;
        }
        if (isRunningInsideNativeWrapper() && targetMethod === 'card') {
          setTopupNotice({
            kind: 'error',
            text: 'Enter your card details below to submit your wallet recharge directly in the app.',
          });
          submittingTopupLockRef.current = false;
          setSubmittingTopup(false);
          return;
        }
      }
      setTopupNotice({
        kind: 'error',
        text: errMsg,
      });
      submittingTopupLockRef.current = false;
      setSubmittingTopup(false);
    }
  };

  const openInAppDirectTopupMobileWallet = (
    amountNum: number,
    targetMethod: 'jazzcash' | 'easypaisa'
  ) => {
    const nowIso = new Date().toISOString();
    const randSuffix = Math.random().toString(16).slice(2, 8).toUpperCase();
    const orderId = `QD-TOPUP-${Date.now()}-${randSuffix}`;
    const tracker = `direct_mobile_${Date.now()}_${randSuffix}`;
    const localOrder: SafepayOrderRecord = {
      orderId,
      tracker,
      checkoutUrl: '',
      checkoutFlow: 'direct_wallet',
      environment: 'production',
      currency: 'PKR',
      amountPkr: amountNum,
      amountPaisa: Math.round(amountNum * 100),
      status: 'pending',
      safepayState: 'CREATED',
      isTestPayment: false,
      purpose: 'wallet_topup',
      paymentMethod: targetMethod,
      safepayIntent: targetMethod === 'jazzcash' ? 'PAYFAST' : 'EASYPAISA',
      userId: user.uid,
      userName: user.displayName,
      userEmail: user.email,
      userPhone: user.phone || '',
      prizeId: 'wallet_topup',
      prizeTitle: `Wallet Recharge (${formatPkr(amountNum)})`,
      ticketCount: 0,
      ticketNumbers: [],
      paymentIds: [],
      verifiedByWebhook: false,
      verifiedByReporter: false,
      webhookEventId: '',
      webhookSignatureValid: false,
      receiptHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
      verifiedAt: '',
    };
    const nextSession = {
      order: localOrder,
      topupId: '',
      method: targetMethod as WalletTopupUiMethod,
      isDirectMobileOffline: true,
    };
    walletSessionRef.current = nextSession;
    setWalletIframeLoaded(false);
    setWalletIframeSettling(false);
    setWalletPaymentConfirmedOnServer(false);
    setWalletVerifyStatus('');
    setTopupNotice(null);
    setNativeTopupOpenedUrl('');
    setWalletSafepaySession(nextSession);
  };

  useEffect(() => {
    const pending = pendingAutoStartTopupRef.current;
    if (
      !pending ||
      tab !== 'wallet' ||
      walletSafepayUnreachable ||
      paymentSettings.showSafepay === false ||
      !walletSafepayConfig?.configured ||
      walletSafepaySession ||
      submittingTopup
    ) {
      return;
    }
    pendingAutoStartTopupRef.current = null;
    void startTopupSafepayOrder(pending.amountPkr, pending.method);
  }, [
    tab,
    walletSafepayUnreachable,
    paymentSettings.showSafepay,
    walletSafepayConfig?.configured,
    walletSafepaySession,
    submittingTopup,
  ]);

  const handleSubmitTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTopupLockRef.current) return;
    setTopupNotice(null);

    const amountNum = Math.round(Number(topupAmountPkr));
    if (!Number.isFinite(amountNum) || amountNum < 100 || amountNum > 10000000) {
      setTopupNotice({
        kind: 'error',
        text: 'Enter a valid top-up amount between PKR 100 and PKR 10,000,000.',
      });
      return;
    }

    const spMethodId = toSafepayTopupMethodId(topupMethod);
    const walletSafepayDefinitivelyDisabled =
      walletSafepayConfig !== null &&
      (!walletSafepayConfig.configured || !isTopupMethodEnabledOnSafepay(topupMethod));

    if (
      isNativeTopupSafepayWalletHandoff &&
      (topupMethod === 'google_pay' || topupMethod === 'raast')
    ) {
      const handoffUrl = buildNativeTopupSafepayUrl(amountNum, topupMethod);
      setNativeTopupOpenedUrl(handoffUrl);
      const displayLabel = topupMethod === 'google_pay' ? 'Google Pay' : 'Raast';
      setTopupNotice({
        kind: 'success',
        text: `Opened Safepay ${displayLabel} Checkout in your secure browser. Return here after paying — your wallet balance updates automatically.`,
      });
      await openExternalUrlInBrowser(handoffUrl);
      return;
    }

    if (
      topupMethod === 'easypaisa' &&
      paymentSettings.showSafepay === false &&
      paymentSettings.showCashmaal === true &&
      isWalletMultiGatewayReady('cashmaal') &&
      !manualTopupFallback
    ) {
      await startTopupSafepayOrder(amountNum, topupMethod);
      return;
    }

    if (topupMethod === 'cashmaal' || topupMethod === 'volzix') {
      if (!isWalletMultiGatewayReady(topupMethod)) {
        setTopupNotice({
          kind: 'error',
          text: `${topupMethod === 'cashmaal' ? 'CashMaal' : 'Volzix'} gateway is currently turned OFF in Admin Gateway Management.`,
        });
        return;
      }
      await startTopupSafepayOrder(amountNum, topupMethod);
      return;
    }

    // Always try the live Safepay session first for JazzCash/Easypaisa when Safepay is enabled
    // so payments are recorded in Safepay History (only falling back offline if the API itself fails).
    const shouldAttemptSafepayTopup =
      paymentSettings.showSafepay !== false &&
      !manualTopupFallback &&
      spMethodId !== null &&
      !walletSafepayDefinitivelyDisabled &&
      (isTopupUsingSafepay || topupMethod === 'jazzcash' || topupMethod === 'easypaisa');

    if (shouldAttemptSafepayTopup) {
      await startTopupSafepayOrder(amountNum, topupMethod);
      return;
    }

    const manualMethod = toFirestoreTopupMethod(topupMethod);
    const resolvedCountry =
      topupCountry === 'Other Country' ? topupCustomCountry.trim() : topupCountry;
    if (manualMethod === 'card' && resolvedCountry.length < 2) {
      setTopupNotice({ kind: 'error', text: 'Please enter your card issuing country.' });
      return;
    }

    submittingTopupLockRef.current = true;
    setSubmittingTopup(true);
    try {
      const res = await submitWalletTopupRequest({
        user,
        amountPkr: amountNum,
        method: manualMethod,
        transactionId: topupTransactionId,
        senderAccount: topupSenderAccount,
        receiptNote: topupReceiptNote,
        cardDetails:
          manualMethod === 'card'
            ? {
                cardNumber: topupCardNumber,
                cardholderName: topupCardholderName,
                expiryMonth: topupExpiryMonth,
                expiryYear: topupExpiryYear,
                cvc: topupCvc,
                billingCountry: resolvedCountry,
                billingCurrency: 'PKR',
              }
            : undefined,
      });

      setTopupCardNumber('');
      setTopupExpiryMonth('');
      setTopupExpiryYear('');
      setTopupCvc('');
      setTopupTransactionId('');
      setTopupReceiptNote('');
      setTopupNotice({
        kind: 'success',
        text: `Top-up request for ${formatMoney(amountNum)} submitted (Ref ${res.normalizedTransactionId}). Your wallet will be credited once verified by admin.`,
      });
    } catch (err) {
      setTopupNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit wallet top-up request.',
      });
    } finally {
      submittingTopupLockRef.current = false;
      setSubmittingTopup(false);
    }
  };

  const tabs: Array<{ id: DashTab; label: string }> = [
    { id: 'tickets', label: `${t('dash.entries')} (${visibleTickets.length})` },
    { id: 'wallet', label: `${t('dash.wallet')} (${formatMoney(walletBalancePkr)})` },
    { id: 'payments', label: `${t('dash.payments')} (${payments.length})` },
    { id: 'upcoming', label: `${t('dash.upcomingDraws')} (${myUpcomingDraws.length})` },
    { id: 'wins', label: `${t('dash.winnings')} (${myWins.length})` },
    {
      id: 'notifications',
      label: unreadCount > 0 ? `${t('dash.alerts')} (${unreadCount})` : t('dash.alerts'),
    },
    { id: 'profile', label: t('dash.profile') },
  ];

  const isEntriesTab = tab === 'tickets';

  return (
    <div className={isEntriesTab ? 'bg-[#F4F5F7] min-h-[calc(100vh-4rem)] pb-24 md:pb-12' : 'pb-10'}>
      {/* Sticky Top Option Scroll Bar — always stays at the top of the Entries window for every selected option */}
      <div
        className={`sticky top-14 md:top-16 z-30 border-b border-zinc-200/70 backdrop-blur-md ${
          isEntriesTab ? 'bg-[#F4F5F7]/95' : 'bg-[#F4F4F7]/95'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
          <div
            ref={tabScrollContainerRef}
            className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0"
          >
            <div className="inline-flex items-center gap-1 p-1 bg-zinc-200/70 rounded-full min-w-max">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  ref={(el) => {
                    tabButtonRefs.current[item.id] = el;
                  }}
                  onClick={() => handleSelectTab(item.id)}
                  className={`px-3.5 py-2 text-xs font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tab === item.id
                      ? 'bg-white text-zinc-950 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-950'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <section
        className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${
          isEntriesTab ? 'pt-5 pb-10 space-y-6' : 'py-8 space-y-8'
        }`}
      >
        {!isEntriesTab && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[var(--qd-accent)] mb-1">
                  {t('dash.participantAccount')}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 font-display">
                  {t('dash.welcome')}, {user.displayName}
                </h1>
                <p className="text-xs text-zinc-500 mt-1">
                  {isSyntheticPhoneAuthEmail(user.email)
                    ? user.phone || 'Calling-Number Account'
                    : user.email}{' '}
                  {user.city ? `· ${user.city}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => handleSelectTab('wallet')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-900 text-xs font-bold rounded-full transition-colors cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                  <span>
                    {t('dash.wallet')} · {formatMoney(walletBalancePkr)}
                  </span>
                </button>
              </div>
            </div>

            {/* KPI Row */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
              <button
                type="button"
                onClick={() => handleSelectTab('wallet')}
                className="text-left bg-white border border-emerald-200 hover:border-emerald-400 rounded-xl p-5 transition-colors cursor-pointer"
              >
                <div className="text-xs text-zinc-500 flex items-center justify-between">
                  <span>{t('dash.walletBalance')}</span>
                  <Wallet className="w-4 h-4 text-emerald-700" />
                </div>
                <div className="text-2xl font-bold font-mono-tabular text-emerald-800 mt-2">
                  {formatMoney(walletBalancePkr)}
                </div>
              </button>
              <div className="bg-white border border-zinc-200 rounded-xl p-5">
                <div className="text-xs text-zinc-500 flex items-center justify-between">
                  <span>{t('dash.confirmedTickets')}</span>
                  <TicketIcon className="w-4 h-4 text-emerald-800" />
                </div>
                <div className="text-2xl font-bold font-mono-tabular text-zinc-900 mt-2">
                  {confirmedTickets.length}
                </div>
              </div>
              <div className="bg-white border border-zinc-200 rounded-xl p-5">
                <div className="text-xs text-zinc-500 flex items-center justify-between">
                  <span>Pending Verification</span>
                  <Clock className="w-4 h-4 text-amber-600" />
                </div>
                <div className="text-2xl font-bold font-mono-tabular text-amber-700 mt-2">
                  {pendingTickets.length}
                </div>
              </div>
              <div className="bg-white border border-zinc-200 rounded-xl p-5">
                <div className="text-xs text-zinc-500 flex items-center justify-between">
                  <span>Verified Spend</span>
                  <CreditCard className="w-4 h-4 text-zinc-500" />
                </div>
                <div className="text-2xl font-bold font-mono-tabular text-zinc-900 mt-2">
                  {formatMoney(totalSpentPkr)}
                </div>
              </div>
              <div className="bg-white border border-zinc-200 rounded-xl p-5">
                <div className="text-xs text-zinc-500 flex items-center justify-between">
                  <span>Winning Draws</span>
                  <Trophy className="w-4 h-4 text-amber-600" />
                </div>
                <div className="text-2xl font-bold font-mono-tabular text-zinc-900 mt-2">
                  {myWins.length}
                </div>
              </div>
            </div>
          </>
        )}

        {/* Tab Content */}
        {tab === 'tickets' && (
          <EntriesView
            tickets={tickets}
            prizes={prizes}
            draws={draws}
            onBuyMorePrize={onBuyMorePrize}
            onBrowsePrizes={onBrowsePrizes}
            onOpenWinnersWindow={onOpenWinnersWindow}
          />
        )}

      {tab === 'wallet' && (
        <div className="space-y-6">
          {/* Wallet Summary Banner */}
          <div className="bg-white border border-zinc-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--qd-accent)]">
                <Wallet className="w-4 h-4" />
                QismatDraw PKR Wallet
              </div>
              <div className="flex flex-wrap items-baseline gap-3">
                <h2 className="text-3xl font-extrabold font-mono-tabular text-zinc-900">
                  {formatMoney(walletBalancePkr)}
                </h2>
                {formatMoney(100) !== formatPkr(100) && (
                  <span className="text-xs font-mono-tabular text-zinc-500">
                    ({formatPkr(walletBalancePkr)})
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-600">
                Buy tickets instantly with your wallet balance — tickets are confirmed immediately in the draw with zero wait.
              </p>
              {onBrowsePrizes && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onBrowsePrizes}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-full transition-colors cursor-pointer shadow-xs"
                  >
                    <TicketIcon className="w-4 h-4" />
                    Buy Tickets with Wallet
                  </button>
                </div>
              )}
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-right">
                <div className="text-[11px] text-zinc-500">Pending Top-Ups</div>
                <div className="font-mono-tabular text-sm font-bold text-amber-700 mt-0.5">
                  {formatMoney(pendingTopupsTotalPkr)}
                </div>
              </div>
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-right">
                <div className="text-[11px] text-zinc-500">Transactions</div>
                <div className="font-mono-tabular text-sm font-bold text-zinc-900 mt-0.5">
                  {walletTransactions.length}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Add Funds / Top-Up Form */}
            <form
              onSubmit={handleSubmitTopup}
              className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-6 space-y-4"
            >
              <div>
                <h3 className="text-base font-bold text-zinc-900">Wallet Recharge / Add Money</h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Recharge in PKR using your preferred payment method. Balance is credited automatically only after server-side payment verification.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                  Quick Recharge Amount (PKR)
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {[500, 1000, 2500, 5000, 10000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTopupAmountPkr(String(preset))}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular font-bold border transition-colors cursor-pointer ${
                        Number(topupAmountPkr) === preset
                          ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {preset.toLocaleString('en-PK')}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  required
                  min={100}
                  max={10000000}
                  step={1}
                  value={topupAmountPkr}
                  onChange={(e) => setTopupAmountPkr(e.target.value)}
                  placeholder="Enter amount in PKR (min 100)"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-zinc-700">
                    Select Payment Method
                  </label>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setManageWalletMethodsOpen((prev) => !prev)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                        manageWalletMethodsOpen
                          ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                          : 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] border-[var(--qd-accent-border)] hover:bg-[var(--qd-accent-soft-hover)]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{manageWalletMethodsOpen ? 'Done' : 'Payment Options'}</span>
                    </button>
                  )}
                </div>

                {isAdmin && manageWalletMethodsOpen && (
                  <div className="mb-2.5 p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                    <div className="text-[11px] font-bold text-zinc-800">
                      Admin Payment Options (Show / Hide for Customers)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {(
                        [
                          { key: 'showSafepay' as const, label: 'SafePay Gateway', active: paymentSettings.showSafepay !== false },
                          { key: 'showCashmaal' as const, label: 'CashMaal Gateway', active: paymentSettings.showCashmaal === true },
                          { key: 'showVolzix' as const, label: 'Volzix Gateway', active: paymentSettings.showVolzix === true },
                          { key: 'showCard' as const, label: 'Card Payment', active: paymentSettings.showCard !== false },
                          { key: 'showGooglePay' as const, label: 'Google Pay', active: paymentSettings.showGooglePay !== false },
                          { key: 'showJazzcash' as const, label: 'JazzCash', active: paymentSettings.showJazzcash !== false },
                          { key: 'showEasypaisa' as const, label: 'Easypaisa', active: paymentSettings.showEasypaisa !== false },
                          { key: 'showRaast' as const, label: 'Raast', active: paymentSettings.showRaast !== false },
                          { key: 'showBankTransfer' as const, label: 'Bank IBFT', active: paymentSettings.showBankTransfer !== false },
                        ]
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={togglingWalletMethodKey === opt.key}
                          onClick={() => void handleAdminToggleWalletMethod(opt.key, !opt.active)}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-between gap-1.5 cursor-pointer ${
                            opt.active
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-white border-zinc-300 text-zinc-600'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          <span
                            className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                              opt.active ? 'bg-emerald-600 text-white' : 'bg-zinc-300 text-zinc-700'
                            }`}
                          >
                            {togglingWalletMethodKey === opt.key ? '...' : opt.active ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {visibleTopupMethods.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                    All external top-up receiving accounts are currently unavailable.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {visibleTopupMethods.map((m) => {
                      const disabledForCustomers = isAdmin && !isAdminTopupOptionEnabled(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setTopupMethod(m.id);
                            setManualTopupFallback(false);
                            setTopupNotice(null);
                          }}
                          className={`p-2.5 text-left rounded-xl border transition-colors cursor-pointer ${
                            topupMethod === m.id
                              ? 'border-[var(--qd-accent)] bg-[var(--qd-accent-soft)] text-zinc-900'
                              : disabledForCustomers
                                ? 'border-dashed border-amber-300 bg-amber-50/35 text-zinc-600 hover:border-amber-400'
                                : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-bold text-zinc-900 leading-tight">{m.label}</span>
                            {disabledForCustomers && (
                              <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-900 text-[8px] font-bold uppercase whitespace-nowrap">
                                Off
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 mt-0.5">{m.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {manualTopupFallback &&
                !walletSafepayUnreachable &&
                paymentSettings.showSafepay !== false &&
                toSafepayTopupMethodId(topupMethod) !== null &&
                (walletSafepayConfig === null ||
                  (walletSafepayConfig.configured && isTopupMethodEnabledOnSafepay(topupMethod))) && (
                  <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
                    <span>Manual receipt / card submission mode active.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setManualTopupFallback(false);
                        setTopupNotice(null);
                      }}
                      className="font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                    >
                      Switch back to Tap to Pay Auto Checkout
                    </button>
                  </div>
                )}

              {visibleTopupMethods.length > 0 && (topupMethod === 'cashmaal' || topupMethod === 'volzix') ? (
                isTopupUsingMultiGateway ? (
                  <div className="px-3 py-2.5 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center gap-2 text-[11px] font-medium text-emerald-950">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {topupMethod === 'cashmaal' ? 'CashMaal' : 'Volzix'} Online PKR Gateway · Wallet credits automatically after payment confirmation.
                    </span>
                  </div>
                ) : (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed space-y-1">
                    <div className="font-bold">
                      {topupMethod === 'cashmaal' ? 'CashMaal' : 'Volzix'} Gateway Requires AI Studio Secrets
                    </div>
                    <div>
                      Set {topupMethod === 'cashmaal' ? 'CASHMAAL_WEB_ID / CASHMAAL_ENABLED' : 'VOLZIX_API_KEY / VOLZIX_ENABLED'} in AI Studio Secrets and toggle {topupMethod === 'cashmaal' ? 'CashMaal' : 'Volzix'} ON under Admin Panel → Payment Options.
                    </div>
                  </div>
                )
              ) : visibleTopupMethods.length > 0 && (isTopupUsingSafepay || isNativeTopupSafepayWalletHandoff || isNativeTopupInAppMobileWallet) ? (
                <div className="space-y-2">
                  <div className="px-3 py-2 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center gap-2 text-[11px] font-medium text-emerald-950">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      QismatDraw Encrypted Checkout · Wallet credits automatically only after confirmed payment verification.
                    </span>
                  </div>
                  {(topupMethod === 'jazzcash' || topupMethod === 'easypaisa') && (
                    <div className="px-3 py-2 bg-zinc-50 border border-zinc-200 rounded-xl text-[11px] text-zinc-700 space-y-0.5">
                      <div>
                        Registered mobile:{' '}
                        <strong className="font-mono-tabular text-zinc-900">
                          {user.phone && /^(\+?92|0092|0)?3\d{9}$/.test(user.phone.replace(/[^\d+]/g, ''))
                            ? user.phone
                            : 'Enter Pakistani 03XX number in checkout'}
                        </strong>
                      </div>
                      <div className="text-zinc-500">
                        Never enter your wallet PIN, MPIN, or OTP inside QismatDraw — authorize only via the official Safepay prompt.
                      </div>
                    </div>
                  )}
                  {nativeTopupOpenedUrl && isNativeTopupSafepayWalletHandoff && (
                    <div className="flex justify-start">
                      <button
                        type="button"
                        onClick={() => {
                          void openExternalUrlInBrowser(nativeTopupOpenedUrl);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                      >
                        Re-open Safepay Checkout
                      </button>
                    </div>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (topupMethod === 'google_pay') {
                          setTopupMethod('card');
                        }
                        setManualTopupFallback(true);
                        setNativeTopupOpenedUrl('');
                        setTopupNotice(null);
                      }}
                      className="text-[11px] font-semibold text-zinc-500 hover:text-[var(--qd-accent)] underline cursor-pointer"
                    >
                      Prefer manual transfer / TID receipt instead?
                    </button>
                  </div>
                </div>
              ) : visibleTopupMethods.length > 0 && topupMethod === 'card' ? (
                <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3">
                  {paymentSettings.showSafepay === false && paymentSettings.showCashmaal === true && (
                    <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 leading-snug">
                      CashMaal&apos;s Receive Money API does not support direct Visa/Mastercard card checkout (only Easypaisa, JazzCash, and CashMaal Wallet). Use Easypaisa or CashMaal for automated gateway recharge, or enable SafePay for online card payments.
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Issuing Country
                      </label>
                      <select
                        value={topupCountry}
                        onChange={(e) => setTopupCountry(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-zinc-300 rounded-lg"
                      >
                        {ALL_COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Cardholder Name
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={topupCardholderName}
                        onChange={(e) => setTopupCardholderName(e.target.value)}
                        placeholder="Name on card"
                        className="w-full px-3 py-2 text-xs bg-white border border-zinc-300 rounded-lg"
                      />
                    </div>
                  </div>
                  {topupCountry === 'Other Country' && (
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={topupCustomCountry}
                      onChange={(e) => setTopupCustomCountry(e.target.value)}
                      placeholder="Enter country name"
                      className="w-full px-3 py-2 text-xs bg-white border border-zinc-300 rounded-lg"
                    />
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Card Number
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={topupCardNumber}
                      onChange={(e) =>
                        setTopupCardNumber(
                          e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ')
                        )
                      }
                      placeholder="4242 4242 4242 4242"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={2}
                      value={topupExpiryMonth}
                      onChange={(e) =>
                        setTopupExpiryMonth(e.target.value.replace(/\D/g, '').slice(0, 2))
                      }
                      placeholder="MM"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={4}
                      value={topupExpiryYear}
                      onChange={(e) =>
                        setTopupExpiryYear(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="YYYY"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      required
                      maxLength={4}
                      value={topupCvc}
                      onChange={(e) => setTopupCvc(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="CVC"
                      className="w-full px-3 py-2 text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                    />
                  </div>
                </div>
              ) : visibleTopupMethods.length > 0 && topupMethod === 'google_pay' ? (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed space-y-1.5">
                  <div className="font-bold">Google Pay requires Safepay Gateway</div>
                  <div>
                    Google Pay online checkout is currently inactive or disabled on your Safepay merchant settings. Enable Safepay Gateway or select another payment method.
                  </div>
                </div>
              ) : visibleTopupMethods.length > 0 ? (
                <div className="space-y-3">
                  <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs space-y-2">
                    <div className="font-semibold text-zinc-900">
                      Send {formatPkr(Math.round(Number(topupAmountPkr) || 0))} to Official Account
                    </div>
                    {topupMethod === 'easypaisa' && (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-zinc-500">Easypaisa ({paymentSettings.easypaisaTitle})</div>
                          <div className="font-mono-tabular font-bold text-zinc-900">
                            {paymentSettings.easypaisaNumber}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyWalletField('ep', paymentSettings.easypaisaNumber)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded text-zinc-700 cursor-pointer"
                        >
                          {topupCopiedField === 'ep' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                          {topupCopiedField === 'ep' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                    {topupMethod === 'jazzcash' && (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-zinc-500">JazzCash ({paymentSettings.jazzcashTitle})</div>
                          <div className="font-mono-tabular font-bold text-zinc-900">
                            {paymentSettings.jazzcashNumber}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyWalletField('jc', paymentSettings.jazzcashNumber)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded text-zinc-700 cursor-pointer"
                        >
                          {topupCopiedField === 'jc' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                          {topupCopiedField === 'jc' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                    {topupMethod === 'bank_transfer' && (
                      <div className="space-y-1">
                        <div className="text-zinc-600">
                          {paymentSettings.bankName} · {paymentSettings.bankAccountTitle}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular font-bold text-zinc-900 break-all">
                            {paymentSettings.bankIban}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyWalletField('iban', paymentSettings.bankIban)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded text-zinc-700 shrink-0 cursor-pointer"
                          >
                            {topupCopiedField === 'iban' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                            {topupCopiedField === 'iban' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}
                    {topupMethod === 'raast' && (
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-zinc-500">Raast ID ({paymentSettings.raastTitle})</div>
                          <div className="font-mono-tabular font-bold text-zinc-900">
                            {paymentSettings.raastId}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyWalletField('raast', paymentSettings.raastId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded text-zinc-700 cursor-pointer"
                        >
                          {topupCopiedField === 'raast' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                          {topupCopiedField === 'raast' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Transaction ID (TID)
                      </label>
                      <input
                        type="text"
                        required
                        minLength={6}
                        maxLength={80}
                        value={topupTransactionId}
                        onChange={(e) => setTopupTransactionId(e.target.value)}
                        placeholder="e.g. EP8942019384"
                        className="w-full px-3 py-2 text-xs font-mono-tabular border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Sender Mobile / Account
                      </label>
                      <input
                        type="text"
                        required
                        minLength={4}
                        maxLength={80}
                        value={topupSenderAccount}
                        onChange={(e) => setTopupSenderAccount(e.target.value)}
                        placeholder="e.g. 0300-1234567"
                        className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    maxLength={300}
                    value={topupReceiptNote}
                    onChange={(e) => setTopupReceiptNote(e.target.value)}
                    placeholder="Optional receipt note or bank reference"
                    className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                  />
                </div>
              ) : null}

              {topupNotice && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium border space-y-2 ${
                    topupNotice.kind === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <div>{topupNotice.text}</div>
                  {topupNotice.kind === 'error' &&
                    /unreachable|unable to reach the payment server|failed to fetch|preview session refreshed/i.test(
                      topupNotice.text
                    ) && (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {isTopupUsingSafepay && (
                          <button
                            type="button"
                            onClick={() => {
                              if (topupMethod === 'google_pay') {
                                setTopupMethod('card');
                              }
                              setManualTopupFallback(true);
                              setTopupNotice(null);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-white border border-red-300 hover:bg-red-100 text-red-800 text-[11px] font-bold cursor-pointer"
                          >
                            Switch to Manual Transfer
                          </button>
                        )}
                        {isRunningInsideNativeWrapper() && (
                          <button
                            type="button"
                            onClick={() => {
                              const base = resolveMobileBackendOrigin();
                              void openExternalUrlInBrowser(base || window.location.origin);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                          >
                            Open Web Recharge
                          </button>
                        )}
                      </div>
                    )}
                </div>
              )}

              <button
                type="submit"
                disabled={submittingTopup || visibleTopupMethods.length === 0}
                className="w-full py-3 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
              >
                {submittingTopup ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{isTopupUsingSafepay || isNativeTopupSafepayWalletHandoff || isNativeTopupInAppMobileWallet ? 'Opening Secure Checkout...' : 'Submitting Top-Up Request...'}</span>
                  </>
                ) : isTopupUsingSafepay || isNativeTopupSafepayWalletHandoff || isNativeTopupInAppMobileWallet ? (
                  <span>
                    Pay Now &amp; Recharge ({formatPkr(Math.max(0, Math.round(Number(topupAmountPkr) || 0)))})
                  </span>
                ) : (
                  <span>
                    Submit Top-Up Request ({formatPkr(Math.max(0, Math.round(Number(topupAmountPkr) || 0)))})
                  </span>
                )}
              </button>
            </form>

            {/* Right Column: Top-Up Requests & Ledger */}
            <div className="lg:col-span-7 space-y-6">
              {/* Top-Up Requests */}
              <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-zinc-200">
                  <h3 className="text-base font-bold text-zinc-900">
                    Top-Up Requests ({walletTopups.length})
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Online recharges credit automatically after server verification; manual bank transfers credit once approved.
                  </p>
                </div>
                {walletTopups.length === 0 ? (
                  <div className="p-8 text-center text-sm text-zinc-500">
                    No wallet top-up requests yet.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100">
                    {walletTopups.map((tp) => (
                      <div
                        key={tp.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-zinc-900 capitalize">
                            {tp.senderAccount?.toLowerCase().includes('google pay')
                              ? 'Google Pay'
                              : tp.method === 'card'
                                ? `Card${tp.billingCountry ? ` (${tp.billingCountry})` : ''}`
                                : tp.method.replace('_', ' ')}
                            {' · '}
                            <span className="font-mono-tabular text-zinc-500">
                              Ref: {tp.transactionId}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {formatPktDateTime(tp.createdAt)}
                            {tp.rejectionReason ? ` · Reason: ${tp.rejectionReason}` : ''}
                          </div>
                        </div>
                        <div className="text-left sm:text-right shrink-0 space-y-1">
                          <div className="font-mono-tabular font-bold text-zinc-900">
                            {formatMoney(tp.amountPkr)}
                          </div>
                          <div className="flex sm:justify-end items-center gap-2">
                            <span
                              className={`text-[11px] font-bold uppercase ${
                                tp.status === 'approved'
                                  ? 'text-emerald-700'
                                  : tp.status === 'rejected'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {tp.status}
                            </span>
                            {tp.status === 'pending' &&
                              Boolean(tp.safepayOrderId) &&
                              /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(tp.transactionId || '') && (
                                <button
                                  type="button"
                                  disabled={verifyingTopupId === tp.id}
                                  onClick={() => void handleVerifyPendingTopupRow(tp)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-bold text-emerald-800 disabled:opacity-50 cursor-pointer"
                                >
                                  <RefreshCw
                                    className={`w-3 h-3 ${verifyingTopupId === tp.id ? 'animate-spin' : ''}`}
                                  />
                                  {verifyingTopupId === tp.id ? 'Checking...' : 'Verify'}
                                </button>
                              )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Wallet Ledger */}
              <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-zinc-200">
                  <h3 className="text-base font-bold text-zinc-900">
                    Wallet Transaction Ledger ({walletTransactions.length})
                  </h3>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Immutable history of credits, ticket purchases, and automatic refunds.
                  </p>
                </div>
                {walletTransactions.length === 0 ? (
                  <div className="p-8 text-center text-sm text-zinc-500">
                    No wallet transactions recorded yet.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100">
                    {walletTransactions.map((tx) => {
                      const isCredit =
                        tx.type === 'topup' || tx.type === 'refund' || tx.type === 'admin_credit';
                      return (
                        <div
                          key={tx.id}
                          className="p-4 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                                isCredit
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-zinc-100 text-zinc-700'
                              }`}
                            >
                              {isCredit ? (
                                <ArrowDownLeft className="w-3.5 h-3.5" />
                              ) : (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-zinc-900 truncate">
                                {tx.description}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-zinc-500 mt-0.5">
                                {tx.referenceId} · {formatPktDateTime(tx.createdAt)}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div
                              className={`font-mono-tabular font-bold ${
                                isCredit ? 'text-emerald-700' : 'text-zinc-900'
                              }`}
                            >
                              {isCredit ? '+' : '-'}
                              {formatMoney(tx.amountPkr)}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-zinc-400">
                              Bal: {formatMoney(tx.balanceAfterPkr)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="p-6 border-b border-zinc-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">PKR Payment History</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Payment history clears automatically 1 week ({HISTORY_AUTO_CLEAR_DAYS} days) after draw announcement.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin && payments.length > 0 && (
                  <button
                    type="button"
                    disabled={clearingHistoryKey === 'payments'}
                    onClick={() => setConfirmClearPayments(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {clearingHistoryKey === 'payments' ? 'Clearing...' : 'Clear Payment History'}
                  </button>
                )}
              </div>
            </div>
            {paymentVerifyNotice && (
              <div
                className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${
                  paymentVerifyNotice.kind === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {paymentVerifyNotice.text}
              </div>
            )}
            {isAdmin && confirmClearPayments && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                <span>
                  Clear payment history records only? Wallet payments, saved payment details, and confirmed tickets remain intact.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={clearingHistoryKey === 'payments'}
                    onClick={() => void handleAdminClearPaymentHistory()}
                    className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearPayments(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
          {payments.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              No payment records submitted yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Prize</th>
                    <th className="py-3 px-4 font-semibold">Method & TID</th>
                    <th className="py-3 px-4 font-semibold">Tickets</th>
                    <th className="py-3 px-4 font-semibold text-right">Amount</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {payments.map((p) => (
                    <tr key={p.id} className="hover:bg-zinc-50/70">
                      <td className="py-3 px-4 font-medium text-zinc-900">{p.prizeTitle}</td>
                      <td className="py-3 px-4">
                        <div className="capitalize font-medium text-zinc-800">
                          {p.senderAccount?.toLowerCase().includes('google pay')
                            ? 'Google Pay'
                            : p.method === 'wallet'
                              ? 'QismatDraw Wallet'
                              : p.method === 'safepay'
                                ? 'Online Payment (PKR)'
                                : p.method === 'card'
                                  ? `Card Payment${p.billingCountry ? ` (${p.billingCountry})` : ''}`
                                  : p.method.replace('_', ' ')}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-zinc-500">
                          Ref: {p.transactionId}
                        </div>
                        {p.safepayOrderId && (
                          <div className="font-mono-tabular text-[11px] text-zinc-400">
                            Order: {p.safepayOrderId}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-zinc-700">
                        {p.ticketNumbers.join(', ')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-zinc-900">
                        {formatMoney(p.amountPkr)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-semibold uppercase ${
                              p.status === 'paid' || p.status === 'verified'
                                ? 'text-emerald-800'
                                : p.status === 'cancelled'
                                  ? 'text-zinc-600'
                                  : p.status === 'failed' ||
                                      p.status === 'expired' ||
                                      p.status === 'rejected'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                            }`}
                          >
                            {p.status === 'verified'
                              ? 'PAID'
                              : p.status === 'rejected'
                                ? 'FAILED'
                                : p.status === 'pending'
                                  ? 'PENDING'
                                  : p.status.toUpperCase()}
                          </span>
                          {(p.status === 'pending' || p.status === 'processing') &&
                            Boolean(p.safepayOrderId) &&
                            /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(
                              (p.transactionId || '').replace(/-\d+$/, '')
                            ) && (
                              <button
                                type="button"
                                disabled={verifyingPaymentId === p.id}
                                onClick={() => void handleVerifyPendingPaymentRow(p)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-bold text-emerald-800 disabled:opacity-50 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${verifyingPaymentId === p.id ? 'animate-spin' : ''}`}
                                />
                                {verifyingPaymentId === p.id ? 'Checking...' : 'Verify'}
                              </button>
                            )}
                        </div>
                        {p.rejectionReason && (
                          <div className="text-[11px] text-red-600 mt-0.5">{p.rejectionReason}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'upcoming' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {myUpcomingDraws.length === 0 ? (
            <div className="md:col-span-2 bg-white border border-zinc-200 rounded-xl p-10 text-center text-sm text-zinc-500">
              You have no confirmed tickets in active upcoming draws.
            </div>
          ) : (
            myUpcomingDraws.map((prize) => {
              const myCount = confirmedTickets.filter((t) => t.prizeId === prize.id).length;
              return (
                <div key={prize.id} className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-zinc-500">
                        {prize.category} · {myCount} Confirmed Ticket(s)
                      </div>
                      <h3 className="text-lg font-bold text-zinc-900 mt-0.5">{prize.title}</h3>
                    </div>
                    <span className="font-mono-tabular text-xs font-semibold text-emerald-900">
                      {prize.soldTickets}/{prize.totalTickets} Sold
                    </span>
                  </div>
                  {prize.drawScheduledAt ? (
                    <div>
                      <div className="text-xs text-zinc-600 mb-2">
                        Scheduled: {formatPktDateTime(prize.drawScheduledAt)}
                      </div>
                      <CountdownTimer targetIso={prize.drawScheduledAt} />
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-600">
                      Draw will automatically schedule for 1 week (7 days) later as soon as all {prize.totalTickets} tickets are sold.
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'wins' && (
        <div className="space-y-4">
          {myWins.length === 0 ? (
            <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center text-sm text-zinc-500">
              No winning draw entries yet. Confirmed tickets automatically enter live draws when scheduled.
            </div>
          ) : (
            myWins.map((draw) => {
              const drawVideoClips = winnerMedia.filter(
                (m) => m.drawId === draw.id && m.mediaType === 'video'
              );
              return (
              <div key={draw.id} className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-semibold text-emerald-800">
                      Winning Ticket: <span className="font-mono-tabular">{draw.winningTicketNumber}</span>
                    </div>
                    <h3 className="text-xl font-bold text-zinc-900 mt-1">{draw.prizeTitle}</h3>
                    <div className="text-xs text-zinc-500 mt-1">
                      Value: {formatMoney(draw.prizeValuePkr)} · Drawn {formatPktDateTime(draw.executedAt)}
                    </div>
                  </div>
                  <div className="flex flex-col sm:items-end gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenCustomerSupport?.()}
                      title="Tap to open Customer Support for your prize claim"
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold capitalize transition-colors cursor-pointer ${
                        draw.claimStatus === 'claimed' || draw.claimStatus === 'delivered'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                      }`}
                    >
                      <span>{draw.claimStatus.replace('_', ' ')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplayWinDraw(draw)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-zinc-950 rounded-lg transition-colors cursor-pointer shadow-xs whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Watch Announcement Clip
                    </button>
                  </div>
                </div>

                {drawVideoClips.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-zinc-100">
                    <div className="text-xs font-semibold text-zinc-700 flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                      Your Winner Announcement Video Clips ({drawVideoClips.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {drawVideoClips.map((clip) => {
                        const matchedPrize = prizes.find((p) => p.id === draw.prizeId);
                        return (
                          <WinnerVideoCard
                            key={clip.id}
                            item={clip}
                            draw={draw}
                            prize={matchedPrize || null}
                            posterUrl={matchedPrize?.imageUrl || draw.prizeImageUrl || ''}
                            canShare={draw.winnerUserId === user.uid}
                            formatMoney={formatMoney}
                            publicShareOrigin={publicShareOrigin}
                            onPlayInteractiveClip={() => setReplayWinDraw(draw)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="text-xs text-zinc-600 bg-emerald-50/70 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Registered Calling Number:{' '}
                    <strong className="font-mono-tabular text-zinc-900">
                      {user.phone || 'Not provided yet'}
                    </strong>
                    {' '}— Our prize team calls this number to inform you of winning prize details.
                  </span>
                  {!user.phone && (
                    <button
                      type="button"
                      onClick={() => handleSelectTab('profile')}
                      className="text-xs font-bold text-emerald-900 underline cursor-pointer"
                    >
                      Add Calling Number
                    </button>
                  )}
                </div>

                {draw.claimStatus === 'unclaimed' ? (
                  <div className="pt-4 border-t border-zinc-100 space-y-3">
                    <label className="block text-xs font-semibold text-zinc-700">
                      Submit Delivery Address & CNIC Contact Note
                    </label>
                    <input
                      type="text"
                      maxLength={450}
                      value={claimNotesMap[draw.id] || ''}
                      onChange={(e) =>
                        setClaimNotesMap((prev) => ({ ...prev, [draw.id]: e.target.value }))
                      }
                      placeholder="Confirm full delivery address, city, and mobile number for prize handover"
                      className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
                    />
                    <button
                      type="button"
                      onClick={() => handleSubmitClaim(draw)}
                      disabled={submittingClaimId === draw.id}
                      className="px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      {submittingClaimId === draw.id ? 'Submitting Claim...' : 'Submit Prize Claim'}
                    </button>
                    {claimNotice && claimNotice.drawId === draw.id && (
                      <div
                        className={`text-xs font-medium ${
                          claimNotice.kind === 'error' ? 'text-red-700' : 'text-emerald-800'
                        }`}
                      >
                        {claimNotice.text}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {claimNotice && claimNotice.drawId === draw.id && (
                      <div
                        className={`text-xs font-medium ${
                          claimNotice.kind === 'error' ? 'text-red-700' : 'text-emerald-800'
                        }`}
                      >
                        {claimNotice.text}
                      </div>
                    )}
                    {draw.claimNotes && (
                      <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-700">
                        Claim Notes: {draw.claimNotes}
                      </div>
                    )}
                  </div>
                )}

                {onOpenWinnersWindow && (
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={onOpenWinnersWindow}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold border border-[var(--qd-accent-border)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] rounded-full cursor-pointer"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      View Winners Gallery
                    </button>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden divide-y divide-zinc-100">
          {updateSuccessBanner && (
            <div className="p-4 sm:px-5 bg-emerald-50 border-b border-emerald-200 text-emerald-950 flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
              <div className="text-xs sm:text-sm font-semibold">
                {updateSuccessBanner.message}
              </div>
            </div>
          )}
          {appUpdateInfo.hasUpdate && (
            <div className="p-4 sm:px-5 bg-gradient-to-r from-[var(--qd-brand-deep-end)] to-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                  <ArrowDownToLine className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    A New Version of Qismat Draw Is Available! (v{appUpdateInfo.installedVersion} → v
                    {appUpdateInfo.latestVersion})
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs opacity-90 leading-relaxed">
                  {appUpdateInfo.releaseNotes}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenAppUpdate()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#FF2A6D] hover:bg-[#e51f5f] text-white text-xs font-extrabold shrink-0 cursor-pointer transition-colors shadow-sm"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Update Now
              </button>
            </div>
          )}
          <div className="p-4 sm:px-5 bg-[var(--qd-accent-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[var(--qd-accent)]" />
                <span>Mobile &amp; Browser Push Alerts</span>
              </div>
              <p className="text-[11px] sm:text-xs text-zinc-600">
                Receive instant push notifications for ticket confirmations, live draws, winner announcements, and new app version updates.
              </p>
              {pushNotice && (
                <p
                  className={`text-[11px] font-semibold ${
                    pushState === 'granted' ? 'text-emerald-800' : 'text-amber-800'
                  }`}
                >
                  {pushNotice}
                </p>
              )}
              {(pushActionHint.needsNewTab || pushActionHint.needsAppSettings) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {pushActionHint.needsNewTab && (
                    <button
                      type="button"
                      onClick={() => void openExternalUrlInBrowser(window.location.href)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Open in New Tab to Enable
                    </button>
                  )}
                  {pushActionHint.needsAppSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        openNativeAppNotificationSettings();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                    >
                      Open Notification Settings
                    </button>
                  )}
                </div>
              )}
            </div>
            {pushState === 'granted' ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  <Check className="w-3.5 h-3.5" />
                  Push Alerts Active
                </span>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleSendTestPush()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                >
                  Test Alert
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePushAlerts()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold shrink-0 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                {pushBusy
                  ? 'Enabling...'
                  : pushState === 'denied'
                    ? 'Retry Enable Alerts'
                    : 'Enable Push Alerts'}
              </button>
            )}
          </div>
          <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-zinc-900">
                Alerts History ({visibleNotifications.length})
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Alerts history clears automatically 1 week ({HISTORY_AUTO_CLEAR_DAYS} days) after draw announcement.
              </p>
            </div>
            {isAdmin && visibleNotifications.length > 0 && (
              <button
                type="button"
                disabled={clearingHistoryKey === 'alerts'}
                onClick={() => setConfirmClearAlerts(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearingHistoryKey === 'alerts' ? 'Clearing...' : 'Clear Alerts History'}
              </button>
            )}
          </div>
          {isAdmin && confirmClearAlerts && (
            <div className="px-5 py-3 bg-rose-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
              <span>Permanently clear all alert notifications from history?</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={clearingHistoryKey === 'alerts'}
                  onClick={() => void handleAdminClearAlertsHistory()}
                  className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAlerts(false)}
                  className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {alertsNotice && (
            <div
              className={`px-5 py-3 text-xs font-semibold ${
                alertsNotice.kind === 'success'
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'bg-red-50 text-red-700'
              }`}
            >
              {alertsNotice.text}
            </div>
          )}
          {notifError && (
            <div className="p-3.5 bg-red-50 text-xs font-medium text-red-700">{notifError}</div>
          )}
          {visibleNotifications.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              No notifications yet.
            </div>
          ) : (
            visibleNotifications.map((n) => (
              <div
                key={n.id}
                className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                  n.read ? 'bg-white' : 'bg-emerald-50/40'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {n.type === 'app_update' ? (
                      <ArrowDownToLine className="w-4 h-4 text-[var(--qd-accent)] shrink-0" />
                    ) : (
                      <Bell className="w-4 h-4 text-emerald-800 shrink-0" />
                    )}
                    <h3 className="text-sm font-semibold text-zinc-900">{n.title}</h3>
                    {n.type === 'app_update' && (
                      <span className="text-[11px] font-bold text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] px-2 py-0.5 rounded-full">
                        App Update
                      </span>
                    )}
                    {!n.read && (
                      <span className="text-[11px] font-semibold text-emerald-800">· Unread</span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-600 leading-relaxed">{n.message}</p>
                  <div className="text-[11px] text-zinc-400 font-mono-tabular">
                    {formatPktDateTime(n.createdAt)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {n.type === 'app_update' &&
                    (appUpdateInfo.hasUpdate ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!n.read) handleMarkNotificationRead(n.id);
                          void handleOpenAppUpdate();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-md cursor-pointer"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                        Update App
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md">
                        <Check className="w-3.5 h-3.5" />
                        Up to Date (v{appUpdateInfo.installedVersion})
                      </span>
                    ))}
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => handleMarkNotificationRead(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-zinc-300 rounded-md hover:bg-zinc-100 shrink-0 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'profile' && (
        <div className="space-y-6 max-w-2xl">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-zinc-900 font-bold text-base mb-2">
              <User className="w-4 h-4 text-emerald-800" />
              {t('dash.personalProfile')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {t('dash.fullName')}
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {t('dash.callingNumber')}
                </label>
                <CallingNumberInput
                  countryIso={phoneCountryIso}
                  nationalNumber={phoneNational}
                  onChangeCountryIso={setPhoneCountryIso}
                  onChangeNationalNumber={setPhoneNational}
                  focusBorderClass="focus:border-emerald-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {t('dash.city')}
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Lahore, Karachi, Islamabad..."
                  className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  {isSyntheticPhoneAuthEmail(user.email)
                    ? t('dash.accountLoginMethod')
                    : t('dash.verifiedEmail')}
                </label>
                <input
                  type="text"
                  disabled
                  value={
                    isSyntheticPhoneAuthEmail(user.email)
                      ? `Registered by Calling Number (${user.phone || 'Verified'})`
                      : user.email
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 text-zinc-500 border border-zinc-200 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                {t('dash.deliveryAddress')}
              </label>
              <input
                type="text"
                maxLength={250}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="House / Street / Sector"
                className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
              />
            </div>
            {profileNotice && (
              <div
                className={`text-xs font-medium ${
                  profileNotice.kind === 'error' ? 'text-red-700' : 'text-emerald-800'
                }`}
              >
                {profileNotice.text}
              </div>
            )}
            <button
              type="submit"
              disabled={savingProfile}
              className="px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {savingProfile ? t('dash.saving') : t('dash.saveProfile')}
            </button>
          </form>

          {onResetPassword && (
            <PasswordResetPanel
              user={user}
              authProvider={authProvider}
              roleLabel={isAdmin ? 'Administrator' : 'Client'}
              onResetPassword={onResetPassword}
              onSendOwnPhoneOtp={onSendOwnPhoneOtp}
              onConfirmOwnPhoneOtp={onConfirmOwnPhoneOtp}
            />
          )}

          {onRemoveAccount && (
            <div className="bg-white border border-rose-200 rounded-xl p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-rose-50 text-rose-700 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-zinc-900">Remove My User Account</h3>
                  <p className="text-xs text-zinc-600 leading-relaxed">
                    Permanently deletes your QismatDraw user profile, saved notifications, and login credentials. Confirmed draw tickets and payment audit proofs remain preserved in draw history for fairness.
                  </p>
                </div>
              </div>

              {isAdmin || isBootstrappedAdminEmail(user.email) ? (
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-xs text-zinc-600">
                  Administrator accounts are protected and cannot be self-removed from the user profile panel.
                </div>
              ) : !confirmRemoveOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRemoveOpen(true);
                    setRemoveError('');
                    setRemovePassword('');
                    setRemoveAcknowledged(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove User Account
                </button>
              ) : (
                <div className="bg-rose-50/60 border border-rose-200 rounded-lg p-4 space-y-3">
                  {authProvider === 'password' ? (
                    <div>
                      <label className="block text-xs font-semibold text-zinc-800 mb-1">
                        Enter your account password to confirm permanent removal
                      </label>
                      <input
                        type="password"
                        value={removePassword}
                        onChange={(e) => setRemovePassword(e.target.value)}
                        placeholder="Current account password"
                        autoComplete="current-password"
                        className="w-full px-3.5 py-2 text-sm bg-white border border-rose-300 rounded-lg focus:outline-none focus:border-rose-600"
                      />
                    </div>
                  ) : authProvider === 'google' ? (
                    <div className="text-xs text-zinc-700 leading-relaxed">
                      You signed in with Google. When you click confirm, a quick Google verification popup will confirm your identity before permanently removing your account.
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-700 leading-relaxed">
                      You signed in via Phone SMS OTP. Your recent phone verification confirms your identity for permanent account removal.
                    </div>
                  )}

                  <label className="flex items-start gap-2 text-xs text-zinc-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={removeAcknowledged}
                      onChange={(e) => setRemoveAcknowledged(e.target.checked)}
                      className="mt-0.5 rounded border-rose-300 text-rose-700 focus:ring-rose-600"
                    />
                    <span>
                      I understand this permanently removes my QismatDraw user account and cannot be undone.
                    </span>
                  </label>

                  {removeError && (
                    <div className="text-xs font-medium text-rose-700 bg-rose-100/80 border border-rose-200 rounded-md px-3 py-2">
                      {removeError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={removingAccount || !removeAcknowledged}
                      onClick={async () => {
                        setRemoveError('');
                        if (!removeAcknowledged) {
                          setRemoveError('Please confirm that you understand this action is permanent.');
                          return;
                        }
                        if (authProvider === 'password' && !removePassword.trim()) {
                          setRemoveError('Please enter your account password to confirm.');
                          return;
                        }
                        setRemovingAccount(true);
                        try {
                          await onRemoveAccount(
                            authProvider === 'password' ? removePassword : undefined
                          );
                        } catch (err) {
                          setRemoveError(
                            err instanceof Error ? err.message : 'Unable to remove your account.'
                          );
                        } finally {
                          setRemovingAccount(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {removingAccount ? 'Removing Account...' : 'Confirm Permanent Removal'}
                    </button>
                    <button
                      type="button"
                      disabled={removingAccount}
                      onClick={() => {
                        setConfirmRemoveOpen(false);
                        setRemovePassword('');
                        setRemoveAcknowledged(false);
                        setRemoveError('');
                      }}
                      className="px-4 py-2 bg-white border border-zinc-300 hover:bg-zinc-50 text-zinc-700 text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[var(--qd-accent)]" />
                <h3 className="text-sm font-bold text-zinc-900">Application Version</h3>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono-tabular ${
                  appUpdateInfo.hasUpdate
                    ? 'bg-[#FF2A6D]/10 text-[#C9184A]'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {appUpdateInfo.hasUpdate
                  ? `Update Ready · v${appUpdateInfo.latestVersion}`
                  : `Up to Date · v${appUpdateInfo.installedVersion}`}
              </span>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-600 font-medium">Installed App Version</span>
                <span className="font-mono-tabular font-bold text-zinc-900">
                  v{appUpdateInfo.installedVersion}
                </span>
              </div>
              {INSTALLED_MOBILE_APP_VERSION !== appUpdateInfo.installedVersion && (
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-200/70">
                  <span className="text-zinc-600 font-medium">Live Web Build</span>
                  <span className="font-mono-tabular font-bold text-emerald-700">
                    v{INSTALLED_MOBILE_APP_VERSION} (Active)
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-200/70">
                <span className="text-zinc-600 font-medium">Latest Release</span>
                <span className="font-mono-tabular font-bold text-[var(--qd-accent)]">
                  v{appUpdateInfo.latestVersion}
                </span>
              </div>
            </div>
            {appUpdateInfo.hasUpdate && (
              <button
                type="button"
                onClick={() => void handleOpenAppUpdate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold cursor-pointer transition-colors"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Install New Version (v{appUpdateInfo.latestVersion})
              </button>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">Customer Support</h3>
              <p className="text-xs text-zinc-600 mt-0.5">
                Need help with ticket verification, payments, or prize claims? Contact QismatDraw Support directly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <a
                href={SUPPORT_EMAIL_HREF}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-50 border border-zinc-200 hover:border-[var(--qd-accent)] text-zinc-900 font-semibold transition-colors"
              >
                <Mail className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                {SUPPORT_EMAIL}
              </a>
              <a
                href={SUPPORT_PHONE_HREF}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-50 border border-zinc-200 hover:border-emerald-700 text-zinc-900 font-semibold tabular-nums transition-colors"
              >
                <Phone className="w-3.5 h-3.5 text-emerald-700" />
                {SUPPORT_PHONE_DISPLAY}
              </a>
            </div>
          </div>
        </div>
      )}
      </section>

      {/* QismatDraw Branded Same-Window Checkout for Wallet Recharge */}
      {walletSafepaySession && (() => {
        const isDirectWalletRecharge =
          walletSafepaySession.order.gateway !== 'cashmaal' &&
          walletSafepaySession.order.gateway !== 'volzix' &&
          (walletSafepaySession.order.checkoutFlow === 'direct_wallet' ||
            walletSafepaySession.order.paymentMethod === 'easypaisa' ||
            walletSafepaySession.order.paymentMethod === 'jazzcash');
        const methodLabel =
          topupMethodsAll.find((m) => m.id === walletSafepaySession.method)?.label ||
          'Secure Pay';
        const gatewayBrandLabel =
          walletSafepaySession.order.gateway === 'cashmaal'
            ? 'CashMaal Secure Checkout'
            : walletSafepaySession.order.gateway === 'volzix'
              ? 'Volzix Secure Checkout'
              : 'Safepay Secure Checkout';
        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                walletAttemptNonceRef.current += 1;
                setWalletSafepaySession(null);
                setWalletIframeLoaded(false);
                setWalletIframeSettling(false);
              }
            }}
            className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="QismatDraw Wallet Recharge Checkout"
              className={`bg-white border border-zinc-200 rounded-2xl max-w-[480px] sm:max-w-[500px] w-full flex flex-col overflow-hidden shadow-2xl ${
                isDirectWalletRecharge ? 'max-h-[88dvh]' : 'h-[min(86dvh,700px)]'
              }`}
            >
              <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 sm:px-4 min-h-14 py-2 bg-white border-b border-zinc-200/80">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-extrabold text-zinc-900 font-display leading-tight">
                    Wallet Recharge · {methodLabel}
                  </div>
                  <div className="text-[11px] font-medium text-zinc-500 leading-tight mt-0.5">
                    {gatewayBrandLabel}
                  </div>
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-xs font-extrabold text-zinc-950 font-mono-tabular whitespace-nowrap">
                  {formatPkr(walletSafepaySession.order.amountPkr)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    walletAttemptNonceRef.current += 1;
                    setWalletSafepaySession(null);
                    setWalletIframeLoaded(false);
                    setWalletIframeSettling(false);
                  }}
                  aria-label="Close wallet recharge checkout"
                  className="w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 hover:text-zinc-950 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2 bg-[#F4F4F7] border-b border-zinc-200/80 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-700 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {walletSafepaySession.method === 'card' ||
                    walletSafepaySession.method === 'google_pay'
                      ? 'Secure Payment · Auto-verifies'
                      : walletSecondsLeft > 0
                        ? `Secure session · ${
                            walletSecondsLeft >= 60
                              ? `${Math.floor(walletSecondsLeft / 60)}:${String(
                                  walletSecondsLeft % 60
                                ).padStart(2, '0')}`
                              : `${walletSecondsLeft}s`
                          }`
                        : 'Verifying payment...'}
                  </span>
                </span>
                <div className="flex items-center gap-2.5 shrink-0">
                  {!isDirectWalletRecharge &&
                    isTrustedGatewayCheckoutUrl(walletSafepaySession.order.checkoutUrl) && (
                      <button
                        type="button"
                        onClick={() => {
                          redirectToSafepayCheckout(walletSafepaySession.order.checkoutUrl);
                        }}
                        className="inline-flex items-center gap-1 font-bold text-[var(--qd-accent)] hover:underline whitespace-nowrap cursor-pointer"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                        Browser
                      </button>
                    )}
                  {!walletSafepaySession.isDirectMobileOffline && (
                    <button
                      type="button"
                      disabled={walletVerifyingNow}
                      onClick={() => {
                        void walletPollRef.current?.(undefined, true);
                      }}
                      className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${walletVerifyingNow ? 'animate-spin' : ''}`} />
                      {walletVerifyingNow ? 'Checking...' : 'Verify'}
                    </button>
                  )}
                </div>
              </div>

              {walletVerifyStatus && !walletIframeSettling && (
                <div className="shrink-0 px-3.5 py-2 bg-amber-50 border-b border-amber-200 text-[11px] font-medium text-amber-900 flex items-center justify-between gap-2">
                  <span>{walletVerifyStatus}</span>
                  <button
                    type="button"
                    onClick={() => setWalletVerifyStatus('')}
                    className="text-amber-800 hover:text-amber-950 font-bold shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <div className="relative flex-1 min-h-0 flex flex-col">
                {walletIframeSettling && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white p-6 text-center space-y-3">
                    <div className="w-12 h-12 rounded-full bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] flex items-center justify-center">
                      <RefreshCw className="w-5 h-5 text-[var(--qd-accent)] animate-spin" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-base font-extrabold text-zinc-950 font-display">
                        Verifying Wallet Recharge...
                      </div>
                      <p className="text-xs text-zinc-500 max-w-xs">
                        {walletVerifyStatus ||
                          'Confirming your payment securely and crediting your wallet balance automatically.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={walletVerifyingNow}
                        onClick={() => void walletPollRef.current?.('success', true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${walletVerifyingNow ? 'animate-spin' : ''}`} />
                        {walletVerifyingNow ? 'Crediting...' : 'Check Again'}
                      </button>
                      {!walletPaymentConfirmedOnServer && (
                        <button
                          type="button"
                          onClick={() => {
                            setWalletIframeLoaded(false);
                            setWalletIframeSettling(false);
                          }}
                          className="px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-bold cursor-pointer"
                        >
                          Back to Checkout
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {isDirectWalletRecharge ? (
                  !walletIframeSettling && (
                    <SafepayMobileWalletPanel
                      key={walletSafepaySession.order.orderId}
                      order={walletSafepaySession.order}
                      defaultPhone={user.phone || ''}
                      directMobileFallback={
                        walletSafepaySession.isDirectMobileOffline
                          ? {
                              accountTitle:
                                walletSafepaySession.order.paymentMethod === 'easypaisa'
                                  ? paymentSettings.easypaisaTitle
                                  : paymentSettings.jazzcashTitle,
                              accountNumber:
                                walletSafepaySession.order.paymentMethod === 'easypaisa'
                                  ? paymentSettings.easypaisaNumber
                                  : paymentSettings.jazzcashNumber,
                              onSubmitDirectPayment: async ({ senderPhone, transactionId: tid }) => {
                                const walletMethod =
                                  walletSafepaySession.order.paymentMethod === 'easypaisa'
                                    ? 'easypaisa'
                                    : 'jazzcash';
                                const res = await submitWalletTopupRequest({
                                  user,
                                  amountPkr: walletSafepaySession.order.amountPkr,
                                  method: walletMethod,
                                  transactionId: tid,
                                  senderAccount: senderPhone,
                                  receiptNote: `Mobile App ${walletMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} Top-Up`,
                                });
                                setWalletSafepaySession(null);
                                setTopupNotice({
                                  kind: 'success',
                                  text: `Top-up request for ${formatMoney(walletSafepaySession.order.amountPkr)} submitted (Ref ${res.normalizedTransactionId}). Your wallet will be credited once verified.`,
                                });
                              },
                            }
                          : undefined
                      }
                      onOrderUpdated={(updatedOrder) => {
                        if (
                          activeTopupMetaRef.current &&
                          walletSessionRef.current?.order.orderId === updatedOrder.orderId
                        ) {
                          activeTopupMetaRef.current = {
                            ...activeTopupMetaRef.current,
                            tracker: updatedOrder.tracker,
                          };
                        }
                        setWalletSafepaySession((prev) => {
                          if (!prev || prev.order.orderId !== updatedOrder.orderId) return prev;
                          const next = { ...prev, order: updatedOrder };
                          walletSessionRef.current = next;
                          return next;
                        });
                      }}
                      onPaymentCaptured={() => {
                        setWalletIframeSettling(true);
                        void walletPollRef.current?.('success', true);
                      }}
                    />
                  )
                ) : (
                  <>
                    {!walletIframeLoaded && !walletIframeSettling && (
                      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white gap-2.5">
                        <RefreshCw className="w-5 h-5 text-[var(--qd-accent)] animate-spin" />
                        <span className="text-xs font-semibold text-zinc-600">
                          Loading Secure Checkout...
                        </span>
                      </div>
                    )}
                    {!walletIframeSettling &&
                      (isTrustedGatewayCheckoutUrl(walletSafepaySession.order.checkoutUrl) ? (
                        <iframe
                          src={walletSafepaySession.order.checkoutUrl}
                          title="QismatDraw Wallet Recharge Checkout"
                          allow="payment *; clipboard-write"
                          referrerPolicy="strict-origin-when-cross-origin"
                          onLoad={(e) => {
                            setWalletIframeLoaded(true);
                            try {
                              const iframeHref = e.currentTarget.contentWindow?.location?.href || '';
                              if (iframeHref && iframeHref.startsWith(window.location.origin)) {
                                setWalletIframeSettling(true);
                                const iframeParams = new URL(iframeHref).searchParams;
                                const sfStatus = (iframeParams.get('safepay_status') || '')
                                  .trim()
                                  .toLowerCase();
                                if (sfStatus === 'cancelled') {
                                  void walletPollRef.current?.('cancelled');
                                } else {
                                  void walletPollRef.current?.('success');
                                }
                              }
                            } catch {
                              // Cross-origin secure payment checkout active
                            }
                          }}
                          className="w-full h-full flex-1 border-0 bg-white"
                        />
                      ) : (
                        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
                          <div className="text-sm font-bold text-rose-700">
                            Unable to verify checkout gateway URL
                          </div>
                          <p className="text-xs text-zinc-600 max-w-xs">
                            Please close this window and start wallet recharge again.
                          </p>
                        </div>
                      ))}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <WinnerClipReplayModal
        draw={
          replayWinDraw && replayWinDraw.winnerUserId === user.uid ? replayWinDraw : null
        }
        prize={replayWinDraw ? prizes.find((p) => p.id === replayWinDraw.prizeId) || null : null}
        videoUrl={
          replayWinDraw
            ? winnerMedia.find((m) => m.drawId === replayWinDraw.id && m.mediaType === 'video')
                ?.mediaUrl || ''
            : ''
        }
        formatMoney={formatMoney}
        publicShareOrigin={publicShareOrigin}
        onClose={() => setReplayWinDraw(null)}
      />
    </div>
  );
}

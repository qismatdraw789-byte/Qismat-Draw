import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPhoneNumber,
  onIdTokenChanged,
  reauthenticateWithCredential,
  reauthenticateWithPhoneNumber,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  verifyPasswordResetCode,
  type ApplicationVerifier,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  Phone,
  Power,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AppUpdatePrompt } from './components/AppUpdatePrompt';
import type { AuthPromoContext } from './components/AuthModal';
import { BrandLogo } from './components/BrandLogo';
import type { CartItem } from './components/CartView';
import { CountdownTimer } from './components/CountdownTimer';
import { CurrencySelector } from './components/CurrencySelector';
import { FooterWebShare } from './components/FooterWebShare';
import { HomeAppDownloadBanner } from './components/HomeAppDownloadBanner';
import { MaintenanceScreen } from './components/MaintenanceScreen';
import { MobileBottomNav } from './components/MobileBottomNav';
import { NativeSplashOverlay } from './components/NativeSplashOverlay';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PrizeCard } from './components/PrizeCard';
import { PrizePhotoFrame } from './components/PrizePhotoFrame';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareModal } from './components/ShareModal';
import { type AppView, TopNav } from './components/TopNav';
import type { DashTab } from './components/UserDashboard';
import { lazyWithRetry } from './lib/lazyWithRetry';

const AboutAppModal = lazyWithRetry(() =>
  import('./components/AboutAppModal').then((m) => ({ default: m.AboutAppModal }))
);
const AdminDashboard = lazyWithRetry(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AppDownloadView = lazyWithRetry(() =>
  import('./components/AppDownloadView').then((m) => ({ default: m.AppDownloadView }))
);
const AuthModal = lazyWithRetry(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const CartView = lazyWithRetry(() =>
  import('./components/CartView').then((m) => ({ default: m.CartView }))
);
const FaqSection = lazyWithRetry(() =>
  import('./components/FaqSection').then((m) => ({ default: m.FaqSection }))
);
const LegalRulesSection = lazyWithRetry(() =>
  import('./components/LegalRulesSection').then((m) => ({ default: m.LegalRulesSection }))
);
const LiveDrawStage = lazyWithRetry(() =>
  import('./components/LiveDrawStage').then((m) => ({ default: m.LiveDrawStage }))
);
const TicketPurchaseModal = lazyWithRetry(() =>
  import('./components/TicketPurchaseModal').then((m) => ({ default: m.TicketPurchaseModal }))
);
const UserDashboard = lazyWithRetry(() =>
  import('./components/UserDashboard').then((m) => ({ default: m.UserDashboard }))
);
const WinnersArchive = lazyWithRetry(() =>
  import('./components/WinnersArchive').then((m) => ({ default: m.WinnersArchive }))
);
import { useLanguage } from './contexts/LanguageContext';
import {
  bindNativePushListeners,
  dispatchLocalAppNotification,
  getPushPermissionState,
  getSeenPushIds,
  isPushOptedIn,
  rememberSeenPushIds,
  syncPushRegistrationWithServer,
} from './lib/pushNotificationService';
import {
  APP_BUILD_ID,
  INSTALLED_MOBILE_APP_VERSION,
  compareSemver,
  computeUniversalUpdateState,
  evaluateAndVerifyPostUpdate,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getInstalledMobileAppVersion,
  getNativeCapacitorAppVersionAsync,
  isSelfHostedDefaultUpdateUrl,
  normalizeAppVersion,
  resolveSafeUpdateUrl,
  type AppVersionApiResponse,
  type IosStoreLookupResult,
  type MobileAppConfig,
} from './lib/mobileAppConfig';
import {
  applyAppearanceToDocument,
  loadCachedAppearanceSettings,
  parseFirestoreAppearanceDoc,
  saveCachedAppearanceSettings,
} from './lib/appearanceTheme';
import {
  formatMoneyFromPkr,
  isValidCurrencyCode,
  resolveActiveCurrencyCode,
  resolveAdminDefaultCurrencyCode,
} from './lib/currencies';
import {
  autoConfirmGatewayPayment,
  autoConfirmGatewayWalletTopup,
  autoRejectGatewayWalletTopup,
  autoReleaseGatewayPayment,
  autoClearExpiredHistory,
  clearCancelledUnpaidTickets,
  cleanupOtherAdmins,
  createWinnerMediaEntry,
  DEFAULT_APP_RELEASE_SETTINGS,
  DEFAULT_MAINTENANCE_SETTINGS,
  DEFAULT_PAYMENT_SETTINGS,
  deleteOwnUserAccountData,
  ensureUserProfile,
  HISTORY_AUTO_CLEAR_DAYS,
  isBootstrappedAdminEmail,
  issueVerifiedGatewayTicketsTransaction,
  markAppUpdateNotificationsRead,
  publishAppRelease,
  reconcilePrizePendingTickets,
  recordAdminPasswordResetAction,
  saveMaintenanceSettings,
  savePaymentSettings,
  savePublicShareOriginSetting,
  seedStarterCatalogIfEmpty,
  submitWalletTopupRequest,
  updatePaymentSettingFields,
  updateUserProfile,
  uploadWinnerMediaFile,
  upsertUserAppUpdateStatus,
} from './lib/drawService';
import {
  buildOfficialClipCaption,
  generateWinnerAnnouncementClipFile,
  isOfficialAnnouncementClip,
} from './lib/winnerClipGenerator';
import {
  getSyncedNowMs,
  subscribeLiveDrawBroadcast,
  type LiveDrawBroadcastPayload,
} from './lib/liveBroadcastClient';
import {
  evaluateCountdownZeroAutoOpen,
  getEligibleScheduledDraws,
  getUserConfirmedTicketCountByPrize,
} from './lib/liveDrawAnnouncement';
import {
  linkSafepayPaymentIds,
  prewarmSafepayConfig,
  reconcileSafepayOrders,
  releaseInventoryHold,
  requestOversoldRefundOrCancel,
  verifySafepayPayment,
  type VerifySafepayResult,
} from './lib/safepayClient';
import {
  dispatchPasswordResetEmailWithAlias,
  resolveLoginEmailWithPassword,
  syncUserLoginAliases,
} from './lib/loginAliasService';
import { detectDeviceInfo } from './lib/deviceDetection';
import { authenticateGoogleViaNativeBrowser } from './lib/mobileGoogleAuth';
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
  subscribeNativeBrowserReturn,
} from './lib/mobileSessionBridge';
import { fetchEmailPasswordProviderStatus } from './lib/authOtpClient';
import {
  auth,
  buildFirestoreError,
  db,
  firebasePublicClientConfig,
  formatUserFriendlyFirebaseError,
  googleProvider,
  isFirestoreOfflineError,
  OperationType,
} from './lib/firebase';
import {
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_HREF,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from './lib/supportConfig';
import {
  extractDeepLinkParams,
  extractPasswordResetCode,
  formatPktDateTime,
  getSavedPublicShareOrigin,
  isSyntheticPhoneAuthEmail,
  normalizeCallingNumberDigits,
  normalizeCustomPublicOrigin,
  phoneToAuthEmail,
  sanitizeSharedPrizeId,
  setSavedPublicShareOrigin,
} from './lib/formatters';
import type {
  AppNotification,
  AppReleaseSettings,
  AppUpdateStatusRecord,
  AuditLogEntry,
  DrawResult,
  MaintenanceSettings,
  Payment,
  PaymentMethod,
  PaymentSettings,
  Prize,
  Ticket,
  UserPrizeLimit,
  UserProfile,
  WalletTopup,
  WalletTransaction,
  WinnerMediaItem,
} from './types/draw';

const BOOTSTRAPPED_ADMIN_EMAIL = 'qismatdraw@gmail.com';

export default function App() {
  const { t, translateCategory } = useLanguage();
  const [view, setView] = useState<AppView>('home');
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'calling-number'>('register');
  const [authModalPrefill, setAuthModalPrefill] = useState<{
    authMethod: 'email' | 'phone';
    countryIso: string;
    callingNumber: string;
    email: string;
  }>({
    authMethod: 'email',
    countryIso: '',
    callingNumber: '',
    email: '',
  });
  const [authModalPromoContext, setAuthModalPromoContext] = useState<AuthPromoContext | null>(null);
  const [pendingPurchaseAfterAuth, setPendingPurchaseAfterAuth] = useState<
    | { kind: 'prize'; prize: Prize; quantity: number }
    | { kind: 'cart'; method?: PaymentMethod }
    | null
  >(null);
  const [selectedPrizeForBuy, setSelectedPrizeForBuy] = useState<Prize | null>(null);
  const [shareModalPrize, setShareModalPrize] = useState<Prize | null>(null);
  const [checkoutCartItems, setCheckoutCartItems] = useState<CartItem[] | null>(null);
  const [checkoutInitialStep, setCheckoutInitialStep] = useState<'select' | 'payment'>('select');
  const [checkoutInitialMethod, setCheckoutInitialMethod] = useState<
    (PaymentMethod | 'google_pay') | undefined
  >(undefined);
  const [checkoutAutoStartSafepay, setCheckoutAutoStartSafepay] = useState(false);
  const [walletTopupRequest, setWalletTopupRequest] = useState<{
    amountPkr: number;
    method: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast';
    autoStartSafepay?: boolean;
  } | null>(null);
  const [pendingMobileCheckout, setPendingMobileCheckout] = useState<{
    purpose: 'ticket' | 'wallet_topup';
    method: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast';
    prizeId?: string;
    qty?: number;
    items?: Array<{ prizeId: string; qty: number }>;
    amountPkr?: number;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('mobile_checkout') !== '1') return null;
      const rawMethod = (sp.get('method') || '').trim().toLowerCase();
      if (
        rawMethod !== 'jazzcash' &&
        rawMethod !== 'easypaisa' &&
        rawMethod !== 'card' &&
        rawMethod !== 'google_pay' &&
        rawMethod !== 'raast'
      ) {
        return null;
      }
      const rawPurpose = (sp.get('purpose') || 'ticket').trim().toLowerCase();
      const purpose: 'ticket' | 'wallet_topup' =
        rawPurpose === 'wallet_topup' ? 'wallet_topup' : 'ticket';
      const prizeId = (sp.get('prizeId') || '').trim() || undefined;
      const qtyNum = Number.parseInt(sp.get('qty') || '1', 10);
      const qty = Number.isFinite(qtyNum) && qtyNum >= 1 ? Math.min(50, qtyNum) : 1;
      const rawItems = (sp.get('items') || '').trim();
      const items = rawItems
        ? rawItems
            .split(',')
            .map((entry) => {
              const [id, countStr] = entry.split(':');
              const parsedCount = Number.parseInt(countStr || '1', 10);
              return {
                prizeId: (id || '').trim(),
                qty: Number.isFinite(parsedCount) && parsedCount >= 1 ? Math.min(50, parsedCount) : 1,
              };
            })
            .filter((i) => i.prizeId.length > 0)
        : undefined;
      const amtNum = Number.parseInt(sp.get('amount') || '0', 10);
      const amountPkr = Number.isFinite(amtNum) && amtNum >= 100 ? amtNum : 1000;

      sp.delete('mobile_checkout');
      sp.delete('purpose');
      sp.delete('method');
      sp.delete('prizeId');
      sp.delete('qty');
      sp.delete('items');
      sp.delete('amount');
      const nextSearch = sp.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      );
      return { purpose, method: rawMethod, prizeId, qty, items, amountPkr };
    } catch {
      return null;
    }
  });
  const mobileCheckoutAuthPromptedRef = useRef(false);
  const [selectedInitialQty, setSelectedInitialQty] = useState<number>(1);
  const [liveDrawPrizeId, setLiveDrawPrizeId] = useState<string | undefined>(undefined);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [customerCurrencyCode, setCustomerCurrencyCode] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('qismatdraw_currency');
      return isValidCurrencyCode(saved) ? saved.toUpperCase() : '';
    } catch {
      return '';
    }
  });
  const [cart, setCart] = useState<CartItem[]>([]);
  const [toastMsg, setToastMsg] = useState('');
  const [snapshotError, setSnapshotError] = useState<Error | null>(null);

  // Public Firestore collections
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [prizesLoaded, setPrizesLoaded] = useState(false);
  const [prizesSyncedFromServer, setPrizesSyncedFromServer] = useState(false);
  const [catalogSlow, setCatalogSlow] = useState(false);
  const [draws, setDraws] = useState<DrawResult[]>([]);
  const [winnerMedia, setWinnerMedia] = useState<WinnerMediaItem[]>([]);
  const [publicConfirmedTickets, setPublicConfirmedTickets] = useState<Ticket[]>([]);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings>(() => {
    const cached = loadCachedAppearanceSettings();
    const initial: PaymentSettings = {
      ...DEFAULT_PAYMENT_SETTINGS,
      ...(cached || {}),
    };
    applyAppearanceToDocument(initial, {
      updatedAtMs: Math.max(cached?.updatedAtMs || 0, cached?.themeRevision || 0),
    });
    return initial;
  });
  const latestThemeUpdatedAtMsRef = useRef<number>(
    (() => {
      const cached = loadCachedAppearanceSettings();
      return Math.max(cached?.updatedAtMs || 0, cached?.themeRevision || 0);
    })()
  );
  const latestPaymentSettingsUpdatedAtMsRef = useRef<number>(0);
  const refreshLiveAppearanceRef = useRef<((force?: boolean) => void) | null>(null);
  const refreshLiveCatalogRef = useRef<((force?: boolean) => void) | null>(null);
  const [rawFirestoreAndroidVersion, setRawFirestoreAndroidVersion] = useState<string | null>(null);
  const [navServerApkVersion, setNavServerApkVersion] = useState<string>('');
  const [navMobileAppConfig, setNavMobileAppConfig] = useState<MobileAppConfig | null>(null);
  const [appRelease, setAppRelease] = useState<Omit<AppReleaseSettings, 'updatedAt'> | null>(() => ({
    ...DEFAULT_APP_RELEASE_SETTINGS,
  }));
  const [appVersionInfo, setAppVersionInfo] = useState<AppVersionApiResponse | null>(null);
  const [iosStoreLookup, setIosStoreLookup] = useState<IosStoreLookupResult | null>(null);
  const [nativeAppVersion, setNativeAppVersion] = useState<string>('');
  const [swUpdateAvailable, setSwUpdateAvailable] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__QISMAT_SW_UPDATE_READY__) : false
  );
  const [navServerConfigChecked, setNavServerConfigChecked] = useState<boolean>(false);
  const [updateSuccessBanner, setUpdateSuccessBanner] = useState<{
    version: string;
    previousVersion: string;
    message: string;
  } | null>(null);
  const lastSyncedStatusKeyRef = useRef('');
  const lastPostUpdateVerifyKeyRef = useRef('');
  const syncedReleaseVersionRef = useRef('');
  const syncedAppReleaseRef = useRef('');
  const [maintenanceSettings, setMaintenanceSettings] = useState<MaintenanceSettings>({
    ...DEFAULT_MAINTENANCE_SETTINGS,
  });
  const [maintenanceQuickBusy, setMaintenanceQuickBusy] = useState(false);
  const [liveBroadcast, setLiveBroadcast] = useState<LiveDrawBroadcastPayload | null>(null);
  const [liveViewerCount, setLiveViewerCount] = useState<number>(0);
  const [autoWatchLive, setAutoWatchLive] = useState<boolean>(false);
  const [isHostingLiveDraw, setIsHostingLiveDraw] = useState<boolean>(false);
  const [dismissedLiveStageKey, setDismissedLiveStageKey] = useState<string>('');
  const [recentlyAnnouncedDraw, setRecentlyAnnouncedDraw] = useState<DrawResult | null>(null);
  const [recentlyCompletedPrizeIds, setRecentlyCompletedPrizeIds] = useState<string[]>([]);
  const [highlightedWinnerDrawId, setHighlightedWinnerDrawId] = useState<string | null>(null);
  const [autoLaunchDueDraws, setAutoLaunchDueDraws] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('qismatdraw_auto_launch_draws') !== 'false';
    } catch {
      return true;
    }
  });
  const [autoLaunchDrawRequest, setAutoLaunchDrawRequest] = useState<{
    prizeId: string;
    nonce: number;
  } | null>(null);
  const autoLaunchedPrizeIdsRef = useRef<Set<string>>(new Set());
  const [syncedAppNowMs, setSyncedAppNowMs] = useState<number>(() => getSyncedNowMs());
  const [liveNowAlert, setLiveNowAlert] = useState<{
    key: string;
    prizeId: string;
    title: string;
    subtitle: string;
  } | null>(null);
  const autoOpenedDrawKeysRef = useRef<Set<string>>(
    (() => {
      if (typeof window === 'undefined') return new Set<string>();
      try {
        const raw = window.sessionStorage.getItem('qismatdraw_auto_opened_draw_keys');
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed)
          ? new Set<string>(parsed.filter((item): item is string => typeof item === 'string'))
          : new Set<string>();
      } catch {
        return new Set<string>();
      }
    })()
  );
  const liveNowNotifiedKeysRef = useRef<Set<string>>(new Set());

  const markDrawKeyHandled = (key: string) => {
    if (!key) return;
    autoOpenedDrawKeysRef.current.add(key);
    if (typeof window === 'undefined') return;
    try {
      const recent = Array.from(autoOpenedDrawKeysRef.current).slice(-50);
      window.sessionStorage.setItem('qismatdraw_auto_opened_draw_keys', JSON.stringify(recent));
    } catch {
      // Ignore storage quota / privacy restrictions
    }
  };

  // User-scoped collections
  const [myTickets, setMyTickets] = useState<Ticket[]>([]);
  const [myPayments, setMyPayments] = useState<Payment[]>([]);
  const [myNotifications, setMyNotifications] = useState<AppNotification[]>([]);
  const [myPrizeLimits, setMyPrizeLimits] = useState<UserPrizeLimit[]>([]);
  const [myWalletTopups, setMyWalletTopups] = useState<WalletTopup[]>([]);
  const [myWalletTransactions, setMyWalletTransactions] = useState<WalletTransaction[]>([]);
  const [dashboardTabRequest, setDashboardTabRequest] = useState<DashTab | null>(null);
  const [relaunchPrizeRequest, setRelaunchPrizeRequest] = useState<Prize | null>(null);

  // Admin-scoped collections
  const [allPayments, setAllPayments] = useState<Payment[]>([]);
  const [allTickets, setAllTickets] = useState<Ticket[]>([]);
  const [allCustomers, setAllCustomers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [allNotifications, setAllNotifications] = useState<AppNotification[]>([]);
  const [allWalletTopups, setAllWalletTopups] = useState<WalletTopup[]>([]);
  const [allWalletTransactions, setAllWalletTransactions] = useState<WalletTransaction[]>([]);
  const [appUpdateStatuses, setAppUpdateStatuses] = useState<AppUpdateStatusRecord[]>([]);
  const autoClearHistoryInFlightRef = useRef(false);

  const [pendingPrizeIdFromUrl, setPendingPrizeIdFromUrl] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const { prizeParam } = extractDeepLinkParams(
        window.location.search,
        window.location.hash,
        window.location.pathname
      );
      const fromUrl = sanitizeSharedPrizeId(prizeParam);
      if (fromUrl) {
        return fromUrl;
      }
      const fromSession = sanitizeSharedPrizeId(
        window.sessionStorage.getItem('qismatdraw_pending_prize')
      );
      if (fromSession) {
        return fromSession;
      }
      const fromLocal = sanitizeSharedPrizeId(
        window.localStorage.getItem('qismatdraw_pending_prize')
      );
      const storedAt = Number(window.localStorage.getItem('qismatdraw_pending_prize_ts') || '0');
      const isFresh = storedAt > 0 && Date.now() - storedAt < 30 * 60 * 1000;
      if (fromLocal && isFresh) {
        return fromLocal;
      }
      if (fromLocal && !isFresh) {
        window.localStorage.removeItem('qismatdraw_pending_prize');
        window.localStorage.removeItem('qismatdraw_pending_prize_ts');
      }
      return null;
    } catch {
      return null;
    }
  });
  const [directSharedPrize, setDirectSharedPrize] = useState<Prize | null>(() => {
    if (typeof window === 'undefined') return null;
    const bootstrapped = (window as unknown as { __QISMAT_SHARED_PRIZE__?: Prize })
      .__QISMAT_SHARED_PRIZE__;
    if (!bootstrapped || typeof bootstrapped !== 'object' || !bootstrapped.id) return null;
    if (!pendingPrizeIdFromUrl) return bootstrapped;
    const targetId = sanitizeSharedPrizeId(pendingPrizeIdFromUrl);
    if (
      bootstrapped.id === targetId ||
      (bootstrapped.code && bootstrapped.code.toLowerCase() === targetId.toLowerCase())
    ) {
      return bootstrapped;
    }
    return null;
  });
  const [directSharedPrizeState, setDirectSharedPrizeState] = useState<
    'idle' | 'loading' | 'found' | 'not_found' | 'timeout'
  >(() => {
    if (typeof window === 'undefined') return 'idle';
    const bootstrapped = (window as unknown as { __QISMAT_SHARED_PRIZE__?: Prize })
      .__QISMAT_SHARED_PRIZE__;
    if (bootstrapped && typeof bootstrapped === 'object' && bootstrapped.id && pendingPrizeIdFromUrl) {
      const targetId = sanitizeSharedPrizeId(pendingPrizeIdFromUrl);
      if (
        bootstrapped.id === targetId ||
        (bootstrapped.code && bootstrapped.code.toLowerCase() === targetId.toLowerCase())
      ) {
        return 'found';
      }
    }
    return 'idle';
  });
  const [sharedPrizeRetryNonce] = useState(0);
  const [pendingDrawIdFromUrl, setPendingDrawIdFromUrl] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const { drawParam } = extractDeepLinkParams(
        window.location.search,
        window.location.hash,
        window.location.pathname
      );
      const fromUrl = sanitizeSharedPrizeId(drawParam);
      if (fromUrl) return fromUrl;
      const fromSession = sanitizeSharedPrizeId(
        window.sessionStorage.getItem('qismatdraw_pending_draw')
      );
      return fromSession || null;
    } catch {
      return null;
    }
  });
  const [pendingSectionFromUrl, setPendingSectionFromUrl] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const { sectionParam } = extractDeepLinkParams(
        window.location.search,
        window.location.hash,
        window.location.pathname
      );
      return sectionParam || null;
    } catch {
      return null;
    }
  });
  const [directSharedDraw, setDirectSharedDraw] = useState<DrawResult | null>(() => {
    if (typeof window === 'undefined') return null;
    const bootstrapped = (window as unknown as { __QISMAT_SHARED_DRAW__?: DrawResult })
      .__QISMAT_SHARED_DRAW__;
    if (!bootstrapped || typeof bootstrapped !== 'object' || !bootstrapped.id) return null;
    if (!pendingDrawIdFromUrl) return bootstrapped;
    return bootstrapped.id === sanitizeSharedPrizeId(pendingDrawIdFromUrl) ? bootstrapped : null;
  });
  const [publicShareOrigin, setPublicShareOrigin] = useState<string>(() => {
    const saved = getSavedPublicShareOrigin();
    if (!saved) return '';
    try {
      const h = new URL(saved).hostname.toLowerCase();
      if (h.startsWith('ais-dev-') || h.startsWith('ais-pre-')) {
        setSavedPublicShareOrigin('');
        return '';
      }
    } catch {
      return '';
    }
    return saved;
  });
  const [pendingResetOobCode, setPendingResetOobCode] = useState<string>('');
  const [pendingSafepayReturn, setPendingSafepayReturn] = useState<{
    statusParam?: string;
    orderId?: string;
    tracker?: string;
  } | null>(null);
  const pendingRegDataRef = useRef<{
    displayName: string;
    phone: string;
    contactEmail: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const isDeletingAccountRef = useRef(false);
  const isSigningOutRef = useRef(false);
  const lastAuthSignatureRef = useRef<string | null>(null);
  const clipPostingInFlightRef = useRef<Set<string>>(new Set());
  const [clipStatusByDrawId, setClipStatusByDrawId] = useState<
    Record<string, 'recording' | 'posted' | 'error'>
  >({});
  const [clipErrorByDrawId, setClipErrorByDrawId] = useState<Record<string, string>>({});

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg('');
      toastTimerRef.current = null;
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!userProfile?.uid) return;
    const timer = window.setTimeout(() => {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void import('./components/UserDashboard').catch(() => undefined);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [userProfile?.uid]);

  // Clear optimistic recentlyAnnouncedDraw once Firestore snapshot includes it (or after 12s fallback)
  // so deleting a winner announcement in WinnersArchive can never resurrect the optimistic copy.
  useEffect(() => {
    if (!recentlyAnnouncedDraw) return;
    if (draws.some((d) => d.id === recentlyAnnouncedDraw.id)) {
      setRecentlyAnnouncedDraw(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setRecentlyAnnouncedDraw(null);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [draws, recentlyAnnouncedDraw]);

  // Clear recentlyCompletedPrizeIds entries once Firestore's draws/prizes snapshot reflects them (or after 12s)
  useEffect(() => {
    if (recentlyCompletedPrizeIds.length === 0) return;
    const drawPrizeSet = new Set(draws.map((d) => d.prizeId));
    const syncedPrizeSet = new Set(
      prizes
        .filter((p) => p.status === 'completed' || p.drawStatus === 'completed')
        .map((p) => p.id)
    );
    const remaining = recentlyCompletedPrizeIds.filter(
      (id) => !(drawPrizeSet.has(id) && syncedPrizeSet.has(id))
    );
    if (remaining.length !== recentlyCompletedPrizeIds.length) {
      setRecentlyCompletedPrizeIds(remaining);
      return;
    }
    const timer = window.setTimeout(() => {
      setRecentlyCompletedPrizeIds([]);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [draws, prizes, recentlyCompletedPrizeIds]);

  const reportSnapshotError = (
    err: unknown,
    op: OperationType,
    path: string,
    requiresAuth: boolean
  ) => {
    if (isDeletingAccountRef.current || isSigningOutRef.current) {
      return;
    }
    if (requiresAuth && !auth.currentUser) {
      return;
    }
    const errCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code || '').toLowerCase()
        : '';
    // Ignore transient Firestore WebChannel reconnect codes (SDK auto-retries cleanly)
    if (errCode === 'cancelled' || errCode === 'unavailable') {
      return;
    }
    setSnapshotError(buildFirestoreError(err, op, path));
  };

  // Capture ?prize= campaign deep-link, ?mode=resetPassword&oobCode=, and Safepay return params from URL
  useEffect(() => {
    const unsubscribeLive = subscribeLiveDrawBroadcast(
      ({ broadcast, viewerCount }) => {
        setLiveBroadcast(broadcast);
        setLiveViewerCount(viewerCount);
      },
      {
        onScheduleRevisionChange: () => {
          refreshLiveCatalogRef.current?.(true);
        },
      }
    );
    return () => {
      unsubscribeLive();
    };
  }, []);

  // Bind native Android/iOS Capacitor push notification tap listeners when wrapped natively
  useEffect(() => {
    void bindNativePushListeners(({ prizeId, drawId, section }) => {
      if (drawId) {
        setHighlightedWinnerDrawId(sanitizeSharedPrizeId(drawId));
        setView('winners');
      } else if (section === 'download' || (prizeId && prizeId.startsWith('app_update'))) {
        setView('download');
      } else if (prizeId) {
        setPendingPrizeIdFromUrl(sanitizeSharedPrizeId(prizeId));
      } else if (section === 'live-draws') {
        setView('live-draws');
      } else {
        setView('dashboard');
        setDashboardTabRequest('notifications');
      }
    });
  }, []);

  // Forward brand-new unread user notifications to browser/OS notification tray when push alerts are enabled
  const notifSnapshotBaselineRef = useRef(false);
  useEffect(() => {
    if (!userProfile?.uid) {
      notifSnapshotBaselineRef.current = false;
      return;
    }
    if (getPushPermissionState() === 'granted') {
      void syncPushRegistrationWithServer();
    }
    if (!notifSnapshotBaselineRef.current) {
      if (myNotifications.length === 0) return;
      notifSnapshotBaselineRef.current = true;
      const seen = getSeenPushIds();
      const unseenAppUpdates = myNotifications.filter(
        (n) => !n.read && n.type === 'app_update' && !seen.has(n.id)
      );
      myNotifications.forEach((n) => seen.add(n.id));
      rememberSeenPushIds(Array.from(seen));
      if (
        unseenAppUpdates.length > 0 &&
        isPushOptedIn() &&
        getPushPermissionState() === 'granted'
      ) {
        const isIos = detectDeviceInfo().isIOS;
        const updateUrl = isIos
          ? appRelease?.iosAppStoreUrl || '/'
          : resolveSafeUpdateUrl(
              appRelease?.androidApkUrl || paymentSettings.androidUpdateUrl,
              publicShareOrigin || paymentSettings.publicShareOrigin || '',
              '/download?autodownload=1'
            );
        const latestUpdateNotif = unseenAppUpdates[0];
        void dispatchLocalAppNotification({
          title: latestUpdateNotif.title || 'A New Version of Qismat Draw Is Available!',
          body: latestUpdateNotif.message,
          tag: `qd-${latestUpdateNotif.id}`,
          url: updateUrl,
        });
      }
      return;
    }
    if (!isPushOptedIn() || getPushPermissionState() !== 'granted') return;
    const seen = getSeenPushIds();
    const unseen = myNotifications.filter((n) => !n.read && !seen.has(n.id));
    if (unseen.length === 0) return;
    const isIos = detectDeviceInfo().isIOS;
    const updateUrl = isIos
      ? appRelease?.iosAppStoreUrl || '/'
      : resolveSafeUpdateUrl(
          appRelease?.androidApkUrl || paymentSettings.androidUpdateUrl,
          publicShareOrigin || paymentSettings.publicShareOrigin || '',
          '/download?autodownload=1'
        );
    unseen.slice(0, 3).forEach((n) => {
      seen.add(n.id);
      void dispatchLocalAppNotification({
        title: n.title || 'QismatDraw Alert',
        body: n.message,
        tag: `qd-${n.id}`,
        url: n.type === 'app_update' ? updateUrl : '/',
      });
    });
    rememberSeenPushIds(Array.from(seen));
  }, [
    userProfile?.uid,
    myNotifications,
    appRelease?.androidApkUrl,
    appRelease?.iosAppStoreUrl,
    paymentSettings.androidUpdateUrl,
    paymentSettings.publicShareOrigin,
    publicShareOrigin,
  ]);

  // Automatically bring connected online viewers straight into the Live Draw Theater
  // the moment the admin taps "Start Live Draw Online & Reveal Winner" (countdown / spinning / slowing / revealed),
  // or opens the live stage while the user is already on the Draws tab.
  useEffect(() => {
    if (isHostingLiveDraw || autoLaunchDrawRequest) return;
    if (!liveBroadcast?.active || !liveBroadcast.prizeId) return;

    const isMotionPhase =
      liveBroadcast.phase === 'countdown' ||
      liveBroadcast.phase === 'spinning' ||
      liveBroadcast.phase === 'slowing';
    if (isMotionPhase && Date.now() - liveBroadcast.updatedAtMs > 25000) return;
    if (liveBroadcast.phase !== 'revealed' && draws.some((d) => d.prizeId === liveBroadcast.prizeId)) {
      return;
    }

    const isActiveDrawSequence =
      liveBroadcast.phase === 'countdown' ||
      liveBroadcast.phase === 'spinning' ||
      liveBroadcast.phase === 'slowing' ||
      liveBroadcast.phase === 'revealed';

    if (isActiveDrawSequence) {
      // Do not yank users who already landed on Winners after watching the reveal
      if (liveBroadcast.phase === 'revealed' && view === 'winners') return;
      const activeKey = `${liveBroadcast.sessionId}:active`;
      if (dismissedLiveStageKey === activeKey) return;

      setLiveDrawPrizeId(liveBroadcast.prizeId);
      setAutoWatchLive(true);
      if (view !== 'live-draws') {
        setView('live-draws');
      }
      return;
    }

    if (liveBroadcast.phase === 'standby' && view === 'live-draws') {
      const standbyKey = `${liveBroadcast.sessionId}:standby`;
      if (dismissedLiveStageKey === standbyKey) return;
      setLiveDrawPrizeId(liveBroadcast.prizeId);
      setAutoWatchLive(true);
    }
  }, [
    isHostingLiveDraw,
    autoLaunchDrawRequest,
    liveBroadcast?.active,
    liveBroadcast?.sessionId,
    liveBroadcast?.prizeId,
    liveBroadcast?.phase,
    liveBroadcast?.updatedAtMs,
    draws,
    dismissedLiveStageKey,
    view,
  ]);

  useEffect(() => {
    let active = true;
    void fetch('/api/share-config', {
      cache: 'no-store',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((payload: { config?: { publicAppUrl?: string } } | null) => {
        if (!active) return;
        const fromServer = normalizeCustomPublicOrigin(payload?.config?.publicAppUrl);
        if (fromServer) {
          setPublicShareOrigin(fromServer);
          setSavedPublicShareOrigin(fromServer);
        }
      })
      .catch(() => {
        // Keep local fallback when server endpoint is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const syncDeepLinkFromLocation = () => {
      const {
        prizeParam,
        drawParam,
        sectionParam,
        authModeParam,
        oobCodeParam,
        safepayStatusParam,
        safepayOrderIdParam,
        safepayTrackerParam,
      } = extractDeepLinkParams(
        window.location.search,
        window.location.hash,
        window.location.pathname
      );
      if (prizeParam) {
        const cleanPrize = sanitizeSharedPrizeId(prizeParam);
        if (cleanPrize) {
          setPendingPrizeIdFromUrl(cleanPrize);
          try {
            window.sessionStorage.setItem('qismatdraw_pending_prize', cleanPrize);
            window.localStorage.setItem('qismatdraw_pending_prize', cleanPrize);
            window.localStorage.setItem('qismatdraw_pending_prize_ts', String(Date.now()));
          } catch {
            // Ignore storage errors in strict in-app browsers
          }
        }
      }
      if (drawParam) {
        const cleanDraw = sanitizeSharedPrizeId(drawParam);
        if (cleanDraw) {
          setPendingDrawIdFromUrl(cleanDraw);
          try {
            window.sessionStorage.setItem('qismatdraw_pending_draw', cleanDraw);
          } catch {
            // Ignore storage errors
          }
        }
      }
      if (sectionParam) {
        setPendingSectionFromUrl(sectionParam);
      }
      if (authModeParam === 'resetPassword' && oobCodeParam) {
        setPendingResetOobCode(oobCodeParam.trim());
        setAuthModalMode('login');
        setAuthModalOpen(true);
      }
      if (safepayStatusParam || safepayOrderIdParam || safepayTrackerParam) {
        setPendingSafepayReturn({
          statusParam: safepayStatusParam || '',
          orderId: safepayOrderIdParam || '',
          tracker: safepayTrackerParam || '',
        });
      }
      // Only strip transient auth/payment return params immediately;
      // keep ?prize= and ?ref= in the URL until consumed so in-app browser switches & sign-in reloads never lose them.
      if (
        authModeParam ||
        oobCodeParam ||
        safepayStatusParam ||
        safepayOrderIdParam ||
        safepayTrackerParam
      ) {
        try {
          const sp = new URLSearchParams(window.location.search);
          sp.delete('mode');
          sp.delete('oobCode');
          sp.delete('safepay_status');
          sp.delete('order_id');
          sp.delete('tracker');
          const nextSearch = sp.toString();
          const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
          window.history.replaceState({}, '', nextUrl);
        } catch {
          // Ignore history restriction inside sandboxed frames
        }
      }
    };

    syncDeepLinkFromLocation();
    window.addEventListener('popstate', syncDeepLinkFromLocation);
    window.addEventListener('hashchange', syncDeepLinkFromLocation);
    return () => {
      window.removeEventListener('popstate', syncDeepLinkFromLocation);
      window.removeEventListener('hashchange', syncDeepLinkFromLocation);
    };
  }, []);

  const verifySafepayReturnFromServer = async (
    params: {
      statusParam?: string;
      orderId?: string;
      tracker?: string;
    },
    attempt = 0
  ) => {
    // Recover orderId/tracker from local storage if gateway return URL omitted them
    let effectiveOrderId = params.orderId || '';
    let effectiveTracker = params.tracker || '';
    if (!effectiveOrderId && !effectiveTracker) {
      const storageGetters = [
        () => window.sessionStorage,
        () => window.localStorage,
      ];
      for (const getStorage of storageGetters) {
        try {
          const storage = getStorage();
          const raw = storage.getItem('qismat_pending_checkout');
          if (!raw) continue;
          const parsed = JSON.parse(raw) as { orderId?: string; tracker?: string };
          if (parsed.orderId || parsed.tracker) {
            effectiveOrderId = parsed.orderId || '';
            effectiveTracker = parsed.tracker || '';
            break;
          }
        } catch {
          // Ignore storage restrictions
        }
      }
    }
    const effectiveParams = {
      statusParam: params.statusParam,
      orderId: effectiveOrderId || undefined,
      tracker: effectiveTracker || undefined,
    };

    const resolveWalletTopupDoc = async (
      order: VerifySafepayResult['order']
    ): Promise<WalletTopup | null> => {
      if (!userProfile) return null;
      if (order.topupId) {
        try {
          const topupSnap = await getDoc(doc(db, 'walletTopups', order.topupId));
          if (topupSnap.exists()) {
            return { id: topupSnap.id, ...(topupSnap.data() as Omit<WalletTopup, 'id'>) };
          }
        } catch {
          // Fall through to query lookup
        }
      }
      const inMemoryMatch = myWalletTopups.find(
        (t) =>
          (order.orderId && t.safepayOrderId === order.orderId) ||
          (order.tracker && t.transactionId === order.tracker)
      );
      if (inMemoryMatch) return inMemoryMatch;
      try {
        const snap = await getDocs(
          query(collection(db, 'walletTopups'), where('userId', '==', userProfile.uid))
        );
        for (const d of snap.docs) {
          const data = d.data() as Omit<WalletTopup, 'id'>;
          if (
            (order.orderId && data.safepayOrderId === order.orderId) ||
            (order.tracker && data.transactionId === order.tracker)
          ) {
            return { id: d.id, ...data };
          }
        }
      } catch {
        // Non-blocking fallback failure
      }
      return null;
    };

    const resolveTicketPaymentDocs = async (
      order: VerifySafepayResult['order']
    ): Promise<Payment[]> => {
      if (!userProfile) return [];
      const found: Payment[] = [];
      const seen = new Set<string>();
      for (const pid of order.paymentIds || []) {
        try {
          const paySnap = await getDoc(doc(db, 'payments', pid));
          if (paySnap.exists()) {
            const payData = { ...(paySnap.data() as Payment), id: paySnap.id };
            found.push(payData);
            seen.add(paySnap.id);
          }
        } catch {
          // Continue checking other IDs or fallback query
        }
      }
      if (found.length > 0) return found;
      try {
        const snap = await getDocs(
          query(collection(db, 'payments'), where('userId', '==', userProfile.uid))
        );
        for (const d of snap.docs) {
          if (seen.has(d.id)) continue;
          const data = { ...(d.data() as Payment), id: d.id };
          const matchesOrder = Boolean(order.orderId && data.safepayOrderId === order.orderId);
          const matchesTracker = Boolean(
            order.tracker &&
              (data.transactionId === order.tracker ||
                data.transactionId.startsWith(`${order.tracker}-`))
          );
          if (matchesOrder || matchesTracker) {
            found.push(data);
            seen.add(d.id);
          }
        }
      } catch {
        // Non-blocking fallback failure
      }
      return found;
    };

    try {
      const result = await verifySafepayPayment({
        orderId: effectiveParams.orderId,
        tracker: effectiveParams.tracker,
        returnStatus: effectiveParams.statusParam,
      });

      let oversoldRefundError = '';
      if (result.verified && result.status === 'paid') {
        let savedPendingCheckout: {
          orderId?: string;
          tracker?: string;
          method?: string;
          uiMethod?: string;
          receiptNote?: string;
          items?: Array<{ prizeId: string; quantity: number }>;
        } | null = null;
        const storageGetters = [
          () => window.sessionStorage,
          () => window.localStorage,
        ];
        for (const getStorage of storageGetters) {
          try {
            const storage = getStorage();
            const raw = storage.getItem('qismat_pending_checkout');
            if (raw) {
              const parsed = JSON.parse(raw) as {
                orderId?: string;
                tracker?: string;
                method?: string;
                uiMethod?: string;
                receiptNote?: string;
                items?: Array<{ prizeId: string; quantity: number }>;
              };
              if (
                !savedPendingCheckout &&
                ((result.order.orderId && parsed.orderId === result.order.orderId) ||
                  (result.order.tracker && parsed.tracker === result.order.tracker))
              ) {
                savedPendingCheckout = parsed;
              }
            }
            storage.removeItem('qismat_pending_checkout');
          } catch {
            // Ignore storage restrictions
          }
        }
        if (!result.order.isTestPayment && result.order.purpose !== 'wallet_topup') {
          if (result.order.prizeId === 'cart_bundle') {
            setCart([]);
          } else if (result.order.prizeId) {
            setCart((prev) => prev.filter((item) => item.prize.id !== result.order.prizeId));
          }
        }
        if (userProfile && result.order.purpose === 'wallet_topup') {
          try {
            let topupData = await resolveWalletTopupDoc(result.order);
            if (!topupData && result.order.amountPkr >= 100 && result.order.tracker) {
              const isGooglePay =
                savedPendingCheckout?.uiMethod === 'google_pay' ||
                result.order.paymentMethod === 'google_pay';
              const fallbackMethod =
                result.order.gateway === 'cashmaal' || result.order.gateway === 'volzix'
                  ? result.order.gateway
                  : result.order.paymentMethod === 'jazzcash' ||
                      result.order.paymentMethod === 'easypaisa' ||
                      result.order.paymentMethod === 'raast'
                    ? result.order.paymentMethod
                    : 'card';
              const fallbackLabel =
                result.order.gateway === 'cashmaal'
                  ? 'CashMaal'
                  : result.order.gateway === 'volzix'
                    ? 'Volzix'
                    : isGooglePay
                      ? 'Google Pay'
                      : fallbackMethod === 'card'
                        ? 'Card Payment'
                        : fallbackMethod;
              const created = await submitWalletTopupRequest({
                user: userProfile,
                amountPkr: Math.round(result.order.amountPkr),
                method: fallbackMethod,
                transactionId: result.order.tracker,
                senderAccount: `${fallbackLabel} (PKR)`,
                receiptNote: `Online Wallet Recharge ${result.order.orderId}`,
                safepaySession: {
                  orderId: result.order.orderId,
                  tracker: result.order.tracker,
                  checkoutUrl: result.order.checkoutUrl || '',
                  receiptHash: result.order.tracker,
                },
              });
              const snap = await getDoc(doc(db, 'walletTopups', created.topupId));
              if (snap.exists()) {
                topupData = { id: snap.id, ...(snap.data() as Omit<WalletTopup, 'id'>) };
              }
            }
            const orderMatchesTopup =
              Boolean(topupData) &&
              result.order.status === 'paid' &&
              result.order.currency === 'PKR' &&
              Math.abs(Number(topupData!.amountPkr) - Number(result.order.amountPkr)) <= 0.01 &&
              (!topupData!.safepayOrderId || topupData!.safepayOrderId === result.order.orderId);
            if (topupData && topupData.status === 'pending' && orderMatchesTopup) {
              await autoConfirmGatewayWalletTopup({
                topup: topupData,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            }
            setView('dashboard');
            setDashboardTabRequest('wallet');
          } catch {
            // Non-blocking retry on next sync
          }
        } else if (userProfile && !result.order.isTestPayment) {
          const paymentDocs = await resolveTicketPaymentDocs(result.order);
          if (paymentDocs.length > 0) {
            for (const payData of paymentDocs) {
              try {
                if (payData.status === 'pending' || payData.status === 'processing') {
                  await autoConfirmGatewayPayment({
                    payment: payData,
                    actorUid: userProfile.uid,
                    actorEmail: userProfile.email,
                    isAdmin,
                  });
                }
              } catch {
                // Background reconciler will retry cleanly if transient error occurs
              }
            }
          } else if (result.order.tracker) {
            // Issue tickets ONLY AFTER confirmed payment verification & atomic inventory check.
            try {
              const rawItems: Array<{ prizeId: string; quantity: number }> =
                savedPendingCheckout?.items && savedPendingCheckout.items.length > 0
                  ? savedPendingCheckout.items
                  : result.order.prizeId &&
                      result.order.prizeId !== 'cart_bundle' &&
                      result.order.ticketCount > 0
                    ? [{ prizeId: result.order.prizeId, quantity: result.order.ticketCount }]
                    : [];

              const resolvedItems: Array<{ prize: Prize; quantity: number }> = [];
              for (const entry of rawItems) {
                const fromState = prizes.find((p) => p.id === entry.prizeId);
                if (fromState) {
                  resolvedItems.push({ prize: fromState, quantity: entry.quantity });
                } else {
                  const pSnap = await getDoc(doc(db, 'prizes', entry.prizeId));
                  if (pSnap.exists()) {
                    resolvedItems.push({
                      prize: { id: pSnap.id, ...(pSnap.data() as Omit<Prize, 'id'>) },
                      quantity: entry.quantity,
                    });
                  }
                }
              }

              if (resolvedItems.length > 0) {
                const rawMethod =
                  result.order.gateway === 'cashmaal' || result.order.gateway === 'volzix'
                    ? result.order.gateway
                    : savedPendingCheckout?.method || result.order.paymentMethod;
                const isGooglePay =
                  savedPendingCheckout?.uiMethod === 'google_pay' ||
                  rawMethod === 'google_pay' ||
                  result.order.paymentMethod === 'google_pay';
                const resolvedMethod =
                  rawMethod === 'card' ||
                  rawMethod === 'google_pay' ||
                  rawMethod === 'easypaisa' ||
                  rawMethod === 'jazzcash' ||
                  rawMethod === 'raast' ||
                  rawMethod === 'cashmaal' ||
                  rawMethod === 'volzix' ||
                  rawMethod === 'bank_transfer'
                    ? rawMethod === 'google_pay'
                      ? 'card'
                      : rawMethod
                    : 'safepay';
                try {
                  const issued = await issueVerifiedGatewayTicketsTransaction({
                    items: resolvedItems,
                    user: userProfile,
                    method: resolvedMethod,
                    senderAccountOverride: isGooglePay ? 'Google Pay (PKR)' : undefined,
                    receiptNote:
                      savedPendingCheckout?.receiptNote ||
                      `Online Order ${result.order.orderId}`,
                    safepaySession: {
                      orderId: result.order.orderId,
                      tracker: result.order.tracker,
                      checkoutUrl: result.order.checkoutUrl || '',
                      receiptHash: result.order.tracker,
                    },
                  });
                  if (issued.paymentIds.length > 0) {
                    const soldOutPrizeIds = resolvedItems
                      .filter(
                        (it) => it.prize.soldTickets + it.quantity >= it.prize.totalTickets
                      )
                      .map((it) => it.prize.id);
                    void releaseInventoryHold({
                      orderId: result.order.orderId,
                      tracker: result.order.tracker,
                      reason: 'consumed',
                      ...(soldOutPrizeIds.length > 0 ? { soldOutPrizeIds } : {}),
                    });
                    void linkSafepayPaymentIds({
                      orderId: result.order.orderId,
                      tracker: result.order.tracker,
                      paymentIds: issued.paymentIds,
                      ticketNumbers: issued.allTicketNumbers,
                    });
                  }
                } catch (issueErr) {
                  const errCode = (issueErr as { code?: string })?.code;
                  const errMsg = issueErr instanceof Error ? issueErr.message : '';
                  const isSoldOut =
                    errCode === 'INVENTORY_SOLD_OUT' ||
                    /sold out|ticket\(s\) remaining|not open for ticket/i.test(errMsg);
                  if (isSoldOut) {
                    // Last ticket was sold to another customer before this late payment settled.
                    // Never issue duplicate tickets; initiate provider refund/void and report honestly.
                    void releaseInventoryHold({
                      orderId: result.order.orderId,
                      tracker: result.order.tracker,
                      reason: 'sold_out',
                      soldOutPrizeIds: resolvedItems.map((it) => it.prize.id),
                    });
                    const refundRes = await requestOversoldRefundOrCancel({
                      orderId: result.order.orderId,
                      tracker: result.order.tracker,
                      reason:
                        'Last ticket was sold to another customer before payment settled.',
                    });
                    oversoldRefundError = refundRes.refundMessage;
                  }
                }
              }
            } catch {
              // Non-blocking retry on next sync
            }
          }
        }
      } else if (
        result.status === 'cancelled' ||
        result.status === 'failed' ||
        result.status === 'expired'
      ) {
        try {
          window.sessionStorage.removeItem('qismat_pending_checkout');
          window.localStorage.removeItem('qismat_pending_checkout');
        } catch {
          // Ignore storage restrictions
        }
        const failureStatus = result.status;
        const reason =
          result.order.failureReason ||
          (failureStatus === 'cancelled'
            ? result.order.purpose === 'wallet_topup'
              ? 'Wallet recharge was cancelled before completion.'
              : 'Payment was cancelled. No tickets were issued.'
            : failureStatus === 'expired'
              ? result.order.purpose === 'wallet_topup'
                ? 'Wallet recharge session expired before completion.'
                : 'Payment session expired before completion. No tickets were issued.'
              : result.order.purpose === 'wallet_topup'
                ? 'Wallet recharge payment failed.'
                : 'Payment failed. No tickets were issued.');

        if (userProfile && result.order.purpose === 'wallet_topup') {
          try {
            const topupData = await resolveWalletTopupDoc(result.order);
            if (topupData && topupData.status === 'pending') {
              await autoRejectGatewayWalletTopup({
                topup: topupData,
                reason,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            }
          } catch {
            // Non-blocking wallet topup cleanup
          }
        } else if (userProfile && !result.order.isTestPayment) {
          const paymentDocs = await resolveTicketPaymentDocs(result.order);
          for (const payData of paymentDocs) {
            try {
              if (payData.status === 'pending' || payData.status === 'processing') {
                await autoReleaseGatewayPayment({
                  payment: payData,
                  reason,
                  targetStatus: failureStatus,
                  actorUid: userProfile.uid,
                  actorEmail: userProfile.email,
                  isAdmin,
                });
              }
            } catch {
              // Non-blocking release error
            }
          }
        }
        // Return customer directly to Main View (or stay in dashboard for wallet recharge)
        if (result.order.purpose !== 'wallet_topup') {
          setSelectedPrizeForBuy(null);
          setCheckoutCartItems(null);
          setView('home');
        }
      }

      if (
        !oversoldRefundError &&
        !(
          (result.verified && result.status === 'paid') ||
          result.status === 'cancelled' ||
          result.status === 'failed' ||
          result.status === 'expired'
        ) &&
        ((result.status === 'processing' && attempt < 40) || attempt < 20)
      ) {
        // Keep auto-verifying until bank / 3D Secure settlement propagates after return redirect
        window.setTimeout(() => {
          void verifySafepayReturnFromServer(effectiveParams, attempt + 1);
        }, result.status === 'processing' ? 2500 : 1500);
      }
    } catch {
      if (attempt < 8) {
        window.setTimeout(() => {
          void verifySafepayReturnFromServer(effectiveParams, attempt + 1);
        }, 1500);
      }
    }
  };

  useEffect(() => {
    prewarmSafepayConfig();
  }, []);

  useEffect(() => {
    if (!authReady || !pendingSafepayReturn) return;
    if (!userProfile?.uid) {
      setPendingSafepayReturn(null);
      return;
    }
    const params = pendingSafepayReturn;
    setPendingSafepayReturn(null);
    void verifySafepayReturnFromServer(params);
  }, [authReady, pendingSafepayReturn, isAdmin, userProfile?.uid]);

  useEffect(() => {
    if (!authReady || !pendingMobileCheckout) return;
    if (!userProfile?.uid) {
      if (!mobileCheckoutAuthPromptedRef.current) {
        mobileCheckoutAuthPromptedRef.current = true;
        setAuthModalMode('login');
        setAuthModalOpen(true);
      }
      return;
    }
    if (pendingMobileCheckout.purpose === 'wallet_topup') {
      const req = pendingMobileCheckout;
      setPendingMobileCheckout(null);
      setView('dashboard');
      setDashboardTabRequest('wallet');
      setWalletTopupRequest({
        amountPkr: req.amountPkr || 1000,
        method: req.method,
        autoStartSafepay: true,
      });
      return;
    }
    if (!prizesLoaded) return;
    const req = pendingMobileCheckout;
    setPendingMobileCheckout(null);
    if (req.items && req.items.length > 0) {
      const matchedCart: CartItem[] = [];
      for (const item of req.items) {
        const found = prizes.find((p) => p.id === item.prizeId);
        if (found) matchedCart.push({ prize: found, quantity: item.qty });
      }
      if (matchedCart.length > 0) {
        setSelectedPrizeForBuy(null);
        setCheckoutCartItems(matchedCart);
        setCheckoutInitialStep('payment');
        setCheckoutInitialMethod(req.method);
        setCheckoutAutoStartSafepay(true);
        return;
      }
    }
    const targetPrize = req.prizeId
      ? prizes.find((p) => p.id === req.prizeId) || null
      : prizes.find((p) => p.status === 'active' && !p.isDisabled) || null;
    if (targetPrize) {
      setCheckoutCartItems(null);
      setSelectedInitialQty(req.qty || 1);
      setCheckoutInitialStep('payment');
      setCheckoutInitialMethod(req.method);
      setSelectedPrizeForBuy(targetPrize);
      setCheckoutAutoStartSafepay(true);
    }
  }, [authReady, pendingMobileCheckout, userProfile?.uid, prizesLoaded, prizes]);

  const isCheckoutModalOpenRef = useRef(false);
  useEffect(() => {
    isCheckoutModalOpenRef.current = Boolean(selectedPrizeForBuy || checkoutCartItems);
  }, [selectedPrizeForBuy, checkoutCartItems]);

  // Auto-verify pending checkout silently on mount or when returning from a full-screen payment tab
  useEffect(() => {
    if (!authReady || !userProfile?.uid) return;
    let checking = false;
    let lastCheckedAt = 0;

    const readPendingCheckout = (): {
      storage: Storage;
      orderId?: string;
      tracker?: string;
      createdAt?: number;
    } | null => {
      const storageGetters = [
        () => window.sessionStorage,
        () => window.localStorage,
      ];
      for (const getStorage of storageGetters) {
        try {
          const storage = getStorage();
          const raw = storage.getItem('qismat_pending_checkout');
          if (!raw) continue;
          const parsed = JSON.parse(raw) as {
            orderId?: string;
            tracker?: string;
            createdAt?: number;
          };
          return { storage, ...parsed };
        } catch {
          // Ignore storage restrictions
        }
      }
      return null;
    };

    const checkPendingCheckout = () => {
      if (checking || isCheckoutModalOpenRef.current) return;
      const now = Date.now();
      if (now - lastCheckedAt < 1500) return;
      const pending = readPendingCheckout();
      if (!pending) return;
      if (!pending.tracker && !pending.orderId) {
        try {
          pending.storage.removeItem('qismat_pending_checkout');
        } catch {
          // Ignore storage restrictions
        }
        return;
      }
      if (pending.createdAt && now - pending.createdAt > 12 * 60 * 1000) {
        try {
          pending.storage.removeItem('qismat_pending_checkout');
        } catch {
          // Ignore storage restrictions
        }
        return;
      }
      lastCheckedAt = now;
      checking = true;
      void verifySafepayReturnFromServer({
        orderId: pending.orderId || '',
        tracker: pending.tracker || '',
      }).finally(() => {
        checking = false;
      });
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      checkPendingCheckout();
    };

    checkPendingCheckout();
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [authReady, userProfile?.uid, isAdmin]);

  // Global silent auto-verification for pending online wallet recharges / ticket payments & 10-minute unpaid auto-clear (aligned with 3D Secure mobile verification window)
  const UNPAID_TICKET_AUTO_CLEAR_MS = 10 * 60 * 1000;

  const pendingUnpaidPayments = useMemo(() => {
    const source = isAdmin ? allPayments : myPayments;
    return source.filter(
      (p) => (p.status === 'pending' || p.status === 'processing') && p.method !== 'wallet'
    );
  }, [isAdmin, allPayments, myPayments]);

  const pendingGatewayWalletTopups = useMemo(() => {
    const source = isAdmin ? allWalletTopups : myWalletTopups;
    return source.filter(
      (t) =>
        t.status === 'pending' &&
        (Boolean(t.safepayOrderId) || /^(track_|trk_)[a-zA-Z0-9_-]+$/.test((t.transactionId || '').trim()))
    );
  }, [isAdmin, allWalletTopups, myWalletTopups]);

  const pendingUnpaidPaymentsRef = useRef<Payment[]>([]);
  const pendingFirstSeenAtRef = useRef<Map<string, number>>(new Map());
  const pendingGatewayWalletTopupsRef = useRef<WalletTopup[]>([]);
  const pendingTopupFirstSeenAtRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    pendingUnpaidPaymentsRef.current = pendingUnpaidPayments;
    const now = Date.now();
    const activeIds = new Set<string>();
    for (const p of pendingUnpaidPayments) {
      activeIds.add(p.id);
      if (!pendingFirstSeenAtRef.current.has(p.id)) {
        const serverMs =
          p.createdAt && typeof p.createdAt.toMillis === 'function'
            ? p.createdAt.toMillis()
            : 0;
        pendingFirstSeenAtRef.current.set(p.id, serverMs > 0 ? serverMs : now);
      }
    }
    for (const knownId of Array.from(pendingFirstSeenAtRef.current.keys())) {
      if (!activeIds.has(knownId)) {
        pendingFirstSeenAtRef.current.delete(knownId);
      }
    }
  }, [pendingUnpaidPayments]);

  useEffect(() => {
    pendingGatewayWalletTopupsRef.current = pendingGatewayWalletTopups;
    const now = Date.now();
    const activeIds = new Set<string>();
    for (const t of pendingGatewayWalletTopups) {
      activeIds.add(t.id);
      if (!pendingTopupFirstSeenAtRef.current.has(t.id)) {
        const serverMs =
          t.createdAt && typeof t.createdAt.toMillis === 'function'
            ? t.createdAt.toMillis()
            : 0;
        pendingTopupFirstSeenAtRef.current.set(t.id, serverMs > 0 ? serverMs : now);
      }
    }
    for (const knownId of Array.from(pendingTopupFirstSeenAtRef.current.keys())) {
      if (!activeIds.has(knownId)) {
        pendingTopupFirstSeenAtRef.current.delete(knownId);
      }
    }
  }, [pendingGatewayWalletTopups]);

  const hasPendingGatewayItems =
    pendingUnpaidPayments.length > 0 || pendingGatewayWalletTopups.length > 0;

  useEffect(() => {
    if (!authReady || !userProfile?.uid || !hasPendingGatewayItems) return;
    let cancelled = false;
    let inFlight = false;

    const getEffectivePaymentCreatedMs = (payDoc: Payment): number => {
      const serverMs =
        payDoc.createdAt && typeof payDoc.createdAt.toMillis === 'function'
          ? payDoc.createdAt.toMillis()
          : 0;
      if (serverMs > 0) return serverMs;
      return pendingFirstSeenAtRef.current.get(payDoc.id) || Date.now();
    };

    const getEffectiveTopupCreatedMs = (topupDoc: WalletTopup): number => {
      const serverMs =
        topupDoc.createdAt && typeof topupDoc.createdAt.toMillis === 'function'
          ? topupDoc.createdAt.toMillis()
          : 0;
      if (serverMs > 0) return serverMs;
      return pendingTopupFirstSeenAtRef.current.get(topupDoc.id) || Date.now();
    };

    const reconcilePendingGatewayItems = async () => {
      if (cancelled || inFlight) return;
      const livePendingPayments = pendingUnpaidPaymentsRef.current;
      const livePendingTopups = pendingGatewayWalletTopupsRef.current;
      if (livePendingPayments.length === 0 && livePendingTopups.length === 0) return;

      const nowMs = Date.now();
      const safepayPayments = livePendingPayments.filter(
        (p) =>
          Boolean(p.safepayOrderId) ||
          /^(track_|trk_)[a-zA-Z0-9_-]+$/.test((p.transactionId || '').replace(/-\d+$/, ''))
      );
      const expiredNonSafepayPayments = livePendingPayments.filter(
        (p) =>
          !p.safepayOrderId &&
          !/^(track_|trk_)[a-zA-Z0-9_-]+$/.test((p.transactionId || '').replace(/-\d+$/, '')) &&
          nowMs - getEffectivePaymentCreatedMs(p) >= UNPAID_TICKET_AUTO_CLEAR_MS
      );

      const trackers = Array.from(
        new Set([
          ...safepayPayments
            .map((p) => (p.transactionId || '').replace(/-\d+$/, ''))
            .filter((t) => /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(t)),
          ...livePendingTopups
            .map((t) => (t.transactionId || '').trim())
            .filter((t) => /^(track_|trk_)[a-zA-Z0-9_-]+$/.test(t)),
        ])
      );
      const orderIds = Array.from(
        new Set([
          ...safepayPayments.map((p) => p.safepayOrderId || '').filter(Boolean),
          ...livePendingTopups.map((t) => t.safepayOrderId || '').filter(Boolean),
        ])
      );

      if (trackers.length === 0 && orderIds.length === 0 && expiredNonSafepayPayments.length === 0) {
        return;
      }

      inFlight = true;
      try {
        let orders: Awaited<ReturnType<typeof reconcileSafepayOrders>> = [];
        if (trackers.length > 0 || orderIds.length > 0) {
          try {
            orders = await reconcileSafepayOrders({ trackers, orderIds });
          } catch {
            // Proceed with local 2-minute expiry check even if gateway reconcile is transiently unreachable
          }
        }
        if (cancelled) return;

        const byTracker = new Map(orders.map((o) => [o.tracker, o]));
        const byOrderId = new Map(orders.map((o) => [o.orderId, o]));

        // 1. Auto-confirm paid ticket payments immediately, or release if cancelled/failed/expired
        for (const payDoc of livePendingPayments) {
          if (cancelled) break;
          const baseTracker = (payDoc.transactionId || '').replace(/-\d+$/, '');
          const matchedOrder =
            (payDoc.safepayOrderId ? byOrderId.get(payDoc.safepayOrderId) : undefined) ||
            byTracker.get(baseTracker) ||
            byTracker.get(payDoc.transactionId);
          const isCardOrder =
            payDoc.method === 'card' ||
            matchedOrder?.paymentMethod === 'card' ||
            matchedOrder?.paymentMethod === 'google_pay';
          const isExpired =
            !isCardOrder &&
            nowMs - getEffectivePaymentCreatedMs(payDoc) >= UNPAID_TICKET_AUTO_CLEAR_MS;

          if (matchedOrder && matchedOrder.status === 'paid') {
            try {
              await autoConfirmGatewayPayment({
                payment: payDoc,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            } catch {
              // Ignore concurrent update race
            }
          } else if (matchedOrder && matchedOrder.status === 'processing') {
            // Bank / 3D Secure verification is still actively in progress — do not prematurely expire
            continue;
          } else if (
            (matchedOrder &&
              (matchedOrder.status === 'failed' ||
                matchedOrder.status === 'cancelled' ||
                matchedOrder.status === 'expired')) ||
            isExpired
          ) {
            const failStatus =
              matchedOrder &&
              (matchedOrder.status === 'failed' ||
                matchedOrder.status === 'cancelled' ||
                matchedOrder.status === 'expired')
                ? matchedOrder.status
                : 'expired';
            const reason =
              matchedOrder?.failureReason ||
              'Unpaid pending ticket expired after payment session timeout.';
            try {
              await autoReleaseGatewayPayment({
                payment: payDoc,
                reason,
                targetStatus: failStatus,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            } catch {
              // Ignore concurrent update race
            }
          }
        }

        // 2. Auto-credit paid wallet recharges immediately, or reject if cancelled/failed/expired
        for (const topupDoc of livePendingTopups) {
          if (cancelled) break;
          const matchedOrder =
            (topupDoc.safepayOrderId ? byOrderId.get(topupDoc.safepayOrderId) : undefined) ||
            byTracker.get((topupDoc.transactionId || '').trim());
          const isCardTopup =
            topupDoc.method === 'card' ||
            matchedOrder?.paymentMethod === 'card' ||
            matchedOrder?.paymentMethod === 'google_pay';
          const isExpired =
            !isCardTopup &&
            nowMs - getEffectiveTopupCreatedMs(topupDoc) >= UNPAID_TICKET_AUTO_CLEAR_MS;

          if (
            matchedOrder &&
            matchedOrder.status === 'paid' &&
            matchedOrder.currency === 'PKR' &&
            Math.abs(Number(topupDoc.amountPkr) - Number(matchedOrder.amountPkr)) <= 0.01 &&
            (!topupDoc.safepayOrderId || topupDoc.safepayOrderId === matchedOrder.orderId)
          ) {
            try {
              await autoConfirmGatewayWalletTopup({
                topup: topupDoc,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            } catch {
              // Ignore concurrent update race
            }
          } else if (matchedOrder && matchedOrder.status === 'processing') {
            // Bank / 3D Secure verification is still actively in progress — do not prematurely expire
            continue;
          } else if (
            (matchedOrder &&
              (matchedOrder.status === 'failed' ||
                matchedOrder.status === 'cancelled' ||
                matchedOrder.status === 'expired')) ||
            isExpired
          ) {
            const reason =
              matchedOrder?.failureReason ||
              'Unpaid wallet recharge expired after payment session timeout.';
            try {
              await autoRejectGatewayWalletTopup({
                topup: topupDoc,
                reason,
                actorUid: userProfile.uid,
                actorEmail: userProfile.email,
                isAdmin,
              });
            } catch {
              // Ignore concurrent update race
            }
          }
        }
      } finally {
        inFlight = false;
      }
    };

    const handleFocus = () => {
      if (document.visibilityState === 'hidden') return;
      void reconcilePendingGatewayItems();
    };

    void reconcilePendingGatewayItems();
    const reconcileIntervalId = window.setInterval(() => {
      void reconcilePendingGatewayItems();
    }, 5000);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      cancelled = true;
      window.clearInterval(reconcileIntervalId);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [authReady, userProfile?.uid, userProfile?.email, isAdmin, hasPendingGatewayItems]);

  // Automatically clear any legacy/cancelled unpaid ticket documents from Firestore
  const cancelledTicketsSig = useMemo(() => {
    const source = isAdmin ? allTickets : myTickets;
    return source
      .filter((t) => t.status === 'cancelled')
      .map((t) => t.id)
      .sort()
      .join('|');
  }, [isAdmin, allTickets, myTickets]);

  useEffect(() => {
    if (!authReady || !userProfile?.uid || !cancelledTicketsSig) return;
    const source = isAdmin ? allTickets : myTickets;
    void clearCancelledUnpaidTickets({
      tickets: source,
      actorUid: userProfile.uid,
      isAdmin,
    });
  }, [authReady, userProfile?.uid, isAdmin, cancelledTicketsSig]);

  // Automatically clear payment and alerts history 1 week (7 days) after draw announcement
  useEffect(() => {
    if (!authReady || !userProfile?.uid) return;
    let cancelled = false;

    const runAutoClear = async () => {
      if (cancelled || autoClearHistoryInFlightRef.current) return;
      autoClearHistoryInFlightRef.current = true;
      try {
        await autoClearExpiredHistory({
          actorUid: userProfile.uid,
          actorEmail: userProfile.email || '',
          isAdmin,
          olderThanDays: HISTORY_AUTO_CLEAR_DAYS,
        });
      } catch {
        // Non-blocking background maintenance
      } finally {
        autoClearHistoryInFlightRef.current = false;
      }
    };

    void runAutoClear();
    const timerId = window.setInterval(() => {
      void runAutoClear();
    }, 30 * 60 * 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
    };
  }, [authReady, userProfile?.uid, userProfile?.email, isAdmin, draws.length]);

  const handleToggleAutoLaunchDraws = (next: boolean) => {
    setAutoLaunchDueDraws(next);
    try {
      window.localStorage.setItem('qismatdraw_auto_launch_draws', next ? 'true' : 'false');
    } catch {
      // Ignore storage restriction
    }
    showToast(
      next
        ? 'Automatic draw launch & winner announcement at countdown end is ON.'
        : 'Automatic draw launch at countdown end is OFF.'
    );
  };

  // Automatically launch Live Draw Theater & Winner Announcement when a prize countdown finishes (Admin host)
  useEffect(() => {
    if (!authReady || !isAdmin || !userProfile?.uid || !autoLaunchDueDraws) return;
    if (isHostingLiveDraw || liveBroadcast?.active || autoLaunchDrawRequest) return;

    const checkDueDraws = () => {
      const now = getSyncedNowMs();
      const drawByPrizeId = new Set(draws.map((d) => d.prizeId));
      const confirmedByPrizeId = new Set(
        publicConfirmedTickets
          .filter((t) => t.status === 'confirmed' || t.status === 'won')
          .map((t) => t.prizeId)
      );

      const duePrize = prizes
        .filter((p) => {
          if (!p.drawScheduledAt) return false;
          const schedMs = Date.parse(p.drawScheduledAt);
          if (!Number.isFinite(schedMs) || schedMs > now) return false;
          if (p.status === 'completed' || p.status === 'cancelled') return false;
          if (p.drawStatus === 'completed' || p.drawStatus === 'live') return false;
          if (p.isDisabled) return false;
          if (p.soldTickets <= 0) return false;
          if (!confirmedByPrizeId.has(p.id)) return false;
          if (drawByPrizeId.has(p.id)) return false;
          if (autoLaunchedPrizeIdsRef.current.has(p.id)) return false;
          return true;
        })
        .sort((a, b) => Date.parse(a.drawScheduledAt) - Date.parse(b.drawScheduledAt))[0];

      if (!duePrize) return;

      autoLaunchedPrizeIdsRef.current.add(duePrize.id);
      markDrawKeyHandled(`zero:${duePrize.id}:${duePrize.drawScheduledAt}`);
      setLiveDrawPrizeId(duePrize.id);
      setAutoLaunchDrawRequest({ prizeId: duePrize.id, nonce: Date.now() });
      setLiveNowAlert({
        key: `zero:${duePrize.id}:${duePrize.drawScheduledAt}`,
        prizeId: duePrize.id,
        title: duePrize.title,
        subtitle: 'Live Now · Countdown Complete — Launching Draw',
      });
      setView('live-draws');
      showToast(
        `Countdown finished for "${duePrize.title}" — Automatically launching Live Draw & Winner Announcement!`
      );
    };

    checkDueDraws();
    const timerId = window.setInterval(checkDueDraws, 1000);
    return () => window.clearInterval(timerId);
  }, [
    authReady,
    isAdmin,
    userProfile?.uid,
    autoLaunchDueDraws,
    isHostingLiveDraw,
    liveBroadcast?.active,
    autoLaunchDrawRequest,
    prizes,
    draws,
    publicConfirmedTickets,
  ]);

  // 1. Auth & Token State Listener (reacts immediately when emailVerified changes on token refresh)
  useEffect(() => {
    let settled = false;
    const markAuthReady = () => {
      settled = true;
      setAuthReady(true);
    };
    // Failsafe so restricted in-app browsers (WhatsApp/Facebook/Safari ITP) never stall forever on loading
    const authFallbackTimer = window.setTimeout(() => {
      if (!settled) {
        setAuthReady(true);
      }
    }, 1200);

    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      setSnapshotError(null);
      if (!fbUser) {
        lastAuthSignatureRef.current = null;
        setUserProfile(null);
        setIsAdmin(false);
        setMyTickets([]);
        setMyPayments([]);
        setMyNotifications([]);
        setMyPrizeLimits([]);
        setMyWalletTopups([]);
        setMyWalletTransactions([]);
        setAllPayments([]);
        setAllTickets([]);
        setAllCustomers([]);
        setAuditLogs([]);
        setAllNotifications([]);
        setAllWalletTopups([]);
        setAllWalletTransactions([]);
        markAuthReady();
        return;
      }

      const authSignature = `${fbUser.uid}:${fbUser.emailVerified}:${fbUser.email || ''}:${fbUser.phoneNumber || ''}`;
      if (lastAuthSignatureRef.current === authSignature) {
        markAuthReady();
        return;
      }
      lastAuthSignatureRef.current = authSignature;

      const pendingReg = pendingRegDataRef.current;
      const resolvedPhone = pendingReg?.phone || fbUser.phoneNumber || '';
      const resolvedEmail =
        pendingReg?.contactEmail ||
        fbUser.email ||
        (resolvedPhone ? phoneToAuthEmail(resolvedPhone) : '');
      const resolvedDisplayName = pendingReg?.displayName || fbUser.displayName || 'Participant';
      const fallbackProfile: UserProfile = {
        uid: fbUser.uid,
        email: resolvedEmail,
        displayName: resolvedDisplayName,
        phone: resolvedPhone,
        photoURL: fbUser.photoURL || '',
        role:
          fbUser.emailVerified && isBootstrappedAdminEmail(fbUser.email)
            ? 'admin'
            : 'user',
        walletBalancePkr: 0,
      };

      try {
        let offlineFallbackTriggered = false;
        const profilePromise = ensureUserProfile(
          fbUser.uid,
          resolvedEmail,
          resolvedDisplayName,
          fbUser.photoURL || '',
          resolvedPhone
        ).catch((err) => {
          if (isFirestoreOfflineError(err)) {
            offlineFallbackTriggered = true;
            return fallbackProfile;
          }
          throw err;
        });
        const timeoutFallbackPromise = new Promise<UserProfile>((resolve) => {
          window.setTimeout(() => {
            resolve(fallbackProfile);
          }, 2500);
        });
        const profile = await Promise.race([profilePromise, timeoutFallbackPromise]);
        // If ensureUserProfile finishes after the timeout fallback, hydrate with the authoritative Firestore doc
        void profilePromise
          .then((hydrated) => {
            if (!offlineFallbackTriggered) {
              setUserProfile(hydrated);
              void syncUserLoginAliases(fbUser, hydrated.phone, hydrated.email);
            }
          })
          .catch(() => {});

        if (offlineFallbackTriggered) {
          const retryOnlineEnsure = () => {
            if (auth.currentUser?.uid !== fbUser.uid) return;
            void ensureUserProfile(
              fbUser.uid,
              resolvedEmail,
              resolvedDisplayName,
              fbUser.photoURL || '',
              resolvedPhone
            )
              .then((hydrated) => {
                if (auth.currentUser?.uid === fbUser.uid) {
                  setUserProfile(hydrated);
                  void syncUserLoginAliases(fbUser, hydrated.phone, hydrated.email);
                }
              })
              .catch(() => {});
          };
          window.addEventListener('online', retryOnlineEnsure, { once: true });
          window.setTimeout(retryOnlineEnsure, 4000);
        }

        setUserProfile(profile);

        const adminFlag =
          fbUser.emailVerified && isBootstrappedAdminEmail(fbUser.email);

        if (!adminFlag && isBootstrappedAdminEmail(fbUser.email) && !fbUser.emailVerified) {
          showToast(
            `Please verify ${fbUser.email || BOOTSTRAPPED_ADMIN_EMAIL} (check inbox or sign in with Google) to activate Admin access.`
          );
        }

        setIsAdmin(adminFlag);
        markAuthReady();

        if (adminFlag) {
          void cleanupOtherAdmins(fbUser.uid, fbUser.email || BOOTSTRAPPED_ADMIN_EMAIL);
          void seedStarterCatalogIfEmpty(fbUser.uid, fbUser.email || BOOTSTRAPPED_ADMIN_EMAIL);
        }
      } catch (err) {
        if (isFirestoreOfflineError(err)) {
          setUserProfile(fallbackProfile);
          setIsAdmin(fbUser.emailVerified && isBootstrappedAdminEmail(fbUser.email));
          markAuthReady();
          return;
        }
        console.error('Auth initialization error:', err);
        lastAuthSignatureRef.current = null;
        markAuthReady();
      }
    });

    return () => {
      window.clearTimeout(authFallbackTimer);
      unsub();
    };
  }, []);

  // 2. Public Listeners (+ fast getDocs fallback so strict mobile/in-app networks never stall)
  useEffect(() => {
    let active = true;
    let resolvedViaSnapshot = false;
    const sortPrizesList = (list: Prize[]) =>
      list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const slowTimer = window.setTimeout(() => {
      if (active && !resolvedViaSnapshot) {
        setCatalogSlow(true);
      }
    }, 8000);

    const applyApiPrizesUpdate = (apiList: Prize[]) => {
      if (!active || apiList.length === 0) return;
      setPrizes((prev) => {
        if (prev.length === 0) return apiList;
        const apiMap = new Map(apiList.map((item) => [item.id, item]));
        let changed = prev.length !== apiList.length;
        const merged = apiList.map((apiPrize) => {
          const existing = prev.find((p) => p.id === apiPrize.id);
          if (!existing) {
            changed = true;
            return apiPrize;
          }
          if (
            existing.drawScheduledAt !== apiPrize.drawScheduledAt ||
            existing.drawStatus !== apiPrize.drawStatus ||
            existing.status !== apiPrize.status ||
            existing.soldTickets !== apiPrize.soldTickets ||
            existing.isDisabled !== apiPrize.isDisabled
          ) {
            changed = true;
            return {
              ...existing,
              ...apiPrize,
              createdAt: existing.createdAt || apiPrize.createdAt,
              updatedAt: existing.updatedAt || apiPrize.updatedAt,
            };
          }
          return existing;
        });
        for (const oldItem of prev) {
          if (!apiMap.has(oldItem.id)) {
            changed = true;
          }
        }
        return changed ? merged : prev;
      });
      setPrizesLoaded(true);
      setCatalogSlow(false);
      window.clearTimeout(slowTimer);
    };

    let lastCatalogSyncAt = 0;
    const refreshLiveCatalogOnSync = (force = false) => {
      const now = Date.now();
      if (!force && now - lastCatalogSyncAt < 1500) {
        return;
      }
      lastCatalogSyncAt = now;

      const prizesApiUrl = isRunningInsideNativeWrapper()
        ? `${resolveMobileBackendOrigin()}/api/public/prizes?t=${now}`
        : `/api/public/prizes?t=${now}`;
      void fetch(prizesApiUrl, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      })
        .then((resp) => (resp.ok ? resp.json() : null))
        .then((payload: { prizes?: Prize[] } | null) => {
          const apiList = Array.isArray(payload?.prizes) ? payload.prizes : [];
          applyApiPrizesUpdate(apiList);
        })
        .catch(() => {
          // Non-blocking HTTPS fallback
        });

      void getDocsFromServer(collection(db, 'prizes'))
        .then((snap) => {
          if (!active) return;
          const list = sortPrizesList(snap.docs.map((d) => d.data() as Prize));
          if (list.length > 0 || !snap.metadata.fromCache) {
            setPrizes(list);
            setPrizesLoaded(true);
            setPrizesSyncedFromServer(true);
            setCatalogSlow(false);
            window.clearTimeout(slowTimer);
          }
        })
        .catch(() => {
          // Non-blocking server pull
        });

      void getDocsFromServer(collection(db, 'draws'))
        .then((snap) => {
          if (!active) return;
          const list = snap.docs.map((d) => d.data() as DrawResult);
          list.sort((a, b) => new Date(b.executedAt).getTime() - new Date(a.executedAt).getTime());
          setDraws(list);
        })
        .catch(() => {
          // Non-blocking server pull
        });
    };

    refreshLiveCatalogRef.current = refreshLiveCatalogOnSync;

    // Fast plain-HTTPS fallback so Android WhatsApp/Facebook in-app WebViews preview campaigns instantly
    // even if Firestore WebChannel streams are delayed on mobile networks.
    void fetch(`/api/public/prizes?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((payload: { prizes?: Prize[] } | null) => {
        if (!active || resolvedViaSnapshot) return;
        const apiList = Array.isArray(payload?.prizes) ? payload.prizes : [];
        if (apiList.length > 0) {
          applyApiPrizesUpdate(apiList);
        }
      })
      .catch(() => {
        // Non-blocking fallback
      });

    void getDocs(collection(db, 'prizes'))
      .then((snap) => {
        if (!active || resolvedViaSnapshot) return;
        const list = sortPrizesList(snap.docs.map((d) => d.data() as Prize));
        if (list.length > 0) {
          setPrizes(list);
          setPrizesLoaded(true);
          setPrizesSyncedFromServer(true);
          setCatalogSlow(false);
          window.clearTimeout(slowTimer);
        } else if (!snap.metadata.fromCache) {
          setPrizesLoaded(true);
          setPrizesSyncedFromServer(true);
          setCatalogSlow(false);
          window.clearTimeout(slowTimer);
        }
      })
      .catch(() => {
        // Let onSnapshot surface real permission/network errors cleanly
      });

    const unsubPrizes = onSnapshot(
      collection(db, 'prizes'),
      (snap) => {
        if (!active) return;
        resolvedViaSnapshot = true;
        window.clearTimeout(slowTimer);
        const list = sortPrizesList(snap.docs.map((d) => d.data() as Prize));
        setPrizes(list);
        setPrizesLoaded(true);
        setSnapshotError(null);
        if (list.length > 0 || !snap.metadata.fromCache) {
          setPrizesSyncedFromServer(true);
        }
        setCatalogSlow(false);
      },
      (err) => {
        window.clearTimeout(slowTimer);
        if (active) {
          reportSnapshotError(err, OperationType.LIST, 'prizes', false);
        }
      }
    );

    const unsubDraws = onSnapshot(
      collection(db, 'draws'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DrawResult);
        list.sort((a, b) => new Date(b.executedAt).getTime() - new Date(a.executedAt).getTime());
        setDraws(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'draws', false)
    );

    let confirmedTicketsSlice: Ticket[] = [];
    let wonTicketsSlice: Ticket[] = [];
    const syncMergedPublicTickets = () => {
      const merged = new Map<string, Ticket>();
      confirmedTicketsSlice.forEach((t) => merged.set(t.id, t));
      wonTicketsSlice.forEach((t) => merged.set(t.id, t));
      setPublicConfirmedTickets(Array.from(merged.values()));
    };

    const unsubConfirmedTickets = onSnapshot(
      query(collection(db, 'tickets'), where('status', '==', 'confirmed')),
      (snap) => {
        confirmedTicketsSlice = snap.docs.map((d) => d.data() as Ticket);
        syncMergedPublicTickets();
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'tickets', false)
    );

    const unsubWonTickets = onSnapshot(
      query(collection(db, 'tickets'), where('status', '==', 'won')),
      (snap) => {
        wonTicketsSlice = snap.docs.map((d) => d.data() as Ticket);
        syncMergedPublicTickets();
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'tickets', false)
    );

    const applyIncomingPaymentSettings = (rawData: PaymentSettings, updatedMsHint = 0) => {
      const firestoreUpdatedMs =
        typeof (rawData as { updatedAt?: { toMillis?: () => number } })?.updatedAt?.toMillis === 'function'
          ? (rawData as { updatedAt: { toMillis: () => number } }).updatedAt.toMillis()
          : updatedMsHint;
      const revMs =
        typeof rawData.themeRevision === 'number' && Number.isFinite(rawData.themeRevision)
          ? rawData.themeRevision
          : 0;
      // Only guard full Firestore payment settings against strictly older Firestore writes,
      // never against theme-poll timestamps from /api/public/appearance or localStorage cache.
      if (firestoreUpdatedMs > 0) {
        if (firestoreUpdatedMs < latestPaymentSettingsUpdatedAtMsRef.current) {
          return;
        }
        latestPaymentSettingsUpdatedAtMsRef.current = firestoreUpdatedMs;
      }
      const themeEffectiveMs = Math.max(firestoreUpdatedMs || 0, revMs);
      const keepNewerTheme =
        themeEffectiveMs > 0 && themeEffectiveMs < latestThemeUpdatedAtMsRef.current;
      if (!keepNewerTheme && themeEffectiveMs > latestThemeUpdatedAtMsRef.current) {
        latestThemeUpdatedAtMsRef.current = themeEffectiveMs;
      }
      setRawFirestoreAndroidVersion(
        typeof rawData.androidLatestVersion === 'string' ? rawData.androidLatestVersion : ''
      );
      setPaymentSettings((prev) => {
        const mergedSettings: PaymentSettings = keepNewerTheme
          ? {
              ...DEFAULT_PAYMENT_SETTINGS,
              ...rawData,
              ticketPriceColor: prev.ticketPriceColor,
              buyButtonColor: prev.buyButtonColor,
              textColor: prev.textColor,
              ticketPriceFontFamily: prev.ticketPriceFontFamily,
              ticketPriceFontWeight: prev.ticketPriceFontWeight,
              ticketPriceItalic: prev.ticketPriceItalic,
              ticketPriceSize: prev.ticketPriceSize,
              appFontStyle: prev.appFontStyle,
              appFontScale: prev.appFontScale,
              appFontWeight: prev.appFontWeight,
              headingFontSizePx: prev.headingFontSizePx,
              subtitleFontSizePx: prev.subtitleFontSizePx,
              paragraphFontSizePx: prev.paragraphFontSizePx,
              buttonFontSizePx: prev.buttonFontSizePx,
              buttonPriceTextSizePx: prev.buttonPriceTextSizePx,
              labelFontSizePx: prev.labelFontSizePx,
              navFontSizePx: prev.navFontSizePx,
              lineHeight: prev.lineHeight,
              letterSpacingEm: prev.letterSpacingEm,
              mobileFontScale: prev.mobileFontScale,
              tabletFontScale: prev.tabletFontScale,
              themeRevision: prev.themeRevision,
            }
          : {
              ...DEFAULT_PAYMENT_SETTINGS,
              ...rawData,
            };
        saveCachedAppearanceSettings(
          mergedSettings,
          keepNewerTheme ? latestThemeUpdatedAtMsRef.current : themeEffectiveMs
        );
        return mergedSettings;
      });
      const fromFirestoreOrigin = normalizeCustomPublicOrigin(rawData.publicShareOrigin);
      if (fromFirestoreOrigin) {
        try {
          const h = new URL(fromFirestoreOrigin).hostname.toLowerCase();
          if (!h.startsWith('ais-dev-') && !h.startsWith('ais-pre-')) {
            setPublicShareOrigin(fromFirestoreOrigin);
            setSavedPublicShareOrigin(fromFirestoreOrigin);
          }
        } catch {
          // Ignore invalid stored URL
        }
      }
    };

    const applyPartialAppearance = (
      appearanceData?: (Partial<PaymentSettings> & { updatedAtMs?: number }) | null
    ) => {
      if (!active || !appearanceData) return;
      const { updatedAtMs = 0, ...partial } = appearanceData;
      const effectiveMs = Math.max(
        updatedAtMs || 0,
        typeof partial.themeRevision === 'number' && Number.isFinite(partial.themeRevision)
          ? partial.themeRevision
          : 0
      );
      if (effectiveMs > 0 && effectiveMs < latestThemeUpdatedAtMsRef.current) {
        return;
      }
      if (effectiveMs > latestThemeUpdatedAtMsRef.current) {
        latestThemeUpdatedAtMsRef.current = effectiveMs;
      }
      setPaymentSettings((prev) => {
        const patch: Partial<PaymentSettings> = {};
        const appearanceKeys: Array<keyof PaymentSettings> = [
          'ticketPriceColor',
          'buyButtonColor',
          'textColor',
          'ticketPriceFontFamily',
          'ticketPriceFontWeight',
          'ticketPriceItalic',
          'ticketPriceSize',
          'appFontStyle',
          'appFontScale',
          'appFontWeight',
          'headingFontSizePx',
          'subtitleFontSizePx',
          'paragraphFontSizePx',
          'buttonFontSizePx',
          'buttonPriceTextSizePx',
          'labelFontSizePx',
          'navFontSizePx',
          'lineHeight',
          'letterSpacingEm',
          'mobileFontScale',
          'tabletFontScale',
          'themeRevision',
          'prizeCurrencyEnabled',
          'prizeCurrencyCode',
          'prizeCurrencyCustomRate',
          'showAllCountryCurrencies',
        ];
        let changed = false;
        for (const key of appearanceKeys) {
          const nextVal = partial[key];
          if (nextVal !== undefined && prev[key] !== nextVal) {
            (patch as Record<string, unknown>)[key] = nextVal;
            changed = true;
          }
        }
        if (!changed) {
          return prev;
        }
        const next: PaymentSettings = {
          ...prev,
          ...patch,
        };
        saveCachedAppearanceSettings(next, effectiveMs);
        return next;
      });
    };

    let lastAppearanceSyncAt = 0;
    const refreshLiveAppearanceSettings = (force = false) => {
      const now = Date.now();
      if (!force && now - lastAppearanceSyncAt < 3000) {
        return;
      }
      lastAppearanceSyncAt = now;

      void getDocFromServer(doc(db, 'settings', 'paymentConfig'))
        .then((snap) => {
          if (!active) return;
          if (snap.exists()) {
            applyIncomingPaymentSettings(snap.data() as PaymentSettings);
          } else {
            setRawFirestoreAndroidVersion('');
          }
        })
        .catch(() => {
          // Fallback to plain HTTPS endpoints when mobile WebChannel/Firestore SDK check stalls
        });

      const primaryApiUrl = isRunningInsideNativeWrapper()
        ? `${resolveMobileBackendOrigin()}/api/public/appearance`
        : '/api/public/appearance';
      void fetch(primaryApiUrl, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      })
        .then((resp) => (resp.ok ? resp.json() : null))
        .then((payload: { appearance?: Partial<PaymentSettings> & { updatedAtMs?: number } } | null) => {
          applyPartialAppearance(payload?.appearance);
        })
        .catch(() => {
          if (!isRunningInsideNativeWrapper()) return;
          void fetch('https://qismatdraw.ai.studio/api/public/appearance', {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
          })
            .then((resp) => (resp.ok ? resp.json() : null))
            .then((payload: { appearance?: Partial<PaymentSettings> & { updatedAtMs?: number } } | null) => {
              applyPartialAppearance(payload?.appearance);
            })
            .catch(() => {});
        });

      void getDocFromServer(doc(db, 'settings', 'appRelease'))
        .then((snap) => {
          if (!active) return;
          if (snap.exists()) {
            setAppRelease({
              ...DEFAULT_APP_RELEASE_SETTINGS,
              ...(snap.data() as Partial<AppReleaseSettings>),
            });
          }
        })
        .catch(() => {
          // Non-blocking fallback
        });

      void fetchAppVersionInfo(force).then((ver) => {
        if (active && ver) setAppVersionInfo(ver);
      });

      // Direct Firestore REST HTTPS fallback: works inside Capacitor Android APK even if
      // WebChannel streams stall OR the fallback backend server has not been republished yet.
      if (firebasePublicClientConfig.projectId && firebasePublicClientConfig.apiKey) {
        const firestoreRestUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          firebasePublicClientConfig.projectId
        )}/databases/${encodeURIComponent(
          firebasePublicClientConfig.databaseId || '(default)'
        )}/documents/settings/paymentConfig?key=${encodeURIComponent(
          firebasePublicClientConfig.apiKey
        )}`;
        void fetch(firestoreRestUrl, {
          method: 'GET',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        })
          .then((resp) => (resp.ok ? resp.json() : null))
          .then((docJson) => {
            applyPartialAppearance(parseFirestoreAppearanceDoc(docJson));
          })
          .catch(() => {
            // Non-blocking direct REST fallback
          });
      }
    };

    refreshLiveAppearanceRef.current = refreshLiveAppearanceSettings;
    refreshLiveAppearanceSettings(true);

    const onOnlineRefreshTheme = () => {
      refreshLiveAppearanceSettings(true);
      refreshLiveCatalogOnSync(true);
    };
    window.addEventListener('online', onOnlineRefreshTheme);

    const winBridge = window as unknown as {
      __onQismatNativeThemeSynced?: (themeJson: string) => void;
    };
    const prevNativeThemeSynced = winBridge.__onQismatNativeThemeSynced;
    winBridge.__onQismatNativeThemeSynced = (themeJson: string) => {
      try {
        prevNativeThemeSynced?.(themeJson);
      } catch {
        // Non-blocking
      }
      if (!active || !themeJson) return;
      try {
        const parsed = JSON.parse(themeJson) as Partial<PaymentSettings> & { updatedAtMs?: number };
        applyPartialAppearance(parsed);
      } catch {
        // Ignore malformed native theme sync payload
      }
    };

    const unsubForegroundAppearance = subscribeNativeBrowserReturn(() => {
      refreshLiveAppearanceSettings(true);
      refreshLiveCatalogOnSync(true);
    });
    const appearancePollInterval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refreshLiveAppearanceSettings(false);
    }, 15000);

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'paymentConfig'),
      (snap) => {
        if (snap.exists()) {
          applyIncomingPaymentSettings(snap.data() as PaymentSettings);
        } else {
          setRawFirestoreAndroidVersion('');
        }
      },
      (err) => reportSnapshotError(err, OperationType.GET, 'settings/paymentConfig', false)
    );

    const unsubAppRelease = onSnapshot(
      doc(db, 'settings', 'appRelease'),
      (snap) => {
        if (snap.exists()) {
          setAppRelease({
            ...DEFAULT_APP_RELEASE_SETTINGS,
            ...(snap.data() as Partial<AppReleaseSettings>),
          });
        } else {
          setAppRelease({ ...DEFAULT_APP_RELEASE_SETTINGS });
        }
      },
      (err) => reportSnapshotError(err, OperationType.GET, 'settings/appRelease', false)
    );

    const unsubMaintenance = onSnapshot(
      doc(db, 'settings', 'maintenance'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<MaintenanceSettings>;
          setMaintenanceSettings({
            ...DEFAULT_MAINTENANCE_SETTINGS,
            ...data,
            id: 'maintenance',
            enabled: data.enabled === true,
          });
        } else {
          setMaintenanceSettings({ ...DEFAULT_MAINTENANCE_SETTINGS });
        }
      },
      (err) => reportSnapshotError(err, OperationType.GET, 'settings/maintenance', false)
    );

    return () => {
      active = false;
      if (refreshLiveAppearanceRef.current === refreshLiveAppearanceSettings) {
        refreshLiveAppearanceRef.current = null;
      }
      if (refreshLiveCatalogRef.current === refreshLiveCatalogOnSync) {
        refreshLiveCatalogRef.current = null;
      }
      window.removeEventListener('online', onOnlineRefreshTheme);
      if (winBridge.__onQismatNativeThemeSynced) {
        winBridge.__onQismatNativeThemeSynced = prevNativeThemeSynced;
      }
      window.clearTimeout(slowTimer);
      window.clearInterval(appearancePollInterval);
      unsubForegroundAppearance();
      unsubPrizes();
      unsubDraws();
      unsubConfirmedTickets();
      unsubWonTickets();
      unsubSettings();
      unsubAppRelease();
      unsubMaintenance();
    };
  }, []);

  useEffect(() => {
    const firestoreRestUrl =
      firebasePublicClientConfig.projectId && firebasePublicClientConfig.apiKey
        ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            firebasePublicClientConfig.projectId
          )}/databases/${encodeURIComponent(
            firebasePublicClientConfig.databaseId || '(default)'
          )}/documents/settings/paymentConfig?key=${encodeURIComponent(
            firebasePublicClientConfig.apiKey
          )}`
        : undefined;
    const appearanceApiUrl = isRunningInsideNativeWrapper()
      ? `${resolveMobileBackendOrigin()}/api/public/appearance`
      : typeof window !== 'undefined' && window.location?.origin?.startsWith('https://')
        ? `${window.location.origin}/api/public/appearance`
        : undefined;
    applyAppearanceToDocument(paymentSettings, {
      updatedAtMs: latestThemeUpdatedAtMsRef.current,
      firestoreRestUrl,
      appearanceApiUrl,
    });
  }, [
    paymentSettings.ticketPriceColor,
    paymentSettings.buyButtonColor,
    paymentSettings.textColor,
    paymentSettings.ticketPriceFontFamily,
    paymentSettings.ticketPriceFontWeight,
    paymentSettings.ticketPriceItalic,
    paymentSettings.ticketPriceSize,
    paymentSettings.appFontStyle,
    paymentSettings.appFontScale,
    paymentSettings.appFontWeight,
    paymentSettings.headingFontSizePx,
    paymentSettings.subtitleFontSizePx,
    paymentSettings.paragraphFontSizePx,
    paymentSettings.buttonFontSizePx,
    paymentSettings.buttonPriceTextSizePx,
    paymentSettings.labelFontSizePx,
    paymentSettings.navFontSizePx,
    paymentSettings.lineHeight,
    paymentSettings.letterSpacingEm,
    paymentSettings.mobileFontScale,
    paymentSettings.tabletFontScale,
    paymentSettings.themeRevision,
    publicShareOrigin,
  ]);

  useEffect(() => {
    let active = true;
    void getNativeCapacitorAppVersionAsync().then((ver) => {
      if (active && ver) setNativeAppVersion(ver);
    });
    const onSwReady = () => setSwUpdateAvailable(true);
    window.addEventListener('qismat:sw-update-available', onSwReady);

    void Promise.allSettled([
      fetchMobileAppConfig(false),
      fetchAppVersionInfo(false),
      fetchIosStoreLookup(),
    ])
      .then(([cfgRes, verRes, iosRes]) => {
        if (!active) return;
        if (cfgRes.status === 'fulfilled') {
          const cfg = cfgRes.value;
          setNavMobileAppConfig(cfg);
          const v = normalizeAppVersion(cfg.androidApkVersion);
          if (v) setNavServerApkVersion(v);
        }
        if (verRes.status === 'fulfilled' && verRes.value) {
          setAppVersionInfo(verRes.value);
        }
        if (iosRes.status === 'fulfilled' && iosRes.value) {
          setIosStoreLookup(iosRes.value);
        }
        setNavServerConfigChecked(true);
      })
      .catch(() => {
        if (active) setNavServerConfigChecked(true);
      });
    return () => {
      active = false;
      window.removeEventListener('qismat:sw-update-available', onSwReady);
    };
  }, []);

  // Automatically sync mobile app release version with Firestore when verified Admin loads.
  // When using the self-hosted /download route, keep androidLatestVersion aligned with the real
  // APK binary on /downloads/qismatdraw.apk so existing mobile users never see a repeat update loop.
  useEffect(() => {
    if (
      !authReady ||
      !isAdmin ||
      !userProfile ||
      !auth.currentUser?.emailVerified ||
      rawFirestoreAndroidVersion === null ||
      !navServerConfigChecked
    ) {
      return;
    }
    const localReleaseVersion = getInstalledMobileAppVersion();
    const usesSelfHostedApk = isSelfHostedDefaultUpdateUrl(paymentSettings.androidUpdateUrl);
    const publishableVersion =
      usesSelfHostedApk && navServerApkVersion
        ? compareSemver(localReleaseVersion, navServerApkVersion) > 0
          ? navServerApkVersion
          : localReleaseVersion
        : localReleaseVersion;

    const needsSelfHostedRollback = Boolean(
      usesSelfHostedApk &&
        navServerApkVersion &&
        rawFirestoreAndroidVersion &&
        compareSemver(rawFirestoreAndroidVersion, navServerApkVersion) > 0
    );

    const rawUpdateUrl = (paymentSettings.androidUpdateUrl || '').trim();
    const hasUpdateUrl = Boolean(rawUpdateUrl && rawUpdateUrl !== '/');
    const needsBumpUp =
      !rawFirestoreAndroidVersion ||
      compareSemver(publishableVersion, rawFirestoreAndroidVersion) > 0 ||
      !hasUpdateUrl;

    if (!needsSelfHostedRollback && !needsBumpUp) {
      return;
    }

    const nextVersion = needsSelfHostedRollback
      ? navServerApkVersion
      : rawFirestoreAndroidVersion &&
          compareSemver(rawFirestoreAndroidVersion, publishableVersion) > 0
        ? rawFirestoreAndroidVersion
        : publishableVersion;

    const syncToken = `${nextVersion}|${navServerApkVersion}`;
    if (syncedReleaseVersionRef.current === syncToken) {
      return;
    }
    syncedReleaseVersionRef.current = syncToken;

    const nextUpdateUrl =
      (rawUpdateUrl && rawUpdateUrl !== '/' ? rawUpdateUrl : '') ||
      resolveSafeUpdateUrl('/download?autodownload=1', paymentSettings.publicShareOrigin || publicShareOrigin);
    void updatePaymentSettingFields(
      {
        androidLatestVersion: nextVersion,
        androidUpdateUrl: nextUpdateUrl,
      },
      userProfile.uid,
      userProfile.email,
      paymentSettings
    ).catch(() => {
      // Non-blocking: admin can still update manually from Admin Dashboard
    });
  }, [
    authReady,
    isAdmin,
    userProfile,
    rawFirestoreAndroidVersion,
    paymentSettings,
    publicShareOrigin,
    navServerApkVersion,
    navServerConfigChecked,
  ]);

  // Also synchronize settings/appRelease with the verified hosted APK release once when verified Admin loads,
  // so Admin Dashboard, Check for Updates, and live /api/app-version stay accurate without manual drift.
  useEffect(() => {
    if (
      !authReady ||
      !isAdmin ||
      !userProfile ||
      !auth.currentUser?.emailVerified ||
      rawFirestoreAndroidVersion === null ||
      !navServerConfigChecked ||
      !navServerApkVersion ||
      !appRelease
    ) {
      return;
    }
    const localReleaseVersion = getInstalledMobileAppVersion();
    const usesSelfHostedApk = isSelfHostedDefaultUpdateUrl(
      appRelease.androidApkUrl || paymentSettings.androidUpdateUrl
    );
    if (!usesSelfHostedApk) return;
    // Only auto-sync when the real hosted APK binary matches or exceeds localReleaseVersion
    if (compareSemver(navServerApkVersion, localReleaseVersion) < 0) return;

    const targetVersion =
      compareSemver(navServerApkVersion, localReleaseVersion) > 0
        ? navServerApkVersion
        : localReleaseVersion;

    const releaseBehind =
      compareSemver(appRelease.latestVersion || '0.0.0', targetVersion) < 0 ||
      compareSemver(appRelease.androidVersion || '0.0.0', navServerApkVersion) < 0 ||
      compareSemver(appRelease.webVersion || '0.0.0', localReleaseVersion) < 0 ||
      (appRelease.androidChannel !== 'verified_apk' && appRelease.androidChannel !== 'play_store');

    if (!releaseBehind) return;

    const syncKey = `${targetVersion}|${navServerApkVersion}|${localReleaseVersion}|verified_apk`;
    if (syncedAppReleaseRef.current === syncKey) return;
    syncedAppReleaseRef.current = syncKey;

    const effectiveChannel =
      appRelease.androidChannel === 'play_store' ? 'play_store' : 'verified_apk';
    const effectivePlayUrl =
      effectiveChannel === 'play_store' ? appRelease.androidPlayStoreUrl || '' : '';

    void publishAppRelease(
      {
        latestVersion: targetVersion,
        androidVersion: navServerApkVersion,
        webVersion: localReleaseVersion,
        iosVersion:
          appRelease.iosVersion && compareSemver(appRelease.iosVersion, localReleaseVersion) >= 0
            ? appRelease.iosVersion
            : localReleaseVersion,
        minSupportedVersion: appRelease.minSupportedVersion || '1.0.0',
        mandatory: Boolean(appRelease.mandatory),
        releaseNotes:
          appRelease.releaseNotes ||
          `Verified Qismat Draw v${targetVersion} release synced automatically.`,
        androidChannel: effectiveChannel,
        androidPlayStoreUrl: effectivePlayUrl,
        androidApkUrl: '/downloads/qismatdraw.apk',
        iosAppStoreUrl: appRelease.iosAppStoreUrl || '',
      },
      userProfile.uid,
      userProfile.email,
      paymentSettings
    ).catch(() => {
      syncedAppReleaseRef.current = '';
    });
  }, [
    authReady,
    isAdmin,
    userProfile,
    rawFirestoreAndroidVersion,
    navServerConfigChecked,
    navServerApkVersion,
    appRelease,
    paymentSettings,
  ]);

  // 2b. Winner Media Listener (Public photos for everyone; announcement video clips strictly for each draw's winner or admin)
  useEffect(() => {
    const sortByCreatedDesc = (items: WinnerMediaItem[]) =>
      [...items].sort(
        (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
      );

    if (authReady && userProfile && isAdmin && auth.currentUser) {
      const unsubAllMedia = onSnapshot(
        collection(db, 'winnerMedia'),
        (snap) => {
          setWinnerMedia(sortByCreatedDesc(snap.docs.map((d) => d.data() as WinnerMediaItem)));
        },
        (err) => reportSnapshotError(err, OperationType.LIST, 'winnerMedia', true)
      );
      return () => {
        unsubAllMedia();
      };
    }

    let photoSlice: WinnerMediaItem[] = [];
    let winnerOwnSlice: WinnerMediaItem[] = [];
    const syncMergedWinnerMedia = () => {
      const merged = new Map<string, WinnerMediaItem>();
      photoSlice.forEach((m) => merged.set(m.id, m));
      winnerOwnSlice.forEach((m) => merged.set(m.id, m));
      setWinnerMedia(sortByCreatedDesc(Array.from(merged.values())));
    };

    const unsubPublicPhotos = onSnapshot(
      query(collection(db, 'winnerMedia'), where('mediaType', '==', 'photo')),
      (snap) => {
        photoSlice = snap.docs.map((d) => d.data() as WinnerMediaItem);
        syncMergedWinnerMedia();
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'winnerMedia', false)
    );

    let unsubOwnWinnerClips: (() => void) | null = null;
    if (authReady && userProfile?.uid && auth.currentUser && auth.currentUser.uid === userProfile.uid) {
      unsubOwnWinnerClips = onSnapshot(
        query(collection(db, 'winnerMedia'), where('winnerUserId', '==', userProfile.uid)),
        (snap) => {
          winnerOwnSlice = snap.docs.map((d) => d.data() as WinnerMediaItem);
          syncMergedWinnerMedia();
        },
        (err) => reportSnapshotError(err, OperationType.LIST, 'winnerMedia', true)
      );
    }

    return () => {
      unsubPublicPhotos();
      if (unsubOwnWinnerClips) {
        unsubOwnWinnerClips();
      }
    };
  }, [authReady, userProfile?.uid, isAdmin]);

  // 3. Authenticated User Listeners
  useEffect(() => {
    if (!authReady || !userProfile || !auth.currentUser || auth.currentUser.uid !== userProfile.uid) {
      return;
    }
    const uid = userProfile.uid;
    refreshLiveAppearanceRef.current?.(false);

    const unsubUserDoc = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          setUserProfile(snap.data() as UserProfile);
        }
      },
      (err) => reportSnapshotError(err, OperationType.GET, `users/${uid}`, true)
    );

    const unsubMyTickets = onSnapshot(
      query(collection(db, 'tickets'), where('userId', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Ticket);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setMyTickets(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'tickets', true)
    );

    const unsubMyPayments = onSnapshot(
      query(collection(db, 'payments'), where('userId', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Payment);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setMyPayments(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'payments', true)
    );

    const unsubMyNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('userId', '==', uid)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AppNotification)
          .filter((n) => n.type !== 'referral_reward');
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setMyNotifications(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'notifications', true)
    );

    const unsubLimits = onSnapshot(
      query(collection(db, 'userPrizeLimits'), where('userId', '==', uid)),
      (snap) => {
        setMyPrizeLimits(snap.docs.map((d) => d.data() as UserPrizeLimit));
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'userPrizeLimits', true)
    );

    const unsubMyWalletTopups = onSnapshot(
      query(collection(db, 'walletTopups'), where('userId', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as WalletTopup);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setMyWalletTopups(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'walletTopups', true)
    );

    const unsubMyWalletTxs = onSnapshot(
      query(collection(db, 'walletTransactions'), where('userId', '==', uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as WalletTransaction);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setMyWalletTransactions(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'walletTransactions', true)
    );

    return () => {
      unsubUserDoc();
      unsubMyTickets();
      unsubMyPayments();
      unsubMyNotifs();
      unsubLimits();
      unsubMyWalletTopups();
      unsubMyWalletTxs();
    };
  }, [authReady, userProfile?.uid]);

  const clearPendingSharedPrize = () => {
    setPendingPrizeIdFromUrl(null);
    try {
      window.sessionStorage.removeItem('qismatdraw_pending_prize');
      window.localStorage.removeItem('qismatdraw_pending_prize');
      window.localStorage.removeItem('qismatdraw_pending_prize_ts');
      const sp = new URLSearchParams(window.location.search);
      const hadPrizeQuery = sp.has('prize') || sp.has('campaign');
      sp.delete('prize');
      sp.delete('campaign');
      const cleanPath = /^\/(?:p|prize|campaign)\/[^/?#]+$/i.test(window.location.pathname)
        ? '/'
        : window.location.pathname;
      if (hadPrizeQuery || cleanPath !== window.location.pathname) {
        const nextSearch = sp.toString();
        const nextUrl = `${cleanPath}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // Ignore storage/history errors
    }
  };

  const resolvedSharedPreviewPrize = useMemo(() => {
    if (!pendingPrizeIdFromUrl) return null;
    const targetId = sanitizeSharedPrizeId(pendingPrizeIdFromUrl);
    if (!targetId) return null;
    const fromList = prizes.find(
      (p) => p.id === targetId || p.code.toLowerCase() === targetId.toLowerCase()
    );
    if (fromList) return fromList;
    if (
      directSharedPrize &&
      (directSharedPrize.id === targetId ||
        directSharedPrize.code.toLowerCase() === targetId.toLowerCase())
    ) {
      return directSharedPrize;
    }
    return null;
  }, [pendingPrizeIdFromUrl, prizes, directSharedPrize]);

  const clearPendingSharedDraw = () => {
    setPendingDrawIdFromUrl(null);
    setPendingSectionFromUrl(null);
    setDirectSharedDraw(null);
    try {
      window.sessionStorage.removeItem('qismatdraw_pending_draw');
      const sp = new URLSearchParams(window.location.search);
      let changed = false;
      if (sp.has('draw')) {
        sp.delete('draw');
        changed = true;
      }
      if (sp.has('winner')) {
        sp.delete('winner');
        changed = true;
      }
      if (sp.has('section')) {
        sp.delete('section');
        changed = true;
      }
      const cleanPath = /^\/(?:w|winner|draw)\/[^/?#]+\/?$/i.test(window.location.pathname)
        ? '/'
        : window.location.pathname;
      if (changed || cleanPath !== window.location.pathname) {
        const nextSearch = sp.toString();
        const nextUrl = `${cleanPath}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // Ignore storage/history errors
    }
  };

  const resolvedSharedPreviewDraw = useMemo(() => {
    if (!pendingDrawIdFromUrl) return null;
    const targetId = sanitizeSharedPrizeId(pendingDrawIdFromUrl);
    if (!targetId) return null;
    const fromList = draws.find((d) => d.id === targetId);
    if (fromList) return fromList;
    if (directSharedDraw && directSharedDraw.id === targetId) {
      return directSharedDraw;
    }
    return null;
  }, [pendingDrawIdFromUrl, draws, directSharedDraw]);

  const openMatchedPrizeCampaign = (matched: Prize, clearUrlAfter = true) => {
    if (clearUrlAfter) {
      clearPendingSharedPrize();
    }
    setAuthModalOpen(false);
    setShareModalPrize(null);
    const remainingTickets = Math.max(0, matched.totalTickets - matched.soldTickets);
    if (matched.status === 'cancelled') {
      setView('home');
      showToast(`Campaign "${matched.title}" is no longer active.`);
    } else if (matched.status === 'completed' || matched.drawStatus === 'completed') {
      const matchedDraw = draws.find((d) => d.prizeId === matched.id);
      if (matchedDraw) {
        setHighlightedWinnerDrawId(matchedDraw.id);
      }
      setView('winners');
      showToast(`Viewing completed winner for ${matched.title}`);
    } else if (matched.isDisabled) {
      setView('home');
      showToast(`Campaign "${matched.title}" is currently disabled.`);
    } else if (
      matched.status === 'sold_out' ||
      matched.status === 'draw_scheduled' ||
      matched.drawStatus === 'scheduled' ||
      matched.drawStatus === 'live' ||
      (matched.totalTickets > 0 && remainingTickets <= 0)
    ) {
      setLiveDrawPrizeId(matched.id);
      setView('live-draws');
    } else {
      setView('home');
      setCheckoutCartItems(null);
      setCheckoutInitialStep('select');
      setCheckoutInitialMethod(undefined);
      setSelectedInitialQty(1);
      setSelectedPrizeForBuy(matched);
    }
  };

  const handleSavePublicShareOrigin = async (rawOrigin: string) => {
    const normalized = setSavedPublicShareOrigin(rawOrigin);
    setPublicShareOrigin(normalized);
    if (isAdmin && auth.currentUser) {
      // Persist permanently to Firestore settings so deployed share URL survives container restarts & syncs to all devices
      try {
        await savePublicShareOriginSetting(paymentSettings, normalized);
      } catch (err) {
        console.warn('Unable to save publicShareOrigin to Firestore settings:', err);
      }
      try {
        const token = await auth.currentUser.getIdToken();
        const resp = await fetch('/api/share-config', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Auth': token,
          },
          body: JSON.stringify({ publicAppUrl: normalized }),
        });
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'Unable to save public share URL on server.');
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes('Failed to fetch')) {
          throw err;
        }
      }
    }
  };

  const handleOpenSharedPrizeInApp = (prize: Prize) => {
    openMatchedPrizeCampaign(prize, false);
  };

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const defaultTitle = 'QismatDraw — Verified PKR Online Lucky Draws';
    const defaultDesc =
      'Transparent online prize ticket selling and cryptographically auditable live lucky draw platform in Pakistani Rupees (PKR).';
    const currentOrigin =
      window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '';
    const livePrizeObj = liveDrawPrizeId
      ? prizes.find((p) => p.id === liveDrawPrizeId) || null
      : null;
    const activePrize = directSharedPrize || livePrizeObj;
    const activeDraw = !activePrize ? resolvedSharedPreviewDraw : null;
    const nextTitle = activePrize
      ? `${activePrize.title} — QismatDraw`
      : activeDraw
        ? `${activeDraw.winnerDisplayName} Won ${activeDraw.prizeTitle} — QismatDraw Winner`
        : defaultTitle;
    const remaining = activePrize
      ? Math.max(0, activePrize.totalTickets - activePrize.soldTickets)
      : 0;
    const nextDesc = activePrize
      ? remaining > 0
        ? `Win ${activePrize.title} (worth PKR ${Math.round(activePrize.prizeValuePkr).toLocaleString('en-PK')}) on QismatDraw! Entries from PKR ${Math.round(activePrize.ticketPricePkr).toLocaleString('en-PK')} (${remaining} tickets left).`
        : `Watch the Live Lucky Draw for ${activePrize.title} (worth PKR ${Math.round(activePrize.prizeValuePkr).toLocaleString('en-PK')}) on QismatDraw!`
      : activeDraw
        ? `Verified Lucky Draw Winner! ${activeDraw.winnerDisplayName} won ${activeDraw.prizeTitle} (worth PKR ${Math.round(activeDraw.prizeValuePkr).toLocaleString('en-PK')}) with Ticket ${activeDraw.winningTicketNumber} on QismatDraw.`
        : defaultDesc;
    const nextUrl = currentOrigin
      ? `${currentOrigin}${window.location.pathname}${window.location.search}`
      : '';
    const nextImage = activePrize
      ? currentOrigin
        ? `${currentOrigin}/api/public/prize/${encodeURIComponent(activePrize.id)}/og-image.jpg`
        : `/api/public/prize/${encodeURIComponent(activePrize.id)}/og-image.jpg`
      : activeDraw
        ? currentOrigin
          ? `${currentOrigin}/api/public/draw/${encodeURIComponent(activeDraw.id)}/og-image.jpg`
          : `/api/public/draw/${encodeURIComponent(activeDraw.id)}/og-image.jpg`
        : currentOrigin
          ? `${currentOrigin}/og-preview.jpg`
          : '/og-preview.jpg';

    document.title = nextTitle;
    const setMeta = (selector: string, attr: 'property' | 'name', key: string, value: string) => {
      let el = document.head.querySelector<HTMLMetaElement>(selector);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute('content', value);
    };
    setMeta('meta[name="description"]', 'name', 'description', nextDesc);
    setMeta('meta[property="og:title"]', 'property', 'og:title', nextTitle);
    setMeta('meta[property="og:description"]', 'property', 'og:description', nextDesc);
    setMeta('meta[property="og:image"]', 'property', 'og:image', nextImage);
    if (nextImage.startsWith('https://')) {
      setMeta('meta[property="og:image:secure_url"]', 'property', 'og:image:secure_url', nextImage);
    }
    let imageSrcEl = document.head.querySelector<HTMLLinkElement>('link[rel="image_src"]');
    if (!imageSrcEl) {
      imageSrcEl = document.createElement('link');
      imageSrcEl.setAttribute('rel', 'image_src');
      document.head.appendChild(imageSrcEl);
    }
    imageSrcEl.setAttribute('href', nextImage);
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', nextTitle);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', nextDesc);
    setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', nextImage);
    if (nextUrl) {
      setMeta('meta[property="og:url"]', 'property', 'og:url', nextUrl);
      let canonicalEl = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      if (!canonicalEl) {
        canonicalEl = document.createElement('link');
        canonicalEl.setAttribute('rel', 'canonical');
        document.head.appendChild(canonicalEl);
      }
      canonicalEl.setAttribute('href', nextUrl);
    }
  }, [directSharedPrize, liveDrawPrizeId, prizes, resolvedSharedPreviewDraw]);

  // Fast dual-path public lookup (/api/public/prize/:id + direct Firestore getDoc) so shared links load instantly
  // even in WhatsApp / Facebook in-app browsers where Firestore WebChannel negotiation is slow.
  useEffect(() => {
    if (!pendingPrizeIdFromUrl) {
      setDirectSharedPrize(null);
      setDirectSharedPrizeState('idle');
      return;
    }
    const targetId = sanitizeSharedPrizeId(pendingPrizeIdFromUrl);
    if (!targetId || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetId)) {
      setDirectSharedPrize(null);
      setDirectSharedPrizeState('not_found');
      return;
    }

    let cancelled = false;
    let resolvedFound = false;

    const bootstrapped =
      typeof window !== 'undefined'
        ? (window as unknown as { __QISMAT_SHARED_PRIZE__?: Prize }).__QISMAT_SHARED_PRIZE__
        : undefined;
    const hasMatchingBootstrap = Boolean(
      bootstrapped &&
        (bootstrapped.id === targetId ||
          (bootstrapped.code && bootstrapped.code.toLowerCase() === targetId.toLowerCase()))
    );
    if (hasMatchingBootstrap && bootstrapped) {
      resolvedFound = true;
      setDirectSharedPrize(bootstrapped);
      setDirectSharedPrizeState('found');
    } else {
      setDirectSharedPrizeState('loading');
    }

    const lookupTimeout = window.setTimeout(() => {
      if (!cancelled && !resolvedFound) {
        setDirectSharedPrizeState((prev) => (prev === 'loading' ? 'timeout' : prev));
      }
    }, 8000);

    const markFound = (prize: Prize) => {
      if (cancelled) return;
      resolvedFound = true;
      window.clearTimeout(lookupTimeout);
      setDirectSharedPrize(prize);
      setDirectSharedPrizeState('found');
    };

    const fetchViaApi = async (): Promise<'found' | 'not_found' | 'error'> => {
      try {
        const resp = await fetch(`/api/public/prize/${encodeURIComponent(targetId)}`, {
          cache: 'no-store',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (cancelled) return 'error';
        if (resp.ok) {
          const payload = (await resp.json()) as { prize?: Prize };
          if (payload?.prize && payload.prize.id) {
            markFound(payload.prize);
            return 'found';
          }
        }
        return resp.status === 404 ? 'not_found' : 'error';
      } catch {
        return 'error';
      }
    };

    const fetchViaFirestore = async (): Promise<'found' | 'not_found' | 'error'> => {
      try {
        const snap = await getDoc(doc(db, 'prizes', targetId));
        if (cancelled) return 'error';
        if (snap.exists()) {
          markFound(snap.data() as Prize);
          return 'found';
        }
        const upperCode = targetId.toUpperCase();
        if (/^[A-Z0-9]{2,12}$/.test(upperCode)) {
          const codeSnap = await getDocs(
            query(collection(db, 'prizes'), where('code', '==', upperCode))
          );
          if (cancelled) return 'error';
          if (!codeSnap.empty) {
            markFound(codeSnap.docs[0].data() as Prize);
            return 'found';
          }
        }
        return 'not_found';
      } catch {
        return 'error';
      }
    };

    void Promise.all([fetchViaApi(), fetchViaFirestore()]).then(([apiStatus, fsStatus]) => {
      if (cancelled || resolvedFound) return;
      window.clearTimeout(lookupTimeout);
      if (apiStatus === 'not_found' && fsStatus === 'not_found') {
        setDirectSharedPrize(null);
        setDirectSharedPrizeState('not_found');
      } else {
        setDirectSharedPrizeState('timeout');
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(lookupTimeout);
    };
  }, [pendingPrizeIdFromUrl, sharedPrizeRetryNonce]);

  // Open shared ?prize= campaign detail modal once user is registered & prizes finish loading
  useEffect(() => {
    const profileReady = Boolean(userProfile && (userProfile.phone?.trim() || isAdmin));
    if (!authReady || !profileReady || !pendingPrizeIdFromUrl) return;
    const targetId = sanitizeSharedPrizeId(pendingPrizeIdFromUrl);
    if (!targetId) {
      clearPendingSharedPrize();
      return;
    }

    if (resolvedSharedPreviewPrize) {
      openMatchedPrizeCampaign(resolvedSharedPreviewPrize, true);
      return;
    }

    // Do not conclude "not found" while waiting on initial catalog sync, direct doc lookup, or a retryable network timeout
    if (
      directSharedPrizeState === 'idle' ||
      directSharedPrizeState === 'loading' ||
      (directSharedPrizeState === 'timeout' && (!prizesLoaded || !prizesSyncedFromServer)) ||
      !prizesLoaded ||
      !prizesSyncedFromServer
    ) {
      return;
    }

    clearPendingSharedPrize();
    showToast('Shared prize campaign could not be found.');
  }, [
    authReady,
    userProfile?.uid,
    userProfile?.phone,
    isAdmin,
    prizesLoaded,
    prizesSyncedFromServer,
    pendingPrizeIdFromUrl,
    resolvedSharedPreviewPrize,
    directSharedPrizeState,
    draws,
  ]);

  // Fetch public shared winner draw preview (?section=winners&draw=<id>) for fast guest & deep-link rendering
  useEffect(() => {
    if (!pendingDrawIdFromUrl) {
      setDirectSharedDraw(null);
      return;
    }
    const targetId = sanitizeSharedPrizeId(pendingDrawIdFromUrl);
    if (!targetId) return;
    let cancelled = false;
    const bootstrapped = (window as unknown as { __QISMAT_SHARED_DRAW__?: DrawResult })
      .__QISMAT_SHARED_DRAW__;
    if (bootstrapped && bootstrapped.id === targetId) {
      setDirectSharedDraw(bootstrapped);
      return;
    }
    void fetch(`/api/public/draw/${encodeURIComponent(targetId)}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((payload: { draw?: DrawResult } | null) => {
        if (!cancelled && payload?.draw?.id) {
          setDirectSharedDraw(payload.draw);
        }
      })
      .catch(() => {
        // Fallback to live Firestore draws snapshot once loaded
      });
    return () => {
      cancelled = true;
    };
  }, [pendingDrawIdFromUrl]);

  // Navigate directly to App Download (/download) or Winners Archive & highlight shared winner draw
  useEffect(() => {
    if (pendingSectionFromUrl === 'download') {
      setView('download');
      setPendingSectionFromUrl(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!pendingDrawIdFromUrl && pendingSectionFromUrl !== 'winners') return;
    if (pendingDrawIdFromUrl) {
      setHighlightedWinnerDrawId(sanitizeSharedPrizeId(pendingDrawIdFromUrl));
    }
    setView('winners');
    clearPendingSharedDraw();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [pendingDrawIdFromUrl, pendingSectionFromUrl]);

  // 4. Admin-Scoped Listeners
  useEffect(() => {
    if (!authReady || !userProfile || !isAdmin || !auth.currentUser) return;

    const unsubPayments = onSnapshot(
      collection(db, 'payments'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Payment);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setAllPayments(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'payments', true)
    );

    const unsubTickets = onSnapshot(
      collection(db, 'tickets'),
      (snap) => {
        setAllTickets(snap.docs.map((d) => d.data() as Ticket));
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'tickets', true)
    );

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        setAllCustomers(snap.docs.map((d) => d.data() as UserProfile));
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'users', true)
    );

    const unsubLogs = onSnapshot(
      collection(db, 'auditLogs'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AuditLogEntry);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setAuditLogs(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'auditLogs', true)
    );

    const unsubAllWalletTopups = onSnapshot(
      collection(db, 'walletTopups'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as WalletTopup);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setAllWalletTopups(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'walletTopups', true)
    );

    const unsubAllWalletTxs = onSnapshot(
      collection(db, 'walletTransactions'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as WalletTransaction);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setAllWalletTransactions(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'walletTransactions', true)
    );

    const unsubAllNotifications = onSnapshot(
      collection(db, 'notifications'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AppNotification);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setAllNotifications(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'notifications', true)
    );

    const unsubAppUpdateStatuses = onSnapshot(
      collection(db, 'appUpdateStatuses'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as AppUpdateStatusRecord);
        list.sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
        setAppUpdateStatuses(list);
      },
      (err) => reportSnapshotError(err, OperationType.LIST, 'appUpdateStatuses', true)
    );

    return () => {
      unsubPayments();
      unsubTickets();
      unsubUsers();
      unsubLogs();
      unsubAllWalletTopups();
      unsubAllWalletTxs();
      unsubAllNotifications();
      unsubAppUpdateStatuses();
    };
  }, [authReady, userProfile?.uid, isAdmin]);

  const handleGoogleSignIn = async (): Promise<{ needsCallingNumber: boolean }> => {
    let cred;
    if (isRunningInsideNativeWrapper()) {
      const credential = await authenticateGoogleViaNativeBrowser('signin');
      cred = await signInWithCredential(auth, credential);
    } else {
      const device = detectDeviceInfo();
      if (device.isInAppBrowser) {
        throw new Error(
          device.platform === 'ios'
            ? 'Google Sign-In is blocked inside in-app browsers. Tap the Safari/Share button and choose "Open in Safari" to sign in with Google.'
            : 'Google Sign-In is blocked inside in-app browsers (WhatsApp/Facebook/Instagram). Tap the ⋮ menu and select "Open in Chrome" to continue with Google.'
        );
      }
      cred = await signInWithPopup(auth, googleProvider);
    }
    const profile = await ensureUserProfile(
      cred.user.uid,
      cred.user.email || '',
      cred.user.displayName || 'Participant',
      cred.user.photoURL || ''
    );
    setUserProfile(profile);
    await syncUserLoginAliases(cred.user, profile.phone, profile.email);
    return { needsCallingNumber: !profile.phone?.trim() };
  };

  const handleSaveCallingNumber = async (callingNumber: string) => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Please sign in first to save your calling number.');
    }
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const current = userProfile;
    await updateUserProfile(fbUser.uid, {
      displayName: current?.displayName || fbUser.displayName || 'Participant',
      phone: cleanPhone,
      city: current?.city || '',
      address: current?.address || '',
    });
    setUserProfile((prev) => (prev ? { ...prev, phone: cleanPhone } : prev));
    await syncUserLoginAliases(fbUser, cleanPhone, current?.email || fbUser.email || '');
    showToast('Calling number saved for winning prize notifications.');
  };

  const handleEmailSignIn = async (
    email: string,
    password: string
  ): Promise<{ needsCallingNumber: boolean }> => {
    const cleanEmail = email.trim();
    let cred;
    try {
      cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    } catch (primaryErr) {
      const code = (primaryErr as { code?: string })?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        const resolved = await resolveLoginEmailWithPassword({
          identifierType: 'email',
          identifier: cleanEmail,
          password,
        });
        if (resolved.ok && resolved.authEmail && resolved.authEmail.toLowerCase() !== cleanEmail.toLowerCase()) {
          cred = await signInWithEmailAndPassword(auth, resolved.authEmail, password);
        } else if (resolved.code === 'auth/too-many-requests' || resolved.code === 'auth/user-disabled') {
          throw Object.assign(new Error(resolved.error || 'Sign-in unavailable.'), {
            code: resolved.code,
          });
        } else {
          throw primaryErr;
        }
      } else {
        throw primaryErr;
      }
    }
    const profile = await ensureUserProfile(
      cred.user.uid,
      cred.user.email || cleanEmail,
      cred.user.displayName || 'Participant',
      cred.user.photoURL || ''
    );
    setUserProfile(profile);
    await syncUserLoginAliases(cred.user, profile.phone, profile.email || cleanEmail);
    return { needsCallingNumber: !profile.phone?.trim() };
  };

  const handlePhoneSignIn = async (callingNumber: string, password: string) => {
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const syntheticAuthEmail = phoneToAuthEmail(cleanPhone);

    let resolvedAuthEmail = '';
    const aliasCheck = await resolveLoginEmailWithPassword({
      identifierType: 'phone',
      identifier: cleanPhone,
      password,
    });
    if (aliasCheck.ok && aliasCheck.authEmail) {
      resolvedAuthEmail = aliasCheck.authEmail;
    } else if (
      aliasCheck.code === 'auth/too-many-requests' ||
      aliasCheck.code === 'auth/user-disabled' ||
      aliasCheck.code === 'auth/operation-not-allowed'
    ) {
      throw Object.assign(new Error(aliasCheck.error || 'Sign-in unavailable.'), {
        code: aliasCheck.code,
      });
    }

    const targetAuthEmail = resolvedAuthEmail || syntheticAuthEmail;
    const cred = await signInWithEmailAndPassword(auth, targetAuthEmail, password);
    const profile = await ensureUserProfile(
      cred.user.uid,
      cred.user.email || targetAuthEmail,
      cred.user.displayName || 'Participant',
      cred.user.photoURL || '',
      cleanPhone
    );
    setUserProfile(profile);
    await syncUserLoginAliases(cred.user, profile.phone || cleanPhone, profile.email);
  };

  const resolveSafeEmailActionContinueUrl = (): string | undefined => {
    const candidates = [
      publicShareOrigin,
      typeof window !== 'undefined' ? window.location.origin : '',
    ];
    for (const raw of candidates) {
      const trimmed = String(raw || '').trim().replace(/\/+$/, '');
      if (!trimmed || !trimmed.startsWith('https://')) continue;
      try {
        const parsed = new URL(trimmed);
        const host = parsed.hostname.toLowerCase();
        // Skip private AI Studio preview / local hosts so mobile users are never redirected into a login wall
        if (
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host.startsWith('ais-dev-') ||
          host.startsWith('ais-pre-')
        ) {
          continue;
        }
        return parsed.origin;
      } catch {
        continue;
      }
    }
    return undefined;
  };

  const handleEmailRegister = async (
    fullName: string,
    callingNumber: string,
    email: string,
    password: string,
    verificationMeta?: {
      channel: 'email' | 'sms' | 'whatsapp' | 'firebase_email_link' | 'direct';
      verificationToken?: string;
    }
  ) => {
    const cleanName = fullName.trim().slice(0, 100) || 'Participant';
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const cleanEmail = email.trim().slice(0, 160);
    pendingRegDataRef.current = {
      displayName: cleanName,
      phone: cleanPhone,
      contactEmail: cleanEmail,
    };
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(cred.user, { displayName: cleanName });
      const profile = await ensureUserProfile(
        cred.user.uid,
        cred.user.email || cleanEmail,
        cleanName,
        '',
        cleanPhone
      );
      if (profile.displayName !== cleanName || profile.phone !== cleanPhone) {
        await updateUserProfile(cred.user.uid, {
          displayName: cleanName.length >= 2 ? cleanName : profile.displayName,
          phone: cleanPhone,
          city: profile.city || '',
          address: profile.address || '',
        });
      }
      setUserProfile({ ...profile, displayName: cleanName, phone: cleanPhone });
      await syncUserLoginAliases(cred.user, cleanPhone, cleanEmail);

      if (verificationMeta?.channel === 'firebase_email_link') {
        const safeUrl = resolveSafeEmailActionContinueUrl();
        try {
          if (safeUrl) {
            await sendEmailVerification(cred.user, { url: safeUrl, handleCodeInApp: false });
          } else {
            await sendEmailVerification(cred.user);
          }
        } catch {
          await sendEmailVerification(cred.user).catch(() => {});
        }
        showToast(
          `Account created! Verification email sent to ${cleanEmail} (check Inbox & Spam/Junk).`
        );
      } else if (verificationMeta?.channel === 'email') {
        showToast('Email verified via 6-digit OTP! Welcome to QismatDraw.');
      } else if (verificationMeta?.channel === 'sms' || verificationMeta?.channel === 'whatsapp') {
        showToast('Mobile number verified via 6-digit OTP! Welcome to QismatDraw.');
      } else {
        void sendEmailVerification(cred.user).catch(() => {});
        showToast('Account created! Calling number saved and verification email sent.');
      }
    } finally {
      pendingRegDataRef.current = null;
    }
  };

  const handlePhoneRegister = async (
    fullName: string,
    callingNumber: string,
    password: string,
    optionalEmail?: string,
    verificationMeta?: {
      channel: 'email' | 'sms' | 'whatsapp' | 'firebase_email_link' | 'direct';
      verificationToken?: string;
    }
  ) => {
    const cleanName = fullName.trim().slice(0, 100) || 'Participant';
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const cleanContactEmail = (optionalEmail || '').trim().slice(0, 160);
    const hasRealContactEmail = Boolean(
      cleanContactEmail &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanContactEmail) &&
        !isSyntheticPhoneAuthEmail(cleanContactEmail)
    );
    const authEmail = hasRealContactEmail ? cleanContactEmail : phoneToAuthEmail(cleanPhone);
    const storedEmail = hasRealContactEmail ? cleanContactEmail : authEmail;
    pendingRegDataRef.current = {
      displayName: cleanName,
      phone: cleanPhone,
      contactEmail: storedEmail,
    };
    try {
      const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
      await updateProfile(cred.user, { displayName: cleanName });
      const profile = await ensureUserProfile(
        cred.user.uid,
        storedEmail,
        cleanName,
        '',
        cleanPhone
      );
      if (profile.displayName !== cleanName || profile.phone !== cleanPhone) {
        await updateUserProfile(cred.user.uid, {
          displayName: cleanName.length >= 2 ? cleanName : profile.displayName,
          phone: cleanPhone,
          city: profile.city || '',
          address: profile.address || '',
        });
      }
      setUserProfile({ ...profile, displayName: cleanName, phone: cleanPhone, email: storedEmail });
      await syncUserLoginAliases(cred.user, cleanPhone, storedEmail);
      if (hasRealContactEmail && verificationMeta?.channel === 'firebase_email_link') {
        const safeUrl = resolveSafeEmailActionContinueUrl();
        try {
          if (safeUrl) {
            await sendEmailVerification(cred.user, { url: safeUrl, handleCodeInApp: false });
          } else {
            await sendEmailVerification(cred.user);
          }
        } catch {
          await sendEmailVerification(cred.user).catch(() => {});
        }
        showToast(
          `Account created! Verification email sent to ${cleanContactEmail} and calling number saved.`
        );
      } else if (verificationMeta?.channel === 'email') {
        showToast('Email verified via 6-digit OTP! Account created with your calling number.');
      } else if (verificationMeta?.channel === 'sms' || verificationMeta?.channel === 'whatsapp') {
        showToast('Mobile number verified via 6-digit OTP! Account created.');
      } else {
        showToast('Account created! You can now sign in with your calling number and password.');
      }
    } finally {
      pendingRegDataRef.current = null;
    }
  };

  const handleSendRegisterPhoneOtp = async (
    callingNumber: string,
    verifier: ApplicationVerifier
  ): Promise<ConfirmationResult> => {
    const cleanPhone = callingNumber.trim().slice(0, 24);
    return signInWithPhoneNumber(auth, cleanPhone, verifier);
  };

  const handleCompletePhoneOtpRegister = async (params: {
    confirmation: ConfirmationResult;
    otpCode: string;
    fullName: string;
    callingNumber: string;
    authMethod: 'email' | 'phone';
    email: string;
    optionalEmail?: string;
    password: string;
  }) => {
    const cleanName = params.fullName.trim().slice(0, 100) || 'Participant';
    const cleanPhone = params.callingNumber.trim().slice(0, 24);
    const cleanEmail = params.email.trim().slice(0, 160);
    const cleanOptionalEmail = (params.optionalEmail || '').trim().slice(0, 160);
    const hasRealOptionalEmail = Boolean(
      cleanOptionalEmail &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanOptionalEmail) &&
        !isSyntheticPhoneAuthEmail(cleanOptionalEmail)
    );
    const targetAuthEmail =
      params.authMethod === 'email' && cleanEmail.includes('@')
        ? cleanEmail
        : hasRealOptionalEmail
          ? cleanOptionalEmail
          : phoneToAuthEmail(cleanPhone);
    const storedEmail =
      params.authMethod === 'email' && cleanEmail.includes('@')
        ? cleanEmail
        : hasRealOptionalEmail
          ? cleanOptionalEmail
          : targetAuthEmail;

    pendingRegDataRef.current = {
      displayName: cleanName,
      phone: cleanPhone,
      contactEmail: storedEmail,
    };

    try {
      const cred = await params.confirmation.confirm(params.otpCode.trim());
      const hasPasswordProvider = cred.user.providerData.some((p) => p.providerId === 'password');
      if (hasPasswordProvider) {
        await updatePassword(cred.user, params.password);
      } else {
        try {
          await linkWithCredential(
            cred.user,
            EmailAuthProvider.credential(targetAuthEmail, params.password)
          );
        } catch (linkErr) {
          const code = (linkErr as { code?: string })?.code || '';
          if (code === 'auth/email-already-in-use') {
            throw new Error(
              params.authMethod === 'email'
                ? 'This email address is already registered to another account. Please sign in instead.'
                : hasRealOptionalEmail
                  ? 'This calling number or recovery email is already registered. Please sign in instead, or leave Recovery Email blank for a mobile-only account.'
                  : 'An account with this calling number already exists. Please sign in instead.'
            );
          }
          if (code !== 'auth/provider-already-linked') {
            throw linkErr;
          }
        }
      }

      await updateProfile(cred.user, { displayName: cleanName });
      const profile = await ensureUserProfile(
        cred.user.uid,
        storedEmail,
        cleanName,
        cred.user.photoURL || '',
        cleanPhone
      );
      if (profile.displayName !== cleanName || profile.phone !== cleanPhone) {
        await updateUserProfile(cred.user.uid, {
          displayName: cleanName.length >= 2 ? cleanName : profile.displayName,
          phone: cleanPhone,
          city: profile.city || '',
          address: profile.address || '',
        });
      }
      setUserProfile({ ...profile, displayName: cleanName, phone: cleanPhone, email: storedEmail });
      await syncUserLoginAliases(cred.user, cleanPhone, storedEmail);
      showToast('Mobile number verified via 6-digit OTP! Welcome to QismatDraw.');
    } finally {
      pendingRegDataRef.current = null;
    }
  };

  const handlePasswordReset = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (isSyntheticPhoneAuthEmail(cleanEmail)) {
      throw Object.assign(
        new Error(
          'Calling Number accounts cannot receive email reset links. Switch to "By Calling Number" to reset via 6-digit SMS OTP or current password.'
        ),
        { code: 'auth/phone-only-account' }
      );
    }

    // Verify Firebase Email/Password sign-in is enabled before sending a reset email.
    // Otherwise Firebase sends a link that always fails on click with "expired or already used"
    // because accounts:resetPassword returns PASSWORD_LOGIN_DISABLED.
    const providerStatus = await fetchEmailPasswordProviderStatus(true);
    if (!providerStatus.emailPasswordEnabled) {
      const disabledErr = new Error(
        'Password reset emails are temporarily unavailable. Please sign in with Google or contact support for assistance.'
      ) as Error & { code?: string };
      disabledErr.code = 'auth/password-login-disabled';
      throw disabledErr;
    }

    const safeContinueUrl = resolveSafeEmailActionContinueUrl();
    const serverReset = await dispatchPasswordResetEmailWithAlias({
      email: cleanEmail,
      continueUrl: safeContinueUrl,
    });
    if (serverReset.handledByServer) {
      if (serverReset.ok) {
        return;
      }
      throw Object.assign(
        new Error(serverReset.error || 'Could not send password reset email.'),
        { code: serverReset.code || 'auth/internal-error' }
      );
    }

    if (safeContinueUrl) {
      try {
        await sendPasswordResetEmail(auth, cleanEmail, {
          url: safeContinueUrl,
          handleCodeInApp: false,
        });
        return;
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (
          code !== 'auth/unauthorized-continue-uri' &&
          code !== 'auth/invalid-continue-uri' &&
          code !== 'auth/unauthorized-domain' &&
          code !== 'auth/missing-continue-uri'
        ) {
          throw err;
        }
      }
    }
    await sendPasswordResetEmail(auth, cleanEmail);
  };

  const handleConfirmEmailResetCode = async (
    rawCodeOrUrl: string,
    newPassword: string
  ): Promise<string> => {
    const oobCode = extractPasswordResetCode(rawCodeOrUrl);
    if (!oobCode) {
      throw new Error('Please paste the password reset code or full link from your email.');
    }
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    try {
      const resetEmail = await verifyPasswordResetCode(auth, oobCode);
      await confirmPasswordReset(auth, oobCode, newPassword);
      setPendingResetOobCode('');
      showToast(`Password reset for ${resetEmail}! Sign in with your new password.`);
      return `Password reset successfully for ${resetEmail}! You can now sign in with your new password.`;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : '';
      if (code === 'auth/operation-not-allowed' || msg.includes('PASSWORD_LOGIN_DISABLED')) {
        const disabledErr = new Error(
          'Password reset is temporarily unavailable. Please sign in with Google or contact support for assistance.'
        ) as Error & { code?: string };
        disabledErr.code = 'auth/password-login-disabled';
        throw disabledErr;
      }
      throw err;
    }
  };

  const handleSendPhoneResetOtpSignedOut = async (
    callingNumber: string,
    verifier: ApplicationVerifier
  ): Promise<ConfirmationResult> => {
    const cleanPhone = callingNumber.trim().slice(0, 24);
    return signInWithPhoneNumber(auth, cleanPhone, verifier);
  };

  const handleConfirmPhoneResetOtpSignedOut = async (
    confirmation: ConfirmationResult,
    otpCode: string,
    newPassword: string,
    callingNumber: string
  ): Promise<string> => {
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const cred = await confirmation.confirm(otpCode.trim());
    const hasPasswordProvider = cred.user.providerData.some(
      (p) => p.providerId === 'password'
    );
    let passwordUpdated = false;
    if (hasPasswordProvider) {
      await updatePassword(cred.user, newPassword);
      passwordUpdated = true;
    } else {
      const targetEmail = cred.user.email || phoneToAuthEmail(cleanPhone);
      try {
        await linkWithCredential(
          cred.user,
          EmailAuthProvider.credential(targetEmail, newPassword)
        );
        passwordUpdated = true;
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code !== 'auth/email-already-in-use' && code !== 'auth/provider-already-linked') {
          throw err;
        }
      }
    }

    const profile = await ensureUserProfile(
      cred.user.uid,
      cred.user.email || phoneToAuthEmail(cleanPhone),
      cred.user.displayName || 'Participant',
      cred.user.photoURL || '',
      cleanPhone
    );
    setUserProfile(profile);

    if (passwordUpdated) {
      showToast('OTP verified and password updated! You are signed in.');
      return 'Calling number verified by 6-digit OTP and password updated!';
    }
    showToast('Calling number verified by 6-digit OTP! You are signed in.');
    return 'Calling number verified by OTP and signed in. (Note: if you previously created a separate password-only account for this number, sign in with that password once to link OTP to it in Profile → Security.)';
  };

  const handleSendOwnPhoneOtp = async (
    callingNumber: string,
    verifier: ApplicationVerifier
  ): Promise<ConfirmationResult> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Please sign in first.');
    }
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const hasPhoneProvider = fbUser.providerData.some((p) => p.providerId === 'phone');
    if (hasPhoneProvider) {
      return reauthenticateWithPhoneNumber(fbUser, cleanPhone, verifier);
    }
    return linkWithPhoneNumber(fbUser, cleanPhone, verifier);
  };

  const handleConfirmOwnPhoneOtp = async (
    confirmation: ConfirmationResult,
    otpCode: string,
    newPassword: string,
    callingNumber: string
  ): Promise<string> => {
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const cred = await confirmation.confirm(otpCode.trim());
    const hasPasswordProvider = cred.user.providerData.some(
      (p) => p.providerId === 'password'
    );
    if (hasPasswordProvider) {
      await updatePassword(cred.user, newPassword);
    } else if (cred.user.email) {
      await linkWithCredential(
        cred.user,
        EmailAuthProvider.credential(cred.user.email, newPassword)
      );
    } else {
      await linkWithCredential(
        cred.user,
        EmailAuthProvider.credential(phoneToAuthEmail(cleanPhone), newPassword)
      );
    }

    if (!userProfile?.phone?.trim() && cleanPhone) {
      const rawDisplayName = (userProfile?.displayName || cred.user.displayName || '').trim();
      await updateUserProfile(cred.user.uid, {
        displayName: rawDisplayName.length >= 2 ? rawDisplayName : 'Participant',
        phone: cleanPhone,
        city: userProfile?.city || '',
        address: userProfile?.address || '',
      });
      setUserProfile((prev) => (prev ? { ...prev, phone: cleanPhone } : prev));
    }

    showToast('6-digit OTP verified and password updated!');
    return 'Calling number verified via 6-digit OTP and password updated successfully.';
  };

  const handlePhonePasswordResetSignedOut = async (
    callingNumber: string,
    currentPassword: string,
    newPassword: string
  ) => {
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    const cleanPhone = callingNumber.trim().slice(0, 24);
    const aliasCheck = await resolveLoginEmailWithPassword({
      identifierType: 'phone',
      identifier: cleanPhone,
      password: currentPassword,
    });
    const authEmail =
      aliasCheck.ok && aliasCheck.authEmail ? aliasCheck.authEmail : phoneToAuthEmail(cleanPhone);
    const cred = await signInWithEmailAndPassword(auth, authEmail, currentPassword);
    await updatePassword(cred.user, newPassword);
    const profile = await ensureUserProfile(
      cred.user.uid,
      cred.user.email || authEmail,
      cred.user.displayName || 'Participant',
      cred.user.photoURL || '',
      cleanPhone
    );
    setUserProfile(profile);
    void syncUserLoginAliases(cred.user, profile.phone || cleanPhone, profile.email);
    showToast('Password updated using your mobile number!');
  };

  const handleChangeOwnPassword = async (req: {
    method: 'email' | 'phone';
    action: 'send_email' | 'update_password';
    emailInput?: string;
    callingNumberInput?: string;
    currentPassword?: string;
    newPassword?: string;
  }): Promise<string> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Please sign in first to reset your password.');
    }

    if (req.action === 'send_email') {
      const authEmail = (fbUser.email || '').trim();
      if (!authEmail || isSyntheticPhoneAuthEmail(authEmail)) {
        throw new Error(
          'This account signs in with Calling Number (not Email), so Firebase cannot send a password reset link to a recovery email. Switch to "By Calling Number" to reset via 6-digit SMS OTP or Current Password.'
        );
      }
      const enteredEmail = (req.emailInput || '').trim();
      if (enteredEmail && enteredEmail.toLowerCase() !== authEmail.toLowerCase()) {
        throw new Error(`Entered email does not match your sign-in email (${authEmail}).`);
      }
      await handlePasswordReset(authEmail);
      showToast(`Password reset email sent to ${authEmail}. Check Inbox & Spam/Junk.`);
      return `Password reset email sent to ${authEmail}. Check your Inbox, Spam/Junk, and Promotions folders.`;
    }

    const newPwd = req.newPassword || '';
    if (newPwd.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }

    if (req.method === 'phone') {
      const cleanPhone = (req.callingNumberInput || '').trim();
      if (!cleanPhone) {
        throw new Error('Please enter your calling number.');
      }
      if (userProfile?.phone?.trim()) {
        const expectedDigits = normalizeCallingNumberDigits(userProfile.phone);
        const enteredDigits = normalizeCallingNumberDigits(cleanPhone);
        if (expectedDigits && enteredDigits !== expectedDigits) {
          throw new Error(
            'Entered calling number does not match the registered calling number on your account.'
          );
        }
      }
    } else if (req.emailInput?.trim()) {
      const enteredEmail = req.emailInput.trim().toLowerCase();
      const accountEmail = (
        userProfile?.email && !isSyntheticPhoneAuthEmail(userProfile.email)
          ? userProfile.email
          : fbUser.email || ''
      )
        .trim()
        .toLowerCase();
      if (accountEmail && enteredEmail !== accountEmail) {
        throw new Error('Entered email does not match your signed-in account email.');
      }
    }

    const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
    const hasGoogleProvider = fbUser.providerData.some((p) => p.providerId === 'google.com');

    try {
      if (hasPasswordProvider && fbUser.email) {
        const currPwd = req.currentPassword || '';
        if (!currPwd) {
          throw new Error('Please enter your current password to verify your identity.');
        }
        const credential = EmailAuthProvider.credential(fbUser.email, currPwd);
        await reauthenticateWithCredential(fbUser, credential);
        await updatePassword(fbUser, newPwd);
      } else if (hasGoogleProvider && fbUser.email) {
        if (isRunningInsideNativeWrapper()) {
          const nativeGoogleCred = await authenticateGoogleViaNativeBrowser('reauth');
          await reauthenticateWithCredential(fbUser, nativeGoogleCred);
        } else {
          await reauthenticateWithPopup(fbUser, googleProvider);
        }
        const credential = EmailAuthProvider.credential(fbUser.email, newPwd);
        await linkWithCredential(fbUser, credential);
      } else {
        throw new Error(
          'Please verify via 6-Digit SMS OTP above to set a password for your phone account.'
        );
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        throw new Error('Current password is incorrect. Please check and try again.');
      }
      if (code === 'auth/weak-password') {
        throw new Error('New password is too weak. Use at least 6 characters.');
      }
      if (code === 'auth/popup-closed-by-user') {
        throw new Error('Google verification window was closed before completing.');
      }
      if (code === 'auth/operation-not-allowed' || code === 'auth/password-login-disabled') {
        throw new Error(
          'Password updates are temporarily unavailable. Please sign in with Google or contact support.'
        );
      }
      if (code === 'auth/requires-recent-login') {
        throw new Error('Please sign out, sign back in, and retry updating your password.');
      }
      throw err instanceof Error ? err : new Error('Failed to update password.');
    }

    if (req.method === 'phone' && !userProfile?.phone?.trim() && req.callingNumberInput?.trim()) {
      const cleanPhone = req.callingNumberInput.trim().slice(0, 24);
      const rawDisplayName = (userProfile?.displayName || fbUser.displayName || '').trim();
      await updateUserProfile(fbUser.uid, {
        displayName: rawDisplayName.length >= 2 ? rawDisplayName : 'Participant',
        phone: cleanPhone,
        city: userProfile?.city || '',
        address: userProfile?.address || '',
      });
      setUserProfile((prev) => (prev ? { ...prev, phone: cleanPhone } : prev));
    }

    showToast('Password updated successfully.');
    return `Password updated successfully via ${req.method === 'phone' ? 'Calling Number' : 'Email'}.`;
  };

  const handleAdminResetClientPassword = async (
    targetUser: UserProfile,
    method: 'email' | 'phone',
    targetEmailOverride?: string
  ): Promise<string> => {
    if (!isAdmin || !userProfile) {
      throw new Error('Administrator privileges are required.');
    }

    const cleanOverride = (targetEmailOverride || '').trim();
    const realProfileEmail =
      targetUser.email && !isSyntheticPhoneAuthEmail(targetUser.email)
        ? targetUser.email.trim()
        : '';
    const resolvedEmail = cleanOverride || realProfileEmail;

    if (resolvedEmail && resolvedEmail.includes('@') && !isSyntheticPhoneAuthEmail(resolvedEmail)) {
      try {
        await handlePasswordReset(resolvedEmail);
        await recordAdminPasswordResetAction({
          targetUser,
          method,
          deliveryTarget: resolvedEmail,
          adminUid: userProfile.uid,
          adminEmail: userProfile.email,
          mode: 'email_link_sent',
        });
        return `Password reset email sent to ${resolvedEmail}${
          method === 'phone' && targetUser.phone ? ` (matched via ${targetUser.phone})` : ''
        }.`;
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code !== 'auth/user-not-found' && code !== 'auth/phone-only-account') {
          throw err;
        }
      }
    }

    await recordAdminPasswordResetAction({
      targetUser,
      method: 'phone',
      deliveryTarget: targetUser.phone || targetUser.displayName,
      adminUid: userProfile.uid,
      adminEmail: userProfile.email,
      mode: 'security_alert',
    });
    return `Password reset alert sent to ${targetUser.displayName}'s dashboard notifications (${
      targetUser.phone || 'Calling Number account'
    }). They can reset their password from Profile → Security & Password Reset or Sign In → Forgot Password → By Mobile No.`;
  };

  const handleSignOut = async () => {
    isSigningOutRef.current = true;
    setSnapshotError(null);
    setIsAdmin(false);
    setUserProfile(null);
    if (view === 'dashboard' || view === 'admin') {
      setView('home');
    }
    try {
      // Allow React effects to detach auth-scoped Firestore listeners before revoking the token
      await new Promise((resolve) => window.setTimeout(resolve, 60));
      await signOut(auth);
    } finally {
      window.setTimeout(() => {
        isSigningOutRef.current = false;
      }, 250);
    }
  };

  const authProviderType: 'google' | 'password' | 'phone' = auth.currentUser?.providerData.some(
    (p) => p.providerId === 'google.com'
  )
    ? 'google'
    : auth.currentUser?.providerData.some((p) => p.providerId === 'password')
      ? 'password'
      : auth.currentUser?.providerData.some((p) => p.providerId === 'phone')
        ? 'phone'
        : 'password';

  const handleRemoveOwnAccount = async (password?: string) => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Please sign in first to remove your account.');
    }
    if (isBootstrappedAdminEmail(fbUser.email) || isAdmin) {
      throw new Error('Protected administrator accounts cannot be self-removed.');
    }

    const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
    const hasGoogleProvider = fbUser.providerData.some((p) => p.providerId === 'google.com');

    try {
      if (hasPasswordProvider && fbUser.email) {
        const cleanPass = (password || '').trim();
        if (!cleanPass) {
          throw new Error('Please enter your account password to confirm permanent removal.');
        }
        const credential = EmailAuthProvider.credential(fbUser.email, cleanPass);
        await reauthenticateWithCredential(fbUser, credential);
      } else if (hasGoogleProvider) {
        await reauthenticateWithPopup(fbUser, googleProvider);
      } else {
        const lastSignInMs = fbUser.metadata.lastSignInTime
          ? new Date(fbUser.metadata.lastSignInTime).getTime()
          : 0;
        if (!lastSignInMs || Date.now() - lastSignInMs > 4.5 * 60 * 1000) {
          throw new Error(
            'Please sign out and sign back in to confirm permanent account removal.'
          );
        }
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        throw new Error('Incorrect password. Please enter your current account password.');
      }
      if (code === 'auth/popup-closed-by-user') {
        throw new Error('Google verification window was closed before confirming.');
      }
      if (code === 'auth/too-many-requests') {
        throw new Error('Too many failed attempts. Please wait a few minutes and try again.');
      }
      throw err instanceof Error ? err : new Error('Re-authentication failed. Please try again.');
    }

    isDeletingAccountRef.current = true;
    try {
      await deleteOwnUserAccountData(fbUser.uid);
      await deleteUser(fbUser);
      setUserProfile(null);
      setIsAdmin(false);
      setMyTickets([]);
      setMyPayments([]);
      setMyNotifications([]);
      setMyPrizeLimits([]);
      setMyWalletTopups([]);
      setMyWalletTransactions([]);
      setCart([]);
      setView('home');
      showToast('Your account has been permanently removed.');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        throw new Error('Please sign out, sign back in, and retry removing your account.');
      }
      throw err instanceof Error ? err : new Error('Failed to remove account.');
    } finally {
      isDeletingAccountRef.current = false;
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    prizes.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [prizes]);

  const reconciledStalePrizeIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isAdmin || !userProfile || prizes.length === 0) return;
    const stalePrizes = prizes.filter(
      (p) =>
        p.pendingTickets > 0 &&
        !reconciledStalePrizeIdsRef.current.has(p.id)
    );
    if (stalePrizes.length === 0) return;

    stalePrizes.forEach((p) => {
      reconciledStalePrizeIdsRef.current.add(p.id);
      void reconcilePrizePendingTickets(p, userProfile.uid, userProfile.email).catch(() => {
        reconciledStalePrizeIdsRef.current.delete(p.id);
      });
    });
  }, [isAdmin, userProfile, prizes]);

  const isPrizeSoldOut = (p: Prize): boolean =>
    p.status === 'sold_out' ||
    p.status === 'draw_scheduled' ||
    p.status === 'completed' ||
    p.drawStatus === 'scheduled' ||
    p.drawStatus === 'live' ||
    p.drawStatus === 'completed' ||
    (p.totalTickets > 0 && p.soldTickets >= p.totalTickets);

  const filteredPrizes = useMemo(() => {
    const visible = prizes.filter((p) => p.status !== 'cancelled' && !p.isDisabled);
    if (categoryFilter === 'All') return visible;
    return visible.filter((p) => p.category === categoryFilter);
  }, [prizes, categoryFilter]);

  const drawByPrizeId = useMemo(() => {
    const map = new Map<string, DrawResult>();
    for (const d of draws) {
      if (!map.has(d.prizeId)) {
        map.set(d.prizeId, d);
      }
    }
    return map;
  }, [draws]);

  const activeAvailablePrizes = useMemo(
    () => filteredPrizes.filter((p) => !isPrizeSoldOut(p)),
    [filteredPrizes]
  );

  const soldOutPendingDrawPrizes = useMemo(
    () =>
      filteredPrizes
        .filter((p) => {
          if (!isPrizeSoldOut(p)) return false;
          const isWinnerAnnounced =
            p.status === 'completed' ||
            p.drawStatus === 'completed' ||
            drawByPrizeId.has(p.id);
          return !isWinnerAnnounced;
        })
        .sort((a, b) => {
          const rank = (p: Prize) =>
            p.status === 'sold_out' || p.drawStatus === 'scheduled' ? 0 : 1;
          return rank(a) - rank(b);
        }),
    [filteredPrizes, drawByPrizeId]
  );

  const winnerAnnouncedPrizes = useMemo(
    () =>
      prizes
        .filter((p) => {
          if (p.status === 'cancelled') return false;
          if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
          if (!isPrizeSoldOut(p)) return false;
          return (
            p.status === 'completed' ||
            p.drawStatus === 'completed' ||
            drawByPrizeId.has(p.id)
          );
        })
        .sort((a, b) => {
          const da = drawByPrizeId.get(a.id)?.executedAt || '';
          const db = drawByPrizeId.get(b.id)?.executedAt || '';
          return db.localeCompare(da);
        }),
    [prizes, categoryFilter, drawByPrizeId]
  );

  const startingFromPricePkr = useMemo(() => {
    const active = prizes.filter(
      (p) =>
        p.status === 'active' &&
        !p.isDisabled &&
        p.totalTickets - p.soldTickets > 0
    );
    if (active.length > 0) {
      return Math.min(...active.map((p) => p.ticketPricePkr));
    }
    const enabledPrizes = prizes.filter((p) => p.status !== 'cancelled' && !p.isDisabled);
    return enabledPrizes.length > 0 ? Math.min(...enabledPrizes.map((p) => p.ticketPricePkr)) : null;
  }, [prizes]);

  const showAllCountryCurrencies = paymentSettings.showAllCountryCurrencies !== false;
  const adminDefaultCurrencyCode = resolveAdminDefaultCurrencyCode(paymentSettings);
  const activeCurrencyCode = resolveActiveCurrencyCode(paymentSettings, customerCurrencyCode);
  const formatMoney = (amountPkr: number) =>
    formatMoneyFromPkr(amountPkr, activeCurrencyCode, paymentSettings);

  const handlePostWinnerAnnouncementClip = async (
    draw: DrawResult,
    prize?: Prize | null,
    eligibleTickets?: Ticket[]
  ) => {
    if (!isAdmin || !userProfile) return;
    if (clipPostingInFlightRef.current.has(draw.id)) return;
    const alreadyPosted = winnerMedia.some(
      (m) => m.drawId === draw.id && isOfficialAnnouncementClip(m.caption, m.mediaType)
    );
    if (alreadyPosted) {
      setClipStatusByDrawId((prev) => ({ ...prev, [draw.id]: 'posted' }));
      return;
    }

    clipPostingInFlightRef.current.add(draw.id);
    setClipStatusByDrawId((prev) => ({ ...prev, [draw.id]: 'recording' }));
    setClipErrorByDrawId((prev) => {
      const next = { ...prev };
      delete next[draw.id];
      return next;
    });

    try {
      const matchedPrize = prize || prizes.find((p) => p.id === draw.prizeId) || null;
      const clipFile = await generateWinnerAnnouncementClipFile({
        draw,
        prize: matchedPrize,
        eligibleTickets,
        formatMoney,
      });
      const uploaded = await uploadWinnerMediaFile(clipFile);
      await createWinnerMediaEntry({
        draw,
        mediaType: uploaded.mediaType,
        mediaUrl: uploaded.mediaUrl,
        mimeType: uploaded.mimeType,
        caption: buildOfficialClipCaption(draw),
        user: userProfile,
        isAdmin: true,
      });
      setClipStatusByDrawId((prev) => ({ ...prev, [draw.id]: 'posted' }));
      showToast('Official Winner Announcement Clip posted to the Winners window!');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to record winner announcement clip.';
      setClipStatusByDrawId((prev) => ({ ...prev, [draw.id]: 'error' }));
      setClipErrorByDrawId((prev) => ({ ...prev, [draw.id]: msg }));
    } finally {
      clipPostingInFlightRef.current.delete(draw.id);
    }
  };

  const handleSelectCustomerCurrency = (code: string) => {
    const clean = isValidCurrencyCode(code) ? code.toUpperCase() : 'PKR';
    setCustomerCurrencyCode(clean);
    try {
      window.localStorage.setItem('qismatdraw_currency', clean);
    } catch {
      // Ignore storage errors
    }
  };

  const handleResetCustomerCurrency = () => {
    setCustomerCurrencyCode('');
    try {
      window.localStorage.removeItem('qismatdraw_currency');
    } catch {
      // Ignore storage errors
    }
  };

  const unreadNotifCount = myNotifications.filter((n) => !n.read).length;
  const cartCount = cart.reduce((acc, item) => acc + item.quantity, 0);

  const getUserCountForPrize = (prizeId: string) => {
    const found = myPrizeLimits.find((l) => l.prizeId === prizeId);
    return found ? found.ticketCount : 0;
  };

  const userTicketCountByPrize = useMemo(() => {
    const map: Record<string, number> = {};
    myPrizeLimits.forEach((l) => {
      map[l.prizeId] = l.ticketCount;
    });
    return map;
  }, [myPrizeLimits]);

  const userTicketsForEligibility = useMemo(() => {
    if (myTickets.length > 0) return myTickets;
    if (!userProfile?.uid) return [];
    return publicConfirmedTickets.filter((t) => t.userId === userProfile.uid);
  }, [myTickets, publicConfirmedTickets, userProfile?.uid]);

  const userConfirmedPrizeIds = useMemo(() => {
    const counts = getUserConfirmedTicketCountByPrize(userTicketsForEligibility, userProfile?.uid);
    return new Set(counts.keys());
  }, [userTicketsForEligibility, userProfile?.uid]);

  const hasActiveScheduledPrize = useMemo(
    () =>
      prizes.some(
        (p) =>
          !p.isDisabled &&
          p.status !== 'completed' &&
          p.status !== 'cancelled' &&
          p.drawStatus !== 'completed' &&
          (Boolean(p.drawScheduledAt) || p.drawStatus === 'live')
      ),
    [prizes]
  );

  useEffect(() => {
    setSyncedAppNowMs(getSyncedNowMs());
    if (!hasActiveScheduledPrize) return;
    const timer = window.setInterval(() => {
      setSyncedAppNowMs(getSyncedNowMs());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveScheduledPrize, prizes, liveBroadcast?.active, liveBroadcast?.updatedAtMs]);

  const eligibleScheduledDraws = useMemo(
    () =>
      getEligibleScheduledDraws({
        prizes,
        userTickets: userTicketsForEligibility,
        draws,
        recentlyCompletedPrizeIds,
        nowMs: syncedAppNowMs,
        userId: userProfile?.uid,
        includeAllSoldForAdmin: isAdmin,
      }),
    [
      prizes,
      userTicketsForEligibility,
      draws,
      recentlyCompletedPrizeIds,
      syncedAppNowMs,
      userProfile?.uid,
      isAdmin,
    ]
  );

  const dueLiveNowDraws = useMemo(
    () => eligibleScheduledDraws.filter((entry) => entry.isLiveNow),
    [eligibleScheduledDraws]
  );

  // Automatically open Live Draw screen + display Live Now alert when countdown reaches zero
  // or when Admin starts a live broadcast for an eligible user.
  useEffect(() => {
    if (!authReady || !prizesLoaded) return;

    const decision = evaluateCountdownZeroAutoOpen({
      eligibleDraws: eligibleScheduledDraws,
      liveBroadcast,
      openedOrDismissedKeys: autoOpenedDrawKeysRef.current,
      isAdmin,
      isHostingLiveDraw,
      hasPendingAutoLaunch: Boolean(autoLaunchDrawRequest),
    });

    if (!decision.shouldOpen || !decision.prizeId) return;

    markDrawKeyHandled(decision.key);

    const matchedPrize =
      prizes.find((p) => p.id === decision.prizeId) ||
      eligibleScheduledDraws.find((d) => d.prize.id === decision.prizeId)?.prize;
    const resolvedTitle =
      matchedPrize?.title || liveBroadcast?.prizeTitle || 'Official Lucky Draw';
    const isRevealed = Boolean(liveBroadcast?.active && liveBroadcast.phase === 'revealed');

    if (isRevealed && view === 'winners') {
      return;
    }

    const subtitle =
      decision.reason === 'broadcast_live'
        ? isRevealed
          ? `Winner Revealed: ${liveBroadcast?.winnerDraw?.winningTicketNumber || 'See Result'}`
          : liveBroadcast?.phase === 'spinning'
            ? 'Live Now · Draw Drum Spinning!'
            : liveBroadcast?.phase === 'slowing'
              ? 'Live Now · Winner Locking In...'
              : 'Live Now · Draw Stage Open'
        : 'Live Now · Countdown Complete!';

    if (!liveNowNotifiedKeysRef.current.has(decision.key)) {
      liveNowNotifiedKeysRef.current.add(decision.key);
      setLiveNowAlert({
        key: decision.key,
        prizeId: decision.prizeId,
        title: resolvedTitle,
        subtitle,
      });

      if (isPushOptedIn() && getPushPermissionState() === 'granted') {
        void dispatchLocalAppNotification({
          title: `LIVE NOW: ${resolvedTitle}`,
          body: `${subtitle} Open QismatDraw to watch the live draw.`,
          tag: `qd-live-${decision.prizeId}`,
          url: '/?section=live-draws',
        });
      }
    }

    setLiveDrawPrizeId(decision.prizeId);
    setDismissedLiveStageKey('');
    setAutoWatchLive(true);
    setView('live-draws');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [
    authReady,
    prizesLoaded,
    eligibleScheduledDraws,
    liveBroadcast,
    isAdmin,
    isHostingLiveDraw,
    autoLaunchDrawRequest,
    prizes,
    view,
  ]);

  // Clear Live Now alert automatically once the target prize completes
  useEffect(() => {
    if (!liveNowAlert) return;
    const targetPrize = prizes.find((p) => p.id === liveNowAlert.prizeId);
    const hasCompletedDraw = draws.some((d) => d.prizeId === liveNowAlert.prizeId);
    const isCompleted =
      hasCompletedDraw ||
      recentlyCompletedPrizeIds.includes(liveNowAlert.prizeId) ||
      targetPrize?.status === 'completed' ||
      targetPrize?.drawStatus === 'completed';
    if (isCompleted && !(liveBroadcast?.active && liveBroadcast.prizeId === liveNowAlert.prizeId)) {
      setLiveNowAlert(null);
    }
  }, [liveNowAlert, prizes, draws, recentlyCompletedPrizeIds, liveBroadcast]);

  // Sync cart items with live Firestore prize inventory and status
  useEffect(() => {
    if (!prizesLoaded) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next: CartItem[] = [];
      for (const item of prev) {
        const live = prizes.find((p) => p.id === item.prize.id);
        if (!live || live.status === 'cancelled' || live.status === 'completed') {
          changed = true;
          continue;
        }
        if (live !== item.prize) {
          changed = true;
        }
        next.push({ prize: live, quantity: item.quantity });
      }
      return changed ? next : prev;
    });
  }, [prizesLoaded, prizes]);

  const liveSelectedPrize = useMemo(
    () =>
      selectedPrizeForBuy
        ? prizes.find((p) => p.id === selectedPrizeForBuy.id) ?? selectedPrizeForBuy
        : null,
    [selectedPrizeForBuy, prizes]
  );

  const liveCheckoutCartItems = useMemo(
    () =>
      checkoutCartItems
        ? checkoutCartItems
            .map((item) => {
              const live = prizes.find((p) => p.id === item.prize.id);
              if (!live || live.status === 'cancelled' || live.status === 'completed' || live.isDisabled) {
                return null;
              }
              return { ...item, prize: live };
            })
            .filter((item): item is CartItem => item !== null)
        : null,
    [checkoutCartItems, prizes]
  );

  const handleAddToCart = (prize: Prize, quantity = 1) => {
    if (prize.status !== 'active' || prize.isDisabled) {
      showToast(
        prize.status === 'completed'
          ? `Winner announced — ticket sales are automatically disabled for ${prize.code}.`
          : prize.isDisabled
            ? `Campaign ${prize.code} is currently disabled.`
            : `Ticket sales are closed for ${prize.code}.`
      );
      return;
    }
    const remaining = Math.max(0, prize.totalTickets - prize.soldTickets);
    const usedByUser = userTicketCountByPrize[prize.id] ?? 0;
    const remainingQuota = Math.max(0, prize.maxTicketsPerUser - usedByUser);
    const maxAllowed = Math.min(remaining, remainingQuota, 50);
    if (maxAllowed <= 0) {
      showToast(
        remaining <= 0
          ? `${prize.code} is currently sold out.`
          : `You have reached the ${prize.maxTicketsPerUser}-ticket limit for ${prize.code}.`
      );
      return;
    }
    const existingItem = cart.find((i) => i.prize.id === prize.id);
    const existingQty = existingItem ? existingItem.quantity : 0;
    const roomLeft = Math.max(0, maxAllowed - existingQty);
    if (roomLeft <= 0) {
      showToast(`Cart already holds your maximum allowed ${prize.code} tickets (${maxAllowed}).`);
      return;
    }
    const addQty = Math.max(1, Math.min(roomLeft, Math.floor(quantity)));
    setCart((prev) => {
      const existing = prev.find((i) => i.prize.id === prize.id);
      if (existing) {
        const nextQty = Math.min(maxAllowed, existing.quantity + addQty);
        return prev.map((i) => (i.prize.id === prize.id ? { prize, quantity: nextQty } : i));
      }
      return [...prev, { prize, quantity: addQty }];
    });
    showToast(`Added ${addQty} × ${prize.code} ticket${addQty === 1 ? '' : 's'} to Cart`);
  };

  const handleUpdateCartQty = (prizeId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.prize.id !== prizeId) return item;
          const remaining = Math.max(
            0,
            item.prize.totalTickets - item.prize.soldTickets
          );
          const usedByUser = userTicketCountByPrize[item.prize.id] ?? 0;
          const remainingQuota = Math.max(0, item.prize.maxTicketsPerUser - usedByUser);
          const maxQ = Math.min(remaining, remainingQuota, 50);
          const next = item.quantity + delta;
          return next <= 0 ? null : { ...item, quantity: Math.max(1, Math.min(maxQ, next)) };
        })
        .filter((x): x is CartItem => x !== null)
    );
  };

  const handleSharePrize = (prize: Prize) => {
    setShareModalPrize(prize);
  };

  const canPurchaseTicketsNow = Boolean(
    userProfile && (userProfile.phone?.trim() || isAdmin)
  );

  // Resume ticket checkout automatically once a new or returning user finishes registering/signing in
  useEffect(() => {
    if (!pendingPurchaseAfterAuth || !canPurchaseTicketsNow) return;
    const intent = pendingPurchaseAfterAuth;
    setPendingPurchaseAfterAuth(null);
    setAuthModalPromoContext(null);
    setAuthModalOpen(false);
    if (intent.kind === 'prize') {
      const livePrize = prizes.find((p) => p.id === intent.prize.id) ?? intent.prize;
      if (livePrize.status === 'active' && !livePrize.isDisabled) {
        setCheckoutCartItems(null);
        setCheckoutInitialStep('select');
        setCheckoutInitialMethod(undefined);
        setSelectedInitialQty(intent.quantity);
        setSelectedPrizeForBuy(livePrize);
      }
    } else if (intent.kind === 'cart' && cart.length > 0) {
      setSelectedPrizeForBuy(null);
      setCheckoutInitialStep('payment');
      setCheckoutInitialMethod(intent.method);
      setCheckoutCartItems(cart);
    }
  }, [pendingPurchaseAfterAuth, canPurchaseTicketsNow, prizes, cart]);

  const handleRequestBuyTicket = (p: Prize, qty: number) => {
    if (p.status !== 'active') {
      if (p.status === 'completed') {
        const completedDraw = drawByPrizeId.get(p.id);
        if (completedDraw) setHighlightedWinnerDrawId(completedDraw.id);
        showToast(`Winner announced — viewing official winner for ${p.code}.`);
        handleNavigate('winners');
        return;
      }
      setLiveDrawPrizeId(p.id);
      setView('live-draws');
      return;
    }

    if (!userProfile) {
      setPendingPurchaseAfterAuth({ kind: 'prize', prize: p, quantity: qty });
      setAuthModalPromoContext({
        prize: p,
        quantity: qty,
        isCartCheckout: false,
        formatMoney,
      });
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }

    if (!userProfile.phone?.trim() && !isAdmin) {
      setPendingPurchaseAfterAuth({ kind: 'prize', prize: p, quantity: qty });
      setAuthModalPromoContext({
        prize: p,
        quantity: qty,
        isCartCheckout: false,
        formatMoney,
      });
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('calling-number');
      setAuthModalOpen(true);
      return;
    }

    setCheckoutCartItems(null);
    setCheckoutInitialStep('select');
    setCheckoutInitialMethod(undefined);
    setSelectedInitialQty(qty);
    setSelectedPrizeForBuy(p);
  };

  const handleRequestCartCheckout = (method?: PaymentMethod) => {
    if (cart.length === 0) return;
    if (!userProfile) {
      setPendingPurchaseAfterAuth({ kind: 'cart', method });
      setAuthModalPromoContext({
        prize: null,
        quantity: cartCount,
        isCartCheckout: true,
        formatMoney,
      });
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    if (!userProfile.phone?.trim() && !isAdmin) {
      setPendingPurchaseAfterAuth({ kind: 'cart', method });
      setAuthModalPromoContext({
        prize: null,
        quantity: cartCount,
        isCartCheckout: true,
        formatMoney,
      });
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('calling-number');
      setAuthModalOpen(true);
      return;
    }
    setSelectedPrizeForBuy(null);
    setCheckoutInitialStep('payment');
    setCheckoutInitialMethod(method);
    setCheckoutCartItems(cart);
  };

  const handleNavigate = (next: AppView, dashboardTab?: DashTab) => {
    if ((next === 'dashboard' || next === 'admin') && !userProfile) {
      setAuthModalPromoContext(null);
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    if (next === 'dashboard') {
      setDashboardTabRequest(dashboardTab ?? 'tickets');
    }
    try {
      const currentPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (next === 'download' && currentPath !== '/download') {
        window.history.replaceState({}, '', '/download');
      } else if (
        next !== 'download' &&
        (currentPath === '/download' || currentPath === '/download-app' || currentPath === '/app')
      ) {
        window.history.replaceState({}, '', '/');
      }
    } catch {
      // Ignore history restrictions in sandboxed frames
    }
    setView(next);
    refreshLiveAppearanceRef.current?.(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenWallet = () => {
    if (!userProfile) {
      setAuthModalPromoContext(null);
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    handleNavigate('dashboard', 'wallet');
  };

  const handleOpenProfile = () => {
    if (!userProfile) {
      setAuthModalPromoContext(null);
      setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }
    handleNavigate('dashboard', 'profile');
  };

  const navAppUpdateState = useMemo(
    () =>
      computeUniversalUpdateState({
        installedVersion: nativeAppVersion || undefined,
        currentBuildId: APP_BUILD_ID,
        appRelease,
        legacyPaymentSettings: {
          androidLatestVersion: paymentSettings.androidLatestVersion,
          androidUpdateUrl: paymentSettings.androidUpdateUrl,
          androidUpdateNotes: paymentSettings.androidUpdateNotes,
          forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
          publicShareOrigin: paymentSettings.publicShareOrigin || publicShareOrigin,
        },
        appVersionInfo,
        mobileAppConfig: navMobileAppConfig,
        iosStoreLookup,
        swUpdateAvailable,
        serverConfigChecked: navServerConfigChecked,
      }),
    [
      nativeAppVersion,
      appRelease,
      paymentSettings.androidLatestVersion,
      paymentSettings.androidUpdateUrl,
      paymentSettings.androidUpdateNotes,
      paymentSettings.forceAndroidUpdate,
      paymentSettings.publicShareOrigin,
      publicShareOrigin,
      appVersionInfo,
      navMobileAppConfig,
      iosStoreLookup,
      swUpdateAvailable,
      navServerConfigChecked,
    ]
  );

  // Post-update version verification, repeat-notification suppression, and Firebase telemetry sync
  useEffect(() => {
    if (!navServerConfigChecked) return;
    const verifyKey = `${navAppUpdateState.platform}|${navAppUpdateState.installedVersion}|${APP_BUILD_ID}`;
    const verification = evaluateAndVerifyPostUpdate({
      runningVersion: navAppUpdateState.installedVersion,
      platform: navAppUpdateState.platform,
      currentBuildId: APP_BUILD_ID,
    });

    if (verification.justVerified && lastPostUpdateVerifyKeyRef.current !== verifyKey) {
      lastPostUpdateVerifyKeyRef.current = verifyKey;
      const msg = verification.previousVersion
        ? `Update Successful! Qismat Draw upgraded from v${verification.previousVersion} to v${verification.verifiedVersion}.`
        : `Update Successful! Qismat Draw v${verification.verifiedVersion} is active and verified.`;
      setUpdateSuccessBanner({
        version: verification.verifiedVersion,
        previousVersion: verification.previousVersion,
        message: msg,
      });
      showToast(msg);
      if (userProfile?.uid) {
        void markAppUpdateNotificationsRead(myNotifications, verification.verifiedVersion);
      }
    } else if (
      userProfile?.uid &&
      !navAppUpdateState.hasUpdate &&
      myNotifications.some((n) => n.type === 'app_update' && !n.read)
    ) {
      void markAppUpdateNotificationsRead(myNotifications, navAppUpdateState.installedVersion);
    }

    if (userProfile?.uid) {
      const lifecycleStatus = verification.justVerified
        ? 'updated'
        : navAppUpdateState.hasUpdate
          ? 'update_available'
          : 'up_to_date';
      const syncKey = `${userProfile.uid}|${navAppUpdateState.platform}|${lifecycleStatus}|${navAppUpdateState.installedVersion}|${navAppUpdateState.latestVersion}|${navAppUpdateState.publishedReleaseId}`;
      if (lastSyncedStatusKeyRef.current !== syncKey) {
        lastSyncedStatusKeyRef.current = syncKey;
        void upsertUserAppUpdateStatus({
          userId: userProfile.uid,
          userEmail: userProfile.email,
          platform: navAppUpdateState.platform,
          installedVersion: navAppUpdateState.installedVersion,
          targetVersion: navAppUpdateState.latestVersion,
          buildId: APP_BUILD_ID,
          publishedReleaseId: navAppUpdateState.publishedReleaseId,
          status: lifecycleStatus,
        });
      }
    }
  }, [
    navServerConfigChecked,
    navAppUpdateState.platform,
    navAppUpdateState.installedVersion,
    navAppUpdateState.latestVersion,
    navAppUpdateState.hasUpdate,
    navAppUpdateState.publishedReleaseId,
    userProfile?.uid,
    userProfile?.email,
    myNotifications,
  ]);

  const handleQuickResumeFromMaintenance = async () => {
    if (!userProfile || !isAdmin || maintenanceQuickBusy) return;
    setMaintenanceQuickBusy(true);
    try {
      await saveMaintenanceSettings(userProfile.uid, userProfile.email, {
        enabled: false,
        title: maintenanceSettings.title,
        message: maintenanceSettings.message,
        estimatedReturn: maintenanceSettings.estimatedReturn,
      });
      showToast('Application started. Qismat Draw is now live for all customers.');
    } catch (err) {
      showToast(
        formatUserFriendlyFirebaseError(err, 'Unable to start application. Please try again.')
      );
    } finally {
      setMaintenanceQuickBusy(false);
    }
  };

  if (maintenanceSettings.enabled && !isAdmin) {
    return (
      <>
        <MaintenanceScreen
          settings={maintenanceSettings}
          user={userProfile}
          onRefresh={() => window.location.reload()}
          onOpenAdminLogin={() => {
            setAuthModalPromoContext(null);
            setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
            setAuthModalMode('login');
            setAuthModalOpen(true);
          }}
          onSignOut={userProfile ? handleSignOut : undefined}
        />
        <OfflineIndicator />
        {authModalOpen && (
          <Suspense fallback={null}>
            <AuthModal
              isOpen={authModalOpen}
              initialMode={authModalMode}
              initialAuthMethod={authModalPrefill.authMethod}
              initialEmail={authModalPrefill.email}
              initialCountryIso={authModalPrefill.countryIso}
              initialCallingNumber={authModalPrefill.callingNumber}
              initialResetOobCode={pendingResetOobCode}
              promoContext={null}
              onClose={() => {
                setAuthModalOpen(false);
                setPendingResetOobCode('');
              }}
              onGoogleSignIn={handleGoogleSignIn}
              onEmailSignIn={handleEmailSignIn}
              onPhoneSignIn={handlePhoneSignIn}
              onEmailRegister={handleEmailRegister}
              onPhoneRegister={handlePhoneRegister}
              onSendRegisterPhoneOtp={handleSendRegisterPhoneOtp}
              onCompletePhoneOtpRegister={handleCompletePhoneOtpRegister}
              onSaveCallingNumber={handleSaveCallingNumber}
              onPasswordReset={handlePasswordReset}
              onConfirmEmailResetCode={handleConfirmEmailResetCode}
              onPhonePasswordReset={handlePhonePasswordResetSignedOut}
              onSendPhoneResetOtp={handleSendPhoneResetOtpSignedOut}
              onConfirmPhoneResetOtp={handleConfirmPhoneResetOtpSignedOut}
            />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="qd-themed-app min-h-screen flex flex-col bg-[#F4F4F7] pb-20 md:pb-0">
      <NativeSplashOverlay />
      <TopNav
        currentView={view}
        onNavigate={handleNavigate}
        user={userProfile}
        isAdmin={isAdmin}
        unreadNotifications={unreadNotifCount}
        cartCount={cartCount}
        walletBalanceLabel={
          userProfile ? formatMoney(Number(userProfile.walletBalancePkr ?? 0)) : undefined
        }
        onOpenWallet={handleOpenWallet}
        onOpenProfile={handleOpenProfile}
        onOpenAbout={() => setAboutModalOpen(true)}
        hasAppUpdate={navAppUpdateState.hasUpdate}
        latestAppVersion={navAppUpdateState.latestVersion}
        onOpenAuth={(mode) => {
          setAuthModalPromoContext(null);
          setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
          setAuthModalMode(mode);
          setAuthModalOpen(true);
        }}
        onSignOut={handleSignOut}
      />

      {maintenanceSettings.enabled && isAdmin && (
        <div className="bg-amber-950 text-amber-50 border-b border-amber-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
              <Wrench className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Maintenance Mode Active — Application is currently stopped for customers.
              </span>
            </div>
            <div className="flex items-center gap-2">
              {view !== 'admin' && (
                <button
                  type="button"
                  onClick={() => handleNavigate('admin')}
                  className="px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-800 text-amber-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Admin Controls
                </button>
              )}
              <button
                type="button"
                disabled={maintenanceQuickBusy}
                onClick={handleQuickResumeFromMaintenance}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Power className="w-3.5 h-3.5" />
                {maintenanceQuickBusy ? 'Starting...' : 'Start Application (Go Live)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div
          className={`fixed right-4 z-50 bg-zinc-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-lg ${
            liveNowAlert ? 'top-40 sm:top-36' : 'top-20'
          }`}
        >
          {toastMsg}
        </div>
      )}

      {liveNowAlert && (
        <div
          role="status"
          aria-live="assertive"
          className="fixed top-20 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-zinc-950 border border-rose-500/40 text-white rounded-2xl px-4 py-3 shadow-2xl flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                LIVE NOW
              </span>
              <span className="text-xs font-extrabold text-white truncate">
                {liveNowAlert.title}
              </span>
            </div>
            <p className="text-[11px] text-amber-300 font-medium mt-1 truncate">
              {liveNowAlert.subtitle}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setLiveDrawPrizeId(liveNowAlert.prizeId);
                setDismissedLiveStageKey('');
                setAutoWatchLive(true);
                setView('live-draws');
                setLiveNowAlert(null);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="qd-btn-compact px-3 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 font-extrabold cursor-pointer whitespace-nowrap"
            >
              Watch Live
            </button>
            <button
              type="button"
              onClick={() => setLiveNowAlert(null)}
              aria-label="Dismiss live now notification"
              className="p-1 text-zinc-400 hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {updateSuccessBanner && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 sm:p-4 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-start gap-2.5 text-emerald-950 min-w-0">
                <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="qd-heading-sm text-emerald-950">
                    Update Successful · v{updateSuccessBanner.version}
                  </div>
                  <div className="qd-paragraph text-emerald-900 mt-0.5 break-words">
                    {updateSuccessBanner.message}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUpdateSuccessBanner(null)}
                aria-label="Dismiss update confirmation"
                className="p-1.5 text-emerald-800 hover:bg-emerald-100 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {snapshotError && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5">
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-red-900 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="qd-heading-sm text-red-900">Live Sync Notice</div>
                  <div className="qd-paragraph text-red-900 mt-0.5 break-words">
                    A realtime database listener reported an error. You can dismiss or reload to reconnect.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="qd-btn-compact inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-700 text-white hover:bg-red-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  <span>Reconnect</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotError(null)}
                  className="p-1.5 text-red-700 hover:bg-red-100 rounded-lg cursor-pointer"
                  aria-label="Dismiss sync notice"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Global LIVE ONLINE / Ticket-Holder Countdown Draw Broadcast Banner */}
        {(() => {
          const completedPrizeIdSet = new Set<string>([
            ...draws.map((d) => d.prizeId),
            ...recentlyCompletedPrizeIds,
          ]);
          const firestoreLivePrize = prizes.find(
            (p) =>
              p.drawStatus === 'live' &&
              p.status !== 'completed' &&
              !completedPrizeIdSet.has(p.id)
          );
          const isRevealedBroadcast = Boolean(
            liveBroadcast?.active && liveBroadcast.phase === 'revealed'
          );
          // Hide revealed banner when already viewing the Winners Window
          if (isRevealedBroadcast && view === 'winners') return null;

          // An active server broadcast is always valid throughout standby -> countdown -> spinning -> slowing -> revealed
          // even after Firestore records the draw result mid-countdown.
          const activeBroadcastIsValid = Boolean(liveBroadcast?.active);
          const dueCountdownEntry = dueLiveNowDraws[0] || null;
          const upcomingScheduledEntry = eligibleScheduledDraws.find((d) => !d.isLiveNow) || null;

          const isLiveNow = Boolean(
            activeBroadcastIsValid || firestoreLivePrize || dueCountdownEntry
          );
          if (!isLiveNow && !upcomingScheduledEntry) return null;

          if (!isLiveNow && upcomingScheduledEntry) {
            const scheduledPrize = upcomingScheduledEntry.prize;
            return (
              <div className="bg-gradient-to-r from-zinc-950 via-rose-950 to-zinc-950 border-b border-rose-500/30 text-white">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className="qd-label inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-600 text-white font-extrabold uppercase tracking-wider shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      {upcomingScheduledEntry.userTicketCount > 0
                        ? 'YOUR DRAW COUNTDOWN'
                        : 'SCHEDULED DRAW'}
                    </span>
                    <span className="qd-paragraph font-bold text-white truncate">
                      {scheduledPrize.title}
                    </span>
                    <span className="qd-label font-mono-tabular text-amber-300 font-semibold">
                      · <CountdownTimer targetIso={scheduledPrize.drawScheduledAt} compact />
                    </span>
                    <span className="qd-label hidden sm:inline text-zinc-300">
                      · {formatPktDateTime(scheduledPrize.drawScheduledAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveDrawPrizeId(scheduledPrize.id);
                      setView('live-draws');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="qd-btn-compact inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
                  >
                    <Radio className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                    <span>View Draw</span>
                  </button>
                </div>
              </div>
            );
          }

          const livePrizeId =
            liveBroadcast?.prizeId ||
            firestoreLivePrize?.id ||
            dueCountdownEntry?.prize.id ||
            '';
          const liveTitle =
            liveBroadcast?.prizeTitle ||
            firestoreLivePrize?.title ||
            dueCountdownEntry?.prize.title ||
            'Official Lucky Draw';
          const livePhaseLabel = liveBroadcast?.active
            ? liveBroadcast.phase === 'countdown'
              ? `Countdown ${liveBroadcast.countdownValue}...`
              : liveBroadcast.phase === 'spinning'
                ? 'Drum Spinning Live!'
                : liveBroadcast.phase === 'slowing'
                  ? 'Winner Locking In...'
                  : liveBroadcast.phase === 'revealed'
                    ? `Winner: ${liveBroadcast.winnerDraw?.winningTicketNumber || 'Revealed!'}`
                    : 'Live Stage Open · Starting Soon'
            : dueCountdownEntry && !firestoreLivePrize
              ? 'Countdown Complete · Live Now'
              : 'Live Draw On Air';

          return (
            <div className="bg-gradient-to-r from-zinc-950 via-rose-950 to-zinc-950 border-b border-rose-500/30 text-white">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <span
                    className={`qd-label inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-white font-extrabold uppercase tracking-wider shrink-0 ${
                      isRevealedBroadcast ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    {isRevealedBroadcast ? 'WINNER ANNOUNCED' : 'LIVE NOW'}
                  </span>
                  <span className="qd-paragraph font-bold text-white truncate">
                    {liveTitle}
                  </span>
                  <span className="qd-label font-mono-tabular text-amber-300 font-semibold">
                    · {livePhaseLabel}
                  </span>
                  <span className="qd-label inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 font-mono-tabular text-zinc-200 shrink-0">
                    <Users className="w-3 h-3 text-emerald-400 shrink-0" />
                    {Math.max(1, liveViewerCount)} Online
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isRevealedBroadcast) {
                      const announcedId = liveBroadcast?.winnerDraw?.id || null;
                      setLiveDrawPrizeId(undefined);
                      setAutoWatchLive(false);
                      if (announcedId) setHighlightedWinnerDrawId(announcedId);
                      setView('winners');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (livePrizeId) setLiveDrawPrizeId(livePrizeId);
                    setDismissedLiveStageKey('');
                    setAutoWatchLive(true);
                    setView('live-draws');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="qd-btn-compact inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
                >
                  {isRevealedBroadcast ? (
                    <>
                      <Trophy className="w-3.5 h-3.5 text-emerald-900" />
                      <span>View Winner</span>
                    </>
                  ) : (
                    <>
                      <Radio className="w-3.5 h-3.5 text-rose-700 animate-pulse" />
                      <span>Watch Live Draw</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })()}

        {view === 'home' && (
          <>
            {/* Main Page Direct App Download Strip (Android & iOS) */}
            <HomeAppDownloadBanner publicShareOrigin={publicShareOrigin} />

            {/* Section 1: Campaign Feed (1-col Mobile -> 3-col Desktop) */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="qd-heading font-display">
                    {t('home.activeCampaigns')}
                  </h2>
                  <p className="qd-paragraph mt-0.5">
                    {startingFromPricePkr !== null
                      ? `${t('home.ticketsStartingFrom')} ${formatMoney(startingFromPricePkr)} · `
                      : ''}
                    {t('home.drawAutoAnnounced')}
                  </p>
                </div>

                {/* Category Filter & All Countries Currency Selector */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {showAllCountryCurrencies && (
                    <CurrencySelector
                      value={activeCurrencyCode}
                      adminDefaultCode={adminDefaultCurrencyCode}
                      hasCustomerOverride={Boolean(customerCurrencyCode)}
                      onChange={handleSelectCustomerCurrency}
                      onResetToDefault={handleResetCustomerCurrency}
                    />
                  )}
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-zinc-200 rounded-full w-fit">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setCategoryFilter(cat)}
                        className={`qd-btn-compact px-3.5 py-1.5 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          categoryFilter === cat
                            ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)]'
                            : 'text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)]'
                        }`}
                      >
                        {translateCategory(cat)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {!prizesLoaded ? (
                <div className="space-y-4">
                  {catalogSlow && (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <span className="text-xs font-medium text-amber-900">
                        {t('home.catalogSlow')}
                      </span>
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="px-4 py-1.5 bg-amber-900 text-white text-xs font-bold rounded-full hover:bg-amber-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {t('home.retryConnection')}
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {[1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className="h-[440px] bg-white border border-zinc-200 rounded-3xl animate-pulse"
                      />
                    ))}
                  </div>
                </div>
              ) : filteredPrizes.length === 0 ? (
                <div className="bg-white border border-zinc-200 rounded-3xl p-10 text-center space-y-4">
                  <h3 className="qd-subtitle">
                    Campaign Catalog Ready to Publish
                  </h3>
                  <p className="qd-paragraph max-w-lg mx-auto">
                    {isAdmin
                      ? 'Publish the starter PKR campaigns to open ticket purchases.'
                      : 'Sign in with the administrator account to publish the starter PKR campaigns.'}
                  </p>
                  {isAdmin ? (
                    <button
                      onClick={() =>
                        userProfile &&
                        seedStarterCatalogIfEmpty(userProfile.uid, userProfile.email)
                      }
                      className="qd-btn-text px-6 py-3 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-full cursor-pointer"
                    >
                      Publish Starter Campaigns
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setAuthModalMode('login');
                        setAuthModalOpen(true);
                      }}
                      className="qd-btn-text px-6 py-3 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-full cursor-pointer"
                    >
                      Sign In to Continue
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-10">
                  {activeAvailablePrizes.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {activeAvailablePrizes.map((prize) => (
                        <PrizeCard
                          key={prize.id}
                          prize={prize}
                          winnerDraw={drawByPrizeId.get(prize.id)}
                          hasPurchasedTicket={userConfirmedPrizeIds.has(prize.id)}
                          paymentSettings={paymentSettings}
                          formatMoney={formatMoney}
                          onBuyTicket={handleRequestBuyTicket}
                          onAddToCart={handleAddToCart}
                          onInspectDraw={(p) => {
                            if (p.status === 'completed') {
                              const completedDraw = drawByPrizeId.get(p.id);
                              if (completedDraw) setHighlightedWinnerDrawId(completedDraw.id);
                              handleNavigate('winners');
                              return;
                            }
                            setLiveDrawPrizeId(p.id);
                            setView('live-draws');
                          }}
                          onSharePrize={handleSharePrize}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="qd-paragraph bg-white border border-zinc-200 rounded-2xl p-6 text-center">
                      {soldOutPendingDrawPrizes.length > 0
                        ? 'All campaigns in this category are currently sold out or completed. See the sections below.'
                        : 'All campaigns in this category have completed draws. See the Winner Prizes section below.'}
                    </div>
                  )}

                  {/* Sold Out Prizes & Winner Prizes (only show each section when it has campaigns) */}
                  {(soldOutPendingDrawPrizes.length > 0 || winnerAnnouncedPrizes.length > 0) && (
                    <div
                      className={`pt-8 border-t border-zinc-200 grid grid-cols-1 ${
                        soldOutPendingDrawPrizes.length > 0 && winnerAnnouncedPrizes.length > 0
                          ? 'lg:grid-cols-2'
                          : ''
                      } gap-6 items-start`}
                    >
                      {/* Sold Out Prizes (Waiting for Live Draw) — hidden once all winners are announced */}
                      {soldOutPendingDrawPrizes.length > 0 && (
                        <div className="bg-rose-50/40 border border-rose-200/80 rounded-3xl p-5 sm:p-6 space-y-5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="qd-heading-sm font-display flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E] shrink-0" />
                                <span>Sold Out Prizes</span>
                                <span className="qd-label font-mono-tabular px-2.5 py-0.5 rounded-full bg-rose-100 text-[#F43F5E]">
                                  {soldOutPendingDrawPrizes.length}
                                </span>
                              </h3>
                              <p className="qd-paragraph mt-1">
                                100% sold campaigns counting down to their live draw.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setView('live-draws')}
                              className="qd-btn-compact text-[#F43F5E] hover:underline whitespace-nowrap shrink-0 cursor-pointer pt-1"
                            >
                              Open Draws
                            </button>
                          </div>

                          <div
                            className={`grid grid-cols-1 ${
                              winnerAnnouncedPrizes.length === 0 ? 'md:grid-cols-2 lg:grid-cols-3' : ''
                            } gap-5`}
                          >
                            {soldOutPendingDrawPrizes.map((prize) => (
                              <PrizeCard
                                key={prize.id}
                                prize={prize}
                                winnerDraw={drawByPrizeId.get(prize.id)}
                                hasPurchasedTicket={userConfirmedPrizeIds.has(prize.id)}
                                paymentSettings={paymentSettings}
                                formatMoney={formatMoney}
                                onBuyTicket={handleRequestBuyTicket}
                                onAddToCart={handleAddToCart}
                                onInspectDraw={(p) => {
                                  setLiveDrawPrizeId(p.id);
                                  setView('live-draws');
                                }}
                                onSharePrize={handleSharePrize}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Winner Announced Prizes */}
                      {winnerAnnouncedPrizes.length > 0 && (
                        <div className="bg-emerald-50/45 border border-emerald-200/80 rounded-3xl p-5 sm:p-6 space-y-5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="qd-heading-sm font-display flex items-center gap-2">
                                <Trophy className="w-5 h-5 text-emerald-700 shrink-0" />
                                <span>Winner Prizes</span>
                                <span className="qd-label font-mono-tabular px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                  {winnerAnnouncedPrizes.length}
                                </span>
                              </h3>
                              <p className="qd-paragraph mt-1">
                                Completed draws showing official winner name &amp; ticket number.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setView('winners')}
                              className="qd-btn-compact text-emerald-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer pt-1"
                            >
                              All Winners
                            </button>
                          </div>

                          <div
                            className={`grid grid-cols-1 ${
                              soldOutPendingDrawPrizes.length === 0 ? 'md:grid-cols-2 lg:grid-cols-3' : ''
                            } gap-5`}
                          >
                            {winnerAnnouncedPrizes.map((prize) => (
                              <PrizeCard
                                key={prize.id}
                                prize={prize}
                                winnerDraw={drawByPrizeId.get(prize.id)}
                                paymentSettings={paymentSettings}
                                formatMoney={formatMoney}
                                onBuyTicket={(p) => {
                                  const completedDraw = drawByPrizeId.get(p.id);
                                  if (completedDraw) setHighlightedWinnerDrawId(completedDraw.id);
                                  showToast(
                                    `Winner announced — ticket sales are permanently disabled for ${p.code}.`
                                  );
                                  handleNavigate('winners');
                                }}
                                onAddToCart={handleAddToCart}
                                onInspectDraw={(p) => {
                                  const completedDraw = drawByPrizeId.get(p.id);
                                  if (completedDraw) setHighlightedWinnerDrawId(completedDraw.id);
                                  handleNavigate('winners');
                                }}
                                onSharePrize={handleSharePrize}
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Section 3: Completed Winners */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="qd-heading-sm font-display flex items-center gap-2">
                    <Trophy className="w-5 h-5 text-[#F43F5E]" />
                    Completed Winners
                  </h2>
                  <button
                    onClick={() => setView('winners')}
                    className="qd-btn-compact text-[var(--qd-accent)] hover:underline cursor-pointer"
                  >
                    All Winners & Proofs
                  </button>
                </div>

                {draws.length === 0 ? (
                  <div className="qd-paragraph bg-white border border-zinc-200 rounded-2xl p-6">
                    Completed draw winners, winning ticket serial numbers, and permanent SHA-256 verification proofs are archived here after every live draw.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {draws.slice(0, 4).map((d) => {
                      const matchedPrize = prizes.find((p) => p.id === d.prizeId);
                      return (
                        <div
                          key={d.id}
                          onClick={() => {
                            setHighlightedWinnerDrawId(d.id);
                            handleNavigate('winners');
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setHighlightedWinnerDrawId(d.id);
                              handleNavigate('winners');
                            }
                          }}
                          className="bg-white border border-zinc-200 hover:border-zinc-300 rounded-2xl p-4 sm:p-5 flex items-center gap-4 transition-colors cursor-pointer"
                        >
                          <div className="relative shrink-0">
                            <PrizePhotoFrame
                              src={matchedPrize?.imageUrl || d.prizeImageUrl || ''}
                              alt={d.prizeTitle}
                              fallbackTitle={d.prizeTitle}
                              aspectClassName="w-20 aspect-[4/3]"
                              roundedClassName="rounded-xl"
                              fitMode="fit"
                            />
                            <span className="absolute -top-1.5 -left-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-700 text-white text-[9px] font-extrabold uppercase tracking-wider shadow-xs">
                              <Trophy className="w-2.5 h-2.5 text-amber-300" />
                              Winner
                            </span>
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="qd-subtitle font-display truncate">
                              {d.prizeTitle}
                            </div>
                            <div className="qd-label font-mono-tabular text-emerald-800">
                              Prize Value: {formatMoney(d.prizeValuePkr)}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100">
                              <div className="qd-label text-[var(--qd-text-muted)] truncate">
                                Winner:{' '}
                                <strong className="text-[var(--qd-text-color)]">{d.winnerDisplayName}</strong>
                              </div>
                              <div className="inline-flex items-center gap-1.5 shrink-0">
                                <span className="qd-label font-mono-tabular font-extrabold text-[var(--qd-accent)]">
                                  {d.winningTicketNumber}
                                </span>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Section 4: Transparency Strip */}
            <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-10">
              <div className="bg-white border border-zinc-200 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="qd-label inline-flex items-center gap-1.5 font-bold text-[var(--qd-accent)]">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    Worldwide Cards · Zero Overselling · Immutable Draw Proofs
                  </div>
                  <p className="qd-paragraph">
                    Every ticket serial number is atomically locked, international card and PKR wallet payments are verified before draw entry, and completed results cannot be altered.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    onClick={() => handleNavigate('faq')}
                    className="qd-btn-compact px-5 py-2.5 bg-zinc-100 hover:bg-zinc-200 text-[var(--qd-text-color)] rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Customer Support
                  </button>
                  <button
                    onClick={() => setView('rules')}
                    className="qd-btn-compact px-5 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-full whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Official Rules &amp; Terms
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        <Suspense
          fallback={
            <div className="py-16 text-center text-xs font-semibold text-zinc-500">
              Loading...
            </div>
          }
        >
          {view === 'live-draws' && (
            <LiveDrawStage
              prizes={prizes}
              confirmedTickets={publicConfirmedTickets}
              draws={draws}
              customers={allCustomers}
              user={userProfile}
              isAdmin={isAdmin}
              initialPrizeId={liveDrawPrizeId}
              liveBroadcast={liveBroadcast}
              liveViewerCount={liveViewerCount}
              autoWatchLive={autoWatchLive}
              onConsumeAutoWatch={() => setAutoWatchLive(false)}
              autoLaunchRequest={autoLaunchDrawRequest}
              onConsumeAutoLaunch={() => setAutoLaunchDrawRequest(null)}
              autoLaunchEnabled={autoLaunchDueDraws}
              onToggleAutoLaunch={isAdmin ? handleToggleAutoLaunchDraws : undefined}
              dismissedLiveStageKey={dismissedLiveStageKey}
              onDismissLiveStage={(sessionId, phase) => {
                const key = phase === 'standby' ? `${sessionId}:standby` : `${sessionId}:active`;
                setDismissedLiveStageKey(key);
                if (liveBroadcast?.sessionId && liveBroadcast.sessionId === sessionId) {
                  markDrawKeyHandled(`broadcast:${sessionId}:${liveBroadcast.phase || 'active'}`);
                }
              }}
              onHostingLiveChange={setIsHostingLiveDraw}
              recentlyCompletedPrizeIds={recentlyCompletedPrizeIds}
              formatMoney={formatMoney}
              onOpenWinnersWindow={(announcedDraw) => {
                setLiveDrawPrizeId(undefined);
                setAutoWatchLive(false);
                if (liveBroadcast?.sessionId) {
                  setDismissedLiveStageKey(`${liveBroadcast.sessionId}:active`);
                }
                if (announcedDraw) {
                  setRecentlyAnnouncedDraw(announcedDraw);
                  setHighlightedWinnerDrawId(announcedDraw.id);
                  setRecentlyCompletedPrizeIds((prev) =>
                    prev.includes(announcedDraw.prizeId) ? prev : [...prev, announcedDraw.prizeId]
                  );
                  setLiveBroadcast((prev) =>
                    prev && prev.prizeId === announcedDraw.prizeId ? null : prev
                  );
                  showToast(
                    `Winner announced: ${announcedDraw.winnerDisplayName} (${announcedDraw.winningTicketNumber}) — moved to Winners Window!`
                  );
                }
                handleNavigate('winners');
              }}
              clipStatusByDrawId={clipStatusByDrawId}
              onPostWinnerClip={handlePostWinnerAnnouncementClip}
              publicShareOrigin={publicShareOrigin}
              onSavePublicShareOrigin={handleSavePublicShareOrigin}
              onOpenSharedPrize={handleOpenSharedPrizeInApp}
              onRelaunchPrize={
                isAdmin
                  ? (prizeToRelaunch) => {
                      setLiveDrawPrizeId(undefined);
                      setRelaunchPrizeRequest(prizeToRelaunch);
                      setView('admin');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  : undefined
              }
            />
          )}

          {view === 'winners' && (
            <WinnersArchive
              draws={
                recentlyAnnouncedDraw && !draws.some((d) => d.id === recentlyAnnouncedDraw.id)
                  ? [recentlyAnnouncedDraw, ...draws]
                  : draws
              }
              prizes={prizes}
              customers={allCustomers}
              winnerMedia={winnerMedia}
              user={userProfile}
              isAdmin={isAdmin}
              highlightedDrawId={highlightedWinnerDrawId}
              formatMoney={formatMoney}
              clipStatusByDrawId={clipStatusByDrawId}
              clipErrorByDrawId={clipErrorByDrawId}
              onGenerateAndPostClip={handlePostWinnerAnnouncementClip}
              onOpenCustomerSupport={() => handleNavigate('faq')}
              publicShareOrigin={publicShareOrigin}
              onRequireAuth={() => {
                setAuthModalMode('login');
                setAuthModalOpen(true);
              }}
            />
          )}

          {view === 'rules' && <LegalRulesSection />}

          {view === 'faq' && <FaqSection onNavigate={handleNavigate} />}

          {view === 'cart' && (
            <CartView
              items={cart}
              availablePrizes={prizes}
              user={userProfile}
              userTicketCountByPrize={userTicketCountByPrize}
              formatMoney={formatMoney}
              currencyCode={activeCurrencyCode}
              adminDefaultCurrency={adminDefaultCurrencyCode}
              hasCustomerCurrencyOverride={Boolean(customerCurrencyCode)}
              showAllCountryCurrencies={showAllCountryCurrencies}
              onChangeCurrency={handleSelectCustomerCurrency}
              onResetCurrency={handleResetCustomerCurrency}
              onAddItem={handleAddToCart}
              onUpdateQuantity={handleUpdateCartQty}
              onRemoveItem={(prizeId) =>
                setCart((prev) => prev.filter((i) => i.prize.id !== prizeId))
              }
              onClearCart={() => setCart([])}
              onCheckoutAll={() => handleRequestCartCheckout(undefined)}
              onCheckoutWithWallet={() => handleRequestCartCheckout('wallet')}
              isAdmin={isAdmin}
              showWallet={isAdmin || paymentSettings.showWallet !== false}
              paymentSettings={paymentSettings}
              onBrowsePrizes={() => setView('home')}
            />
          )}

          {view === 'dashboard' && userProfile && (
            <UserDashboard
              user={userProfile}
              isAdmin={isAdmin}
              authProvider={authProviderType}
              prizes={prizes}
              tickets={myTickets}
              payments={myPayments}
              draws={draws}
              winnerMedia={winnerMedia}
              notifications={myNotifications}
              walletTopups={myWalletTopups}
              walletTransactions={myWalletTransactions}
              paymentSettings={paymentSettings}
              appRelease={appRelease}
              appVersionInfo={appVersionInfo}
              iosStoreLookup={iosStoreLookup}
              swUpdateAvailable={swUpdateAvailable}
              universalUpdateState={navAppUpdateState}
              updateSuccessBanner={updateSuccessBanner}
              requestedTab={dashboardTabRequest}
              onRequestedTabConsumed={() => setDashboardTabRequest(null)}
              requestedTopup={walletTopupRequest}
              onRequestedTopupConsumed={() => setWalletTopupRequest(null)}
              formatMoney={formatMoney}
              onOpenWinnersWindow={() => handleNavigate('winners')}
              onOpenCustomerSupport={() => handleNavigate('faq')}
              onBrowsePrizes={() => handleNavigate('home')}
              onBuyMorePrize={(p) => {
                setCheckoutCartItems(null);
                setCheckoutInitialStep('select');
                setCheckoutInitialMethod(undefined);
                setSelectedInitialQty(1);
                setSelectedPrizeForBuy(p);
              }}
              onResetPassword={handleChangeOwnPassword}
              onSendOwnPhoneOtp={handleSendOwnPhoneOtp}
              onConfirmOwnPhoneOtp={handleConfirmOwnPhoneOtp}
              onRemoveAccount={handleRemoveOwnAccount}
              publicShareOrigin={publicShareOrigin}
            />
          )}

          {view === 'download' && (
            <AppDownloadView
              publicShareOrigin={publicShareOrigin}
              appRelease={appRelease}
              onBackHome={() => handleNavigate('home')}
            />
          )}

          {view === 'admin' && userProfile && isAdmin && (
            <AdminDashboard
              admin={userProfile}
              authProvider={authProviderType}
              prizes={prizes}
              payments={allPayments}
              tickets={allTickets}
              draws={draws}
              customers={allCustomers}
              auditLogs={auditLogs}
              notifications={allNotifications}
              walletTopups={allWalletTopups}
              walletTransactions={allWalletTransactions}
              paymentSettings={paymentSettings}
              maintenanceSettings={maintenanceSettings}
              appRelease={appRelease}
              appVersionInfo={appVersionInfo}
              iosStoreLookup={iosStoreLookup}
              appUpdateStatuses={appUpdateStatuses}
              formatMoney={(amountPkr) =>
                formatMoneyFromPkr(amountPkr, adminDefaultCurrencyCode, paymentSettings)
              }
              onOpenLiveDraw={(prizeId) => {
                const targetPrize = prizes.find((p) => p.id === prizeId);
                const existingDraw = draws.find((d) => d.prizeId === prizeId);
                if (
                  existingDraw ||
                  targetPrize?.status === 'completed' ||
                  targetPrize?.drawStatus === 'completed'
                ) {
                  if (existingDraw) setHighlightedWinnerDrawId(existingDraw.id);
                  handleNavigate('winners');
                  return;
                }
                setLiveDrawPrizeId(prizeId);
                setView('live-draws');
              }}
              onOpenWinnersWindow={(drawId) => {
                if (drawId) setHighlightedWinnerDrawId(drawId);
                handleNavigate('winners');
              }}
              onResetOwnPassword={handleChangeOwnPassword}
              onSendOwnPhoneOtp={handleSendOwnPhoneOtp}
              onConfirmOwnPhoneOtp={handleConfirmOwnPhoneOtp}
              onResetClientPassword={handleAdminResetClientPassword}
              relaunchPrizeRequest={relaunchPrizeRequest}
              onClearRelaunchRequest={() => setRelaunchPrizeRequest(null)}
            />
          )}
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="border-t border-zinc-200 bg-white mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-4 text-[var(--qd-text-muted)]">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex flex-col items-start gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <BrandLogo size="sm" showWordmark />
                <span className="qd-label text-[var(--qd-text-muted)]">
                  · {t('footer.pricesIn')} {activeCurrencyCode} · {t('footer.globalCards')}
                </span>
                <button
                  type="button"
                  onClick={() => setAboutModalOpen(true)}
                  className={`qd-label inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-mono-tabular cursor-pointer transition-colors ${
                    navAppUpdateState.hasUpdate
                      ? 'bg-[#FF2A6D]/10 text-[#C9184A] border border-[#FF2A6D]/30 hover:bg-[#FF2A6D]/20'
                      : 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] border border-[var(--qd-accent-border)] hover:bg-[var(--qd-accent-soft-hover)]'
                  }`}
                >
                  <span>v{navAppUpdateState.installedVersion}</span>
                  {INSTALLED_MOBILE_APP_VERSION !== navAppUpdateState.installedVersion && (
                    <span className="text-[10px] font-semibold text-[var(--qd-text-muted)]">
                      (Web v{INSTALLED_MOBILE_APP_VERSION})
                    </span>
                  )}
                  {navAppUpdateState.hasUpdate && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#FF2A6D] text-white text-[9px] font-extrabold leading-none">
                      New v{navAppUpdateState.latestVersion}
                    </span>
                  )}
                </button>
              </div>
              <FooterWebShare publicShareOrigin={publicShareOrigin} />
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <button onClick={() => handleNavigate('home')} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('nav.win')}
              </button>
              <button onClick={() => handleNavigate('live-draws')} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('nav.draws')}
              </button>
              <button onClick={() => handleNavigate('winners')} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('nav.winners')}
              </button>
              <button onClick={() => handleNavigate('faq')} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('nav.supportFaq')}
              </button>
              <button onClick={() => handleNavigate('rules')} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('footer.rulesRefund')}
              </button>
              <button onClick={() => handleNavigate('download')} className="qd-nav-link text-[var(--qd-accent)] hover:underline font-semibold cursor-pointer">
                {t('footer.mobileAppDownload')}
              </button>
              <button onClick={() => setAboutModalOpen(true)} className="qd-nav-link text-[var(--qd-text-muted)] hover:text-[var(--qd-text-color)] cursor-pointer">
                {t('nav.about')}
              </button>
              <PWAInstallButton variant="footer" />
            </div>
          </div>

          <div className="pt-4 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="qd-label font-semibold text-[var(--qd-text-color)]">{t('footer.customerSupport')}</span>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <a
                href={SUPPORT_EMAIL_HREF}
                className="qd-label inline-flex items-center gap-1.5 font-medium text-[var(--qd-text-color)] hover:text-[var(--qd-accent)] transition-colors"
              >
                <Mail className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                {SUPPORT_EMAIL}
              </a>
              <a
                href={SUPPORT_PHONE_HREF}
                className="qd-label inline-flex items-center gap-1.5 font-medium text-[var(--qd-text-color)] hover:text-emerald-800 tabular-nums transition-colors"
              >
                <Phone className="w-3.5 h-3.5 text-emerald-700" />
                {SUPPORT_PHONE_DISPLAY}
              </a>
            </div>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (hidden during active Cart checkout to keep fixed CONTINUE bar unobstructed) */}
      {!(view === 'cart' && cart.length > 0) && (
        <MobileBottomNav
          currentView={view}
          cartCount={cartCount}
          onNavigate={handleNavigate}
        />
      )}

      <OfflineIndicator />

      {/* Single Unified Qismat Draw Login & Sign Up Window */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={authModalOpen}
            initialMode={authModalMode}
            initialAuthMethod={authModalPrefill.authMethod}
            initialEmail={authModalPrefill.email}
            initialCountryIso={authModalPrefill.countryIso}
            initialCallingNumber={authModalPrefill.callingNumber}
            initialResetOobCode={pendingResetOobCode}
            promoContext={authModalPromoContext}
            onClose={() => {
              setAuthModalOpen(false);
              setAuthModalPromoContext(null);
              setPendingResetOobCode('');
              if (!auth.currentUser) {
                setPendingPurchaseAfterAuth(null);
              }
            }}
            onGoogleSignIn={handleGoogleSignIn}
            onEmailSignIn={handleEmailSignIn}
            onPhoneSignIn={handlePhoneSignIn}
            onEmailRegister={handleEmailRegister}
            onPhoneRegister={handlePhoneRegister}
            onSendRegisterPhoneOtp={handleSendRegisterPhoneOtp}
            onCompletePhoneOtpRegister={handleCompletePhoneOtpRegister}
            onSaveCallingNumber={handleSaveCallingNumber}
            onPasswordReset={handlePasswordReset}
            onConfirmEmailResetCode={handleConfirmEmailResetCode}
            onPhonePasswordReset={handlePhonePasswordResetSignedOut}
            onSendPhoneResetOtp={handleSendPhoneResetOtpSignedOut}
            onConfirmPhoneResetOtp={handleConfirmPhoneResetOtpSignedOut}
          />
        </Suspense>
      )}

      <ShareModal
        prize={shareModalPrize}
        user={userProfile}
        isAdmin={isAdmin}
        formatMoney={formatMoney}
        publicShareOrigin={publicShareOrigin}
        onSavePublicShareOrigin={handleSavePublicShareOrigin}
        onOpenSharedPrize={handleOpenSharedPrizeInApp}
        onClose={() => setShareModalPrize(null)}
      />

      {(Boolean(liveSelectedPrize) || Boolean(liveCheckoutCartItems && liveCheckoutCartItems.length > 0)) && (
        <Suspense fallback={null}>
          <TicketPurchaseModal
            prize={liveCheckoutCartItems ? null : liveSelectedPrize}
            cartItems={liveCheckoutCartItems}
            initialQuantity={selectedInitialQty}
            initialStep={checkoutInitialStep}
            initialMethod={checkoutInitialMethod}
            autoStartSafepay={checkoutAutoStartSafepay}
            onAutoStartConsumed={() => setCheckoutAutoStartSafepay(false)}
            user={userProfile}
            isAdmin={isAdmin}
            userCurrentTicketCount={
              liveSelectedPrize ? getUserCountForPrize(liveSelectedPrize.id) : 0
            }
            userTicketCountByPrize={userTicketCountByPrize}
            paymentSettings={paymentSettings}
            displayCurrencyCode={activeCurrencyCode}
            formatMoney={formatMoney}
            onChangeDisplayCurrency={handleSelectCustomerCurrency}
            onClose={() => {
              setSelectedPrizeForBuy(null);
              setCheckoutCartItems(null);
              setCheckoutInitialMethod(undefined);
              setCheckoutAutoStartSafepay(false);
            }}
            onRequireAuth={() => {
              const targetPrize = liveSelectedPrize;
              const isCart = Boolean(liveCheckoutCartItems && liveCheckoutCartItems.length > 0);
              const qty = selectedInitialQty;
              setSelectedPrizeForBuy(null);
              setCheckoutCartItems(null);
              setCheckoutInitialMethod(undefined);
              if (targetPrize) {
                setPendingPurchaseAfterAuth({ kind: 'prize', prize: targetPrize, quantity: qty });
              } else if (isCart) {
                setPendingPurchaseAfterAuth({ kind: 'cart' });
              }
              setAuthModalPromoContext({
                prize: targetPrize,
                quantity: qty,
                isCartCheckout: isCart,
                formatMoney,
              });
              setAuthModalPrefill({ authMethod: 'email', countryIso: '', callingNumber: '', email: '' });
              setAuthModalMode('login');
              setAuthModalOpen(true);
            }}
            onOpenWallet={handleOpenWallet}
            onPaymentFailed={() => {
              setSelectedPrizeForBuy(null);
              setCheckoutCartItems(null);
              setCheckoutInitialMethod(undefined);
              setView('home');
            }}
            onSuccess={({ checkedOutPrizeIds }) => {
              setCart((prev) => prev.filter((i) => !checkedOutPrizeIds.includes(i.prize.id)));
            }}
          />
        </Suspense>
      )}

      {aboutModalOpen && (
        <Suspense fallback={null}>
          <AboutAppModal
            open={aboutModalOpen}
            onClose={() => setAboutModalOpen(false)}
            paymentSettings={paymentSettings}
            publicShareOrigin={publicShareOrigin}
            appRelease={appRelease}
            appVersionInfo={appVersionInfo}
            iosStoreLookup={iosStoreLookup}
            swUpdateAvailable={swUpdateAvailable}
            universalUpdateState={navAppUpdateState}
            onOpenRules={() => handleNavigate('rules')}
            onOpenFaq={() => handleNavigate('faq')}
          />
        </Suspense>
      )}

      <AppUpdatePrompt
        paymentSettings={paymentSettings}
        publicShareOrigin={publicShareOrigin}
        appRelease={appRelease}
        appVersionInfo={appVersionInfo}
        iosStoreLookup={iosStoreLookup}
        swUpdateAvailable={swUpdateAvailable}
        universalUpdateState={navAppUpdateState}
        userUid={userProfile?.uid}
        userEmail={userProfile?.email}
      />
    </div>
  );
}

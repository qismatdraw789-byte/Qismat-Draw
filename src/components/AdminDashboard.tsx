import { useEffect, useRef, useState } from 'react';
import type { ApplicationVerifier, ConfirmationResult } from 'firebase/auth';
import {
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Mail,
  Minus,
  Monitor,
  Palette,
  Phone,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  Ticket as TicketIcon,
  Trash2,
  Trophy,
  Type,
  Upload,
  Wallet,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  APP_FONT_SIZE_PRESET_OPTIONS,
  APP_FONT_STYLE_OPTIONS,
  APP_FONT_WEIGHT_OPTIONS,
  applyAppearanceToDocument,
  buildThemeCssVariableRecord,
  BUY_BUTTON_COLOR_PRESETS,
  DEFAULT_APP_FONT_SCALE,
  DEFAULT_APP_FONT_STYLE,
  DEFAULT_APP_FONT_WEIGHT,
  DEFAULT_BUTTON_FONT_SIZE_PX,
  DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX,
  DEFAULT_BUY_BUTTON_COLOR,
  DEFAULT_HEADING_FONT_SIZE_PX,
  DEFAULT_LABEL_FONT_SIZE_PX,
  DEFAULT_LETTER_SPACING_EM,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_MOBILE_FONT_SCALE,
  DEFAULT_NAV_FONT_SIZE_PX,
  DEFAULT_PARAGRAPH_FONT_SIZE_PX,
  DEFAULT_SUBTITLE_FONT_SIZE_PX,
  DEFAULT_TABLET_FONT_SCALE,
  DEFAULT_TEXT_COLOR,
  DEFAULT_TICKET_PRICE_COLOR,
  DEFAULT_TICKET_PRICE_FONT_FAMILY,
  DEFAULT_TICKET_PRICE_FONT_WEIGHT,
  DEFAULT_TICKET_PRICE_ITALIC,
  DEFAULT_TICKET_PRICE_SIZE,
  getAppFontCssPair,
  getTicketPriceClassName,
  isLightHexColor,
  normalizeBoundedNumber,
  normalizeHexColor,
  resolveAppearanceSettings,
  saveCachedAppearanceSettings,
  TEXT_COLOR_PRESETS,
  TICKET_PRICE_COLOR_PRESETS,
  TICKET_PRICE_FONT_FAMILY_OPTIONS,
  TICKET_PRICE_FONT_WEIGHT_OPTIONS,
  TICKET_PRICE_SIZE_OPTIONS,
} from '../lib/appearanceTheme';
import {
  detectDefaultCountryIso,
  parsePhoneToCountryAndNational,
  validateInternationalCallingNumber,
} from '../lib/callingCodes';
import {
  convertCurrencyToPkr,
  convertPkrToCurrency,
  formatMoneyFromPkr,
  getCurrencyOption,
  getEffectivePkrRate,
  resolveAdminDefaultCurrencyCode,
  WORLD_CURRENCIES,
} from '../lib/currencies';
import {
  adminAdjustUserWallet,
  approveWalletTopup,
  autoConfirmGatewayPayment,
  autoConfirmGatewayWalletTopup,
  autoRejectGatewayWalletTopup,
  autoReleaseGatewayPayment,
  clearAlertsHistoryByAdmin,
  clearAuditLogsByAdmin,
  clearAllSoldTicketHistoryByAdmin,
  clearAllUsersHistoryByAdmin,
  clearAllWinnerHistoryByAdmin,
  clearPaymentHistoryByAdmin,
  clearSafepayPaymentsHistory,
  clearSelectedUsersHistoryByAdmin,
  createOrUpdatePrize,
  DEFAULT_APP_RELEASE_SETTINGS,
  DEFAULT_MAINTENANCE_SETTINGS,
  DEFAULT_PAYMENT_SETTINGS,
  deleteCustomerByAdmin,
  deletePaymentHistoryByAdmin,
  deletePrizeByAdmin,
  deleteSoldTicketRecordByAdmin,
  deleteWinnerAnnouncement,
  fitPrizePhotoToFrameDataUrl,
  HISTORY_AUTO_CLEAR_DAYS,
  isBootstrappedAdminEmail,
  publishAppRelease,
  readFileAsDataUrl,
  reconcilePrizePendingTickets,
  rejectWalletTopup,
  restoreAllActiveSoldTicketsByAdmin,
  restoreSoldTicketByAdmin,
  saveMaintenanceSettings,
  seedStarterCatalogIfEmpty,
  sendAppUpdateNotificationToUsers,
  sendCustomBroadcastNotification,
  setPrizeDisabledByAdmin,
  updateAccountsCurrencySettings,
  updateAppearanceSettings,
  updateDrawClaimStatus,
  updatePaymentSettingFields,
} from '../lib/drawService';
import {
  compareSemver,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getInstalledMobileAppVersion,
  isSelfHostedDefaultUpdateUrl,
  normalizeAppVersion,
  type AppVersionApiResponse,
  type IosStoreLookupResult,
} from '../lib/mobileAppConfig';
import {
  copyTextToClipboard,
  downloadCsvReport,
  formatPkr,
  formatPktDateTime,
  isSyntheticPhoneAuthEmail,
  normalizeCallingNumberDigits,
} from '../lib/formatters';
import {
  clearSafepayHistory,
  createSafepaySession,
  deleteSafepayOrder,
  fetchSafepayConfig,
  fetchSafepayTransactions,
  type SafepayClearScope,
  type SafepayClearTimeframe,
  verifySafepayPayment,
} from '../lib/safepayClient';
import { fetchPublicPaymentGateways } from '../lib/paymentGatewayClient';
import {
  fetchGharKaDastarkhwanIntegrationStatus,
  fetchPaymentWebhookLogs,
  retryGharKaDastarkhwanWebhookEvent,
  type GharKaDastarkhwanIntegrationSummary,
  type PaymentWebhookAuditSummary,
} from '../lib/gharKaDastarkhwanClient';
import { auth, formatUserFriendlyFirebaseError } from '../lib/firebase';
import { AdminCleanupAndTestingPanel } from './AdminCleanupAndTestingPanel';
import { AdminWinnerDetailsPanel } from './AdminWinnerDetailsPanel';
import { CallingNumberInput } from './CallingNumberInput';
import {
  PasswordResetPanel,
  type SelfPasswordResetPayload,
} from './PasswordResetPanel';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { SafepayMobileWalletPanel } from './SafepayMobileWalletPanel';
import type {
  AndroidUpdateChannel,
  AppNotification,
  AppReleaseSettings,
  AppUpdateStatusRecord,
  AuditLogEntry,
  ClaimStatus,
  DrawResult,
  GatewayPublicStatus,
  MaintenanceSettings,
  Payment,
  PaymentSettings,
  Prize,
  SafepayConfigStatus,
  SafepayOrderRecord,
  SafepayPaymentMethodId,
  Ticket,
  UserProfile,
  WalletTopup,
  WalletTransaction,
} from '../types/draw';

interface AdminDashboardProps {
  admin: UserProfile;
  authProvider?: 'google' | 'password' | 'phone';
  prizes: Prize[];
  payments: Payment[];
  tickets: Ticket[];
  draws: DrawResult[];
  customers: UserProfile[];
  auditLogs: AuditLogEntry[];
  notifications?: AppNotification[];
  walletTopups?: WalletTopup[];
  walletTransactions?: WalletTransaction[];
  paymentSettings: PaymentSettings;
  maintenanceSettings?: MaintenanceSettings;
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  appVersionInfo?: AppVersionApiResponse | null;
  iosStoreLookup?: IosStoreLookupResult | null;
  appUpdateStatuses?: AppUpdateStatusRecord[];
  formatMoney?: (amountPkr: number) => string;
  onOpenLiveDraw: (prizeId: string) => void;
  onOpenWinnersWindow?: (drawId?: string | null) => void;
  onResetOwnPassword?: (req: SelfPasswordResetPayload) => Promise<string>;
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
  onResetClientPassword?: (
    targetUser: UserProfile,
    method: 'email' | 'phone',
    targetEmailOverride?: string
  ) => Promise<string>;
  relaunchPrizeRequest?: Prize | null;
  onClearRelaunchRequest?: () => void;
}

type AdminTab =
  | 'payments'
  | 'tickets'
  | 'safepay'
  | 'wallet'
  | 'prizes'
  | 'draws'
  | 'customers'
  | 'gateways'
  | 'appearance'
  | 'security'
  | 'audit';

function isoToLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function suggestRelaunchPrizeCode(sourceCode: string, existingPrizes: Prize[]): string {
  const existing = new Set(existingPrizes.map((p) => p.code.trim().toUpperCase()));
  const cleaned = sourceCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const baseMatch = cleaned.match(/^([A-Z0-9]*?)(\d+)?$/);
  const rawPrefix = (baseMatch?.[1] || cleaned || 'PRIZE').slice(0, 9) || 'PRIZE';
  const startNum = baseMatch?.[2] ? Number.parseInt(baseMatch[2], 10) + 1 : 2;
  const padWidth = baseMatch?.[2] ? Math.min(3, baseMatch[2].length) : 0;

  for (let n = Math.max(2, startNum); n < startNum + 999; n += 1) {
    const suffix = padWidth > 0 ? String(n).padStart(padWidth, '0') : String(n);
    const maxPrefixLen = Math.max(2, 12 - suffix.length);
    const candidate = `${rawPrefix.slice(0, maxPrefixLen)}${suffix}`;
    if (/^[A-Z0-9]{2,12}$/.test(candidate) && !existing.has(candidate)) {
      return candidate;
    }
  }
  const fallback = `R${Date.now().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-8)}`;
  return fallback.length >= 2 ? fallback.slice(0, 12) : 'NEW02';
}

export function AdminDashboard({
  admin,
  authProvider = 'password',
  prizes,
  payments,
  tickets,
  draws,
  customers,
  auditLogs,
  notifications = [],
  walletTopups = [],
  walletTransactions = [],
  paymentSettings,
  maintenanceSettings = DEFAULT_MAINTENANCE_SETTINGS,
  appRelease = null,
  appVersionInfo = null,
  iosStoreLookup = null,
  appUpdateStatuses = [],
  formatMoney,
  onOpenLiveDraw,
  onOpenWinnersWindow,
  onResetOwnPassword,
  onSendOwnPhoneOtp,
  onConfirmOwnPhoneOtp,
  onResetClientPassword,
  relaunchPrizeRequest = null,
  onClearRelaunchRequest,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('payments');
  const [busyId, setBusyId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [showMaintEditor, setShowMaintEditor] = useState(false);
  const [confirmStopApp, setConfirmStopApp] = useState(false);
  const [maintTitle, setMaintTitle] = useState(
    maintenanceSettings.title || DEFAULT_MAINTENANCE_SETTINGS.title
  );
  const [maintMessage, setMaintMessage] = useState(
    maintenanceSettings.message || DEFAULT_MAINTENANCE_SETTINGS.message
  );
  const [maintEstimatedReturn, setMaintEstimatedReturn] = useState(
    maintenanceSettings.estimatedReturn || ''
  );
  const [maintNotice, setMaintNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<
    'all' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'pending'
  >('all');
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [confirmRefreshUid, setConfirmRefreshUid] = useState<string | null>(null);
  const [selectedCustomerUids, setSelectedCustomerUids] = useState<string[]>([]);
  const [confirmClearSelectedUsers, setConfirmClearSelectedUsers] = useState(false);
  const [confirmDeletePrizeId, setConfirmDeletePrizeId] = useState<string | null>(null);
  const [confirmRestoreTicketId, setConfirmRestoreTicketId] = useState<string | null>(null);
  const [confirmRestoreAllSoldTickets, setConfirmRestoreAllSoldTickets] = useState(false);
  const [confirmClearAllPaymentHistory, setConfirmClearAllPaymentHistory] = useState(false);
  const [confirmClearAllAlertsHistory, setConfirmClearAllAlertsHistory] = useState(false);
  const [confirmClearAuditTrail, setConfirmClearAuditTrail] = useState(false);
  const [topupRejectReasons, setTopupRejectReasons] = useState<Record<string, string>>({});
  const [adjustTargetUid, setAdjustTargetUid] = useState('');
  const [adjustAction, setAdjustAction] = useState<'credit' | 'debit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState('500');
  const [adjustNote, setAdjustNote] = useState('');
  const [walletAdminNotice, setWalletAdminNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Admin-assisted client password reset state
  const [clientResetMethod, setClientResetMethod] = useState<'email' | 'phone'>('email');
  const [clientResetEmailQuery, setClientResetEmailQuery] = useState('');
  const [clientResetCountryIso, setClientResetCountryIso] = useState<string>(() =>
    detectDefaultCountryIso()
  );
  const [clientResetNationalPhone, setClientResetNationalPhone] = useState('');
  const [clientResetOverrideEmail, setClientResetOverrideEmail] = useState('');
  const [clientResetNotice, setClientResetNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Prize Editor State
  const [editingPrizeId, setEditingPrizeId] = useState<string | null>(null);
  const [relaunchSourcePrize, setRelaunchSourcePrize] = useState<Prize | null>(null);
  const [showPrizeForm, setShowPrizeForm] = useState(false);
  const prizeFormRef = useRef<HTMLFormElement | null>(null);
  const [pCode, setPCode] = useState('');
  const [pTitle, setPTitle] = useState('');
  const [pCategory, setPCategory] = useState('Electronics');
  const [pDesc, setPDesc] = useState('');
  const [pImageUrl, setPImageUrl] = useState('/src/assets/images/prize_flagship_tech_1794929358209.jpg');
  const [rawUploadedPhotoUrl, setRawUploadedPhotoUrl] = useState<string>('');
  const [photoFitMode, setPhotoFitMode] = useState<'fit' | 'cover'>('fit');
  const [photoFocalPosition, setPhotoFocalPosition] = useState<'top' | 'center' | 'bottom'>('center');
  const [photoZoomPercent, setPhotoZoomPercent] = useState<number>(100);
  const [photoOffsetX, setPhotoOffsetX] = useState<number>(0);
  const [photoOffsetY, setPhotoOffsetY] = useState<number>(0);
  const [photoFrameError, setPhotoFrameError] = useState<string>('');
  const photoBakeSeqRef = useRef(0);
  const photoBakeTimerRef = useRef<number | null>(null);
  const photoDragStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    startOffsetX: number;
    startOffsetY: number;
    width: number;
    height: number;
  } | null>(null);
  const [pValue, setPValue] = useState('1500000');
  const [pTicketPrice, setPTicketPrice] = useState('1000');
  const [pInputCurrency, setPInputCurrency] = useState('PKR');
  const [pTotalTickets, setPTotalTickets] = useState('100');
  const [pMaxPerUser, setPMaxPerUser] = useState('5');
  const [pSchedule, setPSchedule] = useState('');

  // Safepay Sandbox State
  const [safepayConfig, setSafepayConfig] = useState<SafepayConfigStatus | null>(null);
  const [safepayTxs, setSafepayTxs] = useState<SafepayOrderRecord[]>([]);
  const [safepayLoading, setSafepayLoading] = useState(false);
  const [safepayTestAmount, setSafepayTestAmount] = useState('');
  const [safepayTestMethod, setSafepayTestMethod] = useState<SafepayPaymentMethodId>('card');
  const [safepayNotice, setSafepayNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [safepayCopiedKey, setSafepayCopiedKey] = useState('');
  const [latestGeneratedSafepayOrder, setLatestGeneratedSafepayOrder] =
    useState<SafepayOrderRecord | null>(null);
  const [safepayStatusFilter, setSafepayStatusFilter] = useState<
    'all' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'pending'
  >('all');
  const [safepayMethodFilter, setSafepayMethodFilter] = useState<
    'all' | SafepayPaymentMethodId
  >('all');
  const [confirmSafepayClearScope, setConfirmSafepayClearScope] =
    useState<SafepayClearScope | null>(null);
  const [safepayPaidTimeframe, setSafepayPaidTimeframe] =
    useState<SafepayClearTimeframe>('current');
  const [confirmSafepayDeleteOrderId, setConfirmSafepayDeleteOrderId] = useState<string | null>(
    null
  );
  const [confirmPaymentsSafepayClearScope, setConfirmPaymentsSafepayClearScope] =
    useState<SafepayClearScope | null>(null);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'android' | 'iphone'>('desktop');

  // Payment Gateway, Currency & Appearance Settings Form
  const [gwForm, setGwForm] = useState<Omit<PaymentSettings, 'updatedAt'>>({
    ...DEFAULT_PAYMENT_SETTINGS,
    ...paymentSettings,
    showCard: paymentSettings.showCard !== false,
    showGooglePay: paymentSettings.showGooglePay !== false,
    showEasypaisa: paymentSettings.showEasypaisa !== false,
    showJazzcash: paymentSettings.showJazzcash !== false,
    showBankTransfer: paymentSettings.showBankTransfer !== false,
    showRaast: paymentSettings.showRaast !== false,
    showWallet: paymentSettings.showWallet !== false,
    showSafepay: paymentSettings.showSafepay !== false,
    showCashmaal: paymentSettings.showCashmaal === true,
    showVolzix: paymentSettings.showVolzix === true,
    cardSettlementBank: '',
    cardSettlementHolder: '',
    cardSettlementIban: '',
    cardSettlementAccountNo: '',
    cardSettlementSwift: '',
    prizeCurrencyEnabled: paymentSettings.prizeCurrencyEnabled === true,
    prizeCurrencyCode: (paymentSettings.prizeCurrencyCode || 'PKR').toUpperCase(),
    prizeCurrencyCustomRate: paymentSettings.prizeCurrencyCustomRate || 0,
    showAllCountryCurrencies: paymentSettings.showAllCountryCurrencies !== false,
    ...resolveAppearanceSettings(paymentSettings),
  });

  const pendingOptionOverridesRef = useRef<Partial<Record<
    | 'showSafepay'
    | 'showCashmaal'
    | 'showVolzix'
    | 'showWallet'
    | 'showCard'
    | 'showGooglePay'
    | 'showEasypaisa'
    | 'showJazzcash'
    | 'showBankTransfer'
    | 'showRaast',
    boolean
  >>>({});
  const [paymentOptionNotice, setPaymentOptionNotice] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setGwForm({
      ...DEFAULT_PAYMENT_SETTINGS,
      ...paymentSettings,
      showCard: paymentSettings.showCard !== false,
      showGooglePay: paymentSettings.showGooglePay !== false,
      showEasypaisa: paymentSettings.showEasypaisa !== false,
      showJazzcash: paymentSettings.showJazzcash !== false,
      showBankTransfer: paymentSettings.showBankTransfer !== false,
      showRaast: paymentSettings.showRaast !== false,
      showWallet: paymentSettings.showWallet !== false,
      showSafepay: paymentSettings.showSafepay !== false,
      showCashmaal: paymentSettings.showCashmaal === true,
      showVolzix: paymentSettings.showVolzix === true,
      ...pendingOptionOverridesRef.current,
      cardSettlementBank: '',
      cardSettlementHolder: '',
      cardSettlementIban: '',
      cardSettlementAccountNo: '',
      cardSettlementSwift: '',
      prizeCurrencyEnabled: paymentSettings.prizeCurrencyEnabled === true,
      prizeCurrencyCode: (paymentSettings.prizeCurrencyCode || 'PKR').toUpperCase(),
      prizeCurrencyCustomRate: paymentSettings.prizeCurrencyCustomRate || 0,
      showAllCountryCurrencies: paymentSettings.showAllCountryCurrencies !== false,
      ...resolveAppearanceSettings(paymentSettings),
    });
  }, [paymentSettings]);

  const [revealReceivingNumbers, setRevealReceivingNumbers] = useState(false);
  const [publicGateways, setPublicGateways] = useState<GatewayPublicStatus[]>([]);
  const [publicGatewaysLoading, setPublicGatewaysLoading] = useState(false);

  const loadPublicGatewaysStatus = async () => {
    setPublicGatewaysLoading(true);
    try {
      const list = await fetchPublicPaymentGateways();
      setPublicGateways(list);
    } catch {
      // Non-blocking status probe
    } finally {
      setPublicGatewaysLoading(false);
    }
  };

  const loadSafepayDashboardData = async (forceRefresh = false) => {
    setSafepayLoading(true);
    try {
      const [cfg, txs] = await Promise.all([
        fetchSafepayConfig(forceRefresh, true),
        fetchSafepayTransactions(),
      ]);
      setSafepayConfig(cfg);
      setSafepayTxs(txs);
    } catch (err) {
      setSafepayNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to fetch Safepay Sandbox data.',
      });
    } finally {
      setSafepayLoading(false);
    }
  };

  const [hostedApkMeta, setHostedApkMeta] = useState<{
    version: string;
    versionCode?: number;
    source?: 'github_release' | 'hosted_apk';
    releaseTag?: string;
    sizeBytes: number;
    url: string;
    available: boolean;
    sha256: string;
  } | null>(null);
  const [adminVersionInfo, setAdminVersionInfo] = useState<AppVersionApiResponse | null>(
    appVersionInfo
  );
  const [adminIosLookup, setAdminIosLookup] = useState<IosStoreLookupResult | null>(iosStoreLookup);
  const [checkingReleaseMeta, setCheckingReleaseMeta] = useState(false);

  const [releaseForm, setReleaseForm] = useState<{
    latestVersion: string;
    androidVersion: string;
    iosVersion: string;
    webVersion: string;
    minSupportedVersion: string;
    mandatory: boolean;
    releaseNotes: string;
    androidChannel: AndroidUpdateChannel;
    androidPlayStoreUrl: string;
    androidApkUrl: string;
    iosAppStoreUrl: string;
  }>(() => ({
    latestVersion:
      normalizeAppVersion(appRelease?.latestVersion) ||
      normalizeAppVersion(paymentSettings.androidLatestVersion) ||
      DEFAULT_APP_RELEASE_SETTINGS.latestVersion,
    androidVersion:
      normalizeAppVersion(appRelease?.androidVersion) ||
      normalizeAppVersion(paymentSettings.androidLatestVersion) ||
      DEFAULT_APP_RELEASE_SETTINGS.androidVersion,
    iosVersion:
      normalizeAppVersion(appRelease?.iosVersion) ||
      normalizeAppVersion(appRelease?.latestVersion) ||
      DEFAULT_APP_RELEASE_SETTINGS.iosVersion,
    webVersion:
      normalizeAppVersion(appRelease?.webVersion) ||
      normalizeAppVersion(appRelease?.latestVersion) ||
      DEFAULT_APP_RELEASE_SETTINGS.webVersion,
    minSupportedVersion:
      normalizeAppVersion(appRelease?.minSupportedVersion) ||
      DEFAULT_APP_RELEASE_SETTINGS.minSupportedVersion,
    mandatory: appRelease?.mandatory ?? Boolean(paymentSettings.forceAndroidUpdate),
    releaseNotes:
      appRelease?.releaseNotes ??
      paymentSettings.androidUpdateNotes ??
      DEFAULT_APP_RELEASE_SETTINGS.releaseNotes,
    androidChannel:
      appRelease?.androidChannel || DEFAULT_APP_RELEASE_SETTINGS.androidChannel,
    androidPlayStoreUrl:
      appRelease?.androidPlayStoreUrl ||
      DEFAULT_APP_RELEASE_SETTINGS.androidPlayStoreUrl ||
      '',
    androidApkUrl:
      appRelease?.androidApkUrl ??
      paymentSettings.androidUpdateUrl ??
      DEFAULT_APP_RELEASE_SETTINGS.androidApkUrl ??
      '',
    iosAppStoreUrl:
      appRelease?.iosAppStoreUrl || DEFAULT_APP_RELEASE_SETTINGS.iosAppStoreUrl || '',
  }));

  useEffect(() => {
    if (!appRelease) return;
    setReleaseForm({
      latestVersion:
        normalizeAppVersion(appRelease.latestVersion) ||
        normalizeAppVersion(paymentSettings.androidLatestVersion) ||
        DEFAULT_APP_RELEASE_SETTINGS.latestVersion,
      androidVersion:
        normalizeAppVersion(appRelease.androidVersion) ||
        normalizeAppVersion(appRelease.latestVersion) ||
        DEFAULT_APP_RELEASE_SETTINGS.androidVersion,
      iosVersion:
        normalizeAppVersion(appRelease.iosVersion) ||
        normalizeAppVersion(appRelease.latestVersion) ||
        DEFAULT_APP_RELEASE_SETTINGS.iosVersion,
      webVersion:
        normalizeAppVersion(appRelease.webVersion) ||
        normalizeAppVersion(appRelease.latestVersion) ||
        DEFAULT_APP_RELEASE_SETTINGS.webVersion,
      minSupportedVersion:
        normalizeAppVersion(appRelease.minSupportedVersion) ||
        DEFAULT_APP_RELEASE_SETTINGS.minSupportedVersion,
      mandatory: Boolean(appRelease.mandatory),
      releaseNotes: appRelease.releaseNotes || '',
      androidChannel: appRelease.androidChannel || 'verified_apk',
      androidPlayStoreUrl: appRelease.androidPlayStoreUrl || '',
      androidApkUrl: appRelease.androidApkUrl || '',
      iosAppStoreUrl: appRelease.iosAppStoreUrl || '',
    });
  }, [appRelease, paymentSettings.androidLatestVersion]);

  useEffect(() => {
    if (appVersionInfo) setAdminVersionInfo(appVersionInfo);
  }, [appVersionInfo]);

  useEffect(() => {
    if (iosStoreLookup) setAdminIosLookup(iosStoreLookup);
  }, [iosStoreLookup]);

  const refreshLiveReleaseDiagnostics = async () => {
    setCheckingReleaseMeta(true);
    try {
      const [cfgRes, verRes, iosRes] = await Promise.allSettled([
        fetchMobileAppConfig(true),
        fetchAppVersionInfo(true),
        fetchIosStoreLookup(),
      ]);
      if (cfgRes.status === 'fulfilled') {
        const ghVer = normalizeAppVersion(cfgRes.value.androidApkVersion);
        const ghUrl = cfgRes.value.androidApkUrl || '';
        setHostedApkMeta({
          version: ghVer,
          versionCode: cfgRes.value.androidVersionCode || 0,
          source: cfgRes.value.androidApkSource,
          releaseTag: cfgRes.value.androidReleaseTag || '',
          sizeBytes: cfgRes.value.androidApkSizeBytes || 0,
          url: ghUrl,
          available: Boolean(cfgRes.value.androidApkAvailable),
          sha256: cfgRes.value.androidApkSha256 || '',
        });
        if (cfgRes.value.androidApkSource === 'github_release' && ghVer && ghUrl.startsWith('https://github.com/')) {
          setReleaseForm((prev) =>
            prev.androidVersion === ghVer && prev.androidApkUrl === ghUrl
              ? prev
              : {
                  ...prev,
                  androidVersion: ghVer,
                  androidApkUrl: ghUrl,
                }
          );
        }
      }
      if (verRes.status === 'fulfilled' && verRes.value) {
        setAdminVersionInfo(verRes.value);
      }
      if (iosRes.status === 'fulfilled' && iosRes.value) {
        setAdminIosLookup(iosRes.value);
      }
    } finally {
      setCheckingReleaseMeta(false);
    }
  };

  useEffect(() => {
    void loadSafepayDashboardData();
    void loadPublicGatewaysStatus();
    void refreshLiveReleaseDiagnostics();
  }, []);

  // Ghar Ka Dastarkhwan Integration Status Log State
  const [gkIntegrationStatus, setGkIntegrationStatus] =
    useState<GharKaDastarkhwanIntegrationSummary | null>(null);
  const [gkIntegrationLoading, setGkIntegrationLoading] = useState(false);
  const [gkIntegrationError, setGkIntegrationError] = useState('');
  const [gkRetryingPaymentId, setGkRetryingPaymentId] = useState<string | null>(null);
  const [paymentWebhookSummary, setPaymentWebhookSummary] =
    useState<PaymentWebhookAuditSummary | null>(null);
  const [paymentWebhookError, setPaymentWebhookError] = useState('');

  const loadGharKaDastarkhwanStatus = async () => {
    setGkIntegrationLoading(true);
    setGkIntegrationError('');
    setPaymentWebhookError('');
    try {
      const [summary, webhookSummary] = await Promise.all([
        fetchGharKaDastarkhwanIntegrationStatus(),
        fetchPaymentWebhookLogs().catch((wErr) => {
          setPaymentWebhookError(
            wErr instanceof Error ? wErr.message : 'Unable to load payment webhook logs.'
          );
          return null;
        }),
      ]);
      setGkIntegrationStatus(summary);
      if (webhookSummary) setPaymentWebhookSummary(webhookSummary);
    } catch (err) {
      setGkIntegrationError(
        err instanceof Error ? err.message : 'Unable to load Ghar Ka Dastarkhwan integration status.'
      );
    } finally {
      setGkIntegrationLoading(false);
    }
  };

  useEffect(() => {
    if (tab !== 'safepay') return;
    void loadSafepayDashboardData();
    void loadPublicGatewaysStatus();
    const intervalId = window.setInterval(() => {
      void fetchSafepayTransactions()
        .then((txs) => setSafepayTxs(txs))
        .catch(() => {});
    }, 15000);
    return () => window.clearInterval(intervalId);
  }, [tab]);

  useEffect(() => {
    if (tab !== 'gateways') return;
    void loadGharKaDastarkhwanStatus();
    void loadPublicGatewaysStatus();
  }, [tab]);

  useEffect(() => {
    if (!adjustTargetUid && customers.length > 0) {
      setAdjustTargetUid(customers[0].uid);
    }
  }, [customers, adjustTargetUid]);

  const adminDefaultCurrencyCode = resolveAdminDefaultCurrencyCode(paymentSettings);
  const formatAmount =
    formatMoney ||
    ((amountPkr: number) =>
      formatMoneyFromPkr(amountPkr, adminDefaultCurrencyCode, paymentSettings));

  // Notification Broadcast Form
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMsg, setNotifMsg] = useState('');
  const [notifPrizeId, setNotifPrizeId] = useState('');
  const [notifType, setNotifType] = useState<'draw_live' | 'app_update'>('draw_live');
  const [notifyUsersOnUpdateSave, setNotifyUsersOnUpdateSave] = useState(true);

  const pendingPayments = payments.filter((p) => p.status === 'pending');
  const paidPayments = payments.filter((p) => p.status === 'paid' || p.status === 'verified');
  const pendingWalletTopups = walletTopups.filter((w) => w.status === 'pending');
  const soldTickets = tickets.filter((t) => t.status === 'confirmed' || t.status === 'won');
  const totalCollected = prizes.reduce((acc, p) => acc + p.collectedAmountPkr, 0);
  const totalSold = prizes.reduce((acc, p) => acc + p.soldTickets, 0);
  const totalPending = prizes.reduce((acc, p) => acc + p.pendingTickets, 0);

  const handleReconcilePendingTickets = async (prize: Prize) => {
    setBusyId(`reconcile_${prize.id}`);
    setFeedback('');
    try {
      const res = await reconcilePrizePendingTickets(prize, admin.uid, admin.email);
      if (res.nextPending === 0) {
        setFeedback(
          `Fixed "${prize.title}": cleared stale pending count (${res.previousPending} → 0). Confirmed sold: ${res.soldTickets}/${prize.totalTickets}.`
        );
      } else if (res.nextPending !== res.previousPending) {
        setFeedback(
          `Synced "${prize.title}": pending count updated (${res.previousPending} → ${res.nextPending}) matching ${res.pendingPaymentsCount} unverified payment(s) in Payments Queue.`
        );
      } else {
        setFeedback(
          `"${prize.title}" has ${res.pendingPaymentsCount} unverified pending payment(s) (${res.nextPending} tickets). Open Payments Queue to Approve or Reject them.`
        );
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to reconcile pending tickets.');
    } finally {
      setBusyId('');
    }
  };

  const [confirmDeleteDrawId, setConfirmDeleteDrawId] = useState<string | null>(null);
  const [confirmClearAllWinners, setConfirmClearAllWinners] = useState(false);
  const [confirmDeleteTicketId, setConfirmDeleteTicketId] = useState<string | null>(null);
  const [confirmClearAllSoldTickets, setConfirmClearAllSoldTickets] = useState(false);
  const [confirmDeletePaymentId, setConfirmDeletePaymentId] = useState<string | null>(null);
  const [confirmClearAllUsersHistory, setConfirmClearAllUsersHistory] = useState(false);
  const [ticketHistoryQuery, setTicketHistoryQuery] = useState('');

  const handleDeleteWinnerAnnouncement = async (draw: DrawResult) => {
    setBusyId(`del_draw_${draw.id}`);
    setFeedback('');
    try {
      const res = await deleteWinnerAnnouncement(draw, admin.uid, admin.email);
      setConfirmDeleteDrawId(null);
      setFeedback(
        `Deleted winner announcement for "${draw.prizeTitle}" (Ticket ${draw.winningTicketNumber})${
          res.prizeRevertedTo
            ? ` — prize reverted to ${res.prizeRevertedTo.replace('_', ' ')}.`
            : '.'
        }`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to delete winner announcement.'
      );
    } finally {
      setBusyId('');
    }
  };

  const handleClearAllWinnerHistory = async () => {
    setBusyId('clear_all_winners');
    setFeedback('');
    try {
      const res = await clearAllWinnerHistoryByAdmin(admin.uid, admin.email);
      setConfirmClearAllWinners(false);
      setConfirmDeleteDrawId(null);
      setFeedback(
        `Cleared all winner history: removed ${res.deletedDrawsCount} winner draw(s), ${res.deletedMediaCount} winner media item(s), and ${res.deletedNotificationsCount} winner notification(s).`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to clear winner history.');
    } finally {
      setBusyId('');
    }
  };

  const handleClearAllUsersHistory = async () => {
    setBusyId('clear_all_users_history');
    setFeedback('');
    try {
      const fsRes = await clearAllUsersHistoryByAdmin(admin.uid, admin.email);
      setConfirmClearAllUsersHistory(false);
      setSelectedCustomerUids([]);
      setConfirmClearSelectedUsers(false);
      setConfirmRefreshUid(null);
      setFeedback(
        `Account Refresh completed for ${fsRes.resetUsersCount} user account(s) (cleared ${fsRes.deletedDocsCount} payment/alert record(s)). All tickets, wallet balances, wallet payments, and profile details remain intact.`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to refresh user accounts right now.'
      );
    } finally {
      setBusyId('');
    }
  };

  const toggleCustomerSelection = (uid: string) => {
    setSelectedCustomerUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
    setConfirmClearSelectedUsers(false);
  };

  const toggleSelectAllCustomers = () => {
    const allIds = customers.map((c) => c.uid);
    const allSelected =
      allIds.length > 0 && allIds.every((id) => selectedCustomerUids.includes(id));
    setSelectedCustomerUids(allSelected ? [] : allIds);
    setConfirmClearSelectedUsers(false);
  };

  const handleClearSelectedUsersHistory = async (targetUsers: UserProfile[], singleUid?: string) => {
    if (targetUsers.length === 0) return;
    setBusyId(singleUid ? `refresh_user_${singleUid}` : 'clear_selected_users_history');
    setFeedback('');
    try {
      const res = await clearSelectedUsersHistoryByAdmin(targetUsers, admin.uid, admin.email);
      setConfirmClearSelectedUsers(false);
      setConfirmRefreshUid(null);
      setSelectedCustomerUids((prev) =>
        prev.filter((uid) => !targetUsers.some((u) => u.uid === uid))
      );
      const label =
        targetUsers.length === 1
          ? `"${targetUsers[0].displayName}"`
          : `${res.resetUsersCount} selected account(s)`;
      setFeedback(
        `Refreshed ${label} (cleared ${res.deletedDocsCount} payment/alert record(s)). All tickets, wallet balance, wallet payments, and profile details remain untouched.`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to refresh selected user account(s).'
      );
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteSoldTicket = async (ticket: Ticket) => {
    setBusyId(`del_tkt_${ticket.id}`);
    setFeedback('');
    try {
      await deleteSoldTicketRecordByAdmin(ticket, admin.uid, admin.email);
      setConfirmDeleteTicketId(null);
      setFeedback(`Deleted sold ticket ${ticket.ticketNumber} (${ticket.buyerDisplayName}).`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to delete sold ticket.');
    } finally {
      setBusyId('');
    }
  };

  const handleRestoreSoldTicket = async (ticket: Ticket) => {
    setBusyId(`rst_tkt_${ticket.id}`);
    setFeedback('');
    try {
      const res = await restoreSoldTicketByAdmin(ticket, admin.uid, admin.email);
      setConfirmRestoreTicketId(null);
      setFeedback(
        `Restored sold ticket ${ticket.ticketNumber} (${ticket.buyerDisplayName}) back to available pool.${
          res.refundedToWallet ? ` Refunded PKR ${ticket.pricePkr.toLocaleString('en-PK')} to wallet.` : ''
        }${res.reopenedPrize ? ' Prize reopened to Active.' : ''}`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to restore sold ticket.');
    } finally {
      setBusyId('');
    }
  };

  const handleRestoreAllActiveSoldTickets = async (activeTickets: Ticket[]) => {
    if (activeTickets.length === 0) return;
    setBusyId('restore_all_sold_tickets');
    setFeedback('');
    try {
      const res = await restoreAllActiveSoldTicketsByAdmin(activeTickets, admin.uid, admin.email);
      setConfirmRestoreAllSoldTickets(false);
      setConfirmRestoreTicketId(null);
      setFeedback(
        `Restored ${res.restoredCount} sold ticket(s) back to available inventory.${
          res.refundedCount > 0 ? ` Refunded ${res.refundedCount} wallet-paid ticket(s).` : ''
        }${res.reopenedPrizesCount > 0 ? ` Reopened ${res.reopenedPrizesCount} sold-out prize(s) to Active.` : ''}`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to restore sold tickets.');
    } finally {
      setBusyId('');
    }
  };

  const handleClearAllSoldTicketHistory = async () => {
    setBusyId('clear_all_sold_tickets');
    setFeedback('');
    try {
      const res = await clearAllSoldTicketHistoryByAdmin(admin.uid, admin.email);
      setConfirmClearAllSoldTickets(false);
      setConfirmDeleteTicketId(null);
      setFeedback(
        `Cleared post-winner sold ticket history: removed ${res.deletedTicketsCount} ticket(s) and ${res.deletedPaymentsCount} payment record(s).${
          res.keptActiveTicketsCount > 0
            ? ` Kept ${res.keptActiveTicketsCount} active-draw sold ticket(s) protected until winner announcement.`
            : ''
        }`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to clear sold ticket history.');
    } finally {
      setBusyId('');
    }
  };

  const handleDeletePaymentHistory = async (payment: Payment) => {
    setBusyId(`del_pay_${payment.id}`);
    setFeedback('');
    try {
      const res = await deletePaymentHistoryByAdmin(payment, admin.uid, admin.email);
      setConfirmDeletePaymentId(null);
      setFeedback(
        `Deleted payment record ${payment.transactionId} (${payment.userName}) and ${res.deletedTicketsCount} linked ticket(s).`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to delete payment history.');
    } finally {
      setBusyId('');
    }
  };

  const handleApproveWalletTopup = async (topup: WalletTopup) => {
    setBusyId(topup.id);
    setWalletAdminNotice(null);
    setFeedback('');
    try {
      const res = await approveWalletTopup(topup, admin.uid, admin.email);
      setFeedback(
        `Approved wallet top-up of PKR ${topup.amountPkr.toLocaleString('en-PK')} for ${topup.userName}. New balance: PKR ${res.newBalancePkr.toLocaleString('en-PK')}.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to approve wallet top-up.');
    } finally {
      setBusyId('');
    }
  };

  const handleRejectWalletTopup = async (topup: WalletTopup) => {
    setBusyId(topup.id);
    setWalletAdminNotice(null);
    setFeedback('');
    try {
      const reason =
        topupRejectReasons[topup.id] || 'Top-up transaction could not be verified on statement.';
      await rejectWalletTopup(topup, reason, admin.uid, admin.email);
      setFeedback(`Wallet top-up ${topup.transactionId} rejected.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to reject wallet top-up.');
    } finally {
      setBusyId('');
    }
  };

  const handleAdjustCustomerWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setWalletAdminNotice(null);
    const target = customers.find((c) => c.uid === adjustTargetUid);
    if (!target) {
      setWalletAdminNotice({ kind: 'error', text: 'Please select a customer account.' });
      return;
    }
    const amountNum = Math.round(Number(adjustAmount));
    if (!Number.isFinite(amountNum) || amountNum < 1 || amountNum > 10000000) {
      setWalletAdminNotice({
        kind: 'error',
        text: 'Adjustment amount must be between PKR 1 and PKR 10,000,000.',
      });
      return;
    }

    setBusyId('wallet_adjust');
    try {
      const res = await adminAdjustUserWallet({
        targetUser: target,
        action: adjustAction,
        amountPkr: amountNum,
        note: adjustNote,
        adminUid: admin.uid,
        adminEmail: admin.email,
      });
      setAdjustNote('');
      setWalletAdminNotice({
        kind: 'success',
        text: `${adjustAction === 'credit' ? 'Credited' : 'Debited'} PKR ${amountNum.toLocaleString('en-PK')} for ${target.displayName}. New balance: PKR ${res.newBalancePkr.toLocaleString('en-PK')}.`,
      });
    } catch (err) {
      setWalletAdminNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to adjust wallet balance.',
      });
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveCustomer = async (customer: UserProfile) => {
    setBusyId(customer.uid);
    setFeedback('');
    try {
      await deleteCustomerByAdmin(customer, admin.uid, admin.email);
      setConfirmRemoveUid(null);
      setFeedback(`User profile "${customer.displayName}" removed from customer directory.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to remove user.');
    } finally {
      setBusyId('');
    }
  };

  const openCreatePrize = () => {
    const activeCurr = resolveAdminDefaultCurrencyCode(gwForm);
    setEditingPrizeId(null);
    setRelaunchSourcePrize(null);
    setPCode('');
    setPTitle('');
    setPCategory('Electronics');
    setPDesc('');
    setPImageUrl('/src/assets/images/prize_flagship_tech_1794929358209.jpg');
    setRawUploadedPhotoUrl('/src/assets/images/prize_flagship_tech_1794929358209.jpg');
    setPhotoFitMode('fit');
    setPhotoFocalPosition('center');
    setPhotoZoomPercent(100);
    setPhotoOffsetX(0);
    setPhotoOffsetY(0);
    setPhotoFrameError('');
    setPInputCurrency(activeCurr);
    if (activeCurr === 'PKR') {
      setPValue('1000000');
      setPTicketPrice('1000');
    } else {
      const opt = getCurrencyOption(activeCurr);
      const valConv = convertPkrToCurrency(1000000, activeCurr, gwForm);
      const tktConv = convertPkrToCurrency(1000, activeCurr, gwForm);
      setPValue(valConv.toFixed(opt.decimals));
      setPTicketPrice(tktConv.toFixed(opt.decimals));
    }
    setPTotalTickets('100');
    setPMaxPerUser('5');
    setPSchedule('');
    setShowPrizeForm(true);
  };

  const openEditPrize = (p: Prize) => {
    const activeCurr = resolveAdminDefaultCurrencyCode(gwForm);
    setEditingPrizeId(p.id);
    setRelaunchSourcePrize(null);
    setPCode(p.code);
    setPTitle(p.title);
    setPCategory(p.category);
    setPDesc(p.description);
    setPImageUrl(p.imageUrl);
    setRawUploadedPhotoUrl(p.imageUrl);
    setPhotoFitMode('fit');
    setPhotoFocalPosition('center');
    setPhotoZoomPercent(100);
    setPhotoOffsetX(0);
    setPhotoOffsetY(0);
    setPhotoFrameError('');
    setPInputCurrency(activeCurr);
    if (activeCurr === 'PKR') {
      setPValue(String(p.prizeValuePkr));
      setPTicketPrice(String(p.ticketPricePkr));
    } else {
      const opt = getCurrencyOption(activeCurr);
      setPValue(convertPkrToCurrency(p.prizeValuePkr, activeCurr, gwForm).toFixed(opt.decimals));
      setPTicketPrice(convertPkrToCurrency(p.ticketPricePkr, activeCurr, gwForm).toFixed(opt.decimals));
    }
    setPTotalTickets(String(p.totalTickets));
    setPMaxPerUser(String(p.maxTicketsPerUser));
    setPSchedule(isoToLocalDateTimeInput(p.drawScheduledAt));
    setShowPrizeForm(true);
  };

  const openRelaunchPrize = (p: Prize) => {
    const activeCurr = resolveAdminDefaultCurrencyCode(gwForm);
    const nextCode = suggestRelaunchPrizeCode(p.code, prizes);
    setTab('prizes');
    setEditingPrizeId(null);
    setRelaunchSourcePrize(p);
    setPCode(nextCode);
    setPTitle(p.title);
    setPCategory(p.category);
    setPDesc(p.description);
    setPImageUrl(p.imageUrl || '/src/assets/images/prize_flagship_tech_1794929358209.jpg');
    setRawUploadedPhotoUrl(p.imageUrl || '/src/assets/images/prize_flagship_tech_1794929358209.jpg');
    setPhotoFitMode('fit');
    setPhotoFocalPosition('center');
    setPhotoZoomPercent(100);
    setPhotoOffsetX(0);
    setPhotoOffsetY(0);
    setPhotoFrameError('');
    setPInputCurrency(activeCurr);
    if (activeCurr === 'PKR') {
      setPValue(String(p.prizeValuePkr));
      setPTicketPrice(String(p.ticketPricePkr));
    } else {
      const opt = getCurrencyOption(activeCurr);
      setPValue(convertPkrToCurrency(p.prizeValuePkr, activeCurr, gwForm).toFixed(opt.decimals));
      setPTicketPrice(convertPkrToCurrency(p.ticketPricePkr, activeCurr, gwForm).toFixed(opt.decimals));
    }
    setPTotalTickets(String(p.totalTickets));
    setPMaxPerUser(String(p.maxTicketsPerUser));
    setPSchedule('');
    setShowPrizeForm(true);
    setFeedback(
      `Ready to edit & relaunch "${p.title}" as a brand-new prize (${nextCode}). Tickets on completed draw ${p.code} remain permanently disabled.`
    );
    window.setTimeout(() => {
      prizeFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  useEffect(() => {
    if (!relaunchPrizeRequest) return;
    openRelaunchPrize(relaunchPrizeRequest);
    onClearRelaunchRequest?.();
  }, [relaunchPrizeRequest]);

  useEffect(() => {
    return () => {
      if (photoBakeTimerRef.current !== null) {
        window.clearTimeout(photoBakeTimerRef.current);
      }
    };
  }, []);

  const applyPhotoToSelectedFrame = async (
    rawSource: string,
    nextFit: 'fit' | 'cover',
    nextFocal: 'top' | 'center' | 'bottom',
    nextZoom: number,
    nextOffsetX: number,
    nextOffsetY: number
  ) => {
    const seq = ++photoBakeSeqRef.current;
    const framedDataUrl = await fitPrizePhotoToFrameDataUrl(rawSource, {
      fitMode: nextFit,
      focalPosition: nextFocal,
      zoomPercent: nextZoom,
      offsetXPercent: nextOffsetX,
      offsetYPercent: nextOffsetY,
      frameWidth: 800,
      frameHeight: 600,
      maxBytes: 85000,
    });
    if (seq === photoBakeSeqRef.current) {
      setPImageUrl(framedDataUrl);
      setPhotoFrameError('');
    }
    return framedDataUrl;
  };

  const schedulePhotoFrameBake = (
    nextFit: 'fit' | 'cover',
    nextFocal: 'top' | 'center' | 'bottom',
    nextZoom: number,
    nextOffsetX: number,
    nextOffsetY: number,
    immediate = false
  ) => {
    setPhotoFitMode(nextFit);
    setPhotoFocalPosition(nextFocal);
    setPhotoZoomPercent(nextZoom);
    setPhotoOffsetX(nextOffsetX);
    setPhotoOffsetY(nextOffsetY);

    const source = rawUploadedPhotoUrl || pImageUrl;
    if (!source) return;

    if (photoBakeTimerRef.current !== null) {
      window.clearTimeout(photoBakeTimerRef.current);
      photoBakeTimerRef.current = null;
    }

    const run = async () => {
      try {
        await applyPhotoToSelectedFrame(
          source,
          nextFit,
          nextFocal,
          nextZoom,
          nextOffsetX,
          nextOffsetY
        );
      } catch {
        setPhotoFrameError(
          'External image blocks browser resizing; upload the photo file to adjust size.'
        );
      }
    };

    if (immediate) {
      void run();
    } else {
      photoBakeTimerRef.current = window.setTimeout(() => {
        photoBakeTimerRef.current = null;
        void run();
      }, 60);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rawDataUrl = await readFileAsDataUrl(file);
      setRawUploadedPhotoUrl(rawDataUrl);
      setPhotoZoomPercent(100);
      setPhotoOffsetX(0);
      setPhotoOffsetY(0);
      await applyPhotoToSelectedFrame(rawDataUrl, photoFitMode, photoFocalPosition, 100, 0, 0);
      setFeedback('Prize photo loaded. Adjust size or position in the frame below if needed.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to process image.');
    }
  };

  const handlePhotoFrameOptionChange = (
    nextFit: 'fit' | 'cover',
    nextFocal: 'top' | 'center' | 'bottom'
  ) => {
    const nextY = nextFocal === 'top' ? 20 : nextFocal === 'bottom' ? -20 : 0;
    schedulePhotoFrameBake(nextFit, nextFocal, 100, 0, nextFit === 'cover' ? nextY : 0, true);
  };

  const handleResetPhotoAdjustments = () => {
    schedulePhotoFrameBake('fit', 'center', 100, 0, 0, true);
  };

  const prizeValuePkrConverted = convertCurrencyToPkr(Number(pValue || 0), pInputCurrency, gwForm);
  const ticketPricePkrConverted = convertCurrencyToPkr(Number(pTicketPrice || 0), pInputCurrency, gwForm);

  const handleSavePrize = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback('');

    const totalNum = Math.floor(Number(pTotalTickets));
    const maxPerUserNum = Math.floor(Number(pMaxPerUser));
    if (!Number.isFinite(totalNum) || totalNum < 1 || totalNum > 100000) {
      setFeedback('Total tickets must be between 1 and 100,000.');
      return;
    }
    if (!Number.isFinite(maxPerUserNum) || maxPerUserNum < 1 || maxPerUserNum > totalNum) {
      setFeedback(`Max tickets per customer must be between 1 and ${totalNum}.`);
      return;
    }

    let isoSchedule = '';
    if (pSchedule.trim()) {
      const parsedDate = new Date(pSchedule);
      if (Number.isNaN(parsedDate.getTime())) {
        setFeedback('Please enter a valid scheduled draw date and time.');
        return;
      }
      isoSchedule = parsedDate.toISOString();
    }

    const cleanCodeCheck = pCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    if (
      !editingPrizeId &&
      prizes.some((pr) => pr.code.trim().toUpperCase() === cleanCodeCheck)
    ) {
      setFeedback(
        `Prize code "${cleanCodeCheck}" is already used by an existing campaign. Please enter a unique code for the new prize.`
      );
      return;
    }

    setBusyId('prize_form');
    try {
      let finalImageUrl = pImageUrl;
      if (photoBakeTimerRef.current !== null) {
        window.clearTimeout(photoBakeTimerRef.current);
        photoBakeTimerRef.current = null;
        const source = rawUploadedPhotoUrl || pImageUrl;
        if (source) {
          try {
            finalImageUrl = await applyPhotoToSelectedFrame(
              source,
              photoFitMode,
              photoFocalPosition,
              photoZoomPercent,
              photoOffsetX,
              photoOffsetY
            );
          } catch {
            finalImageUrl = pImageUrl;
          }
        }
      }
      const existing = editingPrizeId ? prizes.find((x) => x.id === editingPrizeId) : undefined;
      const isAlreadyCompleted =
        existing?.status === 'completed' || existing?.drawStatus === 'completed';
      const nextDrawStatus = isAlreadyCompleted
        ? 'completed'
        : existing?.drawStatus === 'live'
          ? 'live'
          : isoSchedule
            ? 'scheduled'
            : existing?.status === 'sold_out'
              ? 'scheduled'
              : 'pending';
      await createOrUpdatePrize(
        {
          id: editingPrizeId || undefined,
          code: pCode,
          title: pTitle,
          description: pDesc,
          category: pCategory,
          imageUrl: finalImageUrl,
          prizeValuePkr: prizeValuePkrConverted,
          ticketPricePkr: ticketPricePkrConverted,
          totalTickets: totalNum,
          maxTicketsPerUser: maxPerUserNum,
          drawScheduledAt: isoSchedule,
          status: isAlreadyCompleted ? 'completed' : existing?.status,
          drawStatus: nextDrawStatus,
          isDisabled: editingPrizeId ? (isAlreadyCompleted ? true : Boolean(existing?.isDisabled)) : false,
        },
        admin.uid,
        admin.email
      );
      const wasRelaunch = Boolean(relaunchSourcePrize && !editingPrizeId);
      const relaunchFromCode = relaunchSourcePrize?.code;
      setShowPrizeForm(false);
      setRelaunchSourcePrize(null);
      setFeedback(
        editingPrizeId
          ? 'Prize updated successfully.'
          : wasRelaunch
            ? `New prize "${pTitle.trim()}" (${pCode.trim().toUpperCase()}) relaunched and enabled for ticket sales. Completed draw ${relaunchFromCode} remains archived & disabled.`
            : 'New prize published and enabled.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save prize.');
    } finally {
      setBusyId('');
    }
  };

  const handleTogglePrizeDisabled = async (p: Prize) => {
    const nextDisabled = !Boolean(p.isDisabled);
    setBusyId(`toggle_${p.id}`);
    setFeedback('');
    try {
      await setPrizeDisabledByAdmin(p, nextDisabled, admin.uid, admin.email);
      setFeedback(
        nextDisabled
          ? `Disabled prize "${p.title}" (${p.code}). It is now hidden from ticket sales until re-enabled.`
          : `Enabled prize "${p.title}" (${p.code}). It is now live on the storefront.`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : `Unable to ${nextDisabled ? 'disable' : 'enable'} prize.`
      );
    } finally {
      setBusyId('');
    }
  };

  const handleDeletePrize = async (p: Prize) => {
    setBusyId(p.id);
    setFeedback('');
    try {
      const res = await deletePrizeByAdmin(p, admin.uid, admin.email);
      setConfirmDeletePrizeId(null);
      const extras: string[] = [];
      if (res.deletedDrawsCount > 0) extras.push(`${res.deletedDrawsCount} winner draw(s)`);
      if (res.deletedTicketsCount > 0) extras.push(`${res.deletedTicketsCount} ticket(s)`);
      if (res.deletedMediaCount > 0) extras.push(`${res.deletedMediaCount} media item(s)`);
      setFeedback(
        `Deleted prize "${p.title}"${extras.length > 0 ? ` (removed ${extras.join(', ')})` : ''}.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Cannot delete prize.');
    } finally {
      setBusyId('');
    }
  };

  const handleExportSalesCsv = () => {
    downloadCsvReport(
      `qismatdraw-sales-report-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Payment ID', 'Prize', 'Buyer', 'Phone', 'Method', 'Billing Country', 'Transaction ID', 'Tickets', 'Amount (PKR)', 'Status'],
      payments.map((p) => [
        p.id,
        p.prizeTitle,
        p.userName,
        p.userPhone,
        p.method,
        p.billingCountry || 'Pakistan',
        p.transactionId,
        p.ticketNumbers.join(' | '),
        p.amountPkr,
        p.status,
      ])
    );
  };

  const handleExportDrawsCsv = () => {
    downloadCsvReport(
      `qismatdraw-winners-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Draw ID', 'Prize', 'Winning Ticket', 'Winner', 'Eligible Pool', 'Executed At', 'Claim Status', 'Audit Digest'],
      draws.map((d) => [
        d.id,
        d.prizeTitle,
        d.winningTicketNumber,
        d.winnerDisplayName,
        d.eligibleTicketCount,
        d.executedAt,
        d.claimStatus,
        d.auditDigest,
      ])
    );
  };

  const handleExportSoldTicketsCsv = () => {
    if (soldTickets.length === 0) {
      setFeedback('No confirmed sold tickets available to export yet.');
      return;
    }

    const prizeById = new Map(prizes.map((p) => [p.id, p]));
    const paymentById = new Map(payments.map((p) => [p.id, p]));
    const customerById = new Map(customers.map((c) => [c.uid, c]));

    const sortedSoldTickets = [...soldTickets].sort((a, b) => {
      const prizeCmp = (a.prizeTitle || '').localeCompare(b.prizeTitle || '');
      if (prizeCmp !== 0) return prizeCmp;
      return (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0);
    });

    downloadCsvReport(
      `qismatdraw-sold-tickets-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Ticket ID',
        'Ticket Number',
        'Sequence #',
        'Prize Code',
        'Prize Title',
        'Ticket Price (PKR)',
        'Ticket Status',
        'User ID',
        'Buyer Name',
        'Buyer Email',
        'Buyer Phone',
        'Payment ID',
        'Transaction ID',
        'Payment Method',
        'Billing Country',
        'Issued At (PKT)',
        'Updated At (PKT)',
      ],
      sortedSoldTickets.map((t) => {
        const prize = prizeById.get(t.prizeId);
        const payment = paymentById.get(t.paymentId);
        const customer = customerById.get(t.userId);
        return [
          t.id,
          t.ticketNumber,
          t.sequenceNumber,
          prize?.code || '',
          t.prizeTitle || prize?.title || '',
          t.pricePkr,
          t.status,
          t.userId,
          customer?.displayName || t.buyerDisplayName || payment?.userName || '',
          customer?.email || '',
          customer?.phone || payment?.userPhone || '',
          t.paymentId,
          payment?.transactionId || '',
          payment?.method || '',
          payment?.billingCountry || 'Pakistan',
          formatPktDateTime(t.createdAt),
          formatPktDateTime(t.updatedAt),
        ];
      })
    );

    setFeedback(`Exported ${sortedSoldTickets.length} sold ticket record(s) to CSV.`);
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (notifTitle.trim().length < 2 || notifMsg.trim().length < 2) {
      setFeedback('Notification title and message must each be at least 2 characters.');
      return;
    }
    setBusyId('broadcast');
    setFeedback('');
    try {
      const targetUserIds = notifPrizeId
        ? Array.from(
            new Set(
              tickets
                .filter((t) => t.prizeId === notifPrizeId && t.status === 'confirmed')
                .map((t) => t.userId)
            )
          )
        : customers.map((c) => c.uid);
      if (targetUserIds.length === 0) {
        setFeedback('No eligible recipients found for that selection.');
        return;
      }
      await sendCustomBroadcastNotification(
        targetUserIds,
        notifTitle.trim(),
        notifMsg.trim(),
        notifType,
        notifType === 'app_update' ? 'app_update' : notifPrizeId,
        admin.uid,
        admin.email
      );
      setNotifTitle('');
      setNotifMsg('');
      setFeedback(
        notifType === 'app_update'
          ? `Sent app update notification to ${targetUserIds.length} user(s).`
          : `Sent announcement to ${targetUserIds.length} recipient(s).`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to send announcement.');
    } finally {
      setBusyId('');
    }
  };

  const handleUpdateClaimStatus = async (draw: DrawResult, nextStatus: ClaimStatus) => {
    setBusyId(`claim_${draw.id}`);
    setFeedback('');
    try {
      await updateDrawClaimStatus(
        draw,
        nextStatus,
        draw.claimNotes,
        admin.uid,
        admin.email,
        true
      );
      setFeedback(
        `Claim status for ticket ${draw.winningTicketNumber} updated to ${nextStatus.replace('_', ' ')}.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to update claim status.');
    } finally {
      setBusyId('');
    }
  };

  const broadcastPushRelease = async (params: {
    latestVersion: string;
    androidVersion?: string;
    iosVersion?: string;
    webVersion?: string;
    releaseNotes?: string;
    mandatory?: boolean;
    releaseId?: string;
  }): Promise<{ sentCount: number; registeredDevices: number; pushConfigured: boolean }> => {
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        return { sentCount: 0, registeredDevices: 0, pushConfigured: false };
      }
      const resp = await fetch('/api/push/broadcast-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': token,
        },
        body: JSON.stringify(params),
      });
      if (!resp.ok) {
        return { sentCount: 0, registeredDevices: 0, pushConfigured: false };
      }
      const data = (await resp.json()) as {
        sentCount?: number;
        registeredDevices?: number;
        pushConfigured?: boolean;
      };
      return {
        sentCount: Number(data.sentCount || 0),
        registeredDevices: Number(data.registeredDevices || 0),
        pushConfigured: Boolean(data.pushConfigured),
      };
    } catch {
      return { sentCount: 0, registeredDevices: 0, pushConfigured: false };
    }
  };

  const getAutoDetectedLatestVersion = (): string => {
    const candidates = [
      normalizeAppVersion(adminVersionInfo?.webVersion || ''),
      normalizeAppVersion(hostedApkMeta?.version || ''),
      normalizeAppVersion(adminIosLookup?.found ? adminIosLookup.version || '' : ''),
      normalizeAppVersion(appRelease?.latestVersion || ''),
      normalizeAppVersion(releaseForm.latestVersion || ''),
      normalizeAppVersion(getInstalledMobileAppVersion()),
    ].filter(Boolean);
    let best = candidates[0] || DEFAULT_APP_RELEASE_SETTINGS.latestVersion;
    for (const v of candidates) {
      if (compareSemver(v, best) > 0) best = v;
    }
    return best;
  };

  const handlePublishAppRelease = async (sendNotifications = true) => {
    setBusyId('publish_and_notify');
    setFeedback('');
    try {
      // Always verify the latest successful GitHub Android build before publishing.
      const liveCfg = await fetchMobileAppConfig(true);
      const hostedVer = normalizeAppVersion(liveCfg.androidApkVersion || '');
      const hostedUrl = String(liveCfg.androidApkUrl || '').trim();
      const sha256 = String(liveCfg.androidApkSha256 || '').trim();
      const sizeBytes = Number(liveCfg.androidApkSizeBytes || 0);

      setHostedApkMeta({
        version: hostedVer,
        versionCode: liveCfg.androidVersionCode || 0,
        source: liveCfg.androidApkSource,
        releaseTag: liveCfg.androidReleaseTag || '',
        sizeBytes,
        url: hostedUrl || '/downloads/qismatdraw.apk',
        available: Boolean(liveCfg.androidApkAvailable),
        sha256,
      });

      const isValidGithubReleaseUrl =
        /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/.+\.apk(?:[?#].*)?$/i.test(
          hostedUrl
        );
      const isValidSha256 = /^[a-f0-9]{64}$/i.test(sha256);

      if (!liveCfg.androidApkAvailable || !hostedVer || !hostedUrl || hostedUrl === '/') {
        setFeedback(
          'Cannot update app: no verified successful GitHub Android APK was found. Build a new signed APK in GitHub first, then click Update App.'
        );
        return;
      }

      if (
        liveCfg.androidApkSource !== 'github_release' ||
        !isValidGithubReleaseUrl ||
        !isValidSha256 ||
        sizeBytes < 1_000_000
      ) {
        setFeedback(
          'Cannot update app: the latest Android build on GitHub is missing a verified APK or checksum. Wait for a successful GitHub release before clicking Update App.'
        );
        return;
      }

      const rawNotes = releaseForm.releaseNotes.trim();
      const isStaleAutoNote =
        /^Verified Qismat Draw v\d+\.\d+\.\d+ release(?: synced automatically)?\.?$/i.test(rawNotes);
      const effectiveNotes =
        !rawNotes || isStaleAutoNote
          ? `Verified Qismat Draw v${hostedVer} release.`
          : rawNotes;

      const preservedIosVersion =
        normalizeAppVersion(appRelease?.iosVersion || releaseForm.iosVersion || '') || hostedVer;

      const published = await publishAppRelease(
        {
          ...releaseForm,
          latestVersion: hostedVer,
          androidVersion: hostedVer,
          androidApkUrl: hostedUrl,
          androidChannel:
            releaseForm.androidChannel === 'play_store' ? 'play_store' : 'verified_apk',
          androidPlayStoreUrl:
            releaseForm.androidChannel === 'play_store'
              ? releaseForm.androidPlayStoreUrl
              : '',
          iosVersion: preservedIosVersion,
          webVersion: hostedVer,
          releaseNotes: effectiveNotes,
          minSupportedVersion: normalizeAppVersion(releaseForm.minSupportedVersion) || '1.0.0',
        },
        admin.uid,
        admin.email,
        gwForm
      );

      setReleaseForm((prev) => ({
        ...prev,
        latestVersion: published.latestVersion,
        androidVersion: published.androidVersion,
        androidApkUrl: published.androidApkUrl || hostedUrl,
        webVersion: published.webVersion,
        releaseNotes: published.releaseNotes,
      }));

      setGwForm((prev) => ({
        ...prev,
        androidLatestVersion: published.androidVersion,
        androidUpdateUrl:
          published.androidApkUrl && published.androidApkUrl !== '/'
            ? published.androidApkUrl
            : hostedUrl,
        androidUpdateNotes: published.releaseNotes.slice(0, 300),
        forceAndroidUpdate: published.mandatory,
      }));

      let inAppNotified = 0;
      let pushRes = { sentCount: 0, registeredDevices: 0, pushConfigured: false };

      if (sendNotifications) {
        const eligibleUserIds = customers
          .map((c) => c.uid)
          .filter((uid) => {
            const userDevices = appUpdateStatuses.filter((s) => s.userId === uid);
            if (userDevices.length === 0) return true;
            return userDevices.some(
              (s) =>
                !s.installedVersion ||
                compareSemver(s.installedVersion, published.latestVersion) < 0
            );
          });
        if (eligibleUserIds.length > 0) {
          inAppNotified = await sendAppUpdateNotificationToUsers({
            userIds: eligibleUserIds,
            latestVersion: published.latestVersion,
            releaseId: published.publishedReleaseId,
            releaseNotes: published.releaseNotes,
            forceUpdate: published.mandatory,
            adminUid: admin.uid,
            adminEmail: admin.email,
          });
        }
        pushRes = await broadcastPushRelease({
          latestVersion: published.latestVersion,
          androidVersion: published.androidVersion,
          iosVersion: published.iosVersion,
          webVersion: published.webVersion,
          releaseNotes: published.releaseNotes,
          mandatory: published.mandatory,
          releaseId: published.publishedReleaseId,
        });
      }

      void refreshLiveReleaseDiagnostics();

      const parts = [
        `Published Qismat Draw v${published.latestVersion} (Android v${published.androidVersion} · iOS v${published.iosVersion} · Web v${published.webVersion})!`,
      ];
      if (sendNotifications) {
        parts.push(`In-app notifications sent: ${inAppNotified} (duplicates skipped automatically).`);
        if (pushRes.pushConfigured) {
          parts.push(
            `Push alerts delivered: ${pushRes.sentCount}/${pushRes.registeredDevices} registered device(s).`
          );
        }
      }
      setFeedback(parts.join(' '));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to publish app release.');
    } finally {
      setBusyId('');
    }
  };

  const handleSaveGateways = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('gateways');
    setFeedback('');
    try {
      const prevVersion =
        normalizeAppVersion(appRelease?.latestVersion || paymentSettings.androidLatestVersion) ||
        getInstalledMobileAppVersion();
      const nextVersion =
        normalizeAppVersion(releaseForm.latestVersion) ||
        normalizeAppVersion(gwForm.androidLatestVersion);

      const rawApkUrl = releaseForm.androidApkUrl || gwForm.androidUpdateUrl || '';
      const safeApkUrl = rawApkUrl === '/' ? '' : rawApkUrl;
      const requestedAndroidVersion =
        normalizeAppVersion(releaseForm.androidVersion) ||
        nextVersion ||
        gwForm.androidLatestVersion;
      const hostedVerForSave = hostedApkMeta?.available
        ? normalizeAppVersion(hostedApkMeta.version)
        : '';
      const safeAndroidVersion =
        hostedVerForSave &&
        requestedAndroidVersion &&
        compareSemver(requestedAndroidVersion, hostedVerForSave) > 0
          ? hostedVerForSave
          : requestedAndroidVersion;

      const syncedGwForm = {
        ...gwForm,
        androidLatestVersion: safeAndroidVersion,
        androidUpdateUrl: safeApkUrl,
        androidUpdateNotes: releaseForm.releaseNotes.slice(0, 300) || gwForm.androidUpdateNotes,
        forceAndroidUpdate: releaseForm.mandatory,
      };
      setGwForm(syncedGwForm);
      await updateAccountsCurrencySettings(
        {
          bankName: syncedGwForm.bankName,
          bankAccountTitle: syncedGwForm.bankAccountTitle,
          bankAccountNumber: syncedGwForm.bankAccountNumber,
          bankIban: syncedGwForm.bankIban,
          easypaisaTitle: syncedGwForm.easypaisaTitle,
          easypaisaNumber: syncedGwForm.easypaisaNumber,
          jazzcashTitle: syncedGwForm.jazzcashTitle,
          jazzcashNumber: syncedGwForm.jazzcashNumber,
          raastId: syncedGwForm.raastId,
          raastTitle: syncedGwForm.raastTitle,
          prizeCurrencyEnabled: syncedGwForm.prizeCurrencyEnabled,
          prizeCurrencyCode: syncedGwForm.prizeCurrencyCode,
          prizeCurrencyCustomRate: syncedGwForm.prizeCurrencyCustomRate,
          showAllCountryCurrencies: syncedGwForm.showAllCountryCurrencies,
          publicShareOrigin: syncedGwForm.publicShareOrigin,
        },
        admin.uid,
        admin.email,
        syncedGwForm
      );
      await updatePaymentSettingFields(
        {
          androidLatestVersion: syncedGwForm.androidLatestVersion,
          androidUpdateUrl: syncedGwForm.androidUpdateUrl,
          androidUpdateNotes: syncedGwForm.androidUpdateNotes,
          forceAndroidUpdate: syncedGwForm.forceAndroidUpdate,
        },
        admin.uid,
        admin.email,
        syncedGwForm
      );

      let publishedReleaseId = appRelease?.publishedReleaseId;
      if (nextVersion) {
        const published = await publishAppRelease(
          {
            ...releaseForm,
            latestVersion: nextVersion,
            androidVersion: safeAndroidVersion || nextVersion,
            androidApkUrl: safeApkUrl,
            iosVersion: normalizeAppVersion(releaseForm.iosVersion) || nextVersion,
            webVersion: normalizeAppVersion(releaseForm.webVersion) || nextVersion,
            minSupportedVersion: normalizeAppVersion(releaseForm.minSupportedVersion) || '1.0.0',
          },
          admin.uid,
          admin.email
        );
        publishedReleaseId = published.publishedReleaseId;
      }

      let notifiedCount = 0;
      const versionBumped = Boolean(nextVersion && compareSemver(nextVersion, prevVersion) > 0);
      if (versionBumped && notifyUsersOnUpdateSave && customers.length > 0) {
        try {
          notifiedCount = await sendAppUpdateNotificationToUsers({
            userIds: customers.map((c) => c.uid),
            latestVersion: nextVersion,
            releaseId: publishedReleaseId,
            releaseNotes: releaseForm.releaseNotes || gwForm.androidUpdateNotes,
            forceUpdate: Boolean(releaseForm.mandatory),
            adminUid: admin.uid,
            adminEmail: admin.email,
          });
          await broadcastPushRelease({
            latestVersion: nextVersion,
            androidVersion: normalizeAppVersion(releaseForm.androidVersion) || nextVersion,
            iosVersion: normalizeAppVersion(releaseForm.iosVersion) || nextVersion,
            webVersion: normalizeAppVersion(releaseForm.webVersion) || nextVersion,
            releaseNotes: releaseForm.releaseNotes,
            mandatory: releaseForm.mandatory,
            releaseId: publishedReleaseId,
          });
        } catch {
          // Non-blocking: settings are still saved and in-app update prompt remains active
        }
      }

      setFeedback(
        notifiedCount > 0
          ? `Payment options & app update v${nextVersion} saved; notification sent to ${notifiedCount} user(s).`
          : 'Payment options, receiving accounts, currency, and app update settings saved.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save payment & app settings.');
    } finally {
      setBusyId('');
    }
  };

  const handleToggleAccountVisibility = async (
    field:
      | 'showSafepay'
      | 'showCashmaal'
      | 'showVolzix'
      | 'showWallet'
      | 'showCard'
      | 'showGooglePay'
      | 'showEasypaisa'
      | 'showJazzcash'
      | 'showBankTransfer'
      | 'showRaast',
    label: string,
    nextValue: boolean
  ) => {
    const previousValue = gwForm[field];
    const snapshotForFallback = { ...gwForm, [field]: nextValue };
    pendingOptionOverridesRef.current = {
      ...pendingOptionOverridesRef.current,
      [field]: nextValue,
    };
    setGwForm((prev) => ({ ...prev, [field]: nextValue }));
    setBusyId(`toggle_${field}`);
    setFeedback('');
    setPaymentOptionNotice(null);
    try {
      const verified = await updatePaymentSettingFields(
        { [field]: nextValue },
        admin.uid,
        admin.email,
        snapshotForFallback,
        { verifyFromServer: true }
      );
      const persistedValue =
        typeof verified[field] === 'boolean' ? Boolean(verified[field]) : nextValue;
      delete pendingOptionOverridesRef.current[field];
      setGwForm((prev) => ({ ...prev, [field]: persistedValue }));
      const msg = `${label} is now ${persistedValue ? 'ON (saved & visible to customers)' : 'OFF (saved & hidden from customers)'}.`;
      setFeedback(msg);
      setPaymentOptionNotice({ kind: 'success', text: msg });
    } catch (err) {
      delete pendingOptionOverridesRef.current[field];
      setGwForm((prev) => ({ ...prev, [field]: previousValue }));
      const msg = err instanceof Error ? err.message : `Unable to update ${label} option.`;
      setFeedback(`Error: ${msg}`);
      setPaymentOptionNotice({ kind: 'error', text: msg });
    } finally {
      setBusyId('');
    }
  };

  const handleSetAllCheckoutPaymentOptions = async (mode: 'all_on' | 'recommended') => {
    const previousFlags = {
      showSafepay: gwForm.showSafepay,
      showCashmaal: gwForm.showCashmaal,
      showVolzix: gwForm.showVolzix,
      showWallet: gwForm.showWallet,
      showCard: gwForm.showCard,
      showGooglePay: gwForm.showGooglePay,
      showEasypaisa: gwForm.showEasypaisa,
      showJazzcash: gwForm.showJazzcash,
      showBankTransfer: gwForm.showBankTransfer,
      showRaast: gwForm.showRaast,
    };
    const nextFlags =
      mode === 'all_on'
        ? {
            showSafepay: true,
            showCashmaal: true,
            showVolzix: true,
            showWallet: true,
            showCard: true,
            showGooglePay: true,
            showEasypaisa: true,
            showJazzcash: true,
            showBankTransfer: true,
            showRaast: true,
          }
        : {
            showSafepay: true,
            showCashmaal: false,
            showVolzix: false,
            showWallet: true,
            showCard: true,
            showGooglePay: true,
            showEasypaisa: true,
            showJazzcash: true,
            showBankTransfer: true,
            showRaast: true,
          };
    pendingOptionOverridesRef.current = { ...nextFlags };
    const snapshotForFallback = { ...gwForm, ...nextFlags };
    setGwForm((prev) => ({ ...prev, ...nextFlags }));
    setBusyId(`batch_${mode}`);
    setFeedback('');
    setPaymentOptionNotice(null);
    try {
      await updatePaymentSettingFields(
        nextFlags,
        admin.uid,
        admin.email,
        snapshotForFallback,
        { verifyFromServer: true }
      );
      pendingOptionOverridesRef.current = {};
      const msg =
        mode === 'all_on'
          ? 'All checkout and wallet payment options turned ON and verified in database.'
          : 'Reset payment options to recommended defaults (SafePay + Wallet + Local Methods).';
      setFeedback(msg);
      setPaymentOptionNotice({ kind: 'success', text: msg });
    } catch (err) {
      pendingOptionOverridesRef.current = {};
      setGwForm((prev) => ({ ...prev, ...previousFlags }));
      const msg = err instanceof Error ? err.message : 'Unable to update payment options.';
      setFeedback(`Error: ${msg}`);
      setPaymentOptionNotice({ kind: 'error', text: msg });
    } finally {
      setBusyId('');
    }
  };

  const syncAppearanceToBackend = async (
    payload: Omit<PaymentSettings, 'updatedAt'>,
    revisionMs: number
  ): Promise<boolean> => {
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      if (!token) return false;
      const resp = await fetch('/api/appearance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-Auth': token,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...resolveAppearanceSettings({ ...payload, themeRevision: revisionMs }),
          themeRevision: revisionMs,
          updatedAtMs: revisionMs,
        }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  };

  const handleSaveAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('appearance');
    setFeedback('');
    try {
      const revisionMs = Date.now();
      const resolved = resolveAppearanceSettings({ ...gwForm, themeRevision: revisionMs });
      const normalized: Omit<PaymentSettings, 'updatedAt'> = {
        ...gwForm,
        ...resolved,
        themeRevision: revisionMs,
      };
      setGwForm(normalized);
      await updateAppearanceSettings(normalized, admin.uid, admin.email, normalized);
      saveCachedAppearanceSettings({ ...normalized, updatedAtMs: revisionMs }, revisionMs);
      applyAppearanceToDocument(normalized, { updatedAtMs: revisionMs });
      const syncedBackend = await syncAppearanceToBackend(normalized, revisionMs);
      setFeedback(
        syncedBackend
          ? 'Theme colors and typography saved and synced live to Website & Android app.'
          : 'Theme colors and typography saved live to Firestore. Backend cache will sync shortly.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save theme colors and fonts.');
    } finally {
      setBusyId('');
    }
  };

  const handleResetAppearanceDefaults = async () => {
    setBusyId('appearance_reset');
    setFeedback('');
    const previousForm = gwForm;
    const revisionMs = Date.now();
    const resetForm: Omit<PaymentSettings, 'updatedAt'> = {
      ...gwForm,
      ticketPriceColor: DEFAULT_TICKET_PRICE_COLOR,
      buyButtonColor: DEFAULT_BUY_BUTTON_COLOR,
      textColor: DEFAULT_TEXT_COLOR,
      ticketPriceFontFamily: DEFAULT_TICKET_PRICE_FONT_FAMILY,
      ticketPriceFontWeight: DEFAULT_TICKET_PRICE_FONT_WEIGHT,
      ticketPriceItalic: DEFAULT_TICKET_PRICE_ITALIC,
      ticketPriceSize: DEFAULT_TICKET_PRICE_SIZE,
      appFontStyle: DEFAULT_APP_FONT_STYLE,
      appFontScale: DEFAULT_APP_FONT_SCALE,
      appFontWeight: DEFAULT_APP_FONT_WEIGHT,
      headingFontSizePx: DEFAULT_HEADING_FONT_SIZE_PX,
      subtitleFontSizePx: DEFAULT_SUBTITLE_FONT_SIZE_PX,
      paragraphFontSizePx: DEFAULT_PARAGRAPH_FONT_SIZE_PX,
      buttonFontSizePx: DEFAULT_BUTTON_FONT_SIZE_PX,
      buttonPriceTextSizePx: DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX,
      labelFontSizePx: DEFAULT_LABEL_FONT_SIZE_PX,
      navFontSizePx: DEFAULT_NAV_FONT_SIZE_PX,
      lineHeight: DEFAULT_LINE_HEIGHT,
      letterSpacingEm: DEFAULT_LETTER_SPACING_EM,
      mobileFontScale: DEFAULT_MOBILE_FONT_SCALE,
      tabletFontScale: DEFAULT_TABLET_FONT_SCALE,
      themeRevision: revisionMs,
    };
    setGwForm(resetForm);
    try {
      await updateAppearanceSettings(resetForm, admin.uid, admin.email, resetForm);
      saveCachedAppearanceSettings({ ...resetForm, updatedAtMs: revisionMs }, revisionMs);
      applyAppearanceToDocument(resetForm, { updatedAtMs: revisionMs });
      await syncAppearanceToBackend(resetForm, revisionMs);
      setFeedback('Theme colors and typography reset to defaults across Website & Android app.');
    } catch (err) {
      setGwForm(previousForm);
      setFeedback(err instanceof Error ? err.message : 'Unable to reset theme settings.');
    } finally {
      setBusyId('');
    }
  };

  const handleCopySafepayText = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setSafepayCopiedKey(key);
      window.setTimeout(() => setSafepayCopiedKey(''), 1800);
    }
  };

  const handleGenerateSafepayTestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setSafepayNotice(null);
    const rawNum = Number(safepayTestAmount);
    const amountNum = Math.round(rawNum * 100) / 100;
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setSafepayNotice({
        kind: 'error',
        text: 'Please enter a valid custom PKR amount greater than 0.',
      });
      return;
    }
    setBusyId('safepay_test_link');
    try {
      const order = await createSafepaySession({
        isTestPayment: true,
        purpose: 'ticket',
        paymentMethod: safepayTestMethod,
        amountPkr: amountNum,
        userId: admin.uid,
        userName: admin.displayName,
        userEmail: admin.email,
        userPhone: admin.phone,
        prizeId: 'safepay_sandbox_test',
        prizeTitle: `Admin Safepay Sandbox Test (${safepayTestMethod.toUpperCase()} · PKR ${amountNum.toLocaleString('en-PK')})`,
        ticketCount: 0,
      });
      setLatestGeneratedSafepayOrder(order);
      setSafepayTxs((prev) => [order, ...prev.filter((o) => o.orderId !== order.orderId)]);
      if (safepayStatusFilter !== 'all' && safepayStatusFilter !== 'pending') {
        setSafepayStatusFilter('all');
      }
      if (safepayMethodFilter !== 'all' && safepayMethodFilter !== safepayTestMethod) {
        setSafepayMethodFilter('all');
      }
      setSafepayNotice({
        kind: 'success',
        text: `Generated Safepay Sandbox ${safepayTestMethod.toUpperCase()} test session for PKR ${amountNum.toLocaleString('en-PK')} (${order.orderId}).`,
      });
    } catch (err) {
      setSafepayNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate Safepay Sandbox link.',
      });
    } finally {
      setBusyId('');
    }
  };

  const handleVerifySafepayTx = async (tx: SafepayOrderRecord) => {
    setBusyId(`sf_verify_${tx.orderId}`);
    setSafepayNotice(null);
    try {
      const res = await verifySafepayPayment({ orderId: tx.orderId, tracker: tx.tracker });
      setSafepayTxs((prev) =>
        prev.map((item) => (item.orderId === res.order.orderId ? res.order : item))
      );

      let syncedCount = 0;
      let syncedWalletTopup = false;
      if (res.verified && res.status === 'paid') {
        if (res.order.purpose === 'wallet_topup' && res.order.topupId) {
          const topupDoc = walletTopups.find((t) => t.id === res.order.topupId);
          if (topupDoc && topupDoc.status === 'pending') {
            const out = await autoConfirmGatewayWalletTopup({
              topup: topupDoc,
              actorUid: admin.uid,
              actorEmail: admin.email,
              isAdmin: true,
            });
            syncedWalletTopup = out.confirmed;
          }
        }
        if (res.order.paymentIds.length > 0) {
          for (const pid of res.order.paymentIds) {
            const payDoc = payments.find((p) => p.id === pid);
            if (payDoc && payDoc.status === 'pending') {
              await autoConfirmGatewayPayment({
                payment: payDoc,
                actorUid: admin.uid,
                actorEmail: admin.email,
                isAdmin: true,
              });
              syncedCount++;
            }
          }
        }
      } else if (
        res.status === 'cancelled' ||
        res.status === 'failed' ||
        res.status === 'expired'
      ) {
        const reason =
          res.status === 'cancelled'
            ? 'Cancelled on Safepay Sandbox checkout.'
            : res.status === 'expired'
              ? 'Payment session expired without completion.'
              : 'Payment failed on Safepay Sandbox checkout.';
        if (res.order.purpose === 'wallet_topup' && res.order.topupId) {
          const topupDoc = walletTopups.find((t) => t.id === res.order.topupId);
          if (topupDoc && topupDoc.status === 'pending') {
            await autoRejectGatewayWalletTopup({
              topup: topupDoc,
              reason,
              actorUid: admin.uid,
              actorEmail: admin.email,
              isAdmin: true,
            });
            syncedWalletTopup = true;
          }
        }
        if (res.order.paymentIds.length > 0) {
          for (const pid of res.order.paymentIds) {
            const payDoc = payments.find((p) => p.id === pid);
            if (payDoc && payDoc.status === 'pending') {
              await autoReleaseGatewayPayment({
                payment: payDoc,
                reason,
                targetStatus: res.status,
                actorUid: admin.uid,
                actorEmail: admin.email,
                isAdmin: true,
              });
              syncedCount++;
            }
          }
        }
      }

      setSafepayNotice({
        kind: res.verified ? 'success' : 'error',
        text: res.verified
          ? `Synced PAID from Safepay (${res.safepayState})${syncedWalletTopup ? ' — wallet balance credited automatically' : ''}${syncedCount > 0 ? ` — ${syncedCount} ticket order(s) confirmed automatically` : ''}.`
          : `Safepay status for ${res.order.orderId}: ${res.status.toUpperCase()} (${res.safepayState})${res.reporterError ? ` — ${res.reporterError}` : ''}.`,
      });

      // Auto-refresh payment status 1 time after verification; if still pending, refresh 1 more time then stop
      void fetchSafepayTransactions()
        .then((txs) => setSafepayTxs(txs))
        .catch(() => {});
      if (!res.verified && res.status === 'pending') {
        window.setTimeout(() => {
          void verifySafepayPayment({ orderId: tx.orderId, tracker: tx.tracker })
            .then(async (retryRes) => {
              setSafepayTxs((prev) =>
                prev.map((item) => (item.orderId === retryRes.order.orderId ? retryRes.order : item))
              );
              if (retryRes.verified && retryRes.status === 'paid') {
                if (retryRes.order.purpose === 'wallet_topup' && retryRes.order.topupId) {
                  const topupDoc = walletTopups.find((t) => t.id === retryRes.order.topupId);
                  if (topupDoc && topupDoc.status === 'pending') {
                    await autoConfirmGatewayWalletTopup({
                      topup: topupDoc,
                      actorUid: admin.uid,
                      actorEmail: admin.email,
                      isAdmin: true,
                    });
                  }
                }
                if (retryRes.order.paymentIds.length > 0) {
                  for (const pid of retryRes.order.paymentIds) {
                    const payDoc = payments.find((p) => p.id === pid);
                    if (payDoc && payDoc.status === 'pending') {
                      await autoConfirmGatewayPayment({
                        payment: payDoc,
                        actorUid: admin.uid,
                        actorEmail: admin.email,
                        isAdmin: true,
                      });
                    }
                  }
                }
              }
            })
            .catch(() => {});
        }, 1500);
      }
    } catch (err) {
      setSafepayNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync Safepay transaction.',
      });
    } finally {
      setBusyId('');
    }
  };

  const safepayTimeframeLabel = (tf: SafepayClearTimeframe): string => {
    if (tf === 'current') return 'Current (Today)';
    if (tf === 'last_week') return 'Last Week (7 Days)';
    if (tf === 'last_month') return 'Last Month (30 Days)';
    if (tf === 'older_than_week') return 'Older than 1 Week';
    if (tf === 'older_than_month') return 'Older than 1 Month';
    return 'All Paid History';
  };

  const matchesSafepayTimeframe = (
    tx: SafepayOrderRecord,
    tf: SafepayClearTimeframe
  ): boolean => {
    if (tf === 'all') return true;
    const rawTs = tx.verifiedAt || tx.updatedAt || tx.createdAt;
    const tsMs = new Date(rawTs).getTime();
    if (!Number.isFinite(tsMs)) {
      return tf === 'older_than_week' || tf === 'older_than_month';
    }
    const DAY_MS = 24 * 60 * 60 * 1000;
    const ageMs = Math.max(0, Date.now() - tsMs);
    if (tf === 'current') return ageMs <= DAY_MS;
    if (tf === 'last_week') return ageMs <= 7 * DAY_MS;
    if (tf === 'last_month') return ageMs <= 30 * DAY_MS;
    if (tf === 'older_than_week') return ageMs > 7 * DAY_MS;
    if (tf === 'older_than_month') return ageMs > 30 * DAY_MS;
    return true;
  };

  const handleClearSafepayHistory = async (
    scope: SafepayClearScope,
    timeframe: SafepayClearTimeframe = 'all'
  ) => {
    const activeTimeframe: SafepayClearTimeframe = scope === 'paid' ? timeframe : 'all';
    setBusyId(`sf_clear_${scope}`);
    setSafepayNotice(null);
    setConfirmSafepayClearScope(null);
    try {
      const res = await clearSafepayHistory(scope, activeTimeframe);
      setSafepayTxs(res.transactions);
      if (
        latestGeneratedSafepayOrder &&
        res.clearedOrderIds.includes(latestGeneratedSafepayOrder.orderId)
      ) {
        setLatestGeneratedSafepayOrder(null);
      }

      let firestoreCleared = 0;
      const clearedIdSet = new Set(res.clearedOrderIds);
      const isUnsuccessfulStatus = (s: Payment['status']) =>
        s === 'failed' || s === 'cancelled' || s === 'expired' || s === 'rejected';
      const matchingFirestoreSafepay = payments.filter((p) => {
        const isGatewayPayment = Boolean(p.safepayOrderId) || p.method === 'safepay';
        if (!isGatewayPayment) return false;
        if (scope === 'paid') {
          if (p.status !== 'paid' && p.status !== 'verified') return false;
          return Boolean(p.safepayOrderId && clearedIdSet.has(p.safepayOrderId));
        }
        if (scope === 'pending') return p.status === 'pending';
        if (scope === 'rejected') return isUnsuccessfulStatus(p.status);
        return p.status === 'pending' || isUnsuccessfulStatus(p.status);
      });
      if (matchingFirestoreSafepay.length > 0) {
        const fsRes = await clearSafepayPaymentsHistory({
          payments: matchingFirestoreSafepay,
          scope,
          adminUid: admin.uid,
          adminEmail: admin.email,
        });
        firestoreCleared = fsRes.clearedCount;
      }

      const scopeLabel =
        scope === 'paid'
          ? `paid (${safepayTimeframeLabel(activeTimeframe)})`
          : scope === 'pending'
            ? 'in-progress'
            : scope === 'rejected'
              ? 'failed / cancelled / expired'
              : 'unpaid (in-progress, failed, cancelled, expired)';

      if (res.clearedCount === 0 && firestoreCleared === 0) {
        setSafepayNotice({
          kind: 'success',
          text: `No ${scopeLabel} Safepay records were found to clear.`,
        });
      } else {
        setSafepayNotice({
          kind: 'success',
          text: `Cleared ${res.clearedCount} ${scopeLabel} Safepay Sandbox record(s)${
            firestoreCleared > 0
              ? ` and ${firestoreCleared} linked payment history record(s)`
              : ''
          }.${
            scope === 'paid'
              ? ' All issued tickets, draws, and user wallet balances remain intact.'
              : ' Paid records were kept intact.'
          }`,
        });
      }
    } catch (err) {
      setSafepayNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to clear Safepay history.',
      });
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteSingleSafepayTx = async (tx: SafepayOrderRecord) => {
    setBusyId(`sf_del_${tx.orderId}`);
    setSafepayNotice(null);
    setConfirmSafepayDeleteOrderId(null);
    try {
      const updated = await deleteSafepayOrder(tx.orderId);
      setSafepayTxs(updated);
      if (latestGeneratedSafepayOrder?.orderId === tx.orderId) {
        setLatestGeneratedSafepayOrder(null);
      }

      const linkedPayments = payments.filter((p) => {
        const matchesOrder =
          (tx.paymentIds.length > 0 && tx.paymentIds.includes(p.id)) ||
          p.safepayOrderId === tx.orderId;
        if (!matchesOrder) return false;
        const isGateway = Boolean(p.safepayOrderId) || p.method === 'safepay';
        if (!isGateway) return false;
        if (tx.status === 'paid') {
          return p.status === 'paid' || p.status === 'verified';
        }
        return p.status !== 'paid' && p.status !== 'verified';
      });
      if (linkedPayments.length > 0) {
        await clearSafepayPaymentsHistory({
          payments: linkedPayments,
          scope: tx.status === 'paid' ? 'paid' : 'pending_and_rejected',
          adminUid: admin.uid,
          adminEmail: admin.email,
        });
      }

      setSafepayNotice({
        kind: 'success',
        text: `Removed ${tx.orderId} (${tx.status.toUpperCase()}) from Safepay Sandbox history.${
          tx.status === 'paid' ? ' Issued tickets and wallet balances remain untouched.' : ''
        }`,
      });
    } catch (err) {
      setSafepayNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to remove Safepay record.',
      });
    } finally {
      setBusyId('');
    }
  };

  const handleClearPaymentsTabSafepayHistory = async (scope: SafepayClearScope) => {
    setBusyId(`pay_sf_clear_${scope}`);
    setFeedback('');
    setConfirmPaymentsSafepayClearScope(null);
    try {
      const fsRes = await clearSafepayPaymentsHistory({
        payments,
        scope,
        adminUid: admin.uid,
        adminEmail: admin.email,
      });
      const scopeLabel =
        scope === 'pending'
          ? 'pending'
          : scope === 'rejected'
            ? 'rejected'
            : 'pending and rejected';
      setFeedback(
        fsRes.clearedCount > 0
          ? `Cleared ${fsRes.clearedCount} Safepay ${scopeLabel} payment record(s)${
              fsRes.releasedPendingCount > 0
                ? ` and released ${fsRes.releasedPendingCount} pending ticket reservation(s)`
                : ''
            }.`
          : `No Safepay ${scopeLabel} payment records to clear.`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to clear Safepay payment history.'
      );
    } finally {
      setBusyId('');
    }
  };

  const handleClearAllPaymentHistory = async () => {
    setBusyId('clear_all_payment_history');
    setFeedback('');
    setConfirmClearAllPaymentHistory(false);
    try {
      const res = await clearPaymentHistoryByAdmin(admin.uid, admin.email);
      if (res.totalDeleted === 0) {
        setFeedback(
          res.keptPendingCount > 0
            ? `No finalized payment history to clear (${res.keptPendingCount} active checkout session(s) preserved).`
            : 'No payment history records to clear.'
        );
      } else {
        setFeedback(
          `Cleared ${res.deletedPaymentsCount} payment history record(s). Wallet payments and saved payment details remain intact.${
            res.keptPendingCount > 0
              ? ` ${res.keptPendingCount} active checkout session(s) kept safe.`
              : ''
          }`
        );
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to clear payment history.');
    } finally {
      setBusyId('');
    }
  };

  const handleClearAllAlertsHistory = async () => {
    setBusyId('clear_all_alerts_history');
    setFeedback('');
    setConfirmClearAllAlertsHistory(false);
    try {
      const res = await clearAlertsHistoryByAdmin(admin.uid, admin.email);
      setFeedback(
        res.deletedAlertsCount > 0
          ? `Cleared ${res.deletedAlertsCount} alert notification(s) from history.`
          : 'No alerts history to clear.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to clear alerts history.');
    } finally {
      setBusyId('');
    }
  };

  const handleClearAuditTrail = async () => {
    setBusyId('clear_audit_trail');
    setFeedback('');
    setConfirmClearAuditTrail(false);
    try {
      const res = await clearAuditLogsByAdmin();
      setFeedback(
        res.deletedAuditLogsCount > 0
          ? `Cleared ${res.deletedAuditLogsCount} audit trail record(s).`
          : 'No audit trail records to clear.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to clear audit trail history.');
    } finally {
      setBusyId('');
    }
  };

  const handleTogglePrizeCurrency = async () => {
    const nextEnabled = !(gwForm.prizeCurrencyEnabled === true);
    const nextForm = { ...gwForm, prizeCurrencyEnabled: nextEnabled };
    setGwForm(nextForm);
    setBusyId('toggle_prize_currency');
    setFeedback('');
    try {
      await updateAccountsCurrencySettings(
        { prizeCurrencyEnabled: nextEnabled },
        admin.uid,
        admin.email,
        nextForm
      );
      const code = (nextForm.prizeCurrencyCode || 'PKR').toUpperCase();
      setFeedback(
        nextEnabled
          ? `Manual Prize Currency turned ON — prizes now display in ${code}.`
          : 'Manual Prize Currency turned OFF — prizes reverted to default PKR.'
      );
    } catch (err) {
      setGwForm(gwForm);
      setFeedback(err instanceof Error ? err.message : 'Unable to update prize currency setting.');
    } finally {
      setBusyId('');
    }
  };

  const handleToggleShowAllCurrencies = async () => {
    const nextShow = gwForm.showAllCountryCurrencies === false;
    const nextForm = { ...gwForm, showAllCountryCurrencies: nextShow };
    setGwForm(nextForm);
    setBusyId('toggle_all_currencies');
    setFeedback('');
    try {
      await updateAccountsCurrencySettings(
        { showAllCountryCurrencies: nextShow },
        admin.uid,
        admin.email,
        nextForm
      );
      setFeedback(
        nextShow
          ? 'All Countries Currency Option turned ON for customers.'
          : 'All Countries Currency Option turned OFF for customers.'
      );
    } catch (err) {
      setGwForm(gwForm);
      setFeedback(err instanceof Error ? err.message : 'Unable to update all-countries currency setting.');
    } finally {
      setBusyId('');
    }
  };

  const handleSaveCurrencySelection = async (
    nextCode: string,
    nextCustomRate = gwForm.prizeCurrencyCustomRate ?? 0
  ) => {
    const cleanCode = nextCode.toUpperCase();
    const nextForm = {
      ...gwForm,
      prizeCurrencyCode: cleanCode,
      prizeCurrencyCustomRate: nextCustomRate,
    };
    setGwForm(nextForm);
    setBusyId('save_currency_code');
    setFeedback('');
    try {
      await updateAccountsCurrencySettings(
        { prizeCurrencyCode: cleanCode, prizeCurrencyCustomRate: nextCustomRate },
        admin.uid,
        admin.email,
        nextForm
      );
      const opt = getCurrencyOption(cleanCode);
      setFeedback(
        `Prize currency updated to ${opt.code} — ${opt.country} (${opt.name})${
          nextForm.prizeCurrencyEnabled ? ' (Active).' : ' (Saved — turn ON to activate).'
        }`
      );
    } catch (err) {
      setGwForm(gwForm);
      setFeedback(err instanceof Error ? err.message : 'Unable to save selected prize currency.');
    } finally {
      setBusyId('');
    }
  };

  const handleSeedStarter = async () => {
    setBusyId('seed');
    setFeedback('');
    try {
      const seeded = await seedStarterCatalogIfEmpty(admin.uid, admin.email);
      setFeedback(
        seeded
          ? 'Starter PKR prizes and payment gateways initialized.'
          : 'Prizes already exist in catalog.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to initialize starter prizes.');
    } finally {
      setBusyId('');
    }
  };

  useEffect(() => {
    if (!showMaintEditor) {
      setMaintTitle(maintenanceSettings.title || DEFAULT_MAINTENANCE_SETTINGS.title);
      setMaintMessage(maintenanceSettings.message || DEFAULT_MAINTENANCE_SETTINGS.message);
      setMaintEstimatedReturn(maintenanceSettings.estimatedReturn || '');
    }
  }, [
    maintenanceSettings.title,
    maintenanceSettings.message,
    maintenanceSettings.estimatedReturn,
    showMaintEditor,
  ]);

  const handleToggleAppMaintenance = async (nextEnabled: boolean) => {
    setBusyId('app_maintenance');
    setMaintNotice(null);
    setConfirmStopApp(false);
    try {
      await saveMaintenanceSettings(admin.uid, admin.email, {
        enabled: nextEnabled,
        title: maintTitle,
        message: maintMessage,
        estimatedReturn: maintEstimatedReturn,
      });
      const msg = nextEnabled
        ? 'Application stopped for maintenance. Customers now see the maintenance screen.'
        : 'Application started. Qismat Draw is now live for all customers.';
      setMaintNotice({ kind: 'success', text: msg });
      setFeedback(msg);
    } catch (err) {
      setMaintNotice({
        kind: 'error',
        text: formatUserFriendlyFirebaseError(
          err,
          'Unable to update application maintenance status.'
        ),
      });
    } finally {
      setBusyId('');
    }
  };

  const handleSaveMaintenanceNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('app_maintenance_msg');
    setMaintNotice(null);
    try {
      await saveMaintenanceSettings(admin.uid, admin.email, {
        enabled: maintenanceSettings.enabled,
        title: maintTitle,
        message: maintMessage,
        estimatedReturn: maintEstimatedReturn,
      });
      setMaintNotice({
        kind: 'success',
        text: 'Maintenance notice message saved.',
      });
      setShowMaintEditor(false);
    } catch (err) {
      setMaintNotice({
        kind: 'error',
        text: formatUserFriendlyFirebaseError(err, 'Unable to save maintenance message.'),
      });
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="qd-admin-shell max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-emerald-800 mb-1">Administrator Operations</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 font-display">
            Draw & Payment Control Center
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportSoldTicketsCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Sold Tickets CSV ({soldTickets.length})
          </button>
          <button
            onClick={handleExportSalesCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Sales CSV
          </button>
          <button
            onClick={handleExportDrawsCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Draws CSV
          </button>
          {prizes.length === 0 && (
            <button
              onClick={handleSeedStarter}
              disabled={busyId === 'seed'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-900 text-white hover:bg-emerald-800 rounded-lg cursor-pointer"
            >
              Initialize Starter Prizes
            </button>
          )}
        </div>
      </div>

      {/* Application Start / Stop Maintenance Control */}
      <div
        className={`rounded-xl border p-5 space-y-4 ${
          maintenanceSettings.enabled
            ? 'bg-amber-50/80 border-amber-300'
            : 'bg-white border-zinc-200'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                maintenanceSettings.enabled
                  ? 'bg-amber-200/80 text-amber-900'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              {maintenanceSettings.enabled ? (
                <Wrench className="w-5 h-5" />
              ) : (
                <Power className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-zinc-900">
                  {maintenanceSettings.enabled
                    ? 'Application Stopped — Maintenance Mode Active'
                    : 'Application Running — Live for Customers'}
                </h2>
              </div>
              <p className="text-xs text-zinc-600 mt-1">
                {maintenanceSettings.enabled
                  ? 'Customers currently see the maintenance notice and cannot browse or purchase tickets. Admin access remains active.'
                  : 'Customers can browse draws, sign in, and purchase tickets normally. Stop the application anytime for maintenance.'}
              </p>
              {maintenanceSettings.estimatedReturn && (
                <p className="text-xs text-zinc-700 font-medium mt-1">
                  Expected return: {maintenanceSettings.estimatedReturn}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowMaintEditor((prev) => !prev)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              {showMaintEditor ? 'Hide Notice Form' : 'Edit Maintenance Notice'}
            </button>

            {maintenanceSettings.enabled ? (
              <button
                type="button"
                disabled={busyId === 'app_maintenance'}
                onClick={() => handleToggleAppMaintenance(false)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Power className="w-3.5 h-3.5" />
                {busyId === 'app_maintenance' ? 'Starting...' : 'Start Application (Go Live)'}
              </button>
            ) : confirmStopApp ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === 'app_maintenance'}
                  onClick={() => handleToggleAppMaintenance(true)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs font-bold bg-red-700 hover:bg-red-800 text-white rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  {busyId === 'app_maintenance' ? 'Stopping...' : 'Confirm Stop App'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStopApp(false)}
                  className="inline-flex items-center min-h-[40px] px-3 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busyId === 'app_maintenance'}
                onClick={() => setConfirmStopApp(true)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs font-bold bg-red-700 hover:bg-red-800 text-white rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Power className="w-3.5 h-3.5" />
                Stop Application (Maintenance)
              </button>
            )}
          </div>
        </div>

        {maintNotice && (
          <div
            className={`p-3 rounded-lg text-xs font-medium border ${
              maintNotice.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            {maintNotice.text}
          </div>
        )}

        {showMaintEditor && (
          <form
            onSubmit={handleSaveMaintenanceNotice}
            className="pt-4 border-t border-zinc-200 grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Maintenance Title
              </label>
              <input
                type="text"
                value={maintTitle}
                onChange={(e) => setMaintTitle(e.target.value)}
                maxLength={120}
                required
                placeholder="Scheduled Maintenance"
                className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Expected Return Time (Optional)
              </label>
              <input
                type="text"
                value={maintEstimatedReturn}
                onChange={(e) => setMaintEstimatedReturn(e.target.value)}
                maxLength={100}
                placeholder="e.g., Back online in 30 minutes"
                className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Customer Maintenance Message
              </label>
              <textarea
                value={maintMessage}
                onChange={(e) => setMaintMessage(e.target.value)}
                maxLength={500}
                rows={3}
                required
                placeholder="Explain why Qismat Draw is paused and when customers can return."
                className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
              />
            </div>

            <div className="md:col-span-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMaintEditor(false)}
                className="px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 rounded-lg cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={busyId === 'app_maintenance_msg'}
                className="px-4 py-2 text-xs font-bold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busyId === 'app_maintenance_msg' ? 'Saving...' : 'Save Maintenance Notice'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-5">
          <div className="text-xs text-zinc-500">Total Collected Sales</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-900 mt-1.5">
            {formatAmount(totalCollected)}
          </div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-5">
          <div className="text-xs text-zinc-500">Confirmed Sold Tickets</div>
          <div className="text-2xl font-bold font-mono-tabular text-zinc-900 mt-1.5">
            {totalSold}
          </div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-5">
          <div className="text-xs text-zinc-500">Auto-Verified Paid Orders</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-800 mt-1.5">
            {paidPayments.length}
            {pendingPayments.length > 0 ? (
              <span className="text-xs font-semibold text-amber-700 ml-2">
                ({pendingPayments.length} in checkout · {totalPending} reserved)
              </span>
            ) : null}
          </div>
        </div>
        <div className="bg-white border border-zinc-200 rounded-xl p-5">
          <div className="text-xs text-zinc-500">Completed Draws</div>
          <div className="text-2xl font-bold font-mono-tabular text-zinc-900 mt-1.5">
            {draws.length}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-xs font-medium ${
            /^(error|unable|missing|failed|enter )/i.test(feedback.trim())
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedback}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 rounded-lg w-fit">
        {[
          { id: 'payments', label: `Transactions (${payments.length})` },
          { id: 'tickets', label: `Sold Tickets (${soldTickets.length})` },
          { id: 'safepay', label: `Safepay Sandbox (${safepayTxs.length})` },
          { id: 'wallet', label: `Wallet (${pendingWalletTopups.length})` },
          { id: 'prizes', label: `Prizes (${prizes.length})` },
          { id: 'draws', label: `Draws & Winners (${draws.length})` },
          { id: 'gateways', label: 'Payment Options' },
          { id: 'appearance', label: 'Theme & Fonts' },
          { id: 'customers', label: `Customers (${customers.length})` },
          { id: 'security', label: 'Security & Password Reset' },
          { id: 'audit', label: `Audit & Alerts (${notifications.length})` },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as AdminTab)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. Automatic Payment Transactions History */}
      {tab === 'payments' && (() => {
        const isGatewayPayment = (p: Payment) =>
          Boolean(p.safepayOrderId) || p.method === 'safepay';
        const isUnsuccessfulStatus = (s: Payment['status']) =>
          s === 'failed' || s === 'cancelled' || s === 'expired' || s === 'rejected';

        const paidCount = payments.filter((p) => p.status === 'paid' || p.status === 'verified').length;
        const failedCount = payments.filter((p) => p.status === 'failed' || p.status === 'rejected').length;
        const cancelledCount = payments.filter((p) => p.status === 'cancelled').length;
        const expiredCount = payments.filter((p) => p.status === 'expired').length;
        const processingCount = payments.filter((p) => p.status === 'pending').length;

        const safepayPendingCount = payments.filter(
          (p) => isGatewayPayment(p) && p.status === 'pending'
        ).length;
        const safepayUnsuccessfulCount = payments.filter(
          (p) => isGatewayPayment(p) && isUnsuccessfulStatus(p.status)
        ).length;
        const safepayClearableTotal = safepayPendingCount + safepayUnsuccessfulCount;

        const filteredPayments = payments.filter((p) => {
          if (paymentStatusFilter === 'paid') return p.status === 'paid' || p.status === 'verified';
          if (paymentStatusFilter === 'failed') return p.status === 'failed' || p.status === 'rejected';
          if (paymentStatusFilter === 'cancelled') return p.status === 'cancelled';
          if (paymentStatusFilter === 'expired') return p.status === 'expired';
          if (paymentStatusFilter === 'pending') return p.status === 'pending';
          return true;
        });

        const getStatusBadge = (status: Payment['status']) => {
          if (status === 'paid' || status === 'verified') {
            return {
              label: 'PAID',
              cls: 'bg-emerald-50 border-emerald-200 text-emerald-800',
            };
          }
          if (status === 'failed' || status === 'rejected') {
            return {
              label: 'FAILED',
              cls: 'bg-red-50 border-red-200 text-red-700',
            };
          }
          if (status === 'cancelled') {
            return {
              label: 'CANCELLED',
              cls: 'bg-zinc-100 border-zinc-300 text-zinc-700',
            };
          }
          if (status === 'expired') {
            return {
              label: 'EXPIRED',
              cls: 'bg-orange-50 border-orange-200 text-orange-800',
            };
          }
          return {
            label: 'PROCESSING',
            cls: 'bg-amber-50 border-amber-200 text-amber-800',
          };
        };

        return (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="p-6 border-b border-zinc-200 flex flex-col gap-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-zinc-900">
                    Automatic Payment Transactions
                  </h2>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold uppercase">
                    <ShieldCheck className="w-3 h-3" />
                    Auto-Verified
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  All online gateway and Wallet payments are verified automatically by the backend. Tickets are issued only after confirmed payment verification and atomic inventory allocation; unpaid sessions expire automatically after {Math.round((safepayConfig?.checkoutTimeoutSeconds || 600) / 60)} minutes. Payment and alerts history clears automatically 1 week ({HISTORY_AUTO_CLEAR_DAYS} days) after draw announcement.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {payments.length > 0 && (
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_payment_history'}
                    onClick={() => {
                      setConfirmPaymentsSafepayClearScope(null);
                      setConfirmClearAllAlertsHistory(false);
                      setConfirmClearAllPaymentHistory(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {busyId === 'clear_all_payment_history'
                      ? 'Clearing...'
                      : 'Clear Payment History'}
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_alerts_history'}
                    onClick={() => {
                      setConfirmPaymentsSafepayClearScope(null);
                      setConfirmClearAllPaymentHistory(false);
                      setConfirmClearAllAlertsHistory(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-50 hover:bg-amber-100 disabled:opacity-45 text-amber-900 border border-amber-200 rounded-lg cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {busyId === 'clear_all_alerts_history'
                      ? 'Clearing...'
                      : `Clear Alerts History (${notifications.length})`}
                  </button>
                )}
                {safepayClearableTotal > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={safepayUnsuccessfulCount === 0 || busyId.startsWith('pay_sf_clear_')}
                      onClick={() => {
                        setConfirmClearAllPaymentHistory(false);
                        setConfirmClearAllAlertsHistory(false);
                        setConfirmPaymentsSafepayClearScope('rejected');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-50 hover:bg-red-100 disabled:opacity-45 text-red-700 border border-red-200 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Failed / Cancelled / Expired ({safepayUnsuccessfulCount})
                    </button>
                    {safepayPendingCount > 0 && (
                      <button
                        type="button"
                        disabled={busyId.startsWith('pay_sf_clear_')}
                        onClick={() => {
                          setConfirmClearAllPaymentHistory(false);
                          setConfirmClearAllAlertsHistory(false);
                          setConfirmPaymentsSafepayClearScope('pending_and_rejected');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear All Unpaid ({safepayClearableTotal})
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Transaction Status Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${payments.length})` },
                  { id: 'paid', label: `Paid (${paidCount})` },
                  { id: 'failed', label: `Failed (${failedCount})` },
                  { id: 'cancelled', label: `Cancelled (${cancelledCount})` },
                  { id: 'expired', label: `Expired (${expiredCount})` },
                  { id: 'pending', label: `Processing (${processingCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPaymentStatusFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    paymentStatusFilter === f.id
                      ? 'bg-emerald-900 text-white border-emerald-900'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {confirmClearAllPaymentHistory && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                <span>
                  Clear all {payments.length} payment history record(s)? Wallet payments, saved payment details, and confirmed tickets are never affected.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_payment_history'}
                    onClick={() => void handleClearAllPaymentHistory()}
                    className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    {busyId === 'clear_all_payment_history' ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllPaymentHistory(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {confirmClearAllAlertsHistory && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
                <span>
                  Clear all {notifications.length} alert notification(s) across user accounts? Alerts older than {HISTORY_AUTO_CLEAR_DAYS} days also clear automatically.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_alerts_history'}
                    onClick={() => void handleClearAllAlertsHistory()}
                    className="px-3 py-1.5 bg-amber-800 hover:bg-amber-900 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    {busyId === 'clear_all_alerts_history' ? 'Clearing...' : 'Confirm Clear Alerts'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllAlertsHistory(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {confirmPaymentsSafepayClearScope && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                <span>
                  {confirmPaymentsSafepayClearScope === 'rejected'
                    ? `Permanently clear ${safepayUnsuccessfulCount} failed, cancelled, or expired payment record(s) from history?`
                    : `Clear ${safepayClearableTotal} unpaid payment record(s)? Reserved tickets will be released safely. Paid records are never deleted.`}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId.startsWith('pay_sf_clear_')}
                    onClick={() =>
                      void handleClearPaymentsTabSafepayHistory(confirmPaymentsSafepayClearScope)
                    }
                    className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    {busyId.startsWith('pay_sf_clear_') ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPaymentsSafepayClearScope(null)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
          {filteredPayments.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              {payments.length === 0
                ? 'No payment transactions yet.'
                : `No transactions match the "${paymentStatusFilter}" filter.`}
            </div>
          ) : (
            <div className="divide-y divide-zinc-200">
              {filteredPayments.map((p) => {
                const badge = getStatusBadge(p.status);
                const gatewayBacked = isGatewayPayment(p);
                return (
                <div
                  key={p.id}
                  className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-zinc-900">{p.userName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-zinc-600">{p.userPhone || p.senderAccount}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize font-semibold text-zinc-700">
                        {p.method === 'wallet'
                          ? 'QismatDraw Wallet'
                          : p.method === 'safepay'
                            ? 'Safepay Sandbox (PKR)'
                            : p.method === 'card'
                              ? `Card${p.billingCountry ? ` (${p.billingCountry})` : ''}`
                              : p.method.replace('_', ' ')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {p.verifiedBy === 'gateway_auto' && (
                        <span className="text-[10px] font-semibold text-emerald-700">
                          Auto-Verified
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-zinc-900">{p.prizeTitle}</div>
                    <div className="text-xs font-mono-tabular text-zinc-600">
                      Ref: <strong className="text-zinc-900">{p.transactionId}</strong> · Tickets:{' '}
                      {p.ticketNumbers.join(', ')} · {formatPktDateTime(p.createdAt)}
                    </div>
                    {gatewayBacked && (p.safepayOrderId || p.safepayCheckoutUrl) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                        {p.safepayOrderId && (
                          <span className="font-mono-tabular text-zinc-600">
                            Order: <strong>{p.safepayOrderId}</strong>
                          </span>
                        )}
                        {p.safepayCheckoutUrl && (
                          <a
                            href={p.safepayCheckoutUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--qd-accent)] font-semibold hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Checkout Link
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setTab('safepay')}
                          className="text-emerald-800 font-semibold hover:underline cursor-pointer"
                        >
                          View in Safepay Monitor
                        </button>
                      </div>
                    )}
                    {p.receiptNote && (
                      <div className="text-xs text-zinc-500">Note: {p.receiptNote}</div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                    <div className="text-left sm:text-right mr-2">
                      <div className="text-base font-bold font-mono-tabular text-emerald-900">
                        {formatAmount(p.amountPkr)}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-zinc-500">
                        {p.ticketCount} ticket(s)
                        {adminDefaultCurrencyCode !== 'PKR' ? ` · ${formatPkr(p.amountPkr)}` : ''}
                      </div>
                    </div>

                    {p.status === 'pending' && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-50 border border-amber-200 text-amber-800 rounded-lg whitespace-nowrap">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        Auto-verifying with Safepay...
                      </span>
                    )}

                    {(() => {
                      const linkedPrize = prizes.find((pr) => pr.id === p.prizeId);
                      const hasWinnerAnnounced =
                        !linkedPrize ||
                        linkedPrize.status === 'completed' ||
                        linkedPrize.drawStatus === 'completed' ||
                        draws.some((d) => d.prizeId === p.prizeId);
                      const canDeletePayment =
                        isUnsuccessfulStatus(p.status) ||
                        ((p.status === 'paid' || p.status === 'verified') && hasWinnerAnnounced);

                      if (!canDeletePayment) {
                        if (p.status === 'pending') return null;
                        return (
                          <span
                            title="Paid transaction history is protected until the winner is announced"
                            className="inline-flex items-center px-2.5 py-2 text-[11px] font-medium text-zinc-400 whitespace-nowrap"
                          >
                            Protected
                          </span>
                        );
                      }

                      if (confirmDeletePaymentId === p.id) {
                        return (
                          <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                            <span className="text-[11px] font-bold text-red-800 whitespace-nowrap">
                              Delete record?
                            </span>
                            <button
                              type="button"
                              disabled={busyId === `del_pay_${p.id}`}
                              onClick={() => handleDeletePaymentHistory(p)}
                              className="px-2 py-1 text-[11px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded cursor-pointer whitespace-nowrap"
                            >
                              {busyId === `del_pay_${p.id}` ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === `del_pay_${p.id}`}
                              onClick={() => setConfirmDeletePaymentId(null)}
                              className="px-2 py-1 text-[11px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        );
                      }

                      return (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePaymentId(p.id)}
                          disabled={busyId === `del_pay_${p.id}`}
                          title="Delete this transaction record from history"
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-700 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      );
                    })()}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
        );
      })()}

      {/* 1a. Sold Ticket History Management */}
      {tab === 'tickets' && (() => {
        const q = ticketHistoryQuery.trim().toLowerCase();
        const prizeById = new Map(prizes.map((pr) => [pr.id, pr]));
        const drawPrizeIdSet = new Set(draws.map((d) => d.prizeId));
        const isTicketWinnerAnnounced = (ticket: Ticket) => {
          if (ticket.status === 'won') return true;
          const pr = prizeById.get(ticket.prizeId);
          return (
            !pr ||
            pr.status === 'completed' ||
            pr.drawStatus === 'completed' ||
            drawPrizeIdSet.has(ticket.prizeId)
          );
        };
        const isPrizeWinnerAnnounced = (prizeId: string) => {
          const pr = prizeById.get(prizeId);
          return (
            !pr ||
            pr.status === 'completed' ||
            pr.drawStatus === 'completed' ||
            drawPrizeIdSet.has(prizeId)
          );
        };

        const sortedSoldTickets = [...soldTickets].sort((a, b) => {
          const tB = b.createdAt?.toMillis?.() ?? 0;
          const tA = a.createdAt?.toMillis?.() ?? 0;
          return tB - tA || a.ticketNumber.localeCompare(b.ticketNumber);
        });
        const filteredSoldTickets = q
          ? sortedSoldTickets.filter(
              (t) =>
                t.ticketNumber.toLowerCase().includes(q) ||
                t.buyerDisplayName.toLowerCase().includes(q) ||
                t.prizeTitle.toLowerCase().includes(q)
            )
          : sortedSoldTickets;

        const clearableSoldTickets = soldTickets.filter(
          (t) => t.status !== 'won' && isTicketWinnerAnnounced(t)
        );
        const restorableSoldTickets = soldTickets.filter(
          (t) => t.status === 'confirmed' && !isTicketWinnerAnnounced(t)
        );
        const protectedActiveSoldTicketsCount = soldTickets.length - clearableSoldTickets.length;
        const clearablePaymentsCount = payments.filter(
          (p) => (p.status === 'verified' || p.status === 'rejected') && isPrizeWinnerAnnounced(p.prizeId)
        ).length;
        const canClearAnyHistory =
          clearableSoldTickets.length > 0 || clearablePaymentsCount > 0;

        return (
          <div className="space-y-4">
            <AdminCleanupAndTestingPanel
              admin={admin}
              prizes={prizes}
              draws={draws}
            />
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-6 border-b border-zinc-200 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Sold Ticket History ({soldTickets.length})
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Restore active sold tickets back to available inventory at any time, or clear non-winning ticket history after the prize winner is announced. Winning tickets are permanently preserved.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportSoldTicketsCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV ({soldTickets.length})
                  </button>
                  {restorableSoldTickets.length > 0 && (
                    <button
                      type="button"
                      disabled={busyId === 'restore_all_sold_tickets'}
                      onClick={() => {
                        setConfirmClearAllSoldTickets(false);
                        setConfirmRestoreAllSoldTickets(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore All Sold ({restorableSoldTickets.length})
                    </button>
                  )}
                  {(soldTickets.length > 0 || clearablePaymentsCount > 0) && (
                    <button
                      type="button"
                      disabled={busyId === 'clear_all_sold_tickets' || !canClearAnyHistory}
                      onClick={() => {
                        setConfirmRestoreAllSoldTickets(false);
                        setConfirmClearAllSoldTickets(true);
                      }}
                      title={
                        canClearAnyHistory
                          ? `Clear ${clearableSoldTickets.length} sold ticket(s) from winner-announced draws`
                          : 'Waiting for winner announcement before sold ticket history can be cleared'
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:cursor-not-allowed text-white rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {canClearAnyHistory
                        ? `Clear Completed Ticket History (${clearableSoldTickets.length})`
                        : 'Clear Available After Winner Announced'}
                    </button>
                  )}
                </div>
              </div>

              {confirmRestoreAllSoldTickets && restorableSoldTickets.length > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
                  <span>
                    Restore <strong>{restorableSoldTickets.length}</strong> active sold ticket(s) back to available campaign inventory? Sold counts will be reduced, customer ticket limits restored, and wallet-paid tickets automatically refunded to customer wallets.
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === 'restore_all_sold_tickets'}
                      onClick={() => void handleRestoreAllActiveSoldTickets(restorableSoldTickets)}
                      className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold rounded-md cursor-pointer whitespace-nowrap"
                    >
                      {busyId === 'restore_all_sold_tickets' ? 'Restoring...' : 'Confirm Restore All'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === 'restore_all_sold_tickets'}
                      onClick={() => setConfirmRestoreAllSoldTickets(false)}
                      className="px-3.5 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {confirmClearAllSoldTickets && canClearAnyHistory && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900">
                  <span>
                    Permanently clear <strong>{clearableSoldTickets.length}</strong> post-winner sold ticket(s) and{' '}
                    <strong>{clearablePaymentsCount}</strong> completed payment history record(s)?{' '}
                    {protectedActiveSoldTicketsCount > 0 ? (
                      <>
                        <strong>{protectedActiveSoldTicketsCount}</strong> active-draw ticket(s) awaiting winner announcement will remain protected.
                      </>
                    ) : (
                      <>Pending reservations remain untouched.</>
                    )}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === 'clear_all_sold_tickets'}
                      onClick={() => void handleClearAllSoldTicketHistory()}
                      className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold rounded-md cursor-pointer whitespace-nowrap"
                    >
                      {busyId === 'clear_all_sold_tickets' ? 'Clearing...' : 'Confirm Clear'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === 'clear_all_sold_tickets'}
                      onClick={() => setConfirmClearAllSoldTickets(false)}
                      className="px-3.5 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="max-w-sm">
                <input
                  type="text"
                  value={ticketHistoryQuery}
                  onChange={(e) => setTicketHistoryQuery(e.target.value)}
                  placeholder="Search ticket number, buyer name, or prize..."
                  className="w-full px-3.5 py-2 text-xs border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                />
              </div>
            </div>

            {filteredSoldTickets.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                {soldTickets.length === 0
                  ? 'No sold ticket history records.'
                  : 'No sold tickets match your search.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Ticket Number</th>
                      <th className="py-3 px-4 font-semibold">Prize Campaign</th>
                      <th className="py-3 px-4 font-semibold">Buyer</th>
                      <th className="py-3 px-4 font-semibold text-right">Price</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Issued (PKT)</th>
                      <th className="py-3 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredSoldTickets.map((t) => {
                      const buyer = customers.find((c) => c.uid === t.userId);
                      const issuedIso = t.createdAt?.toMillis?.()
                        ? new Date(t.createdAt.toMillis()).toISOString()
                        : '';
                      const canDeleteThisTicket = t.status !== 'won' && isTicketWinnerAnnounced(t);
                      return (
                        <tr key={t.id} className="hover:bg-zinc-50/70">
                          <td className="py-3 px-4 font-mono-tabular font-bold text-[var(--qd-accent)] whitespace-nowrap">
                            {t.ticketNumber}
                          </td>
                          <td className="py-3 px-4 font-medium text-zinc-900 max-w-[220px] truncate">
                            {t.prizeTitle}
                          </td>
                          <td className="py-3 px-4 text-zinc-700">
                            <div className="font-semibold text-zinc-900">{t.buyerDisplayName}</div>
                            {buyer?.phone && (
                              <div className="text-[11px] font-mono-tabular text-zinc-500">
                                {buyer.phone}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-emerald-800 whitespace-nowrap">
                            {formatAmount(t.pricePkr)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                t.status === 'won'
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {t.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-zinc-500 whitespace-nowrap">
                            {issuedIso ? formatPktDateTime(issuedIso) : '—'}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {!canDeleteThisTicket ? (
                              confirmRestoreTicketId === t.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busyId === `rst_tkt_${t.id}`}
                                    onClick={() => void handleRestoreSoldTicket(t)}
                                    className="px-2 py-1 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded cursor-pointer"
                                  >
                                    {busyId === `rst_tkt_${t.id}` ? 'Restoring...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyId === `rst_tkt_${t.id}`}
                                    onClick={() => setConfirmRestoreTicketId(null)}
                                    className="px-2 py-1 text-[11px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestoreTicketId(t.id)}
                                  disabled={busyId === `rst_tkt_${t.id}` || busyId === 'restore_all_sold_tickets'}
                                  title="Restore this sold ticket back to available campaign inventory"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-amber-200 bg-amber-50/80 hover:bg-amber-100 text-amber-800 rounded-md cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Restore
                                </button>
                              )
                            ) : confirmDeleteTicketId === t.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyId === `del_tkt_${t.id}`}
                                  onClick={() => handleDeleteSoldTicket(t)}
                                  className="px-2 py-1 text-[11px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded cursor-pointer"
                                >
                                  {busyId === `del_tkt_${t.id}` ? 'Deleting...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === `del_tkt_${t.id}`}
                                  onClick={() => setConfirmDeleteTicketId(null)}
                                  className="px-2 py-1 text-[11px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTicketId(t.id)}
                                disabled={busyId === `del_tkt_${t.id}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-700 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          </div>
        );
      })()}

      {/* 1b. Wallet Top-Ups, Customer Adjustments & Ledger */}
      {tab === 'wallet' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Wallet Top-Up Requests Queue */}
            <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl overflow-hidden">
              <div className="p-6 border-b border-zinc-200">
                <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-[var(--qd-accent)]" />
                  Wallet Top-Up Requests ({walletTopups.length})
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Approving a top-up immediately credits the customer&apos;s PKR wallet balance.
                </p>
              </div>
              {walletTopups.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500">
                  No wallet top-up requests yet.
                </div>
              ) : (
                <div className="divide-y divide-zinc-200">
                  {walletTopups.map((tp) => (
                    <div key={tp.id} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-zinc-900">{tp.userName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular text-zinc-600">
                              {tp.userPhone || tp.senderAccount}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize font-semibold text-zinc-700">
                              {tp.method === 'card'
                                ? `Card${tp.billingCountry ? ` (${tp.billingCountry})` : ''}`
                                : tp.method.replace('_', ' ')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-semibold uppercase ${
                                tp.status === 'approved'
                                  ? 'text-emerald-800'
                                  : tp.status === 'rejected'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {tp.status}
                            </span>
                          </div>
                          <div className="text-xs font-mono-tabular text-zinc-600 mt-1">
                            TID: <strong className="text-zinc-900">{tp.transactionId}</strong> · Sender:{' '}
                            {tp.senderAccount} · {formatPktDateTime(tp.createdAt)}
                          </div>
                          {tp.receiptNote && (
                            <div className="text-xs text-zinc-500 mt-0.5">Note: {tp.receiptNote}</div>
                          )}
                          {tp.rejectionReason && (
                            <div className="text-xs text-red-600 mt-0.5">
                              Reason: {tp.rejectionReason}
                            </div>
                          )}
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <div className="text-base font-bold font-mono-tabular text-emerald-900">
                            {formatAmount(tp.amountPkr)}
                          </div>
                          {adminDefaultCurrencyCode !== 'PKR' && (
                            <div className="text-[11px] font-mono-tabular text-zinc-500">
                              {formatPkr(tp.amountPkr)}
                            </div>
                          )}
                        </div>
                      </div>

                      {tp.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={topupRejectReasons[tp.id] || ''}
                            onChange={(e) =>
                              setTopupRejectReasons((prev) => ({
                                ...prev,
                                [tp.id]: e.target.value,
                              }))
                            }
                            placeholder="Rejection reason (if rejecting)"
                            className="px-2.5 py-1.5 text-xs border border-zinc-300 rounded-md w-52"
                          />
                          <button
                            type="button"
                            onClick={() => handleApproveWalletTopup(tp)}
                            disabled={busyId === tp.id}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve &amp; Credit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectWalletTopup(tp)}
                            disabled={busyId === tp.id}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Manual Customer Wallet Credit / Debit */}
            <form
              onSubmit={handleAdjustCustomerWallet}
              className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Manual Customer Wallet Credit / Debit
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Directly credit bonus funds or adjust any customer&apos;s PKR wallet balance.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Select Customer
                </label>
                <select
                  value={adjustTargetUid}
                  onChange={(e) => {
                    setAdjustTargetUid(e.target.value);
                    setWalletAdminNotice(null);
                  }}
                  className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.displayName} ({c.phone || c.email}) — Bal:{' '}
                      {formatPkr(Number(c.walletBalancePkr || 0))}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustAction('credit')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                    adjustAction === 'credit'
                      ? 'bg-emerald-900 text-white border-emerald-900'
                      : 'bg-white text-zinc-700 border-zinc-300'
                  }`}
                >
                  + Credit Wallet
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustAction('debit')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                    adjustAction === 'debit'
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-white text-zinc-700 border-zinc-300'
                  }`}
                >
                  - Debit Wallet
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Amount (PKR)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={10000000}
                  step={1}
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Reason / Reference Note
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder="e.g. Promotional credit or manual settlement"
                  className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg"
                />
              </div>

              {walletAdminNotice && (
                <div
                  className={`p-3 rounded-lg text-xs font-medium border ${
                    walletAdminNotice.kind === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {walletAdminNotice.text}
                </div>
              )}

              <button
                type="submit"
                disabled={busyId === 'wallet_adjust' || customers.length === 0}
                className="w-full py-2.5 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-lg cursor-pointer"
              >
                {busyId === 'wallet_adjust'
                  ? 'Applying Adjustment...'
                  : adjustAction === 'credit'
                    ? `Credit ${formatPkr(Math.max(0, Math.round(Number(adjustAmount) || 0)))}`
                    : `Debit ${formatPkr(Math.max(0, Math.round(Number(adjustAmount) || 0)))}`}
              </button>
            </form>
          </div>

          {/* All Wallet Transactions Ledger */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-6 border-b border-zinc-200">
              <h3 className="text-base font-bold text-zinc-900">
                Recent Wallet Ledger ({walletTransactions.length})
              </h3>
            </div>
            {walletTransactions.length === 0 ? (
              <div className="p-8 text-center text-sm text-zinc-500">
                No wallet transactions recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {walletTransactions.slice(0, 60).map((tx) => {
                  const owner = customers.find((c) => c.uid === tx.userId);
                  const isCredit =
                    tx.type === 'topup' || tx.type === 'refund' || tx.type === 'admin_credit';
                  return (
                    <div
                      key={tx.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-zinc-900">
                          {owner?.displayName || tx.userId}{' '}
                          <span className="font-normal text-zinc-500">· {tx.description}</span>
                        </div>
                        <div className="text-[11px] font-mono-tabular text-zinc-500">
                          {tx.type.toUpperCase()} · Ref: {tx.referenceId} ·{' '}
                          {formatPktDateTime(tx.createdAt)}
                        </div>
                      </div>
                      <div className="text-left sm:text-right shrink-0">
                        <div
                          className={`font-mono-tabular font-bold ${
                            isCredit ? 'text-emerald-800' : 'text-zinc-900'
                          }`}
                        >
                          {isCredit ? '+' : '-'}
                          {formatAmount(tx.amountPkr)}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-zinc-400">
                          {formatPkr(tx.balanceBeforePkr)} → {formatPkr(tx.balanceAfterPkr)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. Prize Management */}
      {tab === 'prizes' && (
        <div className="space-y-6">
          {/* Manual Prize Currency & All-Countries Currency Control */}
          <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-100 pb-4">
              <div className="flex items-start gap-2.5">
                <Globe className="w-5 h-5 text-[var(--qd-accent)] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-bold text-zinc-900">
                    Prize Currency &amp; All Countries Currency Settings
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Manually turn prize currency override ON/OFF, pick any world country&apos;s currency, and control whether customers see the all-countries currency selector.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === 'toggle_prize_currency'}
                  onClick={handleTogglePrizeCurrency}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    gwForm.prizeCurrencyEnabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                      : 'bg-zinc-100 border-zinc-300 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  Prize Currency: {gwForm.prizeCurrencyEnabled ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  disabled={busyId === 'toggle_all_currencies'}
                  onClick={handleToggleShowAllCurrencies}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    gwForm.showAllCountryCurrencies !== false
                      ? 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-[var(--qd-accent)] hover:bg-[var(--qd-accent-soft-hover)]'
                      : 'bg-zinc-100 border-zinc-300 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  All Countries Option: {gwForm.showAllCountryCurrencies !== false ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-end">
              <div className="sm:col-span-6">
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Manual Prize Currency (All Countries)
                </label>
                <select
                  value={gwForm.prizeCurrencyCode || 'PKR'}
                  onChange={(e) => handleSaveCurrencySelection(e.target.value)}
                  disabled={busyId === 'save_currency_code'}
                  className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-buy-btn)]"
                >
                  {WORLD_CURRENCIES.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {cur.code} — {cur.country} ({cur.name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Custom PKR Rate (Optional, 0 = Market Ref:{' '}
                  {getCurrencyOption(gwForm.prizeCurrencyCode).pkrPerUnit})
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  step="any"
                  value={gwForm.prizeCurrencyCustomRate ?? 0}
                  onChange={(e) =>
                    setGwForm({
                      ...gwForm,
                      prizeCurrencyCustomRate: Math.min(
                        100000,
                        Math.max(0, Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="button"
                  disabled={busyId === 'save_currency_code'}
                  onClick={() =>
                    handleSaveCurrencySelection(
                      gwForm.prizeCurrencyCode || 'PKR',
                      gwForm.prizeCurrencyCustomRate ?? 0
                    )
                  }
                  className="w-full px-3.5 py-2 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Apply Rate
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-zinc-900">Prize Inventory & Schedules</h2>
            <button
              onClick={openCreatePrize}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-900 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add New Prize
            </button>
          </div>

          {showPrizeForm && (
            <form
              ref={prizeFormRef}
              onSubmit={handleSavePrize}
              className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-base font-bold text-zinc-900">
                  {relaunchSourcePrize
                    ? 'Edit & Relaunch New Prize'
                    : editingPrizeId
                      ? 'Edit Prize Details'
                      : 'Create New Prize'}
                </h3>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-zinc-600 whitespace-nowrap">
                    Input Currency:
                  </label>
                  <select
                    value={pInputCurrency}
                    onChange={(e) => setPInputCurrency(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-semibold bg-zinc-50 border border-zinc-300 rounded-lg max-w-[210px]"
                  >
                    {WORLD_CURRENCIES.map((cur) => (
                      <option key={cur.code} value={cur.code}>
                        {cur.code} — {cur.country}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {relaunchSourcePrize && (
                <div className="p-3.5 rounded-lg bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] text-xs text-zinc-900 flex items-start gap-2.5">
                  <RotateCcw className="w-4 h-4 text-[var(--qd-accent)] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">
                      Relaunching from completed draw {relaunchSourcePrize.code}:
                    </span>{' '}
                    Tickets on the completed draw remain permanently disabled and its winner proof stays archived. Edit any details below and click{' '}
                    <strong>Relaunch New Prize</strong> to publish a fresh active campaign with 0 sold tickets.
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Prize Code (Alphanumeric)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={12}
                    value={pCode}
                    onChange={(e) => setPCode(e.target.value.toUpperCase())}
                    placeholder="SUV02"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Prize Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={pTitle}
                    onChange={(e) => setPTitle(e.target.value)}
                    placeholder="e.g. Honda Civic RS Turbo 2026"
                    className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Category</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Prize Value ({pInputCurrency})
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="any"
                    value={pValue}
                    onChange={(e) => setPValue(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                  {pInputCurrency !== 'PKR' && (
                    <div className="text-[11px] font-mono-tabular text-zinc-500 mt-0.5">
                      Base: {formatPkr(prizeValuePkrConverted)}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Ticket Price ({pInputCurrency})
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="any"
                    value={pTicketPrice}
                    onChange={(e) => setPTicketPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                  {pInputCurrency !== 'PKR' && (
                    <div className="text-[11px] font-mono-tabular text-zinc-500 mt-0.5">
                      Base: {formatPkr(ticketPricePkrConverted)}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Total Tickets
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={100000}
                    value={pTotalTickets}
                    onChange={(e) => setPTotalTickets(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Max Tickets / Customer
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={Math.max(1, Number(pTotalTickets) || 1)}
                    value={pMaxPerUser}
                    onChange={(e) => setPMaxPerUser(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">
                    Optional Manual Draw Schedule (Leave empty for auto 1-week schedule on sellout)
                  </label>
                  <input
                    type="datetime-local"
                    value={pSchedule}
                    onChange={(e) => setPSchedule(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Prize Description
                </label>
                <textarea
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={3}
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
                />
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Image Path / URL
                    </label>
                    <input
                      type="text"
                      required
                      value={pImageUrl}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRawUploadedPhotoUrl(val);
                        setPImageUrl(val);
                        setPhotoZoomPercent(100);
                        setPhotoOffsetX(0);
                        setPhotoOffsetY(0);
                        setPhotoFrameError('');
                      }}
                      className="w-full px-3 py-2 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border border-zinc-300 rounded-lg bg-zinc-50 hover:bg-zinc-100 cursor-pointer">
                      <Upload className="w-4 h-4" />
                      Upload Prize Photo
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* Live Selected Photo Frame Preview & Manual Size/Position Controls */}
                <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex flex-col md:flex-row gap-5 items-start">
                  <div className="w-full sm:w-64 shrink-0">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-600 mb-1.5">
                      <span>Selected Frame Preview (4:3)</span>
                      <span className="text-zinc-400">Drag to move</span>
                    </div>
                    <div
                      onPointerDown={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        photoDragStartRef.current = {
                          pointerId: e.pointerId,
                          clientX: e.clientX,
                          clientY: e.clientY,
                          startOffsetX: photoOffsetX,
                          startOffsetY: photoOffsetY,
                          width: Math.max(1, rect.width),
                          height: Math.max(1, rect.height),
                        };
                      }}
                      onPointerMove={(e) => {
                        const drag = photoDragStartRef.current;
                        if (!drag || drag.pointerId !== e.pointerId) return;
                        const dxPct = Math.round(((e.clientX - drag.clientX) / drag.width) * 100);
                        const dyPct = Math.round(((e.clientY - drag.clientY) / drag.height) * 100);
                        const nextX = Math.max(-50, Math.min(50, drag.startOffsetX + dxPct));
                        const nextY = Math.max(-50, Math.min(50, drag.startOffsetY + dyPct));
                        schedulePhotoFrameBake(
                          photoFitMode,
                          photoFocalPosition,
                          photoZoomPercent,
                          nextX,
                          nextY
                        );
                      }}
                      onPointerUp={() => {
                        photoDragStartRef.current = null;
                      }}
                      onPointerCancel={() => {
                        photoDragStartRef.current = null;
                      }}
                      className="touch-none select-none cursor-grab active:cursor-grabbing"
                    >
                      <PrizePhotoFrame
                        src={pImageUrl}
                        alt={pTitle || 'Prize preview'}
                        fallbackTitle={pTitle || 'Selected Prize Photo'}
                        aspectClassName="aspect-[4/3]"
                        roundedClassName="rounded-xl"
                        fitMode="fit"
                      >
                        <div className="absolute top-2 left-2 z-10 bg-white/95 px-2 py-0.5 rounded text-[10px] font-semibold text-zinc-800 border border-zinc-200/70">
                          {pCategory || 'Prize'}
                        </div>
                      </PrizePhotoFrame>
                    </div>
                    <div className="flex justify-center -mt-3 relative z-10 pointer-events-none">
                      <span className="bg-[#F43F5E] text-white font-display font-extrabold text-[10px] tracking-wider px-4 py-0.5 rounded-full shadow-xs">
                        WIN
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 w-full space-y-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-zinc-900">
                          Manual Photo Size &amp; Frame Adjustment
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-0.5">
                          Zoom smaller or larger, adjust position, or drag directly inside the frame.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetPhotoAdjustments}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    </div>

                    {/* Quick Fit Presets */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handlePhotoFrameOptionChange('fit', 'center')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                          photoFitMode === 'fit'
                            ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                            : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                        }`}
                      >
                        Fit Full Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePhotoFrameOptionChange('cover', photoFocalPosition)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                          photoFitMode === 'cover'
                            ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                            : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                        }`}
                      >
                        Fill Frame (Crop)
                      </button>
                    </div>

                    {/* Manual Size / Zoom Slider */}
                    <div className="bg-white border border-zinc-200 rounded-lg p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="prize-photo-size-slider"
                          className="text-[11px] font-semibold text-zinc-700"
                        >
                          Photo Size (Zoom)
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              schedulePhotoFrameBake(
                                photoFitMode,
                                photoFocalPosition,
                                Math.max(40, photoZoomPercent - 10),
                                photoOffsetX,
                                photoOffsetY,
                                true
                              )
                            }
                            aria-label="Decrease photo size"
                            className="w-6 h-6 rounded border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-12 text-center font-mono-tabular font-bold text-zinc-900">
                            {photoZoomPercent}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              schedulePhotoFrameBake(
                                photoFitMode,
                                photoFocalPosition,
                                Math.min(250, photoZoomPercent + 10),
                                photoOffsetX,
                                photoOffsetY,
                                true
                              )
                            }
                            aria-label="Increase photo size"
                            className="w-6 h-6 rounded border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <input
                        id="prize-photo-size-slider"
                        type="range"
                        min={40}
                        max={250}
                        step={5}
                        value={photoZoomPercent}
                        onChange={(e) =>
                          schedulePhotoFrameBake(
                            photoFitMode,
                            photoFocalPosition,
                            Number(e.target.value),
                            photoOffsetX,
                            photoOffsetY
                          )
                        }
                        className="w-full accent-[var(--qd-buy-btn)] cursor-pointer"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <div className="flex items-center justify-between text-[11px] text-zinc-600 mb-1">
                            <label htmlFor="prize-photo-x-slider">Left / Right</label>
                            <span className="font-mono-tabular font-semibold">
                              {photoOffsetX > 0 ? `+${photoOffsetX}%` : `${photoOffsetX}%`}
                            </span>
                          </div>
                          <input
                            id="prize-photo-x-slider"
                            type="range"
                            min={-50}
                            max={50}
                            step={2}
                            value={photoOffsetX}
                            onChange={(e) =>
                              schedulePhotoFrameBake(
                                photoFitMode,
                                photoFocalPosition,
                                photoZoomPercent,
                                Number(e.target.value),
                                photoOffsetY
                              )
                            }
                            className="w-full accent-[var(--qd-buy-btn)] cursor-pointer"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[11px] text-zinc-600 mb-1">
                            <label htmlFor="prize-photo-y-slider">Up / Down</label>
                            <span className="font-mono-tabular font-semibold">
                              {photoOffsetY > 0 ? `+${photoOffsetY}%` : `${photoOffsetY}%`}
                            </span>
                          </div>
                          <input
                            id="prize-photo-y-slider"
                            type="range"
                            min={-50}
                            max={50}
                            step={2}
                            value={photoOffsetY}
                            onChange={(e) =>
                              schedulePhotoFrameBake(
                                photoFitMode,
                                photoFocalPosition,
                                photoZoomPercent,
                                photoOffsetX,
                                Number(e.target.value)
                              )
                            }
                            className="w-full accent-[var(--qd-buy-btn)] cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>

                    {photoFrameError && (
                      <div className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                        {photoFrameError}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={busyId === 'prize_form'}
                  className="px-5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {busyId === 'prize_form'
                    ? 'Saving...'
                    : relaunchSourcePrize
                      ? 'Relaunch New Prize'
                      : 'Save Prize'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPrizeForm(false);
                    setRelaunchSourcePrize(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-zinc-700 border border-zinc-300 rounded-lg hover:bg-zinc-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-zinc-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
                <tr>
                  <th className="py-3 px-4 font-semibold">Prize</th>
                  <th className="py-3 px-4 font-semibold text-right">Ticket Price</th>
                  <th className="py-3 px-4 font-semibold text-right">Sold / Pending / Total</th>
                  <th className="py-3 px-4 font-semibold text-right">Collected</th>
                  <th className="py-3 px-4 font-semibold">Draw Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {[...prizes]
                  .sort((a, b) => {
                    const soldOutRank = (item: Prize) => {
                      const rem = item.totalTickets - item.soldTickets;
                      if (item.status === 'completed') return 2;
                      if (item.status === 'sold_out' || item.status === 'draw_scheduled' || rem <= 0) {
                        return 1;
                      }
                      return 0;
                    };
                    return soldOutRank(a) - soldOutRank(b);
                  })
                  .map((p) => {
                    const prizePendingPayments = pendingPayments.filter(
                      (pay) => pay.prizeId === p.id
                    );
                    const isWinnerAnnouncedRow =
                      p.status === 'completed' ||
                      p.drawStatus === 'completed' ||
                      draws.some((d) => d.prizeId === p.id);
                    const isSoldOutRow =
                      p.status === 'sold_out' ||
                      p.status === 'draw_scheduled' ||
                      isWinnerAnnouncedRow ||
                      p.drawStatus === 'scheduled' ||
                      (p.totalTickets > 0 && p.soldTickets >= p.totalTickets);
                    const isDisabledRow = Boolean(p.isDisabled) || isWinnerAnnouncedRow;
                    const hasStalePending = p.pendingTickets > 0;
                    return (
                  <tr
                    key={p.id}
                    className={
                      isDisabledRow
                        ? 'bg-zinc-100/70 hover:bg-zinc-100'
                        : isSoldOutRow
                          ? 'bg-zinc-50/70 hover:bg-zinc-100/60'
                          : 'hover:bg-zinc-50/60'
                    }
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <PrizePhotoFrame
                          src={p.imageUrl}
                          alt={p.title}
                          aspectClassName="w-14 aspect-[4/3]"
                          roundedClassName="rounded-lg"
                          fitMode="fit"
                          className={`shrink-0 ${isDisabledRow ? 'opacity-65 grayscale-[30%]' : ''}`}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-zinc-900 truncate">{p.title}</div>
                          <div className="font-mono-tabular text-[11px] text-zinc-500">
                            {p.code} · {p.category} · Max {p.maxTicketsPerUser}/user
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                      {formatAmount(p.ticketPricePkr)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <div>
                        <span className="text-emerald-800 font-semibold">{p.soldTickets}</span> /{' '}
                        <span className="text-amber-700">
                          {isSoldOutRow ? 0 : p.pendingTickets}
                        </span>{' '}
                        / {p.totalTickets}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1 mt-1">
                        {isWinnerAnnouncedRow ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold uppercase tracking-wide">
                            Winner Announced · Auto-Disabled
                          </span>
                        ) : p.isDisabled ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-700 border border-zinc-300 text-[10px] font-bold uppercase tracking-wide">
                            Disabled
                          </span>
                        ) : isSoldOutRow ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-bold uppercase tracking-wide">
                            Sold Out
                          </span>
                        ) : (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold uppercase tracking-wide">
                            Enabled
                          </span>
                        )}
                        {hasStalePending && (
                          <button
                            type="button"
                            disabled={busyId === `reconcile_${p.id}`}
                            onClick={() => handleReconcilePendingTickets(p)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-bold cursor-pointer disabled:opacity-60"
                            title="Clear stale pending ticket count from Firestore"
                          >
                            <RefreshCw className="w-2.5 h-2.5" />
                            {busyId === `reconcile_${p.id}`
                              ? 'Fixing...'
                              : `Fix +${p.pendingTickets} Pending`}
                          </button>
                        )}
                        {!isSoldOutRow && prizePendingPayments.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setTab('payments')}
                            className="inline-block px-2 py-0.5 rounded bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] border border-[var(--qd-accent-border)] text-[10px] font-bold cursor-pointer"
                          >
                            Review {prizePendingPayments.length} Pending
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold">
                      {formatAmount(p.collectedAmountPkr)}
                    </td>
                    <td className="py-3 px-4 capitalize">
                      <div className="font-medium text-zinc-800">{p.drawStatus}</div>
                      {p.drawScheduledAt && (
                        <div className="text-[11px] text-zinc-500 font-mono-tabular">
                          {formatPktDateTime(p.drawScheduledAt)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {!isWinnerAnnouncedRow ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTogglePrizeDisabled(p)}
                              disabled={busyId === `toggle_${p.id}`}
                              title={
                                p.isDisabled
                                  ? 'Enable prize so customers can view and buy tickets'
                                  : 'Disable prize to pause sales and hide from storefront'
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                p.isDisabled
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-300'
                              }`}
                            >
                              <Power className="w-3 h-3" />
                              {busyId === `toggle_${p.id}`
                                ? 'Saving...'
                                : p.isDisabled
                                  ? 'Enable'
                                  : 'Disable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditPrize(p)}
                              className="p-1.5 text-zinc-600 hover:text-zinc-900 border border-zinc-200 rounded-md cursor-pointer"
                              title="Edit Prize"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openRelaunchPrize(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-md cursor-pointer whitespace-nowrap"
                            title="Edit details and relaunch as a brand-new enabled prize"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Edit & Relaunch
                          </button>
                        )}
                        {confirmDeletePrizeId === p.id ? (
                          <div className="inline-flex items-center gap-1 bg-red-50 border border-red-200 rounded-md px-2 py-1">
                            <span className="text-[10px] font-bold text-red-800 whitespace-nowrap">
                              {p.status === 'completed'
                                ? 'Delete winner prize?'
                                : p.soldTickets > 0 || p.pendingTickets > 0
                                  ? 'Delete sold prize?'
                                  : 'Delete prize?'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeletePrize(p)}
                              disabled={busyId === p.id}
                              className="px-2 py-1 text-[10px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded cursor-pointer whitespace-nowrap"
                            >
                              {busyId === p.id ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePrizeId(null)}
                              disabled={busyId === p.id}
                              className="px-1.5 py-1 text-[10px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePrizeId(p.id)}
                            disabled={busyId === p.id}
                            className="p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 border border-red-200 rounded-md cursor-pointer"
                            title={
                              p.status === 'completed'
                                ? 'Delete Winner Prize & Record'
                                : p.soldTickets > 0 || p.pendingTickets > 0
                                  ? 'Delete Sold Prize & Tickets'
                                  : 'Delete Prize'
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {p.status === 'completed' || p.drawStatus === 'completed' ? (
                          <button
                            type="button"
                            onClick={() => {
                              const matchedDraw = draws.find((d) => d.prizeId === p.id);
                              if (onOpenWinnersWindow) {
                                onOpenWinnersWindow(matchedDraw?.id ?? null);
                              } else {
                                onOpenLiveDraw(p.id);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md cursor-pointer whitespace-nowrap"
                          >
                            <Trophy className="w-3 h-3 text-amber-300" />
                            Winners Window
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenLiveDraw(p.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-zinc-900 text-white rounded-md hover:bg-zinc-800 cursor-pointer whitespace-nowrap"
                          >
                            <Radio className="w-3 h-3 text-amber-300" />
                            Start Live Draw
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Draws, Prize Delivery Claims & Notifications */}
      {tab === 'draws' && (() => {
        const runnablePrizes = prizes
          .filter(
            (pr) =>
              pr.status !== 'cancelled' &&
              pr.status !== 'completed' &&
              pr.drawStatus !== 'completed' &&
              !draws.some((d) => d.prizeId === pr.id)
          )
          .sort((a, b) => (b.soldTickets || 0) - (a.soldTickets || 0));
        return (
        <div className="space-y-6">
          <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Start Live Draw Online &amp; Reveal Winner ({runnablePrizes.length})
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Start a live online draw for any active, scheduled, or sold-out prize anytime without waiting for sell-out or countdown.
                </p>
              </div>
            </div>
            {runnablePrizes.length === 0 ? (
              <div className="py-4 text-xs text-zinc-500">
                No active prizes available to draw right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {runnablePrizes.map((pr) => (
                  <div
                    key={pr.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg border border-zinc-200 bg-zinc-50/60"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-zinc-900 truncate">{pr.title}</div>
                      <div className="text-[11px] font-mono-tabular text-zinc-600 mt-0.5">
                        {pr.code} · {pr.soldTickets}/{pr.totalTickets} sold
                        {pr.drawStatus === 'live' ? ' · LIVE NOW' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenLiveDraw(pr.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-zinc-950 text-[11px] font-extrabold cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
                    >
                      <Radio className="w-3.5 h-3.5 text-rose-700" />
                      <span>Start Live Draw Online</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Completed Draws &amp; Winner History ({draws.length})
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Update prize delivery statuses, delete individual winner records, or clear the entire winner history.
                </p>
              </div>
              {draws.length > 0 && (
                <button
                  type="button"
                  disabled={busyId === 'clear_all_winners'}
                  onClick={() => setConfirmClearAllWinners(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete All Winner History
                </button>
              )}
            </div>

            {confirmClearAllWinners && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-red-900">
                <span>
                  Permanently delete all <strong>{draws.length}</strong> winner draw record(s) and linked winner photos/videos from history?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_winners'}
                    onClick={() => void handleClearAllWinnerHistory()}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold rounded-md cursor-pointer whitespace-nowrap"
                  >
                    {busyId === 'clear_all_winners' ? 'Deleting...' : 'Confirm Delete All'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_winners'}
                    onClick={() => setConfirmClearAllWinners(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {draws.length === 0 ? (
              <div className="py-8 text-center text-sm text-zinc-500">
                No draws executed yet. Use the Prize Draw Room to run a live CSPRNG draw.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {draws.map((d) => {
                  const winnerCustomer = customers.find((c) => c.uid === d.winnerUserId);
                  const fallbackCode =
                    d.winningTicketNumber.split('-')[1] ||
                    d.prizeTitle.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) ||
                    'PRZ';
                  const sourcePrize: Prize =
                    prizes.find((pr) => pr.id === d.prizeId) ?? {
                      id: d.prizeId,
                      code: fallbackCode,
                      title: d.prizeTitle,
                      description: `New campaign relaunched from completed draw ${fallbackCode} (${d.prizeTitle}).`,
                      category: 'Electronics',
                      imageUrl:
                        d.prizeImageUrl || '/src/assets/images/prize_flagship_tech_1794929358209.jpg',
                      prizeValuePkr: d.prizeValuePkr || 1000000,
                      ticketPricePkr: d.ticketPricePkr || 1000,
                      totalTickets: Math.max(1, d.totalTickets || d.eligibleTicketCount || 100),
                      soldTickets: d.eligibleTicketCount || 0,
                      pendingTickets: 0,
                      collectedAmountPkr: 0,
                      nextSequenceNumber: 1,
                      maxTicketsPerUser: 5,
                      status: 'completed',
                      drawStatus: 'completed',
                      drawScheduledAt: '',
                      createdBy: admin.uid,
                    };
                  return (
                    <div key={d.id} className="py-4 space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-zinc-900">
                              {d.prizeTitle}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold uppercase tracking-wide">
                              Tickets Disabled
                            </span>
                          </div>
                          <div className="text-xs font-mono-tabular text-zinc-600">
                            Ticket {d.winningTicketNumber} · Winner: {winnerCustomer?.displayName || d.winnerDisplayName}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-600 pt-0.5">
                            {winnerCustomer?.phone ? (
                              <a
                                href={`tel:${winnerCustomer.phone.replace(/\s+/g, '')}`}
                                className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-emerald-800 hover:underline"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                Call: {winnerCustomer.phone}
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-zinc-400">
                                <Phone className="w-3.5 h-3.5" />
                                Calling number not on file
                              </span>
                            )}
                            {winnerCustomer?.email && !isSyntheticPhoneAuthEmail(winnerCustomer.email) && (
                              <span className="text-zinc-500">{winnerCustomer.email}</span>
                            )}
                            {winnerCustomer?.city && (
                              <span className="text-zinc-500">{winnerCustomer.city}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openRelaunchPrize(sourcePrize)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-md cursor-pointer whitespace-nowrap"
                            title="Edit details and relaunch as a brand-new active prize"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Edit & Relaunch
                          </button>
                          <select
                            value={d.claimStatus}
                            disabled={busyId === `claim_${d.id}`}
                            onChange={(e) =>
                              handleUpdateClaimStatus(d, e.target.value as ClaimStatus)
                            }
                            className="px-2.5 py-1.5 text-xs border border-zinc-300 rounded-md bg-white shrink-0 disabled:opacity-60"
                          >
                            <option value="unclaimed">Unclaimed</option>
                            <option value="claimed">Claimed</option>
                            <option value="claim_submitted">Claim Submitted</option>
                            <option value="processing">Processing</option>
                            <option value="dispatched">Dispatched</option>
                            <option value="delivered">Delivered</option>
                          </select>
                          {confirmDeleteDrawId === d.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === `del_draw_${d.id}`}
                                onClick={() => handleDeleteWinnerAnnouncement(d)}
                                className="px-2.5 py-1.5 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-md cursor-pointer whitespace-nowrap"
                              >
                                {busyId === `del_draw_${d.id}` ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === `del_draw_${d.id}`}
                                onClick={() => setConfirmDeleteDrawId(null)}
                                className="px-2 py-1.5 text-xs font-semibold bg-zinc-100 hover:bg-zinc-200 text-zinc-700 rounded-md cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDrawId(d.id)}
                              title="Delete winner announcement"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                      <AdminWinnerDetailsPanel
                        draw={d}
                        prize={sourcePrize}
                        winner={winnerCustomer || null}
                        formatMoney={formatMoney}
                        variant="light"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Broadcast Notification Tool */}
          <form
            onSubmit={handleSendBroadcast}
            className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 space-y-4 h-fit"
          >
            <h2 className="text-base font-bold text-zinc-900">Notify Ticket Holders</h2>
            <p className="text-xs text-zinc-500">
              Send draw schedule updates or live draw announcements directly to participants.
            </p>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">
                Notification Type
              </label>
              <select
                value={notifType}
                onChange={(e) =>
                  setNotifType(e.target.value === 'app_update' ? 'app_update' : 'draw_live')
                }
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white"
              >
                <option value="draw_live">Live Draw / General Announcement</option>
                <option value="app_update">New App Version Update Notification</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Audience</label>
              <select
                value={notifPrizeId}
                onChange={(e) => setNotifPrizeId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white"
              >
                <option value="">All Registered Customers ({customers.length})</option>
                {prizes.map((p) => (
                  <option key={p.id} value={p.id}>
                    Confirmed Holders of {p.code} — {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Title</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={140}
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="e.g. Live Draw Starting at 8:00 PM PKT"
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1">Message</label>
              <textarea
                required
                minLength={2}
                maxLength={500}
                rows={3}
                value={notifMsg}
                onChange={(e) => setNotifMsg(e.target.value)}
                placeholder="Share draw timing, livestream details, or verification notice..."
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busyId === 'broadcast'}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {busyId === 'broadcast' ? 'Sending...' : 'Send Notification'}
            </button>
          </form>
        </div>
        </div>
        );
      })()}

      {/* 4. Payment Options, Receiving Accounts, Currency & App Updates */}
      {tab === 'gateways' && (
        <form
          onSubmit={handleSaveGateways}
          className="bg-white border border-zinc-200 rounded-xl p-6 max-w-4xl space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-4">
            <div>
              <h2 className="text-base font-bold text-zinc-900">
                Payment Options, Accounts, Currency &amp; App Updates
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Enable or disable checkout &amp; wallet payment options for customers, manage manual receiving accounts, and publish app updates. Gateway API keys and IDs stay protected in AI Studio Secrets.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRevealReceivingNumbers((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 shrink-0 self-start cursor-pointer"
            >
              {revealReceivingNumbers ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  Hide Account Numbers
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  Show Account Numbers
                </>
              )}
            </button>
          </div>

          {/* Payment Gateways Status & Admin ON/OFF Toggles (Keys Secured in AI Studio Secrets) */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 bg-zinc-50/70 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-zinc-900 inline-flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-[var(--qd-accent)]" />
                  Online Payment Gateways (SafePay · CashMaal · Volzix)
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Toggle which gateways are active for customers. API keys, Web IDs, Merchant IDs, and Webhook Secrets are configured exclusively in AI Studio Secrets.
                </p>
              </div>
              <button
                type="button"
                disabled={publicGatewaysLoading}
                onClick={() => void loadPublicGatewaysStatus()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 shrink-0 self-start cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${publicGatewaysLoading ? 'animate-spin' : ''}`} />
                Refresh Status
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(
                [
                  {
                    id: 'safepay' as const,
                    field: 'showSafepay' as const,
                    title: 'SafePay',
                    subtitle: 'Cards, Google Pay, JazzCash, Easypaisa & Raast',
                    enabledInUi: gwForm.showSafepay !== false,
                  },
                  {
                    id: 'cashmaal' as const,
                    field: 'showCashmaal' as const,
                    title: 'CashMaal',
                    subtitle: 'CashMaal Pakistan Web ID & Instant IPN Checkout',
                    enabledInUi: gwForm.showCashmaal === true,
                  },
                  {
                    id: 'volzix' as const,
                    field: 'showVolzix' as const,
                    title: 'Volzix',
                    subtitle: 'Volzix Digital Gateway & Signed Webhook Checkout',
                    enabledInUi: gwForm.showVolzix === true,
                  },
                ]
              ).map((gwMeta) => {
                const liveGw = publicGateways.find((g) => g.id === gwMeta.id);
                const secretsReady = liveGw
                  ? liveGw.configured && liveGw.checkoutReady
                  : gwMeta.id === 'safepay'
                    ? Boolean(safepayConfig?.configured)
                    : false;
                const isBusy = busyId === `toggle_${gwMeta.field}`;

                return (
                  <div
                    key={gwMeta.id}
                    className={`p-3.5 rounded-xl border bg-white flex flex-col justify-between gap-3 ${
                      gwMeta.enabledInUi ? 'border-emerald-200' : 'border-zinc-200'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-zinc-900">{gwMeta.title}</span>
                        <span
                          className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border ${
                            gwMeta.enabledInUi
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-zinc-100 border-zinc-200 text-zinc-600'
                          }`}
                        >
                          {gwMeta.enabledInUi ? 'Visible to Users' : 'Hidden'}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 leading-snug">{gwMeta.subtitle}</p>
                      <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            secretsReady
                              ? 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-[var(--qd-accent)]'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          {secretsReady ? 'AI Studio Secrets: Ready' : 'AI Studio Secrets: Pending'}
                        </span>
                        {liveGw?.environment && (
                          <span className="px-2 py-0.5 rounded border border-zinc-200 bg-zinc-50 text-zinc-600 uppercase">
                            {liveGw.environment}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleToggleAccountVisibility(
                          gwMeta.field,
                          `${gwMeta.title} Gateway`,
                          !gwMeta.enabledInUi
                        )
                      }
                      className={`w-full py-2 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                        gwMeta.enabledInUi
                          ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
                          : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-900 text-white'
                      }`}
                    >
                      {isBusy
                        ? 'Saving...'
                        : gwMeta.enabledInUi
                          ? `${gwMeta.title}: ON (Click to Turn OFF)`
                          : `${gwMeta.title}: OFF (Click to Turn ON)`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Checkout & Wallet Recharge Payment Options */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 bg-white space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-zinc-900 inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--qd-accent)]" />
                  Checkout &amp; Wallet Recharge Payment Options
                </div>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Control every individual payment method shown to customers at ticket checkout and wallet top-up.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === 'batch_all_on'}
                  onClick={() => void handleSetAllCheckoutPaymentOptions('all_on')}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 cursor-pointer"
                >
                  Enable All
                </button>
                <button
                  type="button"
                  disabled={busyId === 'batch_recommended'}
                  onClick={() => void handleSetAllCheckoutPaymentOptions('recommended')}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 cursor-pointer"
                >
                  Recommended Defaults
                </button>
              </div>
            </div>

            {paymentOptionNotice && (
              <div
                className={`p-3 rounded-lg border text-xs font-medium ${
                  paymentOptionNotice.kind === 'error'
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                {paymentOptionNotice.text}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {(
                [
                  { key: 'showSafepay' as const, label: 'SafePay Gateway', active: gwForm.showSafepay !== false },
                  { key: 'showCashmaal' as const, label: 'CashMaal Gateway', active: gwForm.showCashmaal === true },
                  { key: 'showVolzix' as const, label: 'Volzix Gateway', active: gwForm.showVolzix === true },
                  { key: 'showWallet' as const, label: 'Customer Wallet', active: gwForm.showWallet !== false },
                  { key: 'showCard' as const, label: 'Card Payment', active: gwForm.showCard !== false },
                  { key: 'showGooglePay' as const, label: 'Google Pay', active: gwForm.showGooglePay !== false },
                  { key: 'showEasypaisa' as const, label: 'Easypaisa', active: gwForm.showEasypaisa !== false },
                  { key: 'showJazzcash' as const, label: 'JazzCash', active: gwForm.showJazzcash !== false },
                  { key: 'showBankTransfer' as const, label: 'Bank IBFT', active: gwForm.showBankTransfer !== false },
                  { key: 'showRaast' as const, label: 'Raast', active: gwForm.showRaast !== false },
                ]
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={busyId === `toggle_${opt.key}`}
                  onClick={() => void handleToggleAccountVisibility(opt.key, opt.label, !opt.active)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    opt.active
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950 hover:bg-emerald-100/70'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-bold leading-tight">{opt.label}</span>
                    <span
                      className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                        opt.active ? 'bg-emerald-600 text-white' : 'bg-zinc-300 text-zinc-700'
                      }`}
                    >
                      {opt.active ? 'ON' : 'OFF'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Manual Receiving Accounts (Bank IBFT · Easypaisa · JazzCash · Raast) */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 bg-zinc-50/60 space-y-4">
            <div>
              <div className="text-sm font-bold text-zinc-900">
                Manual Receiving Accounts (Pakistan IBFT · Wallets · Raast)
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">
                Shown to customers when using manual transfer or fallback receipt submission. Click Save All Settings below after editing numbers.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Bank IBFT */}
              <div className="p-4 rounded-xl bg-white border border-zinc-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">Bank Transfer (IBFT)</span>
                  <span className="text-[10px] font-bold uppercase text-zinc-500">
                    {gwForm.showBankTransfer !== false ? 'Visible' : 'Hidden'}
                  </span>
                </div>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={gwForm.bankName}
                    onChange={(e) => setGwForm({ ...gwForm, bankName: e.target.value })}
                    placeholder="Bank Name"
                    className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                  />
                  <input
                    type="text"
                    value={gwForm.bankAccountTitle}
                    onChange={(e) => setGwForm({ ...gwForm, bankAccountTitle: e.target.value })}
                    placeholder="Account Title"
                    className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                  />
                  <input
                    type={revealReceivingNumbers ? 'text' : 'password'}
                    value={gwForm.bankAccountNumber}
                    onChange={(e) => setGwForm({ ...gwForm, bankAccountNumber: e.target.value })}
                    placeholder="Account Number"
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                  <input
                    type={revealReceivingNumbers ? 'text' : 'password'}
                    value={gwForm.bankIban}
                    onChange={(e) => setGwForm({ ...gwForm, bankIban: e.target.value })}
                    placeholder="IBAN"
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Raast */}
              <div className="p-4 rounded-xl bg-white border border-zinc-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">Raast Instant ID</span>
                  <span className="text-[10px] font-bold uppercase text-zinc-500">
                    {gwForm.showRaast !== false ? 'Visible' : 'Hidden'}
                  </span>
                </div>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={gwForm.raastTitle}
                    onChange={(e) => setGwForm({ ...gwForm, raastTitle: e.target.value })}
                    placeholder="Raast Account Title"
                    className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                  />
                  <input
                    type={revealReceivingNumbers ? 'text' : 'password'}
                    value={gwForm.raastId}
                    onChange={(e) => setGwForm({ ...gwForm, raastId: e.target.value })}
                    placeholder="Raast ID / IBAN"
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Easypaisa */}
              <div className="p-4 rounded-xl bg-white border border-zinc-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">Easypaisa Manual Account</span>
                  <span className="text-[10px] font-bold uppercase text-zinc-500">
                    {gwForm.showEasypaisa !== false ? 'Visible' : 'Hidden'}
                  </span>
                </div>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={gwForm.easypaisaTitle}
                    onChange={(e) => setGwForm({ ...gwForm, easypaisaTitle: e.target.value })}
                    placeholder="Easypaisa Account Title"
                    className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                  />
                  <input
                    type={revealReceivingNumbers ? 'text' : 'password'}
                    value={gwForm.easypaisaNumber}
                    onChange={(e) => setGwForm({ ...gwForm, easypaisaNumber: e.target.value })}
                    placeholder="Easypaisa Number (03XX-XXXXXXX)"
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              {/* JazzCash */}
              <div className="p-4 rounded-xl bg-white border border-zinc-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-900">JazzCash Manual Account</span>
                  <span className="text-[10px] font-bold uppercase text-zinc-500">
                    {gwForm.showJazzcash !== false ? 'Visible' : 'Hidden'}
                  </span>
                </div>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={gwForm.jazzcashTitle}
                    onChange={(e) => setGwForm({ ...gwForm, jazzcashTitle: e.target.value })}
                    placeholder="JazzCash Account Title"
                    className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                  />
                  <input
                    type={revealReceivingNumbers ? 'text' : 'password'}
                    value={gwForm.jazzcashNumber}
                    onChange={(e) => setGwForm({ ...gwForm, jazzcashNumber: e.target.value })}
                    placeholder="JazzCash Number (03XX-XXXXXXX)"
                    className="w-full px-3 py-1.5 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Prize Currency & All Countries Currency Controls */}
          <div className="p-4 sm:p-5 rounded-xl border border-[var(--qd-accent-border)] bg-[var(--qd-accent-soft)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-zinc-900 inline-flex items-center gap-1.5">
                  <Globe className="w-4 h-4 text-[var(--qd-accent)]" />
                  Prize Currency &amp; All Countries Currency Option
                </div>
                <div className="text-xs text-zinc-600 mt-0.5">
                  Turn manual prize currency ON/OFF or let customers choose any world country&apos;s currency.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyId === 'toggle_prize_currency'}
                  onClick={handleTogglePrizeCurrency}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    gwForm.prizeCurrencyEnabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-white border-zinc-300 text-zinc-700'
                  }`}
                >
                  Prize Currency: {gwForm.prizeCurrencyEnabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  disabled={busyId === 'toggle_all_currencies'}
                  onClick={handleToggleShowAllCurrencies}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    gwForm.showAllCountryCurrencies !== false
                      ? 'bg-[var(--qd-accent-soft-hover)] border-[var(--qd-accent-border)] text-[var(--qd-accent)]'
                      : 'bg-white border-zinc-300 text-zinc-700'
                  }`}
                >
                  All Countries Option: {gwForm.showAllCountryCurrencies !== false ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Manual Selected Prize Currency
                </label>
                <select
                  value={gwForm.prizeCurrencyCode || 'PKR'}
                  onChange={(e) =>
                    setGwForm({ ...gwForm, prizeCurrencyCode: e.target.value.toUpperCase() })
                  }
                  className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg"
                >
                  {WORLD_CURRENCIES.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {cur.code} — {cur.country} ({cur.name})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-1">
                  Custom PKR per 1 {gwForm.prizeCurrencyCode || 'PKR'} (0 = default{' '}
                  {getEffectivePkrRate(gwForm.prizeCurrencyCode || 'PKR')})
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  step="any"
                  value={gwForm.prizeCurrencyCustomRate ?? 0}
                  onChange={(e) =>
                    setGwForm({
                      ...gwForm,
                      prizeCurrencyCustomRate: Math.min(
                        100000,
                        Math.max(0, Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Simplified Automatic App Update System (Android · iOS · Web) */}
          <div className="pt-4 border-t border-zinc-200 space-y-4">
            {(() => {
              const detectedVersion =
                (hostedApkMeta?.source === 'github_release' && hostedApkMeta.version) ||
                getAutoDetectedLatestVersion();
              const publishedVersion =
                normalizeAppVersion(appRelease?.androidVersion || appRelease?.latestVersion || '') ||
                detectedVersion;
              const isPublishedUpToDate =
                Boolean(appRelease?.publishedReleaseId) &&
                compareSemver(publishedVersion, detectedVersion) >= 0;
              const totalDevices = appUpdateStatuses.length;
              const updatedCount = appUpdateStatuses.filter(
                (s) => s.status === 'updated' || s.status === 'up_to_date'
              ).length;
              const pendingCount = appUpdateStatuses.filter(
                (s) => s.status === 'update_available' || s.status === 'updating'
              ).length;
              const failedCount = appUpdateStatuses.filter(
                (s) => s.status === 'failed'
              ).length;
              const installPct =
                totalDevices > 0 ? Math.round((updatedCount / totalDevices) * 100) : 0;

              return (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-zinc-900">
                        Automatic App Update Manager
                      </h3>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Build your Android APK in GitHub, then click Update App to fetch the latest verified GitHub release, update the live website, and notify all existing Android customers.
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                        isPublishedUpToDate
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isPublishedUpToDate ? 'bg-emerald-600' : 'bg-amber-500'
                        }`}
                      />
                      {isPublishedUpToDate
                        ? `Live: v${publishedVersion}`
                        : `Ready to Update: v${detectedVersion}`}
                    </span>
                  </div>

                  {/* Auto-Synced Platform Summary (read-only) */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-zinc-500">Web / PWA</div>
                      <div className="font-mono-tabular font-bold text-zinc-900">
                        v{adminVersionInfo?.webVersion || detectedVersion}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        Settings live automatically · SW updates on publish
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-zinc-500">Android (GitHub Release)</div>
                      <div className="font-mono-tabular font-bold text-zinc-900">
                        v{hostedApkMeta?.version || detectedVersion}
                        {hostedApkMeta?.versionCode ? (
                          <span className="ml-1 text-[10px] font-semibold text-zinc-500">
                            (versionCode {hostedApkMeta.versionCode})
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {hostedApkMeta?.source === 'github_release'
                          ? `Verified GitHub Release ${hostedApkMeta.releaseTag || ''}${hostedApkMeta.sizeBytes ? ` · ${(hostedApkMeta.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : ''}`
                          : checkingReleaseMeta
                            ? 'Checking latest GitHub release...'
                            : 'No verified GitHub release detected yet'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 space-y-0.5">
                      <div className="text-[11px] font-semibold text-zinc-500">iOS</div>
                      <div className="font-mono-tabular font-bold text-zinc-900">
                        v{(adminIosLookup?.found && adminIosLookup.version) || releaseForm.iosVersion || detectedVersion}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {adminIosLookup?.found && adminIosLookup.version
                          ? 'Official Apple App Store live'
                          : 'Web/PWA ready · Native iOS IPA not published'}
                      </div>
                    </div>
                  </div>

                  {/* Optional Release Notes */}
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Release Notes <span className="font-normal text-zinc-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={releaseForm.releaseNotes}
                      onChange={(e) =>
                        setReleaseForm((prev) => ({
                          ...prev,
                          releaseNotes: e.target.value.slice(0, 300),
                        }))
                      }
                      placeholder="Short summary shown to users (auto-filled if left blank)"
                      className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg"
                    />
                  </div>

                  {/* Publication & Installation Progress */}
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-zinc-900">
                        Update Rollout &amp; Installation Progress
                      </span>
                      <span className="font-mono-tabular font-semibold text-zinc-700">
                        {totalDevices > 0
                          ? `${updatedCount}/${totalDevices} updated (${installPct}%)`
                          : 'Waiting for device check-ins'}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-zinc-200 overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-300"
                        style={{ width: `${totalDevices > 0 ? Math.max(4, installPct) : 0}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        Installed: {updatedCount}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                        Pending: {pendingCount}
                      </span>
                      {failedCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                          Failed: {failedCount}
                        </span>
                      )}
                      <span className="text-zinc-500 font-normal ml-auto">
                        All user accounts, tickets &amp; wallets are preserved.
                      </span>
                    </div>
                    {totalDevices > 0 && (
                      <div className="max-h-32 overflow-y-auto divide-y divide-zinc-200/70 bg-white rounded-lg border border-zinc-200">
                        {appUpdateStatuses.slice(0, 10).map((st) => (
                          <div
                            key={st.id}
                            className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0 truncate text-zinc-700">
                              <span className="font-bold uppercase text-zinc-900 mr-1.5">
                                {st.platform}
                              </span>
                              <span>{st.userEmail || st.userId}</span>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] shrink-0 ${
                                st.status === 'updated' || st.status === 'up_to_date'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : st.status === 'failed'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {st.status.replace('_', ' ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Single Primary Action: Update App (+ Gateway Form Save) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={
                          busyId === 'gateways' ||
                          busyId === 'publish_release' ||
                          busyId === 'publish_and_notify'
                        }
                        onClick={() => void handlePublishAppRelease(true)}
                        className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-lg cursor-pointer shadow-xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {busyId === 'publish_and_notify' || busyId === 'publish_release'
                          ? 'Updating App...'
                          : 'Update App'}
                      </button>
                      <button
                        type="submit"
                        disabled={
                          busyId === 'gateways' ||
                          busyId === 'publish_release' ||
                          busyId === 'publish_and_notify'
                        }
                        className="px-4 py-2.5 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        {busyId === 'gateways' ? 'Saving...' : 'Save Payment Settings'}
                      </button>
                    </div>
                    <p className="text-[11px] text-zinc-500">
                      Update App publishes the latest verified successful GitHub Android build (actual version and direct APK URL) to the live website and customer update notifications. Failed or missing APKs are never published.
                    </p>
                  </div>
                </>
              );
            })()}
          </div>

          {/* Ghar Ka Dastarkhwan Integration Status & Webhook Delivery Log */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 bg-zinc-50/60 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-zinc-900 inline-flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-[var(--qd-accent)]" />
                  <span>Ghar Ka Dastarkhwan — Auto-Invoice Webhook Integration</span>
                </div>
                <p className="text-xs text-zinc-600 mt-0.5">
                  Automatically sends confirmed ticket payments (paid / verified only, HMAC-SHA256 signed) to Ghar Ka Dastarkhwan with duplicate prevention and retries.
                </p>
              </div>
              <button
                type="button"
                disabled={gkIntegrationLoading}
                onClick={() => void loadGharKaDastarkhwanStatus()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 cursor-pointer disabled:opacity-60 self-start sm:self-auto shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gkIntegrationLoading ? 'animate-spin' : ''}`} />
                {gkIntegrationLoading ? 'Refreshing...' : 'Refresh Log'}
              </button>
            </div>

            {gkIntegrationError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {gkIntegrationError}
              </div>
            )}

            {gkIntegrationStatus && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-white border border-zinc-200">
                    <div className="text-[11px] font-semibold text-zinc-500">Configuration Status</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      {gkIntegrationStatus.configured ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Active &amp; Signed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-bold">
                          <ShieldAlert className="w-3.5 h-3.5" /> Env Setup Needed
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 text-[11px] text-zinc-600 break-all">
                      {gkIntegrationStatus.maskedUrl ||
                        gkIntegrationStatus.configError ||
                        'Set GHAR_KA_DASTARKHWAN_WEBHOOK_URL & GHAR_KA_DASTARKHWAN_WEBHOOK_SECRET in server secrets.'}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white border border-zinc-200">
                    <div className="text-[11px] font-semibold text-zinc-500">Security Controls</div>
                    <div className="mt-1 space-y-1 text-[11px] text-zinc-700">
                      <div>
                        HMAC Secret:{' '}
                        <strong className={gkIntegrationStatus.secretConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                          {gkIntegrationStatus.secretConfigured ? 'Configured (Hidden)' : 'Missing'}
                        </strong>
                      </div>
                      <div>
                        API Key Header:{' '}
                        <strong className="text-zinc-800">
                          {gkIntegrationStatus.apiKeyConfigured ? 'Configured (Hidden)' : 'Optional / Not Set'}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white border border-zinc-200">
                    <div className="text-[11px] font-semibold text-zinc-500">Delivery Summary</div>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] font-semibold">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Delivered: {gkIntegrationStatus.counts.delivered}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        Retrying: {gkIntegrationStatus.counts.retrying + gkIntegrationStatus.counts.pending}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200">
                        Failed: {gkIntegrationStatus.counts.failed}
                      </span>
                    </div>
                  </div>
                </div>

                {gkIntegrationStatus.events.length === 0 ? (
                  <div className="p-4 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-500 text-center">
                    No confirmed ticket purchase webhook events recorded yet. Pending, failed, cancelled, and refunded payments are excluded automatically.
                  </div>
                ) : (
                  <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200 bg-zinc-50 text-[11px] text-zinc-600 uppercase tracking-wide">
                          <th className="py-2.5 px-3 font-semibold">Order Ref</th>
                          <th className="py-2.5 px-3 font-semibold">Customer</th>
                          <th className="py-2.5 px-3 font-semibold">Ticket / Amount</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                          <th className="py-2.5 px-3 font-semibold">Time / Details</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {gkIntegrationStatus.events.slice(0, 40).map((evt) => {
                          const isRetrying = gkRetryingPaymentId === evt.paymentId;
                          return (
                            <tr key={evt.id} className="hover:bg-zinc-50/70">
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-mono-tabular font-semibold text-zinc-900">
                                  {evt.orderReference}
                                </div>
                                <div className="text-[10px] text-zinc-500 mt-0.5">
                                  Tx: {evt.transactionReference}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-semibold text-zinc-900">{evt.customerName}</div>
                                <div className="text-[10px] text-zinc-500">
                                  {[evt.customerEmail, evt.customerPhone].filter(Boolean).join(' · ') || 'No contact'}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <div className="font-semibold text-zinc-900">
                                  {evt.ticketNumber || evt.ticketId}
                                  {evt.ticketCount > 1 ? ` (+${evt.ticketCount - 1})` : ''}
                                </div>
                                <div className="text-[10px] text-zinc-600 font-mono-tabular">
                                  PKR {Number(evt.amountPkr || 0).toLocaleString('en-PK')}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                    evt.status === 'delivered'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : evt.status === 'failed'
                                        ? 'bg-red-100 text-red-800'
                                        : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {evt.status}
                                </span>
                                <div className="text-[10px] text-zinc-500 mt-0.5">
                                  Attempts: {evt.attempts}/{evt.maxAttempts}
                                  {evt.lastHttpStatus ? ` · HTTP ${evt.lastHttpStatus}` : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top max-w-[260px]">
                                <div className="text-[11px] text-zinc-700">{evt.purchasedAtPkt}</div>
                                {evt.lastError ? (
                                  <div className="text-[10px] text-red-700 mt-0.5 break-words">
                                    {evt.lastError}
                                  </div>
                                ) : evt.deliveredAt ? (
                                  <div className="text-[10px] text-emerald-700 mt-0.5">
                                    Delivered {formatPktDateTime(evt.deliveredAt)}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-3 align-top text-right">
                                {evt.status !== 'delivered' ? (
                                  <button
                                    type="button"
                                    disabled={isRetrying}
                                    onClick={async () => {
                                      setGkRetryingPaymentId(evt.paymentId);
                                      setGkIntegrationError('');
                                      try {
                                        await retryGharKaDastarkhwanWebhookEvent(evt.paymentId);
                                        await loadGharKaDastarkhwanStatus();
                                      } catch (retryErr) {
                                        setGkIntegrationError(
                                          retryErr instanceof Error
                                            ? retryErr.message
                                            : 'Unable to retry webhook.'
                                        );
                                      } finally {
                                        setGkRetryingPaymentId(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-[var(--qd-accent-border)] text-[var(--qd-accent)] hover:bg-[var(--qd-accent-soft)] disabled:opacity-60 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    {isRetrying ? 'Retrying...' : 'Retry'}
                                  </button>
                                ) : (
                                  <span className="text-[10px] font-semibold text-emerald-700">Synced</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Payment Webhook Verification, Intent Registration & Retry Logs */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 bg-zinc-50/60 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-zinc-900">
                  Shared CashMaal Router &amp; Gateway Webhook Logs
                </div>
                <p className="text-xs text-zinc-600 mt-0.5">
                  Read-only audit log for CashMaal intent registrations, forwarded IPN webhooks, SafePay, and Volzix verification results. Secret values are never displayed.
                </p>
              </div>
              <button
                type="button"
                disabled={gkIntegrationLoading}
                onClick={() => void loadGharKaDastarkhwanStatus()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 cursor-pointer disabled:opacity-60 self-start sm:self-auto shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gkIntegrationLoading ? 'animate-spin' : ''}`} />
                Refresh Logs
              </button>
            </div>

            {paymentWebhookError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {paymentWebhookError}
              </div>
            )}

            {paymentWebhookSummary && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-white border border-zinc-200 text-[11px] space-y-1">
                    <div className="font-semibold text-zinc-500">Shared Router Config</div>
                    <div>
                      Base URL:{' '}
                      <strong className={paymentWebhookSummary.config.baseUrlConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                        {paymentWebhookSummary.config.baseUrlConfigured
                          ? paymentWebhookSummary.config.baseUrlHost
                          : 'Missing'}
                      </strong>
                    </div>
                    <div>
                      Registration:{' '}
                      <strong className={paymentWebhookSummary.config.registrationConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                        {paymentWebhookSummary.config.registrationConfigured ? 'Ready' : 'Env Setup Needed'}
                      </strong>
                    </div>
                    <div>
                      Inbound Webhook:{' '}
                      <strong className={paymentWebhookSummary.config.inboundConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                        {paymentWebhookSummary.config.inboundConfigured ? 'Protected (Hidden)' : 'Env Setup Needed'}
                      </strong>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white border border-zinc-200 text-[11px] space-y-1">
                    <div className="font-semibold text-zinc-500">Secrets Status (Hidden)</div>
                    <div>GKD API Key: <strong>{paymentWebhookSummary.config.gkdApiKeyConfigured ? 'Set' : 'Missing'}</strong></div>
                    <div>GKD Webhook Secret: <strong>{paymentWebhookSummary.config.gkdWebhookSecretConfigured ? 'Set' : 'Missing'}</strong></div>
                    <div>QD Webhook / API Secrets: <strong>{paymentWebhookSummary.config.qismatWebhookSecretConfigured ? 'Set' : 'Unset'} / {paymentWebhookSummary.config.qismatApiSecretConfigured ? 'Set' : 'Unset'}</strong></div>
                  </div>

                  <div className="p-3 rounded-lg bg-white border border-zinc-200 text-[11px]">
                    <div className="font-semibold text-zinc-500 mb-1.5">Verification Counts</div>
                    <div className="flex flex-wrap gap-1.5 font-semibold">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Paid: {paymentWebhookSummary.counts.paid}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                        Tickets: {paymentWebhookSummary.counts.ticketsIssued}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                        Dupes: {paymentWebhookSummary.counts.duplicates}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200">
                        Rejected: {paymentWebhookSummary.counts.rejected}
                      </span>
                    </div>
                  </div>
                </div>

                {paymentWebhookSummary.logs.length === 0 ? (
                  <div className="p-4 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-500 text-center">
                    No webhook verification or registration logs recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto bg-white border border-zinc-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200 bg-zinc-50 text-[11px] text-zinc-600 uppercase tracking-wide">
                          <th className="py-2 px-3 font-semibold">Gateway / Env</th>
                          <th className="py-2 px-3 font-semibold">Tx Ref / Event</th>
                          <th className="py-2 px-3 font-semibold">Status</th>
                          <th className="py-2 px-3 font-semibold">Verification</th>
                          <th className="py-2 px-3 font-semibold">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {paymentWebhookSummary.logs.slice(0, 50).map((entry) => (
                          <tr key={entry.id} className="hover:bg-zinc-50/70">
                            <td className="py-2 px-3 align-top">
                              <div className="font-semibold uppercase text-zinc-900">{entry.gateway}</div>
                              <div className="text-[10px] text-zinc-500 uppercase">{entry.environment}</div>
                            </td>
                            <td className="py-2 px-3 align-top">
                              <div className="font-mono-tabular font-semibold text-zinc-900">
                                {entry.txRef || '—'}
                              </div>
                              <div className="text-[10px] text-zinc-500 truncate max-w-[180px]">
                                {entry.eventId || entry.eventType}
                              </div>
                            </td>
                            <td className="py-2 px-3 align-top">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                  entry.status === 'paid' || entry.status === 'registered'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : entry.status === 'rejected' || entry.status === 'failed' || entry.status === 'error'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {entry.status}
                              </span>
                              <div className="text-[10px] text-zinc-500 mt-0.5">
                                HTTP {entry.httpStatus} · #{entry.attempts}
                              </div>
                            </td>
                            <td className="py-2 px-3 align-top">
                              <div className="text-[11px] font-semibold text-zinc-800">
                                {entry.verified ? 'Verified' : 'Unverified'}
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {entry.verificationMethod}
                                {entry.ticketIssued ? ' · Ticket Issued' : ''}
                              </div>
                            </td>
                            <td className="py-2 px-3 align-top max-w-[240px]">
                              <div className="text-[10px] text-zinc-500">{formatPktDateTime(entry.createdAt)}</div>
                              {entry.error ? (
                                <div className="text-[10px] text-red-700 break-words mt-0.5">{entry.error}</div>
                              ) : entry.amountPkr > 0 ? (
                                <div className="text-[10px] text-zinc-700 font-mono-tabular mt-0.5">
                                  {entry.currency} {Number(entry.amountPkr).toLocaleString('en-PK')}
                                </div>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </form>
      )}

      {/* 4B. Theme Colors & Complete Typography Control System */}
      {tab === 'appearance' && (() => {
        const previewAppearance = resolveAppearanceSettings(gwForm);
        const previewPriceClass = getTicketPriceClassName(previewAppearance);
        const previewBtnIsLight = isLightHexColor(previewAppearance.buyButtonColor);
        const previewCssVars = buildThemeCssVariableRecord(previewAppearance);
        const previewFonts = getAppFontCssPair(previewAppearance.appFontStyle);
        const activeScalePreset =
          APP_FONT_SIZE_PRESET_OPTIONS.find((opt) => opt.value === previewAppearance.appFontScale) ||
          APP_FONT_SIZE_PRESET_OPTIONS[2];
        const activeWeightPreset =
          APP_FONT_WEIGHT_OPTIONS.find((opt) => opt.value === previewAppearance.appFontWeight) ||
          APP_FONT_WEIGHT_OPTIONS[1];
        const isPhonePreview = previewViewport === 'android' || previewViewport === 'iphone';
        const viewportMultiplier = isPhonePreview
          ? previewAppearance.mobileFontScale
          : previewViewport === 'tablet'
            ? previewAppearance.tabletFontScale
            : 1;
        const effectiveMult = activeScalePreset.multiplier * viewportMultiplier;
        const previewScalePx = (px: number) => `${Math.round(px * effectiveMult * 10) / 10}px`;
        const previewCompactBtnPx = () =>
          `${Math.max(10, Math.min(20, Math.round(previewAppearance.buttonFontSizePx * 0.86 * effectiveMult * 10) / 10))}px`;
        const previewStatNumPx = () =>
          `${Math.max(11, Math.min(22, Math.round(previewAppearance.labelFontSizePx * 1.15 * effectiveMult * 10) / 10))}px`;
        const previewHeadingSmPx = () =>
          `${Math.max(14, Math.min(36, Math.round(previewAppearance.headingFontSizePx * 0.82 * effectiveMult * 10) / 10))}px`;
        const previewMaxWidthClass =
          previewViewport === 'iphone'
            ? 'max-w-[375px]'
            : previewViewport === 'android'
              ? 'max-w-[390px]'
              : previewViewport === 'tablet'
                ? 'max-w-[768px]'
                : 'max-w-full';

        const sizeControls: ReadonlyArray<{
          key:
            | 'headingFontSizePx'
            | 'subtitleFontSizePx'
            | 'paragraphFontSizePx'
            | 'buttonFontSizePx'
            | 'buttonPriceTextSizePx'
            | 'labelFontSizePx'
            | 'navFontSizePx';
          label: string;
          hint: string;
          min: number;
          max: number;
          fallback: number;
        }> = [
          {
            key: 'headingFontSizePx',
            label: 'Headings',
            hint: 'Prize amounts & section titles',
            min: 14,
            max: 48,
            fallback: DEFAULT_HEADING_FONT_SIZE_PX,
          },
          {
            key: 'subtitleFontSizePx',
            label: 'Subtitles',
            hint: 'Campaign titles & card subheadings',
            min: 12,
            max: 34,
            fallback: DEFAULT_SUBTITLE_FONT_SIZE_PX,
          },
          {
            key: 'paragraphFontSizePx',
            label: 'Paragraphs',
            hint: 'Body descriptions & helper copy',
            min: 10,
            max: 26,
            fallback: DEFAULT_PARAGRAPH_FONT_SIZE_PX,
          },
          {
            key: 'buttonFontSizePx',
            label: 'Buttons',
            hint: 'Buy 1 Ticket & CTA button text',
            min: 10,
            max: 26,
            fallback: DEFAULT_BUTTON_FONT_SIZE_PX,
          },
          {
            key: 'buttonPriceTextSizePx',
            label: 'Button Price (PKR 100)',
            hint: 'Price highlight inside Buy button',
            min: 10,
            max: 30,
            fallback: DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX,
          },
          {
            key: 'labelFontSizePx',
            label: 'Labels',
            hint: 'Counters, badges & field labels',
            min: 9,
            max: 22,
            fallback: DEFAULT_LABEL_FONT_SIZE_PX,
          },
          {
            key: 'navFontSizePx',
            label: 'Navigation',
            hint: 'Top bar & mobile bottom nav links',
            min: 10,
            max: 24,
            fallback: DEFAULT_NAV_FONT_SIZE_PX,
          },
        ];

        return (
          <form
            onSubmit={handleSaveAppearance}
            className="bg-white border border-zinc-200 rounded-xl p-5 sm:p-6 max-w-5xl space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-4">
              <div>
                <h2 className="text-base font-bold text-zinc-900 inline-flex items-center gap-2">
                  <Palette className="w-4 h-4 text-[var(--qd-accent)]" />
                  <span>Live Theme &amp; Typography Control System</span>
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Configure colors, font families, sizes, weights, spacing, and responsive mobile/tablet scaling. Changes sync automatically to the Website and Android APK.
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === 'appearance' || busyId === 'appearance_reset'}
                onClick={() => void handleResetAppearanceDefaults()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 rounded-lg self-start sm:self-auto shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {busyId === 'appearance_reset' ? 'Resetting...' : 'Reset Default'}
              </button>
            </div>

            {/* Live Responsive Preview */}
            <div className="p-4 sm:p-5 rounded-2xl border border-zinc-200 bg-zinc-50/80 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                    Live Preview (
                    {previewViewport === 'desktop'
                      ? 'Desktop · 100%'
                      : previewViewport === 'tablet'
                        ? `Tablet 768px · ${Math.round(previewAppearance.tabletFontScale * 100)}%`
                        : previewViewport === 'android'
                          ? `Android 390px · ${Math.round(previewAppearance.mobileFontScale * 100)}%`
                          : `iPhone 375px · ${Math.round(previewAppearance.mobileFontScale * 100)}%`}
                    )
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Scale preset: {activeScalePreset.label} ({activeScalePreset.hint}) · Weight: {activeWeightPreset.label} · Line height: {previewAppearance.lineHeight}
                  </div>
                </div>
                <div className="inline-flex flex-wrap items-center rounded-lg border border-zinc-300 bg-white p-0.5">
                  {(
                    [
                      { id: 'desktop', label: 'Desktop', Icon: Monitor },
                      { id: 'tablet', label: 'Tablet', Icon: Tablet },
                      { id: 'android', label: 'Android', Icon: Smartphone },
                      { id: 'iphone', label: 'iPhone', Icon: Smartphone },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = previewViewport === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setPreviewViewport(id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                          active
                            ? 'bg-zinc-900 text-white'
                            : 'text-zinc-600 hover:bg-zinc-100'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                style={{
                  ...(previewCssVars as React.CSSProperties),
                  fontFamily: previewFonts.bodyFontCss,
                  color: previewAppearance.textColor,
                  lineHeight: previewAppearance.lineHeight,
                  letterSpacing: `${previewAppearance.letterSpacingEm}em`,
                }}
                className={`mx-auto transition-all duration-200 bg-[#F4F4F7] border border-zinc-200 rounded-2xl overflow-hidden shadow-xs ${previewMaxWidthClass}`}
              >
                {/* Exact Main Page TopNav Preview */}
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-white border-b border-zinc-200">
                  <div
                    className="font-extrabold tracking-tight leading-none shrink-0"
                    style={{
                      fontFamily: previewFonts.headingFontCss,
                      fontSize: previewScalePx(previewAppearance.navFontSizePx),
                      fontWeight: activeWeightPreset.headingWeight,
                      color: previewAppearance.textColor,
                    }}
                  >
                    Qismat<span style={{ color: previewCssVars['--qd-accent'] }}>Draw</span>
                  </div>
                  {!isPhonePreview && (
                    <div
                      className="flex items-center gap-3.5"
                      style={{
                        fontFamily: previewFonts.bodyFontCss,
                        fontSize: previewScalePx(previewAppearance.navFontSizePx),
                        fontWeight: activeWeightPreset.uiWeight,
                        color: previewCssVars['--qd-text-muted'],
                      }}
                    >
                      <span style={{ color: previewAppearance.textColor }}>Win</span>
                      <span>Draws</span>
                      <span>Winners</span>
                    </div>
                  )}
                  <span
                    className="px-3 py-1 rounded-full shrink-0"
                    style={{
                      backgroundColor: previewAppearance.buyButtonColor,
                      color: previewBtnIsLight ? '#18181B' : '#FFFFFF',
                      fontFamily: previewFonts.bodyFontCss,
                      fontSize: previewCompactBtnPx(),
                      fontWeight: activeWeightPreset.uiWeight,
                    }}
                  >
                    {isPhonePreview ? 'Wallet' : 'Register'}
                  </span>
                </div>

                {/* Main Page Section Heading + Filter Preview */}
                <div className="p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div
                        style={{
                          fontFamily: previewFonts.headingFontCss,
                          fontSize: previewHeadingSmPx(),
                          fontWeight: activeWeightPreset.headingWeight,
                          color: previewAppearance.textColor,
                          lineHeight: 1.2,
                        }}
                      >
                        Active Campaigns
                      </div>
                      <div
                        style={{
                          fontFamily: previewFonts.bodyFontCss,
                          fontSize: previewScalePx(previewAppearance.paragraphFontSizePx),
                          fontWeight: activeWeightPreset.bodyWeight,
                          color: previewCssVars['--qd-text-muted'],
                        }}
                      >
                        Tickets starting from {(formatMoney || formatPkr)(100)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-white border border-zinc-200 rounded-full">
                      <span
                        className="px-2.5 py-1 rounded-full"
                        style={{
                          backgroundColor: previewAppearance.buyButtonColor,
                          color: previewBtnIsLight ? '#18181B' : '#FFFFFF',
                          fontSize: previewCompactBtnPx(),
                          fontWeight: activeWeightPreset.uiWeight,
                        }}
                      >
                        All
                      </span>
                      <span
                        className="px-2.5 py-1 rounded-full"
                        style={{
                          color: previewCssVars['--qd-text-muted'],
                          fontSize: previewCompactBtnPx(),
                          fontWeight: activeWeightPreset.uiWeight,
                        }}
                      >
                        Cash
                      </span>
                    </div>
                  </div>

                  {/* Exact PrizeCard Preview */}
                  <div className="bg-white border border-zinc-200 rounded-3xl p-4 sm:p-5 max-w-sm mx-auto text-center space-y-3 shadow-xs">
                    <div className="flex items-center justify-between gap-2 text-left">
                      <div className="inline-flex items-center gap-3 px-3 py-1.5 rounded-full border-2 border-[#16A34A]/60 bg-white">
                        <div className="text-center leading-none">
                          <div
                            className="font-mono-tabular"
                            style={{
                              fontSize: previewStatNumPx(),
                              fontWeight: activeWeightPreset.headingWeight,
                              color: previewAppearance.textColor,
                            }}
                          >
                            80
                          </div>
                          <div
                            className="uppercase tracking-wider"
                            style={{
                              fontSize: `${Math.max(8, Math.min(13, Math.round(previewAppearance.labelFontSizePx * 0.78 * effectiveMult * 10) / 10))}px`,
                              fontWeight: activeWeightPreset.uiWeight,
                              color: previewCssVars['--qd-text-muted'],
                            }}
                          >
                            Sold
                          </div>
                        </div>
                        <div className="w-px h-5 bg-zinc-200" />
                        <div className="text-center leading-none">
                          <div
                            className="font-mono-tabular text-[#15803D]"
                            style={{
                              fontSize: previewStatNumPx(),
                              fontWeight: activeWeightPreset.headingWeight,
                            }}
                          >
                            420
                          </div>
                          <div
                            className="uppercase tracking-wider"
                            style={{
                              fontSize: `${Math.max(8, Math.min(13, Math.round(previewAppearance.labelFontSizePx * 0.78 * effectiveMult * 10) / 10))}px`,
                              fontWeight: activeWeightPreset.uiWeight,
                              color: previewCssVars['--qd-text-muted'],
                            }}
                          >
                            Available
                          </div>
                        </div>
                      </div>
                      <div
                        className="text-right font-mono-tabular leading-tight"
                        style={{
                          fontSize: previewScalePx(previewAppearance.labelFontSizePx),
                          fontWeight: activeWeightPreset.uiWeight,
                          color: previewCssVars['--qd-text-muted'],
                        }}
                      >
                        <div style={{ color: previewAppearance.textColor }}>Out of 500</div>
                        <div>Max 10/user</div>
                      </div>
                    </div>

                    <div>
                      <div
                        style={{
                          fontFamily: previewFonts.headingFontCss,
                          fontSize: previewScalePx(previewAppearance.headingFontSizePx),
                          fontWeight: activeWeightPreset.headingWeight,
                          color: previewAppearance.textColor,
                          lineHeight: previewAppearance.lineHeight,
                          letterSpacing: `${previewAppearance.letterSpacingEm}em`,
                        }}
                      >
                        {(formatMoney || formatPkr)(100000)}
                      </div>
                      <div
                        style={{
                          fontFamily: previewFonts.headingFontCss,
                          fontSize: previewScalePx(previewAppearance.subtitleFontSizePx),
                          fontWeight: activeWeightPreset.uiWeight,
                          color: previewAppearance.textColor,
                        }}
                      >
                        Sample Campaign Subtitle Preview
                      </div>
                    </div>

                    <p
                      style={{
                        fontFamily: previewFonts.bodyFontCss,
                        fontSize: previewScalePx(previewAppearance.paragraphFontSizePx),
                        fontWeight: activeWeightPreset.bodyWeight,
                        color: previewCssVars['--qd-text-muted'],
                        lineHeight: previewAppearance.lineHeight,
                        letterSpacing: `${previewAppearance.letterSpacingEm}em`,
                      }}
                    >
                      Every verified ticket joins the transparent live draw on web, Android, and iPhone.
                    </p>

                    <button
                      type="button"
                      style={{
                        backgroundColor: previewAppearance.buyButtonColor,
                        color: previewBtnIsLight ? '#18181B' : '#FFFFFF',
                        fontFamily: previewFonts.bodyFontCss,
                        fontSize: previewScalePx(previewAppearance.buttonFontSizePx),
                        fontWeight: activeWeightPreset.uiWeight,
                        letterSpacing: `${previewAppearance.letterSpacingEm}em`,
                      }}
                      className="w-full min-h-[48px] px-3.5 py-2.5 tracking-wide rounded-full flex items-center justify-center gap-1.5 shadow-sm leading-tight text-center"
                    >
                      <TicketIcon className="w-4 h-4 shrink-0" />
                      <span className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
                        <span>BUY 1 TICKET</span>
                        <span aria-hidden="true">·</span>
                        <strong
                          className={previewPriceClass}
                          style={{
                            color: previewAppearance.ticketPriceColor,
                            fontSize: previewScalePx(previewAppearance.buttonPriceTextSizePx),
                            lineHeight: 1.1,
                          }}
                        >
                          {(formatMoney || formatPkr)(100)}
                        </strong>
                      </span>
                    </button>

                    <div
                      style={{
                        fontSize: previewScalePx(previewAppearance.labelFontSizePx),
                        fontWeight: activeWeightPreset.uiWeight,
                        color: previewCssVars['--qd-text-muted'],
                      }}
                    >
                      Draw Date: Next Calendar Day · Campaign ID: QD-100
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Colors Grid: Ticket Price, Buy Button & Global Text Color */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Ticket Price Highlight Color */}
              <div className="p-4 rounded-xl border border-zinc-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Ticket Price Color</h3>
                  <p className="text-xs text-zinc-500">
                    Highlight color for PKR 100 inside the Buy button.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TICKET_PRICE_COLOR_PRESETS.map((preset) => {
                    const active =
                      previewAppearance.ticketPriceColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.label}
                        onClick={() =>
                          setGwForm({ ...gwForm, ticketPriceColor: preset.hex.toUpperCase() })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-zinc-300 shrink-0"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.label.replace(' (Default)', '')}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="color"
                    aria-label="Pick custom ticket price color"
                    value={previewAppearance.ticketPriceColor}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        ticketPriceColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-10 h-9 p-0.5 rounded-lg border border-zinc-300 bg-white cursor-pointer shrink-0"
                  />
                  <input
                    type="text"
                    maxLength={7}
                    aria-label="Ticket price hex color"
                    value={gwForm.ticketPriceColor || DEFAULT_TICKET_PRICE_COLOR}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^#0-9A-F]/g, '').slice(0, 7);
                      setGwForm({ ...gwForm, ticketPriceColor: val });
                    }}
                    onBlur={() =>
                      setGwForm((prev) => ({
                        ...prev,
                        ticketPriceColor: normalizeHexColor(
                          prev.ticketPriceColor,
                          DEFAULT_TICKET_PRICE_COLOR
                        ),
                      }))
                    }
                    className="w-28 px-2.5 py-2 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Buy Button Background Color */}
              <div className="p-4 rounded-xl border border-zinc-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Buy Button Color</h3>
                  <p className="text-xs text-zinc-500">
                    Primary theme accent &amp; Buy Ticket button fill.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BUY_BUTTON_COLOR_PRESETS.map((preset) => {
                    const active =
                      previewAppearance.buyButtonColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.label}
                        onClick={() =>
                          setGwForm({ ...gwForm, buyButtonColor: preset.hex.toUpperCase() })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-zinc-300 shrink-0"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.label.replace(' (Default)', '')}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="color"
                    aria-label="Pick custom buy button color"
                    value={previewAppearance.buyButtonColor}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        buyButtonColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-10 h-9 p-0.5 rounded-lg border border-zinc-300 bg-white cursor-pointer shrink-0"
                  />
                  <input
                    type="text"
                    maxLength={7}
                    aria-label="Buy button hex color"
                    value={gwForm.buyButtonColor || DEFAULT_BUY_BUTTON_COLOR}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^#0-9A-F]/g, '').slice(0, 7);
                      setGwForm({ ...gwForm, buyButtonColor: val });
                    }}
                    onBlur={() =>
                      setGwForm((prev) => ({
                        ...prev,
                        buyButtonColor: normalizeHexColor(
                          prev.buyButtonColor,
                          DEFAULT_BUY_BUTTON_COLOR
                        ),
                      }))
                    }
                    className="w-28 px-2.5 py-2 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Global Text Color */}
              <div className="p-4 rounded-xl border border-zinc-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Global Text Color</h3>
                  <p className="text-xs text-zinc-500">
                    Primary ink color for headings, body text &amp; nav.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TEXT_COLOR_PRESETS.map((preset) => {
                    const active =
                      previewAppearance.textColor.toUpperCase() === preset.hex.toUpperCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.label}
                        onClick={() =>
                          setGwForm({ ...gwForm, textColor: preset.hex.toUpperCase() })
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-zinc-300 shrink-0"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span>{preset.label.replace(' (Default)', '')}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="color"
                    aria-label="Pick custom global text color"
                    value={previewAppearance.textColor}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        textColor: e.target.value.toUpperCase(),
                      })
                    }
                    className="w-10 h-9 p-0.5 rounded-lg border border-zinc-300 bg-white cursor-pointer shrink-0"
                  />
                  <input
                    type="text"
                    maxLength={7}
                    aria-label="Global text hex color"
                    value={gwForm.textColor || DEFAULT_TEXT_COLOR}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^#0-9A-F]/g, '').slice(0, 7);
                      setGwForm({ ...gwForm, textColor: val });
                    }}
                    onBlur={() =>
                      setGwForm((prev) => ({
                        ...prev,
                        textColor: normalizeHexColor(prev.textColor, DEFAULT_TEXT_COLOR),
                      }))
                    }
                    className="w-28 px-2.5 py-2 text-xs font-mono-tabular border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {/* Overall Font Size Preset & Weight */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-zinc-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Overall Font Size</h3>
                  <p className="text-xs text-zinc-500">
                    Scales headings, subtitles, paragraphs, buttons, labels, and navigation together.
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {APP_FONT_SIZE_PRESET_OPTIONS.map((opt) => {
                    const active = previewAppearance.appFontScale === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setGwForm({ ...gwForm, appFontScale: opt.value })}
                        className={`px-2 py-2.5 rounded-lg border text-center cursor-pointer transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className={`text-[10px] mt-0.5 ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>
                          {opt.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Overall Font Weight</h3>
                  <p className="text-xs text-zinc-500">
                    Sets body, UI control, and heading font thickness across the app.
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {APP_FONT_WEIGHT_OPTIONS.map((opt) => {
                    const active = previewAppearance.appFontWeight === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setGwForm({ ...gwForm, appFontWeight: opt.value })}
                        style={{ fontWeight: opt.bodyWeight }}
                        className={`px-2.5 py-2.5 rounded-lg border text-center text-xs cursor-pointer transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Independent Element Font Sizes */}
            <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--qd-accent)]" />
                  <span>Independent Element Font Sizes (px)</span>
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Fine-tune the exact pixel size for headings, subtitles, paragraphs, buttons, the PKR 100 button price, labels, and navigation.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {sizeControls.map((ctrl) => {
                  const val = previewAppearance[ctrl.key];
                  return (
                    <div
                      key={ctrl.key}
                      className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-zinc-900">{ctrl.label}</div>
                          <div className="text-[11px] text-zinc-500">{ctrl.hint}</div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <input
                            type="number"
                            min={ctrl.min}
                            max={ctrl.max}
                            step={1}
                            aria-label={`${ctrl.label} font size in pixels`}
                            value={val}
                            onChange={(e) =>
                              setGwForm({
                                ...gwForm,
                                [ctrl.key]: normalizeBoundedNumber(
                                  e.target.value,
                                  ctrl.fallback,
                                  ctrl.min,
                                  ctrl.max,
                                  0
                                ),
                              })
                            }
                            className="w-16 px-2 py-1 text-xs font-mono-tabular border border-zinc-300 rounded-md bg-white text-right"
                          />
                          <span className="text-[11px] text-zinc-500">px</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        step={1}
                        aria-label={`${ctrl.label} slider`}
                        value={val}
                        onChange={(e) =>
                          setGwForm({
                            ...gwForm,
                            [ctrl.key]: Number(e.target.value),
                          })
                        }
                        className="w-full accent-zinc-900 cursor-pointer"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Spacing & Responsive Scaling */}
            <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">
                  Line Spacing, Letter Spacing &amp; Responsive Scaling
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Control readability and automatic font scaling on mobile phones and tablets.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900">Line Spacing</span>
                    <span className="text-xs font-mono-tabular text-zinc-700">
                      {previewAppearance.lineHeight.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.0}
                    max={2.4}
                    step={0.05}
                    aria-label="Line spacing"
                    value={previewAppearance.lineHeight}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        lineHeight: normalizeBoundedNumber(e.target.value, DEFAULT_LINE_HEIGHT, 1.0, 2.4, 2),
                      })
                    }
                    className="w-full accent-zinc-900 cursor-pointer"
                  />
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900">Letter Spacing</span>
                    <span className="text-xs font-mono-tabular text-zinc-700">
                      {previewAppearance.letterSpacingEm.toFixed(2)}em
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-0.05}
                    max={0.25}
                    step={0.01}
                    aria-label="Letter spacing"
                    value={previewAppearance.letterSpacingEm}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        letterSpacingEm: normalizeBoundedNumber(
                          e.target.value,
                          DEFAULT_LETTER_SPACING_EM,
                          -0.05,
                          0.25,
                          3
                        ),
                      })
                    }
                    className="w-full accent-zinc-900 cursor-pointer"
                  />
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900">Mobile Scale</span>
                    <span className="text-xs font-mono-tabular text-zinc-700">
                      {Math.round(previewAppearance.mobileFontScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.02}
                    aria-label="Mobile responsive font scale"
                    value={previewAppearance.mobileFontScale}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        mobileFontScale: normalizeBoundedNumber(
                          e.target.value,
                          DEFAULT_MOBILE_FONT_SCALE,
                          0.7,
                          1.4,
                          2
                        ),
                      })
                    }
                    className="w-full accent-zinc-900 cursor-pointer"
                  />
                </div>

                <div className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-zinc-900">Tablet Scale</span>
                    <span className="text-xs font-mono-tabular text-zinc-700">
                      {Math.round(previewAppearance.tabletFontScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.4}
                    step={0.02}
                    aria-label="Tablet responsive font scale"
                    value={previewAppearance.tabletFontScale}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        tabletFontScale: normalizeBoundedNumber(
                          e.target.value,
                          DEFAULT_TABLET_FONT_SCALE,
                          0.75,
                          1.4,
                          2
                        ),
                      })
                    }
                    className="w-full accent-zinc-900 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Ticket Price Font Style */}
            <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 inline-flex items-center gap-1.5">
                  <Type className="w-4 h-4 text-[var(--qd-accent)]" />
                  <span>Ticket Price Font Style</span>
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Choose the font family, boldness, italic style, and emphasis preset for the PKR 100 price text.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700 mb-2">
                  Price Font Family
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {TICKET_PRICE_FONT_FAMILY_OPTIONS.map((opt) => {
                    const active = previewAppearance.ticketPriceFontFamily === opt.value;
                    const sampleFontStyle =
                      opt.value === 'mono'
                        ? { fontFamily: "'JetBrains Mono', monospace" }
                        : opt.value === 'display'
                          ? { fontFamily: "'Plus Jakarta Sans', sans-serif" }
                          : opt.value === 'serif'
                            ? { fontFamily: "'Playfair Display', Georgia, serif" }
                            : opt.value === 'condensed'
                              ? { fontFamily: "'Oswald', sans-serif" }
                              : { fontFamily: "'DM Sans', sans-serif" };
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setGwForm({ ...gwForm, ticketPriceFontFamily: opt.value })}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'border-zinc-900 bg-zinc-900/5 ring-1 ring-zinc-900'
                            : 'border-zinc-200 bg-white hover:bg-zinc-50'
                        }`}
                      >
                        <div style={sampleFontStyle} className="text-sm font-bold text-zinc-900">
                          PKR 100 · {opt.label}
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5">{opt.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                    Price Font Weight
                  </label>
                  <select
                    value={previewAppearance.ticketPriceFontWeight}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        ticketPriceFontWeight: e.target.value as PaymentSettings['ticketPriceFontWeight'],
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-semibold bg-white border border-zinc-300 rounded-lg"
                  >
                    {TICKET_PRICE_FONT_WEIGHT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                    Text Emphasis Preset
                  </label>
                  <select
                    value={previewAppearance.ticketPriceSize}
                    onChange={(e) =>
                      setGwForm({
                        ...gwForm,
                        ticketPriceSize: e.target.value as PaymentSettings['ticketPriceSize'],
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-semibold bg-white border border-zinc-300 rounded-lg"
                  >
                    {TICKET_PRICE_SIZE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                    Slant Style
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setGwForm({ ...gwForm, ticketPriceItalic: !previewAppearance.ticketPriceItalic })
                    }
                    className={`w-full px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                      previewAppearance.ticketPriceItalic
                        ? 'bg-zinc-900 border-zinc-900 text-white italic'
                        : 'bg-white border-zinc-300 text-zinc-800 hover:bg-zinc-50'
                    }`}
                  >
                    {previewAppearance.ticketPriceItalic ? 'Italic (ON)' : 'Normal (Upright)'}
                  </button>
                </div>
              </div>
            </div>

            {/* Global App Font Family Selection (10 Presets) */}
            <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">Overall App Font Family</h3>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Select the heading and body font pairing used across QismatDraw Website and Android app.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {APP_FONT_STYLE_OPTIONS.map((opt) => {
                  const active = previewAppearance.appFontStyle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setGwForm({ ...gwForm, appFontStyle: opt.value })}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'border-zinc-900 bg-zinc-900/5 ring-1 ring-zinc-900'
                          : 'border-zinc-200 bg-white hover:bg-zinc-50'
                      }`}
                    >
                      <div
                        style={{ fontFamily: opt.headingFontCss }}
                        className="text-base font-extrabold text-zinc-900"
                      >
                        {opt.label}
                      </div>
                      <div
                        style={{ fontFamily: opt.bodyFontCss }}
                        className="text-[11px] text-zinc-500 mt-0.5"
                      >
                        {opt.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={busyId === 'appearance' || busyId === 'appearance_reset'}
                className="px-5 py-2.5 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {busyId === 'appearance' ? 'Saving & Syncing...' : 'Save & Sync Live Theme'}
              </button>
              <button
                type="button"
                disabled={busyId === 'appearance' || busyId === 'appearance_reset'}
                onClick={() => void handleResetAppearanceDefaults()}
                className="px-4 py-2.5 bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-700 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
              >
                Reset to Default
              </button>
            </div>
          </form>
        );
      })()}

      {/* 5. Registered Customers */}
      {tab === 'customers' && (() => {
        const validSelectedCustomers = customers.filter((c) =>
          selectedCustomerUids.includes(c.uid)
        );
        const allCustomersSelected =
          customers.length > 0 && validSelectedCustomers.length === customers.length;

        return (
        <div className="space-y-4">
          <div className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-900">
                  Registered Customers ({customers.length}) — Account Refresh
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Select one or more users below to refresh their accounts (clears old payment &amp; alert messages and resets session markers). Confirmed tickets, wallet balances, wallet payments, saved payment details, and profile details are never removed.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {validSelectedCustomers.length > 0 && !confirmClearSelectedUsers && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === 'clear_selected_users_history'}
                      onClick={() => {
                        setConfirmClearAllUsersHistory(false);
                        setConfirmRefreshUid(null);
                        setConfirmClearSelectedUsers(true);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh Selected Accounts ({validSelectedCustomers.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCustomerUids([]);
                        setConfirmClearSelectedUsers(false);
                      }}
                      className="px-3 py-2 text-xs font-semibold text-zinc-600 hover:text-zinc-900 border border-zinc-300 rounded-lg bg-white hover:bg-zinc-50 cursor-pointer"
                    >
                      Clear Selection
                    </button>
                  </>
                )}
                {!confirmClearAllUsersHistory && (
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_users_history'}
                    onClick={() => {
                      setConfirmClearSelectedUsers(false);
                      setConfirmRefreshUid(null);
                      setConfirmClearAllUsersHistory(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-bold rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh All Accounts
                  </button>
                )}
              </div>
            </div>

            {confirmClearSelectedUsers && validSelectedCustomers.length > 0 && (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
                <div className="space-y-0.5">
                  <div className="font-bold">
                    Refresh {validSelectedCustomers.length} Selected Account(s)?
                  </div>
                  <div className="text-amber-900">
                    Selected:{' '}
                    {validSelectedCustomers
                      .slice(0, 4)
                      .map((u) => u.displayName)
                      .join(', ')}
                    {validSelectedCustomers.length > 4
                      ? ` and ${validSelectedCustomers.length - 4} more`
                      : ''}
                    . Only old payment messages, alert notifications, and checkout markers are cleared. Tickets, wallet balances, wallet payments, and profile details stay completely intact.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_selected_users_history'}
                    onClick={() => void handleClearSelectedUsersHistory(validSelectedCustomers)}
                    className="px-3.5 py-2 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 text-white font-bold rounded-lg cursor-pointer"
                  >
                    {busyId === 'clear_selected_users_history'
                      ? 'Refreshing...'
                      : 'Confirm Refresh Selected'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'clear_selected_users_history'}
                    onClick={() => setConfirmClearSelectedUsers(false)}
                    className="px-3.5 py-2 bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-700 font-semibold rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {confirmClearAllUsersHistory && (
              <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-950">
                <div className="space-y-0.5">
                  <div className="font-bold">
                    Confirm Refresh All Accounts? (Tickets, wallet balance &amp; wallet payments will NOT be removed)
                  </div>
                  <div className="text-rose-800">
                    Refreshes all user accounts and clears finalized payment messages and alert notifications. Every user&apos;s tickets, wallet balance, wallet payments, saved payment details, and login/profile details remain untouched.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_users_history'}
                    onClick={() => void handleClearAllUsersHistory()}
                    className="px-3.5 py-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold rounded-lg cursor-pointer"
                  >
                    {busyId === 'clear_all_users_history'
                      ? 'Refreshing Accounts...'
                      : 'Confirm Refresh All'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_users_history'}
                    onClick={() => setConfirmClearAllUsersHistory(false)}
                    className="px-3.5 py-2 bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-700 font-semibold rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="py-3 pl-4 pr-2 w-10">
                  <input
                    type="checkbox"
                    checked={allCustomersSelected}
                    onChange={toggleSelectAllCustomers}
                    aria-label="Select all customers"
                    className="w-4 h-4 accent-emerald-900 rounded cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4 font-semibold">Customer Name</th>
                <th className="py-3 px-4 font-semibold">Email</th>
                <th className="py-3 px-4 font-semibold">Calling Number</th>
                <th className="py-3 px-4 font-semibold">City</th>
                <th className="py-3 px-4 font-semibold text-right">Wallet Balance</th>
                <th className="py-3 px-4 font-semibold text-right">Confirmed Tickets</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {customers.map((c) => {
                const count = tickets.filter(
                  (t) => t.userId === c.uid && (t.status === 'confirmed' || t.status === 'won')
                ).length;
                const isPrimaryBootstrappedAdmin =
                  isBootstrappedAdminEmail(c.email);
                const isProtected =
                  c.uid === admin.uid ||
                  isPrimaryBootstrappedAdmin;
                const hasRealEmail =
                  Boolean(c.email) && !isSyntheticPhoneAuthEmail(c.email);
                const isSelected = selectedCustomerUids.includes(c.uid);
                const isConfirming = confirmRemoveUid === c.uid;
                const isConfirmingRefresh = confirmRefreshUid === c.uid;
                const isBusy = busyId === c.uid;
                const isRefreshingUser = busyId === `refresh_user_${c.uid}`;

                return (
                  <tr key={c.uid} className={isSelected ? 'bg-emerald-50/45' : undefined}>
                    <td className="py-3 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCustomerSelection(c.uid)}
                        aria-label={`Select ${c.displayName}`}
                        className="w-4 h-4 accent-emerald-900 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4 font-semibold text-zinc-900">
                      <span>{c.displayName}</span>
                      {isPrimaryBootstrappedAdmin && (
                        <span className="ml-2 inline-block px-1.5 py-0.5 text-[10px] font-bold uppercase bg-emerald-100 text-emerald-900 rounded">
                          Main Admin
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-zinc-600">
                      {isSyntheticPhoneAuthEmail(c.email) ? 'Phone-registered account' : c.email}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-zinc-600">{c.phone || '—'}</td>
                    <td className="py-3 px-4 text-zinc-600">{c.city || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-emerald-800">
                      {formatAmount(Number(c.walletBalancePkr || 0))}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold">{count}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveCustomer(c)}
                            className="px-2.5 py-1 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-[11px] font-semibold rounded cursor-pointer"
                          >
                            {isBusy ? 'Removing...' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmRemoveUid(null)}
                            className="px-2.5 py-1 border border-zinc-300 text-zinc-600 hover:bg-zinc-50 text-[11px] font-semibold rounded cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : isConfirmingRefresh ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isRefreshingUser}
                            onClick={() => void handleClearSelectedUsersHistory([c], c.uid)}
                            className="px-2.5 py-1 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-[11px] font-semibold rounded cursor-pointer"
                          >
                            {isRefreshingUser ? 'Refreshing...' : 'Confirm Refresh'}
                          </button>
                          <button
                            type="button"
                            disabled={isRefreshingUser}
                            onClick={() => setConfirmRefreshUid(null)}
                            className="px-2.5 py-1 border border-zinc-300 text-zinc-600 hover:bg-zinc-50 text-[11px] font-semibold rounded cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isRefreshingUser}
                            onClick={() => {
                              setConfirmRemoveUid(null);
                              setConfirmClearSelectedUsers(false);
                              setConfirmClearAllUsersHistory(false);
                              setConfirmRefreshUid(c.uid);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-amber-200 text-amber-800 hover:bg-amber-50 text-[11px] font-semibold rounded cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Refresh
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTargetUid(c.uid);
                              setWalletAdminNotice(null);
                              setTab('wallet');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-emerald-200 text-emerald-800 hover:bg-emerald-50 text-[11px] font-semibold rounded cursor-pointer"
                          >
                            <Wallet className="w-3 h-3" />
                            Wallet
                          </button>
                          {onResetClientPassword && !isProtected && (
                            <button
                              type="button"
                              onClick={() => {
                                setClientResetNotice(null);
                                setClientResetOverrideEmail('');
                                if (hasRealEmail) {
                                  setClientResetMethod('email');
                                  setClientResetEmailQuery(c.email);
                                } else {
                                  setClientResetMethod('phone');
                                  const parsed = parsePhoneToCountryAndNational(
                                    c.phone || '',
                                    detectDefaultCountryIso()
                                  );
                                  setClientResetCountryIso(parsed.iso);
                                  setClientResetNationalPhone(parsed.national);
                                }
                                setTab('security');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-[var(--qd-accent-border)] text-[var(--qd-accent)] hover:bg-[var(--qd-accent-soft)] text-[11px] font-semibold rounded cursor-pointer"
                            >
                              <KeyRound className="w-3 h-3" />
                              Reset Password
                            </button>
                          )}
                          {isProtected ? (
                            <span className="text-[11px] font-medium text-zinc-400">Protected</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmRefreshUid(null);
                                setConfirmRemoveUid(c.uid);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 border border-rose-200 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold rounded cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Remove
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
        );
      })()}

      {/* 6. Security & Password Reset (Admin Self + Client Lookup by Email or Calling Number) */}
      {tab === 'security' && (
        <div className="space-y-6 max-w-3xl">
          {onResetOwnPassword && (
            <PasswordResetPanel
              user={admin}
              authProvider={authProvider}
              roleLabel="Administrator"
              onResetPassword={onResetOwnPassword}
              onSendOwnPhoneOtp={onSendOwnPhoneOtp}
              onConfirmOwnPhoneOtp={onConfirmOwnPhoneOtp}
            />
          )}

          {onResetClientPassword && (() => {
            const matchedCustomer = (() => {
              if (clientResetMethod === 'email') {
                const q = clientResetEmailQuery.trim().toLowerCase();
                if (!q) return null;
                return (
                  customers.find(
                    (c) =>
                      c.email?.toLowerCase() === q &&
                      !isSyntheticPhoneAuthEmail(c.email)
                  ) ||
                  customers.find(
                    (c) =>
                      !isSyntheticPhoneAuthEmail(c.email) &&
                      c.email?.toLowerCase().includes(q)
                  ) ||
                  null
                );
              }

              const digits = normalizeCallingNumberDigits(clientResetNationalPhone);
              if (!digits) return null;
              let fullE164Digits = '';
              try {
                fullE164Digits = normalizeCallingNumberDigits(
                  validateInternationalCallingNumber(
                    clientResetCountryIso,
                    clientResetNationalPhone
                  ).e164
                );
              } catch {
                fullE164Digits = digits;
              }
              return (
                customers.find((c) => {
                  const cDigits = normalizeCallingNumberDigits(c.phone || '');
                  return Boolean(
                    cDigits &&
                      (cDigits === fullE164Digits ||
                        cDigits === digits ||
                        cDigits.endsWith(digits))
                  );
                }) || null
              );
            })();

            const matchedRealEmail =
              matchedCustomer?.email && !isSyntheticPhoneAuthEmail(matchedCustomer.email)
                ? matchedCustomer.email
                : '';

            return (
              <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
                <div>
                  <div className="flex items-center gap-2 text-zinc-900 font-bold text-base">
                    <KeyRound className="w-4 h-4 text-emerald-800" />
                    Reset Client Password (By Email or Calling Number)
                  </div>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Look up any registered customer by Email ID or Calling Number (all countries) and send a password reset link or security reset alert.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 max-w-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setClientResetMethod('email');
                      setClientResetNotice(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      clientResetMethod === 'email'
                        ? 'border-emerald-800 bg-emerald-50 text-emerald-900'
                        : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    By Email
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClientResetMethod('phone');
                      setClientResetNotice(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      clientResetMethod === 'phone'
                        ? 'border-emerald-800 bg-emerald-50 text-emerald-900'
                        : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5" />
                    By Calling Number
                  </button>
                </div>

                {clientResetMethod === 'email' ? (
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Client Email Address
                    </label>
                    <input
                      type="email"
                      value={clientResetEmailQuery}
                      onChange={(e) => {
                        setClientResetEmailQuery(e.target.value);
                        setClientResetNotice(null);
                      }}
                      placeholder="Enter customer email address..."
                      className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                      Client Calling Number (All Countries)
                    </label>
                    <CallingNumberInput
                      countryIso={clientResetCountryIso}
                      nationalNumber={clientResetNationalPhone}
                      onChangeCountryIso={setClientResetCountryIso}
                      onChangeNationalNumber={(val) => {
                        setClientResetNationalPhone(val);
                        setClientResetNotice(null);
                      }}
                      focusBorderClass="focus:border-emerald-800"
                    />
                  </div>
                )}

                {matchedCustomer ? (
                  <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-zinc-900">
                          {matchedCustomer.displayName}
                        </div>
                        <div className="text-xs text-zinc-600 mt-0.5">
                          Email:{' '}
                          <span className="font-medium text-zinc-800">
                            {matchedRealEmail || 'Registered by Calling Number only'}
                          </span>{' '}
                          · Calling Number:{' '}
                          <span className="font-mono-tabular font-medium text-zinc-800">
                            {matchedCustomer.phone || '—'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {!matchedRealEmail && (
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Optional Delivery Email (if sending email reset link)
                        </label>
                        <input
                          type="email"
                          value={clientResetOverrideEmail}
                          onChange={(e) => setClientResetOverrideEmail(e.target.value)}
                          placeholder="Leave blank to send in-app reset alert to client dashboard"
                          className="w-full px-3 py-2 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-emerald-800"
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={busyId === `reset_${matchedCustomer.uid}`}
                      onClick={async () => {
                        setClientResetNotice(null);
                        setBusyId(`reset_${matchedCustomer.uid}`);
                        try {
                          const msg = await onResetClientPassword(
                            matchedCustomer,
                            clientResetMethod,
                            clientResetOverrideEmail
                          );
                          setClientResetNotice({ kind: 'success', text: msg });
                        } catch (err) {
                          setClientResetNotice({
                            kind: 'error',
                            text:
                              err instanceof Error
                                ? err.message
                                : 'Failed to process client password reset.',
                          });
                        } finally {
                          setBusyId('');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {busyId === `reset_${matchedCustomer.uid}`
                        ? 'Processing...'
                        : matchedRealEmail || clientResetOverrideEmail.trim()
                          ? 'Send Password Reset Email'
                          : 'Send Calling-Number Reset Alert'}
                    </button>
                  </div>
                ) : (clientResetEmailQuery.trim() || clientResetNationalPhone.trim()) ? (
                  <div className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-lg p-3">
                    No registered customer matched that{' '}
                    {clientResetMethod === 'email' ? 'email address' : 'calling number'}.
                  </div>
                ) : null}

                {clientResetNotice && (
                  <div
                    className={`text-xs font-medium px-3 py-2 rounded-lg border ${
                      clientResetNotice.kind === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    {clientResetNotice.text}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* 1c. Safepay Pakistan Sandbox Monitor, Payment Links & Webhook Verification */}
      {tab === 'safepay' && (() => {
        const webhookEndpointUrl =
          typeof window !== 'undefined' && window.location.origin
            ? `${window.location.origin}/api/payments/safepay/webhook`
            : '/api/payments/safepay/webhook';

        return (
          <div className="space-y-6">
            {/* Environment & Key Security Summary */}
            <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-4">
                <div>
                  <div className="inline-flex items-center gap-2 text-base font-bold text-zinc-900">
                    <ShieldCheck className="w-5 h-5 text-[var(--qd-accent)]" />
                    Safepay Pakistan — Sandbox Gateway &amp; Webhook Monitor
                  </div>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Admin-only transaction monitor. All gateway keys, IDs, and webhook secrets live exclusively in AI Studio Secrets.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start">
                  <button
                    type="button"
                    onClick={() => setTab('gateways')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[var(--qd-accent-border)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] rounded-lg cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Payment Options
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadSafepayDashboardData(true)}
                    disabled={safepayLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${safepayLoading ? 'animate-spin' : ''}`} />
                    {safepayLoading ? 'Refreshing...' : 'Refresh Status'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                  <div className="text-zinc-500">Environment &amp; Currency</div>
                  <div className="font-mono-tabular font-bold text-emerald-800 mt-1">
                    {safepayConfig?.environment?.toUpperCase() || 'SANDBOX'} · {safepayConfig?.currency || 'PKR'}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {safepayConfig?.checkoutBaseUrl || 'https://sandbox.api.getsafepay.com'}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                  <div className="text-zinc-500">Credentials Source</div>
                  <div
                    className={`font-bold mt-1 ${
                      safepayConfig?.configured ? 'text-emerald-800' : 'text-amber-700'
                    }`}
                  >
                    {safepayConfig?.configured
                      ? 'Configured in AI Studio Secrets'
                      : 'Pending in AI Studio Secrets'}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Server-only runtime verification
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
                  <div className="text-zinc-500">Automatic Verification &amp; Expiry</div>
                  <div className="font-bold mt-1 text-emerald-800">
                    Active · Auto-Timeout ({Math.round((safepayConfig?.checkoutTimeoutSeconds || 600) / 60)} min)
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {safepayConfig?.webhookConfigured
                      ? 'Webhook HMAC Secured'
                      : 'Reporter API + Webhook Active'}
                  </div>
                </div>
              </div>

              {safepayConfig?.paymentMethods && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-zinc-900">
                    Live Enabled Payment Methods (Merchant Account)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                    {(
                      ['card', 'google_pay', 'jazzcash', 'easypaisa', 'raast'] as SafepayPaymentMethodId[]
                    ).map((methodId) => {
                      const cap = safepayConfig.paymentMethods![methodId];
                      if (!cap) return null;
                      return (
                        <div
                          key={methodId}
                          className={`p-3 rounded-xl border ${
                            cap.enabled
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-amber-50/70 border-amber-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-zinc-900">{cap.label}</span>
                            <span
                              className={`text-[10px] font-extrabold uppercase ${
                                cap.enabled ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {cap.enabled ? 'Active' : 'Disabled'}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-600 mt-1">
                            {cap.enabled
                              ? cap.apiEngine === 'legacy_v1' || cap.checkoutFlow === 'hosted_v1'
                                ? `${cap.intent} · Legacy Payments 1.0 (v1/v2)`
                                : `${cap.intent} · Payments 2.0 (v3)`
                              : cap.activationRequirement || cap.reason}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {safepayConfig.environment === 'sandbox' && (
                    <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-950 leading-relaxed">
                      <span className="font-bold">Safepay Sandbox Dashboard Note:</span>{' '}
                      <strong>Card</strong> &amp; <strong>Google Pay</strong> run on{' '}
                      <strong>Payments 2.0 (v3)</strong> and settle immediately into your Safepay
                      Sandbox <em>Payments 2.0</em> history and balance.{' '}
                      <strong>JazzCash</strong> &amp; <strong>Easypaisa</strong> use Safepay&apos;s{' '}
                      <strong>Legacy Payments 1.0 (v1/v2 PayFast)</strong> rail—so they never
                      appear under <em>Payments 2.0</em>, and when PayFast&apos;s Sandbox switch
                      declines capture (e.g. code <code>002</code> / <code>999</code>), PKR 0 is
                      settled and QismatDraw marks the attempt as <strong>Failed</strong>.
                    </div>
                  )}
                </div>
              )}

              <div className="p-4 rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-900">
                    Safepay Webhook Endpoint URL (Add in Safepay Sandbox Dashboard)
                  </div>
                  <div className="font-mono-tabular text-[11px] text-zinc-700 break-all mt-0.5">
                    {webhookEndpointUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopySafepayText('webhook_url', webhookEndpointUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-800 hover:bg-zinc-50 shrink-0 cursor-pointer"
                >
                  {safepayCopiedKey === 'webhook_url' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {safepayCopiedKey === 'webhook_url' ? 'Copied' : 'Copy Webhook URL'}
                </button>
              </div>
            </div>

            {safepayNotice && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-medium ${
                  safepayNotice.kind === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                {safepayNotice.text}
              </div>
            )}

            {/* Custom PKR Sandbox Test Link Generator */}
            <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
              <form onSubmit={handleGenerateSafepayTestLink} className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-zinc-900">
                      Generate Safepay Sandbox Payment Link (Custom PKR Amount)
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Calls your backend API to create an official Safepay Sandbox order + passport token for any custom PKR amount (repeated tests allowed).
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="sm:w-52">
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Payment Method
                    </label>
                    <select
                      value={safepayTestMethod}
                      onChange={(e) =>
                        setSafepayTestMethod(e.target.value as SafepayPaymentMethodId)
                      }
                      className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-buy-btn)]"
                    >
                      {(
                        ['card', 'google_pay', 'jazzcash', 'easypaisa', 'raast'] as SafepayPaymentMethodId[]
                      ).map((id) => {
                        const cap = safepayConfig?.paymentMethods?.[id];
                        const merchantDisabled = Boolean(cap && !cap.enabled);
                        return (
                          <option key={id} value={id}>
                            {cap?.label || id.toUpperCase()}
                            {merchantDisabled ? ' (Merchant Inactive)' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="sm:w-52">
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Custom Test Amount (PKR)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      required
                      placeholder="Any PKR amount"
                      value={safepayTestAmount}
                      onChange={(e) => setSafepayTestAmount(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-buy-btn)]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyId === 'safepay_test_link' || (safepayConfig ? !safepayConfig.configured : false)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {busyId === 'safepay_test_link'
                      ? 'Generating Link...'
                      : `Pay Now · Generate PKR ${Number(safepayTestAmount) > 0 ? Number(safepayTestAmount).toLocaleString('en-PK') : 'Custom'} Link`}
                  </button>
                </div>
              </form>

              {latestGeneratedSafepayOrder && (
                <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-zinc-900">
                      Latest Generated Order — {latestGeneratedSafepayOrder.orderId} (
                      {formatPkr(latestGeneratedSafepayOrder.amountPkr)})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopySafepayText(
                            'latest_link',
                            latestGeneratedSafepayOrder.checkoutUrl
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded-md text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                      >
                        {safepayCopiedKey === 'latest_link' ? (
                          <Check className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {safepayCopiedKey === 'latest_link' ? 'Copied' : 'Copy Link'}
                      </button>
                      {latestGeneratedSafepayOrder.paymentMethod !== 'easypaisa' &&
                        latestGeneratedSafepayOrder.paymentMethod !== 'jazzcash' && (
                          <a
                            href={latestGeneratedSafepayOrder.checkoutUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] font-semibold rounded-md hover:bg-[var(--qd-buy-btn-hover)]"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open Checkout
                          </a>
                        )}
                    </div>
                  </div>
                  {(latestGeneratedSafepayOrder.checkoutFlow === 'direct_wallet' ||
                    latestGeneratedSafepayOrder.paymentMethod === 'easypaisa' ||
                    latestGeneratedSafepayOrder.paymentMethod === 'jazzcash') ? (
                    <div className="rounded-xl border border-zinc-200 overflow-hidden bg-white">
                      <SafepayMobileWalletPanel
                        key={latestGeneratedSafepayOrder.orderId}
                        order={latestGeneratedSafepayOrder}
                        defaultPhone={
                          admin.phone ||
                          (latestGeneratedSafepayOrder.paymentMethod === 'easypaisa'
                            ? '03451111111'
                            : '03021111111')
                        }
                        onOrderUpdated={(updatedOrder) => {
                          setLatestGeneratedSafepayOrder(updatedOrder);
                          setSafepayTxs((prev) => [
                            updatedOrder,
                            ...prev.filter((o) => o.orderId !== updatedOrder.orderId),
                          ]);
                        }}
                        onPaymentCaptured={() => {
                          void loadSafepayDashboardData(false);
                        }}
                      />
                    </div>
                  ) : (
                    <div className="font-mono-tabular text-[11px] text-zinc-600 break-all">
                      {latestGeneratedSafepayOrder.checkoutUrl}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Generated Payment Links & Automatic Transaction Status Table */}
            {(() => {
              const sfPendingCount = safepayTxs.filter(
                (tx) => tx.status === 'pending' || tx.status === 'processing'
              ).length;
              const sfFailedCount = safepayTxs.filter((tx) => tx.status === 'failed').length;
              const sfCancelledCount = safepayTxs.filter((tx) => tx.status === 'cancelled').length;
              const sfExpiredCount = safepayTxs.filter((tx) => tx.status === 'expired').length;
              const sfUnsuccessfulCount = sfFailedCount + sfCancelledCount + sfExpiredCount;
              const sfPaidCount = safepayTxs.filter((tx) => tx.status === 'paid').length;
              const sfClearableCount = sfPendingCount + sfUnsuccessfulCount;
              const sfPaidMatchingTimeframeCount = safepayTxs.filter(
                (tx) => tx.status === 'paid' && matchesSafepayTimeframe(tx, safepayPaidTimeframe)
              ).length;
              const sfMethodCounts: Record<SafepayPaymentMethodId, number> = {
                jazzcash: safepayTxs.filter((tx) => tx.paymentMethod === 'jazzcash').length,
                easypaisa: safepayTxs.filter((tx) => tx.paymentMethod === 'easypaisa').length,
                card: safepayTxs.filter((tx) => !tx.paymentMethod || tx.paymentMethod === 'card').length,
                google_pay: safepayTxs.filter((tx) => tx.paymentMethod === 'google_pay').length,
                raast: safepayTxs.filter((tx) => tx.paymentMethod === 'raast').length,
              };
              const getSafepayMethodBadge = (method?: SafepayPaymentMethodId) => {
                if (method === 'jazzcash') {
                  return {
                    label: 'JazzCash',
                    cls: 'bg-rose-50 border-rose-200 text-rose-800',
                  };
                }
                if (method === 'easypaisa') {
                  return {
                    label: 'Easypaisa',
                    cls: 'bg-emerald-50 border-emerald-200 text-emerald-800',
                  };
                }
                if (method === 'google_pay') {
                  return {
                    label: 'Google Pay',
                    cls: 'bg-sky-50 border-sky-200 text-sky-800',
                  };
                }
                if (method === 'raast') {
                  return {
                    label: 'Raast',
                    cls: 'bg-violet-50 border-violet-200 text-violet-800',
                  };
                }
                return {
                  label: 'Card',
                  cls: 'bg-zinc-100 border-zinc-200 text-zinc-700',
                };
              };
              const filteredSafepayTxs = safepayTxs.filter((tx) => {
                const normalizedMethod: SafepayPaymentMethodId = tx.paymentMethod || 'card';
                if (safepayMethodFilter !== 'all' && normalizedMethod !== safepayMethodFilter) {
                  return false;
                }
                if (safepayStatusFilter === 'paid') return tx.status === 'paid';
                if (safepayStatusFilter === 'failed') return tx.status === 'failed';
                if (safepayStatusFilter === 'cancelled') return tx.status === 'cancelled';
                if (safepayStatusFilter === 'expired') return tx.status === 'expired';
                if (safepayStatusFilter === 'pending') {
                  return tx.status === 'pending' || tx.status === 'processing';
                }
                return true;
              });

              return (
              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
                <div className="p-6 border-b border-zinc-200 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-zinc-900">
                        Automatic Transaction History &amp; Payment Links ({safepayTxs.length})
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Transactions are verified via Safepay Reporter API &amp; Webhook. Uncompleted checkouts automatically expire after {Math.round((safepayConfig?.checkoutTimeoutSeconds || 600) / 60)} minutes (auto-extended during 3DS bank verification). Admin can clean both unpaid and paid history by timeframe without affecting issued tickets or wallet balances.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={sfUnsuccessfulCount === 0 || busyId.startsWith('sf_clear_')}
                        onClick={() => setConfirmSafepayClearScope('rejected')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-50 hover:bg-red-100 disabled:opacity-45 text-red-700 border border-red-200 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear Failed / Cancelled / Expired ({sfUnsuccessfulCount})
                      </button>
                      {sfPendingCount > 0 && (
                        <button
                          type="button"
                          disabled={sfClearableCount === 0 || busyId.startsWith('sf_clear_')}
                          onClick={() => setConfirmSafepayClearScope('pending_and_rejected')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear All Unpaid ({sfClearableCount})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Clean Paid History by Timeframe (Current, Last Week, Last Month, Older, All) */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-zinc-50 border border-zinc-200">
                    <div className="text-xs text-zinc-700">
                      <span className="font-bold text-zinc-900">Clean Paid History</span>
                      <span className="text-zinc-500 ml-1.5">
                        ({sfPaidCount} paid record{sfPaidCount === 1 ? '' : 's'} total)
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Paid history cleanup timeframe"
                        value={safepayPaidTimeframe}
                        disabled={busyId.startsWith('sf_clear_')}
                        onChange={(e) => {
                          setSafepayPaidTimeframe(e.target.value as SafepayClearTimeframe);
                          if (confirmSafepayClearScope === 'paid') {
                            setConfirmSafepayClearScope(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-[var(--qd-buy-btn)] cursor-pointer"
                      >
                        <option value="current">Current (Today / 24h)</option>
                        <option value="last_week">Last Week (Last 7 Days)</option>
                        <option value="last_month">Last Month (Last 30 Days)</option>
                        <option value="older_than_week">Older than 1 Week</option>
                        <option value="older_than_month">Older than 1 Month</option>
                        <option value="all">All Paid History</option>
                      </select>
                      <button
                        type="button"
                        disabled={
                          sfPaidMatchingTimeframeCount === 0 || busyId.startsWith('sf_clear_')
                        }
                        onClick={() => setConfirmSafepayClearScope('paid')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clean Paid ({sfPaidMatchingTimeframeCount})
                      </button>
                    </div>
                  </div>

                  {/* Status Filter Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `All (${safepayTxs.length})` },
                        { id: 'paid', label: `Paid (${sfPaidCount})` },
                        { id: 'failed', label: `Failed (${sfFailedCount})` },
                        { id: 'cancelled', label: `Cancelled (${sfCancelledCount})` },
                        { id: 'expired', label: `Expired (${sfExpiredCount})` },
                        { id: 'pending', label: `Processing (${sfPendingCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSafepayStatusFilter(f.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          safepayStatusFilter === f.id
                            ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                            : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {/* Payment Method Filter Bar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-zinc-500 mr-1">Method:</span>
                    {(
                      [
                        { id: 'all', label: `All Methods (${safepayTxs.length})` },
                        { id: 'jazzcash', label: `JazzCash (${sfMethodCounts.jazzcash})` },
                        { id: 'easypaisa', label: `Easypaisa (${sfMethodCounts.easypaisa})` },
                        { id: 'card', label: `Card (${sfMethodCounts.card})` },
                        { id: 'google_pay', label: `Google Pay (${sfMethodCounts.google_pay})` },
                        { id: 'raast', label: `Raast (${sfMethodCounts.raast})` },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSafepayMethodFilter(m.id)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          safepayMethodFilter === m.id
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {confirmSafepayClearScope && (
                    <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                      <span>
                        {confirmSafepayClearScope === 'paid'
                          ? `Clean ${sfPaidMatchingTimeframeCount} paid Safepay Sandbox record(s) matching "${safepayTimeframeLabel(safepayPaidTimeframe)}"? All issued tickets, draws, and user wallet balances stay untouched.`
                          : confirmSafepayClearScope === 'pending'
                            ? `Clear all ${sfPendingCount} in-progress Safepay history item(s)? Paid records will not be affected.`
                            : confirmSafepayClearScope === 'rejected'
                              ? `Clear all ${sfUnsuccessfulCount} failed / cancelled / expired Safepay history item(s)? Paid records will not be affected.`
                              : `Clear all ${sfClearableCount} unpaid Safepay history item(s)? Paid records remain protected.`}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId.startsWith('sf_clear_')}
                          onClick={() =>
                            void handleClearSafepayHistory(
                              confirmSafepayClearScope,
                              confirmSafepayClearScope === 'paid' ? safepayPaidTimeframe : 'all'
                            )
                          }
                          className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                        >
                          {busyId.startsWith('sf_clear_') ? 'Clearing...' : 'Confirm Clear'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmSafepayClearScope(null)}
                          className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {filteredSafepayTxs.length === 0 ? (
                  <div className="p-10 text-center text-sm text-zinc-500 space-y-2">
                    <div>
                      {safepayTxs.length === 0
                        ? 'No Safepay Sandbox transactions generated yet. Use the generator above to test JazzCash, Easypaisa, or Card with any custom PKR amount, or pay via online checkout.'
                        : `No Safepay Sandbox transactions match the current filter (${safepayStatusFilter}${safepayMethodFilter !== 'all' ? ` · ${safepayMethodFilter}` : ''}).`}
                    </div>
                    {safepayTxs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSafepayStatusFilter('all');
                          setSafepayMethodFilter('all');
                        }}
                        className="text-xs font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                      >
                        Show all {safepayTxs.length} Safepay record(s)
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-200">
                    {filteredSafepayTxs.map((tx) => {
                      const methodBadge = getSafepayMethodBadge(tx.paymentMethod);
                      return (
                      <div key={tx.orderId} className="p-5 sm:p-6 space-y-3">
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono-tabular font-bold text-zinc-900">
                                {tx.orderId}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] border ${
                                  tx.status === 'paid'
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : tx.status === 'processing'
                                      ? 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-[var(--qd-accent)]'
                                      : tx.status === 'failed'
                                        ? 'bg-red-50 border-red-200 text-red-700'
                                        : tx.status === 'cancelled'
                                          ? 'bg-zinc-100 border-zinc-300 text-zinc-700'
                                          : tx.status === 'expired'
                                            ? 'bg-orange-50 border-orange-200 text-orange-800'
                                            : 'bg-amber-50 border-amber-200 text-amber-800'
                                }`}
                              >
                                {tx.status.toUpperCase()}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${methodBadge.cls}`}
                              >
                                {methodBadge.label}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full font-bold text-[10px] border ${
                                  tx.gateway === 'cashmaal'
                                    ? 'bg-sky-50 border-sky-200 text-sky-800'
                                    : tx.gateway === 'volzix'
                                      ? 'bg-violet-50 border-violet-200 text-violet-800'
                                      : 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-[var(--qd-accent)]'
                                }`}
                              >
                                {tx.gateway === 'cashmaal'
                                  ? 'CashMaal'
                                  : tx.gateway === 'volzix'
                                    ? 'Volzix'
                                    : 'SafePay'}
                              </span>
                              <span className="px-2 py-0.5 rounded-full font-semibold text-[10px] bg-zinc-50 border border-zinc-200 text-zinc-600">
                                {tx.purpose === 'wallet_topup' ? 'Wallet Recharge' : 'Ticket Order'}
                              </span>
                              {tx.refundStatus && tx.refundStatus !== 'none' && (
                                <span
                                  className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] border ${
                                    tx.refundStatus === 'refunded'
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                      : 'bg-rose-50 border-rose-200 text-rose-800'
                                  }`}
                                >
                                  {tx.refundStatus.replace(/_/g, ' ')}
                                </span>
                              )}
                              <span className="font-mono-tabular text-[11px] text-zinc-500">
                                Gateway State: {tx.safepayState}
                              </span>
                              {tx.isTestPayment && (
                                <span className="px-2 py-0.5 rounded bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] font-semibold text-[10px]">
                                  Sandbox Test
                                </span>
                              )}
                            </div>

                            <div className="text-sm font-semibold text-zinc-900">
                              {tx.prizeTitle || 'Safepay Sandbox Order'} —{' '}
                              <span className="font-mono-tabular text-[var(--qd-accent)]">
                                {formatPkr(tx.amountPkr)}
                              </span>
                            </div>

                            <div className="text-xs text-zinc-600 flex flex-wrap gap-x-3 gap-y-1">
                              <span>Customer: {tx.userName || 'Participant'}</span>
                              {tx.userPhone && (
                                <span className="font-mono-tabular">Phone: {tx.userPhone}</span>
                              )}
                              <span className="font-mono-tabular">Tracker: {tx.tracker}</span>
                              {tx.ticketNumbers.length > 0 && (
                                <span className="font-mono-tabular">
                                  Tickets: {tx.ticketNumbers.join(', ')}
                                </span>
                              )}
                            </div>

                            {tx.failureReason && tx.status !== 'paid' && (
                              <div className="text-xs text-rose-700">
                                Reason: {tx.failureReason}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 text-[11px] pt-0.5">
                              <span
                                className={
                                  tx.verifiedByWebhook ? 'text-emerald-700 font-semibold' : 'text-zinc-400'
                                }
                              >
                                Webhook: {tx.verifiedByWebhook ? 'Received' : 'Standby'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  tx.verifiedByReporter
                                    ? 'text-emerald-700 font-semibold'
                                    : 'text-zinc-400'
                                }
                              >
                                Reporter API: {tx.verifiedByReporter ? 'Auto-Verified' : 'Auto-Checked'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular text-zinc-500">
                                Created: {formatPktDateTime(tx.createdAt)}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleCopySafepayText(tx.orderId, tx.checkoutUrl)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white border border-zinc-300 rounded-lg text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                            >
                              {safepayCopiedKey === tx.orderId ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {safepayCopiedKey === tx.orderId ? 'Copied Link' : 'Copy Link'}
                            </button>

                            <a
                              href={tx.checkoutUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-zinc-900 text-white rounded-lg hover:bg-zinc-800"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Open Link
                            </a>

                            {(tx.status === 'pending' || tx.status === 'processing') && (
                              <button
                                type="button"
                                disabled={busyId === `sf_verify_${tx.orderId}`}
                                onClick={() => void handleVerifySafepayTx(tx)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-zinc-100 hover:bg-zinc-200 disabled:opacity-60 text-zinc-800 border border-zinc-300 rounded-lg cursor-pointer"
                                title="Trigger immediate sync (also runs automatically every 15s)"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${
                                    busyId === `sf_verify_${tx.orderId}` ? 'animate-spin' : ''
                                  }`}
                                />
                                {busyId === `sf_verify_${tx.orderId}` ? 'Syncing...' : 'Sync Now'}
                              </button>
                            )}

                            {confirmSafepayDeleteOrderId === tx.orderId ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyId === `sf_del_${tx.orderId}`}
                                  onClick={() => void handleDeleteSingleSafepayTx(tx)}
                                  className="px-2.5 py-1.5 text-xs font-semibold bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white rounded-lg cursor-pointer"
                                >
                                  {busyId === `sf_del_${tx.orderId}` ? 'Clearing...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSafepayDeleteOrderId(null)}
                                  className="px-2.5 py-1.5 text-xs font-semibold bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 rounded-lg cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === `sf_del_${tx.orderId}`}
                                onClick={() => setConfirmSafepayDeleteOrderId(tx.orderId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded-lg cursor-pointer"
                                title={
                                  tx.status === 'paid'
                                    ? 'Remove this paid record from Safepay Sandbox history (tickets stay intact)'
                                    : 'Clear this record from history'
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Clear
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 font-mono-tabular text-[11px] text-zinc-600 break-all">
                          {tx.checkoutUrl}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
              );
            })()}
          </div>
        );
      })()}

      {/* 6. Alerts History & Immutable Audit Log */}
      {tab === 'audit' && (
        <div className="space-y-6">
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-6 border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-emerald-800" />
                  <h2 className="text-base font-bold text-zinc-900">
                    Alerts History ({notifications.length})
                  </h2>
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Alerts history clears automatically 1 week ({HISTORY_AUTO_CLEAR_DAYS} days) after draw announcement.
                </p>
              </div>
              {notifications.length > 0 && (
                <button
                  type="button"
                  disabled={busyId === 'clear_all_alerts_history'}
                  onClick={() => setConfirmClearAllAlertsHistory(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {busyId === 'clear_all_alerts_history' ? 'Clearing...' : 'Clear Alerts History'}
                </button>
              )}
            </div>
            {confirmClearAllAlertsHistory && (
              <div className="px-6 py-3 bg-rose-50 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                <span>
                  Permanently clear all {notifications.length} alert notification(s) from history?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_all_alerts_history'}
                    onClick={() => void handleClearAllAlertsHistory()}
                    className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    {busyId === 'clear_all_alerts_history' ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllAlertsHistory(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {notifications.length === 0 ? (
              <div className="p-8 text-center text-sm text-zinc-500">No alerts in history.</div>
            ) : (
              <div className="divide-y divide-zinc-100 max-h-96 overflow-y-auto">
                {notifications.slice(0, 100).map((n) => (
                  <div
                    key={n.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-zinc-900">{n.title}</div>
                      <div className="text-zinc-600 mt-0.5">{n.message}</div>
                    </div>
                    <div className="font-mono-tabular text-[11px] text-zinc-400 shrink-0">
                      {formatPktDateTime(n.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-6 border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-emerald-800 shrink-0" />
                <h2 className="text-base font-bold text-zinc-900">Administrative Audit Trail</h2>
              </div>
              {auditLogs.length > 0 && (
                <button
                  type="button"
                  disabled={busyId === 'clear_audit_trail'}
                  onClick={() => setConfirmClearAuditTrail(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer shrink-0 self-start sm:self-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {busyId === 'clear_audit_trail' ? 'Clearing...' : 'Clear Audit Trail'}
                </button>
              )}
            </div>
            {confirmClearAuditTrail && (
              <div className="px-6 py-3 bg-rose-50 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                <span>
                  Permanently clear all {auditLogs.length} administrative audit trail record(s) from history?
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === 'clear_audit_trail'}
                    onClick={() => void handleClearAuditTrail()}
                    className="px-3 py-1.5 bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white font-semibold rounded-md cursor-pointer"
                  >
                    {busyId === 'clear_audit_trail' ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAuditTrail(false)}
                    className="px-3 py-1.5 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {auditLogs.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">No audit entries yet.</div>
            ) : (
              <div className="divide-y divide-zinc-100">
                {auditLogs.map((log) => (
                  <div key={log.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono-tabular font-semibold text-emerald-900">
                        {log.action}
                      </span>{' '}
                      <span className="text-zinc-500">by {log.actorEmail}</span>
                      <div className="text-zinc-700 mt-0.5">{log.details}</div>
                    </div>
                    <div className="font-mono-tabular text-[11px] text-zinc-400 shrink-0">
                      {formatPktDateTime(log.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

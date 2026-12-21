import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  Copy,
  CreditCard,
  Globe,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Ticket as TicketIcon,
  Wallet,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import {
  ALL_COUNTRIES,
  COUNTRY_TO_CURRENCY_CODE,
  formatMoneyFromPkr,
  getCurrencyOption,
  isValidCurrencyCode,
  resolveActiveCurrencyCode,
  WORLD_CURRENCIES,
} from '../lib/currencies';
import {
  autoConfirmGatewayPayment,
  autoReleaseGatewayPayment,
  issueVerifiedGatewayTicketsTransaction,
  purchaseCartBundleTransaction,
  updatePaymentSettingFields,
  verifyPaymentAndConfirmTickets,
} from '../lib/drawService';
import { db } from '../lib/firebase';
import { copyTextToClipboard, formatPkr, formatPktDateTime } from '../lib/formatters';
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
  releaseInventoryHold,
  requestOversoldRefundOrCancel,
  verifySafepayPayment,
} from '../lib/safepayClient';
import {
  createMultiGatewayCheckoutSession,
  fetchPublicPaymentGateways,
  isTrustedGatewayCheckoutUrl,
} from '../lib/paymentGatewayClient';
import type {
  GatewayPublicStatus,
  Payment,
  PaymentMethod,
  PaymentSettings,
  Prize,
  SafepayConfigStatus,
  SafepayOrderRecord,
  SafepayPaymentMethodId,
  UserProfile,
} from '../types/draw';
import { useLanguage, type TranslationKey } from '../contexts/LanguageContext';
import { getTicketPriceClassName, resolveAppearanceSettings } from '../lib/appearanceTheme';
import type { CartItem } from './CartView';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { SafepayMobileWalletPanel } from './SafepayMobileWalletPanel';
import { MobileWalletDirectPanel } from './MobileWalletDirectPanel';

interface TicketPurchaseModalProps {
  prize: Prize | null;
  cartItems?: CartItem[] | null;
  initialQuantity?: number;
  initialStep?: 'select' | 'payment';
  initialMethod?: PaymentMethod | 'google_pay';
  autoStartSafepay?: boolean;
  onAutoStartConsumed?: () => void;
  user: UserProfile | null;
  isAdmin: boolean;
  userCurrentTicketCount: number;
  userTicketCountByPrize?: Record<string, number>;
  paymentSettings: PaymentSettings;
  displayCurrencyCode?: string;
  formatMoney?: (amountPkr: number) => string;
  onChangeDisplayCurrency?: (code: string) => void;
  onClose: () => void;
  onRequireAuth: () => void;
  onOpenWallet?: () => void;
  onPaymentFailed?: (info: {
    status: 'failed' | 'cancelled' | 'expired';
    message: string;
    orderId: string;
    tracker: string;
    amountPkr: number;
  }) => void;
  onSuccess: (result: {
    paymentId: string;
    ticketNumbers: string[];
    receiptHash: string;
    soldOutTriggered?: boolean;
    checkedOutPrizeIds: string[];
  }) => void;
}

type CheckoutUiMethod = PaymentMethod | 'google_pay';

const METHODS: Array<{ id: CheckoutUiMethod; label: string; subtitle: string }> = [
  { id: 'card', label: 'Card Payment', subtitle: 'Visa · Mastercard' },
  { id: 'google_pay', label: 'Google Pay', subtitle: 'Fast Digital Pay' },
  { id: 'jazzcash', label: 'JazzCash', subtitle: 'Mobile Wallet' },
  { id: 'easypaisa', label: 'Easypaisa', subtitle: 'Mobile Wallet' },
  { id: 'raast', label: 'Raast', subtitle: 'Instant SBP Pay' },
  { id: 'cashmaal', label: 'CashMaal', subtitle: 'CashMaal PKR Gateway' },
  { id: 'volzix', label: 'Volzix', subtitle: 'Volzix Digital Gateway' },
  { id: 'wallet', label: 'Wallet Balance', subtitle: 'QismatDraw PKR' },
  { id: 'bank_transfer', label: 'Bank Transfer', subtitle: 'Pakistani Bank IBFT' },
];

function mapToSafepayMethodId(m: CheckoutUiMethod): SafepayPaymentMethodId | null {
  if (m === 'card' || m === 'safepay') return 'card';
  if (m === 'google_pay') return 'google_pay';
  if (m === 'jazzcash') return 'jazzcash';
  if (m === 'easypaisa') return 'easypaisa';
  if (m === 'raast') return 'raast';
  return null;
}

function toFirestorePaymentMethod(m: CheckoutUiMethod): PaymentMethod {
  return m === 'google_pay' ? 'card' : m;
}

function getSafepayMethodLabel(
  m?: SafepayPaymentMethodId,
  gateway?: 'safepay' | 'cashmaal' | 'volzix'
): string {
  if (gateway === 'cashmaal') return 'CashMaal Checkout';
  if (gateway === 'volzix') return 'Volzix Checkout';
  switch (m) {
    case 'google_pay':
      return 'Google Pay';
    case 'jazzcash':
      return 'JazzCash';
    case 'easypaisa':
      return 'Easypaisa';
    case 'raast':
      return 'Raast Payment';
    default:
      return 'Card Payment';
  }
}

function formatCardInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function detectBrandLabel(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (!d) return 'Any Country Accepted';
  if (/^4/.test(d)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(d)) return 'Mastercard';
  if (/^3[47]/.test(d)) return 'American Express';
  if (/^62/.test(d)) return 'UnionPay';
  if (/^6(?:011|5)/.test(d)) return 'Discover';
  if (/^35/.test(d)) return 'JCB';
  if (/^3(?:0[0-5]|[68])/.test(d)) return 'Diners Club';
  return 'International Card';
}

export function TicketPurchaseModal({
  prize,
  cartItems = null,
  initialQuantity = 1,
  initialMethod,
  autoStartSafepay = false,
  onAutoStartConsumed,
  user,
  isAdmin,
  userCurrentTicketCount,
  userTicketCountByPrize = {},
  paymentSettings,
  displayCurrencyCode,
  formatMoney,
  onChangeDisplayCurrency,
  onClose,
  onRequireAuth,
  onOpenWallet,
  onPaymentFailed,
  onSuccess,
}: TicketPurchaseModalProps) {
  const { t } = useLanguage();
  const isCartBundle = Boolean(cartItems && cartItems.length > 0);
  const showAllCountriesSelector = paymentSettings.showAllCountryCurrencies !== false;
  const activeCurrencyCode = isValidCurrencyCode(displayCurrencyCode)
    ? displayCurrencyCode.toUpperCase()
    : resolveActiveCurrencyCode(paymentSettings, null);
  const formatPrice =
    formatMoney ||
    ((amountPkr: number) => formatMoneyFromPkr(amountPkr, activeCurrencyCode, paymentSettings));
  const appearance = resolveAppearanceSettings(paymentSettings);
  const priceStyleClass = getTicketPriceClassName(appearance);

  const [quantity, setQuantity] = useState(initialQuantity);
  const [bundleQuantities, setBundleQuantities] = useState<Record<string, number>>({});
  const normalizedInitialMethod: CheckoutUiMethod = (() => {
    if (initialMethod === 'safepay') return 'card';
    if (initialMethod) return initialMethod;
    const firstEnabled = METHODS.find((m) => {
      switch (m.id) {
        case 'wallet':
          return paymentSettings.showWallet !== false;
        case 'card':
        case 'safepay':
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
          return false;
        case 'volzix':
          return false;
        case 'bank_transfer':
          return paymentSettings.showBankTransfer !== false;
      }
    });
    return firstEnabled?.id || 'card';
  })();
  const [method, setMethod] = useState<CheckoutUiMethod>(normalizedInitialMethod);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  // International Card Fields
  const [billingCountry, setBillingCountry] = useState('United Arab Emirates');
  const [customCountry, setCustomCountry] = useState('');
  const [displayCurrency, setDisplayCurrency] = useState<string>(activeCurrencyCode);
  const [cardholderName, setCardholderName] = useState(user?.displayName || '');
  const [cardNumber, setCardNumber] = useState('');
  const [expiryMonth, setExpiryMonth] = useState('');
  const [expiryYear, setExpiryYear] = useState('');
  const [cvc, setCvc] = useState('');

  // Pakistani Wallet / IBFT Fields
  const [transactionId, setTransactionId] = useState('');
  const [senderAccount, setSenderAccount] = useState(user?.phone || '');
  const [receiptNote, setReceiptNote] = useState('');
  const [copiedField, setCopiedField] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [openingMethodId, setOpeningMethodId] = useState<CheckoutUiMethod | null>(null);
  const [inlineMethodStep, setInlineMethodStep] = useState<CheckoutUiMethod | null>(null);
  const submittingLockRef = useRef(false);
  const [manualFallback, setManualFallback] = useState(false);
  const [error, setError] = useState('');
  const [safepayConfig, setSafepayConfig] = useState<SafepayConfigStatus | null>(null);
  const [safepayConfigUnreachable, setSafepayConfigUnreachable] = useState(false);
  const [publicGateways, setPublicGateways] = useState<GatewayPublicStatus[]>([]);
  const [manageOptionsOpen, setManageOptionsOpen] = useState(false);
  const [togglingOptionKey, setTogglingOptionKey] = useState<string | null>(null);
  const [nativeWalletCheckoutOpenedUrl, setNativeWalletCheckoutOpenedUrl] = useState('');
  const autoStartedRef = useRef(false);
  const submitCheckoutRef = useRef<((methodOverride?: CheckoutUiMethod) => Promise<void>) | null>(null);
  const [safepayRedirectSession, setSafepayRedirectSession] = useState<{
    order: SafepayOrderRecord;
    paymentIds: string[];
    ticketNumbers: string[];
    isTest: boolean;
    autoRedirected: boolean;
    livePolling?: boolean;
    isDirectMobileOffline?: boolean;
  } | null>(null);
  const [checkoutIframeLoaded, setCheckoutIframeLoaded] = useState(false);
  const [checkoutIframeSettling, setCheckoutIframeSettling] = useState(false);
  const [paymentConfirmedOnServer, setPaymentConfirmedOnServer] = useState(false);
  const [checkoutSecondsLeft, setCheckoutSecondsLeft] = useState<number>(600);
  const [checkoutProcessing3ds, setCheckoutProcessing3ds] = useState(false);
  const [verifyingManual, setVerifyingManual] = useState(false);
  const [verifyStatusMessage, setVerifyStatusMessage] = useState('');
  const triggerPollRef = useRef<
    ((returnStatus?: string, manualTrigger?: boolean) => Promise<void>) | null
  >(null);
  const openedFullScreenRef = useRef(false);
  const checkoutAttemptNonceRef = useRef(0);
  const activeSessionRef = useRef<{
    order: SafepayOrderRecord;
    paymentIds: string[];
    ticketNumbers: string[];
    isTest: boolean;
    autoRedirected: boolean;
    isDirectMobileOffline?: boolean;
  } | null>(null);
  const pendingReservationRef = useRef<{
    tracker: string;
    promise: Promise<{
      paymentIds: string[];
      allTicketNumbers: string[];
    } | null>;
  } | null>(null);
  const activeCheckoutMetaRef = useRef<{
    tracker: string;
    items: Array<{ prize: Prize; quantity: number }>;
    method: PaymentMethod;
    uiMethod: CheckoutUiMethod;
    methodDisplayName: string;
    receiptNote: string;
  } | null>(null);
  const latestCheckoutPropsRef = useRef({
    user,
    isAdmin,
    method,
    prize,
    onSuccess,
    onPaymentFailed,
    onClose,
  });
  latestCheckoutPropsRef.current = {
    user,
    isAdmin,
    method,
    prize,
    onSuccess,
    onPaymentFailed,
    onClose,
  };
  const [receipt, setReceipt] = useState<{
    paymentIds: string[];
    normalizedTransactionId: string;
    billingCountry: string;
    method: PaymentMethod;
    totalAmountPkr: number;
    ticketNumbersByPrize: Array<{
      prizeId: string;
      prizeTitle: string;
      ticketNumbers: string[];
      amountPkr: number;
    }>;
    allTicketNumbers: string[];
    receiptHash: string;
    confirmedImmediately: boolean;
    soldOutTriggered: boolean;
    drawScheduledAt: string;
  } | null>(null);

  const isSafepayMethodEnabledOnMerchant = (id: CheckoutUiMethod): boolean => {
    const spId = mapToSafepayMethodId(id);
    if (!spId) return false;
    if (!safepayConfig) return true; // Assume enabled until capability probe finishes
    if (!safepayConfig.configured) return false;
    if (!safepayConfig.paymentMethods) return true;
    return Boolean(safepayConfig.paymentMethods[spId]?.enabled);
  };

  const safepayPublicStatus = publicGateways.find((g) => g.id === 'safepay');
  const safepayGatewayActive =
    !safepayConfigUnreachable &&
    (safepayPublicStatus ? safepayPublicStatus.enabled : paymentSettings.showSafepay !== false) &&
    (safepayConfig === null || safepayConfig.configured);

  const isMultiGatewayReady = (gwId: 'cashmaal' | 'volzix'): boolean => {
    const gw = publicGateways.find((g) => g.id === gwId);
    return Boolean(gw?.checkoutReady);
  };

  const isAdminOptionEnabled = (id: CheckoutUiMethod): boolean => {
    switch (id) {
      case 'wallet':
        return paymentSettings.showWallet !== false;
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

  const isMethodVisible = (id: CheckoutUiMethod): boolean => {
    if (isAdmin) return true;
    switch (id) {
      case 'wallet':
        return paymentSettings.showWallet !== false;
      case 'safepay':
      case 'card':
        return (
          paymentSettings.showCard !== false &&
          (safepayGatewayActive ? isSafepayMethodEnabledOnMerchant('card') : true)
        );
      case 'google_pay':
        return (
          paymentSettings.showGooglePay !== false &&
          ((safepayGatewayActive && isSafepayMethodEnabledOnMerchant('google_pay')) ||
            (isRunningInsideNativeWrapper() &&
              safepayConfigUnreachable &&
              paymentSettings.showSafepay !== false))
        );
      case 'jazzcash':
        return (
          paymentSettings.showJazzcash !== false &&
          (safepayGatewayActive ? isSafepayMethodEnabledOnMerchant('jazzcash') : true)
        );
      case 'easypaisa':
        return (
          paymentSettings.showEasypaisa !== false &&
          (safepayGatewayActive ? isSafepayMethodEnabledOnMerchant('easypaisa') : true)
        );
      case 'raast':
        return (
          paymentSettings.showRaast !== false &&
          (safepayGatewayActive ? isSafepayMethodEnabledOnMerchant('raast') : true)
        );
      case 'cashmaal':
        return paymentSettings.showCashmaal === true && isMultiGatewayReady('cashmaal');
      case 'volzix':
        return paymentSettings.showVolzix === true && isMultiGatewayReady('volzix');
      case 'bank_transfer':
        return paymentSettings.showBankTransfer !== false;
    }
  };

  const handleAdminToggleCheckoutOption = async (
    key:
      | 'showSafepay'
      | 'showCashmaal'
      | 'showVolzix'
      | 'showWallet'
      | 'showCard'
      | 'showGooglePay'
      | 'showJazzcash'
      | 'showEasypaisa'
      | 'showRaast'
      | 'showBankTransfer',
    nextEnabled: boolean
  ) => {
    if (!user || !isAdmin) return;
    setTogglingOptionKey(key);
    setError('');
    try {
      await updatePaymentSettingFields(
        { [key]: nextEnabled },
        user.uid,
        user.email,
        paymentSettings,
        { verifyFromServer: true }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update payment option.');
    } finally {
      setTogglingOptionKey(null);
    }
  };

  const visibleMethods = METHODS.filter((m) => isMethodVisible(m.id));

  const unavailableSafepayMethods =
    isAdmin && safepayConfig?.configured && safepayConfig?.paymentMethods
      ? METHODS.filter((m) => {
          const spId = mapToSafepayMethodId(m.id);
          return spId !== null && safepayConfig.paymentMethods?.[spId]?.enabled === false;
        })
      : [];

  const isOpen = Boolean(prize || (cartItems && cartItems.length > 0));
  const wasOpenRef = useRef(false);
  const lastSessionKeyRef = useRef('');

  const cartIdsSignature = useMemo(
    () => (cartItems ? cartItems.map((i) => i.prize.id).join('|') : ''),
    [cartItems]
  );

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      lastSessionKeyRef.current = '';
      setReceipt(null);
      setSafepayRedirectSession(null);
      setInlineMethodStep(null);
      setOpeningMethodId(null);
      setNativeWalletCheckoutOpenedUrl('');
      autoStartedRef.current = false;
      setError('');
      setSubmitting(false);
      setCardNumber('');
      setExpiryMonth('');
      setExpiryYear('');
      setCvc('');
      setTransactionId('');
      setReceiptNote('');
      setCopiedField('');
      return;
    }

    const sessionKey = isCartBundle ? `cart:${cartIdsSignature}` : `prize:${prize?.id || ''}`;
    const freshlyOpened = !wasOpenRef.current || lastSessionKeyRef.current !== sessionKey;
    wasOpenRef.current = true;
    lastSessionKeyRef.current = sessionKey;

    if (freshlyOpened) {
      setQuantity(initialQuantity);
      const userWalletNow = Math.max(0, Number(user?.walletBalancePkr ?? 0));
      const requestedMethod: CheckoutUiMethod | undefined =
        initialMethod === 'safepay' ? 'card' : initialMethod;
      if (requestedMethod && isMethodVisible(requestedMethod)) {
        setMethod(requestedMethod);
      } else if (isMethodVisible('card')) {
        setMethod('card');
      } else if (isMethodVisible('wallet') && userWalletNow > 0) {
        setMethod('wallet');
      } else if (visibleMethods.length > 0) {
        setMethod(visibleMethods[0].id);
      }
      if (cartItems && cartItems.length > 0) {
        const next: Record<string, number> = {};
        cartItems.forEach((item) => {
          next[item.prize.id] = item.quantity;
        });
        setBundleQuantities(next);
      } else {
        setBundleQuantities({});
      }
      setReceipt(null);
      setSafepayRedirectSession(null);
      setInlineMethodStep(null);
      setOpeningMethodId(null);
      setNativeWalletCheckoutOpenedUrl('');
      autoStartedRef.current = false;
      setCheckoutIframeLoaded(false);
      setCheckoutIframeSettling(false);
      setPaymentConfirmedOnServer(false);
      setError('');
      setSubmitting(false);
      setCardNumber('');
      setExpiryMonth('');
      setExpiryYear('');
      setCvc('');
      setTransactionId('');
      setReceiptNote('');
      setCopiedField('');
    }
  }, [isOpen, isCartBundle, prize?.id, cartIdsSignature, initialQuantity, initialMethod, cartItems]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void fetchSafepayConfig()
      .then((cfg) => {
        if (active) {
          setSafepayConfig(cfg);
          setSafepayConfigUnreachable(false);
        }
      })
      .catch(() => {
        if (active) {
          setSafepayConfig(null);
          setSafepayConfigUnreachable(true);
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
  }, [isOpen]);

  // Keep activeSessionRef synced with latest paymentIds/ticketNumbers without restarting the checkout effect
  useEffect(() => {
    activeSessionRef.current = safepayRedirectSession;
    if (!safepayRedirectSession) {
      openedFullScreenRef.current = false;
      setPaymentConfirmedOnServer(false);
      setVerifyStatusMessage('');
      setVerifyingManual(false);
    }
  }, [safepayRedirectSession]);

  const activeSessionOrderId = safepayRedirectSession?.order.orderId || '';
  const activeSessionTracker = safepayRedirectSession?.order.tracker || '';

  const isDirectMobileOfflineSession = Boolean(
    safepayRedirectSession?.isDirectMobileOffline ||
      activeSessionTracker.startsWith('direct_mobile_')
  );

  useEffect(() => {
    if (!activeSessionOrderId || !activeSessionTracker || isDirectMobileOfflineSession) return;
    return subscribeNativeBrowserReturn(() => {
      void triggerPollRef.current?.(undefined, false);
    });
  }, [activeSessionOrderId, activeSessionTracker, isDirectMobileOfflineSession]);

  // Automatic payment verification triggered AFTER payment verification/completion (plus 2-minute unpaid auto-clear)
  useEffect(() => {
    if (
      !isOpen ||
      !activeSessionOrderId ||
      !activeSessionTracker ||
      isDirectMobileOfflineSession ||
      !latestCheckoutPropsRef.current.user
    ) {
      return;
    }
    const initialSession = activeSessionRef.current;
    if (!initialSession || initialSession.isDirectMobileOffline) return;
    const order = initialSession.order;
    let active = true;
    let inFlight = false;
    let settled = false;
    let serverConfirmedPaid = false;
    let pendingFollowUp: { returnStatus?: string; manualTrigger: boolean } | null = null;
    let retryTimerId: number | null = null;
    let settlingFastLoopId: number | null = null;
    let activeAutoVerifyInterval: number | null = null;
    let expiryChecked = false;
    let settlingStarted = false;

    const stopAllPollingTimers = () => {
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

    const withStepTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error(`${label} timed out on mobile network.`));
        }, ms);
        promise.then(
          (val) => {
            window.clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          }
        );
      });
    };
    let dynamicExpiryMs = (() => {
      const parsedExp = order.expiresAt ? Date.parse(order.expiresAt) : Number.NaN;
      if (!Number.isNaN(parsedExp)) return parsedExp;
      const parsedCreated = order.createdAt ? Date.parse(order.createdAt) : Number.NaN;
      return !Number.isNaN(parsedCreated) ? parsedCreated + 10 * 60 * 1000 : Date.now() + 10 * 60 * 1000;
    })();

    const clearPendingLocalStorage = () => {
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
          // Ignore storage read/write errors
        }
      }
    };

    const resolvePaymentIdsAndTickets = async (fallbackOrderPaymentIds: string[]) => {
      let reserved: { paymentIds: string[]; allTicketNumbers: string[] } | null = null;
      if (pendingReservationRef.current && pendingReservationRef.current.tracker === order.tracker) {
        try {
          reserved = await pendingReservationRef.current.promise;
        } catch {
          reserved = null;
        }
      }
      const latestSession = activeSessionRef.current;
      let paymentIds =
        reserved && reserved.paymentIds.length > 0
          ? reserved.paymentIds
          : latestSession && latestSession.paymentIds.length > 0
            ? latestSession.paymentIds
            : fallbackOrderPaymentIds;
      let ticketNumbers =
        reserved && reserved.allTicketNumbers.length > 0
          ? reserved.allTicketNumbers
          : latestSession && latestSession.ticketNumbers.length > 0
            ? latestSession.ticketNumbers
            : [];

      const currentUser = latestCheckoutPropsRef.current.user;
      if (paymentIds.length === 0 && !order.isTestPayment && currentUser?.uid) {
        try {
          const q = query(collection(db, 'payments'), where('userId', '==', currentUser.uid));
          const snaps = await getDocs(q);
          const matchedIds: string[] = [];
          const matchedTickets: string[] = [];
          for (const d of snaps.docs) {
            const p = d.data() as Payment;
            const baseTx = (p.transactionId || '').replace(/-\d+$/, '');
            if (
              (order.orderId && p.safepayOrderId === order.orderId) ||
              (order.tracker && (p.transactionId === order.tracker || baseTx === order.tracker))
            ) {
              matchedIds.push(d.id);
              if (Array.isArray(p.ticketNumbers)) {
                matchedTickets.push(...p.ticketNumbers);
              }
            }
          }
          if (matchedIds.length > 0) {
            paymentIds = matchedIds;
            if (ticketNumbers.length === 0) {
              ticketNumbers = matchedTickets;
            }
          }
        } catch {
          // Ignore fallback query error
        }
      }

      return { paymentIds, ticketNumbers };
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
        setVerifyingManual(true);
        setVerifyStatusMessage(
          serverConfirmedPaid
            ? 'Payment verified! Retrying ticket issuance...'
            : 'Checking payment status securely...'
        );
      }
      try {
        const res = await verifySafepayPayment({
          orderId: order.orderId,
          tracker: order.tracker,
          ...(returnStatus ? { returnStatus } : {}),
        });
        if (!active || settled) return 'settled';

        // Sync extended server expiry if bank 3DS processing extended the session window
        if (res.order?.expiresAt) {
          const nextExp = Date.parse(res.order.expiresAt);
          if (!Number.isNaN(nextExp) && nextExp > dynamicExpiryMs) {
            dynamicExpiryMs = nextExp;
          }
        }

        const {
          user: liveUser,
          isAdmin: liveIsAdmin,
          method: liveMethod,
          prize: livePrize,
          onSuccess: liveOnSuccess,
          onPaymentFailed: liveOnPaymentFailed,
          onClose: liveOnClose,
        } = latestCheckoutPropsRef.current;

        if (!liveUser) return 'pending';

        if (res.status === 'processing' && res.order?.safepayState !== 'CAPTURE_FAILED') {
          setCheckoutProcessing3ds(true);
          return 'pending';
        }
        setCheckoutProcessing3ds(false);

        if (res.verified && res.status === 'paid') {
          // Immediately halt all background timers and unmount the checkout iframe so
          // no overlapping poll or Safepay post-payment script can collide or jump tabs on mobile.
          serverConfirmedPaid = true;
          stopAllPollingTimers();
          setPaymentConfirmedOnServer(true);
          setCheckoutIframeSettling(true);
          setVerifyStatusMessage('Payment verified! Issuing your confirmed draw tickets...');

          let { paymentIds: idsToSync, ticketNumbers } = await withStepTimeout(
            resolvePaymentIdsAndTickets(res.order.paymentIds),
            15000,
            'Ticket lookup'
          );

          const confirmedPrizeBuckets: Array<{
            prizeId: string;
            prizeTitle: string;
            ticketNumbers: string[];
            amountPkr: number;
          }> = [];
          const confirmedAllTickets: string[] = [];
          let totalConfirmedPkr = 0;
          let soldOutTriggered = false;
          let drawScheduledAt = '';
          let primaryMethod: PaymentMethod = toFirestorePaymentMethod(liveMethod);
          const checkedOutPrizeIds: string[] = [];

          // Issue confirmed tickets directly ONLY AFTER server-side payment verification confirms PAID
          if (!order.isTestPayment && idsToSync.length === 0) {
            let meta =
              activeCheckoutMetaRef.current &&
              activeCheckoutMetaRef.current.tracker === order.tracker
                ? activeCheckoutMetaRef.current
                : null;

            if ((!meta || meta.items.length === 0) && livePrize) {
              meta = {
                tracker: order.tracker,
                items: [{ prize: livePrize, quantity: Math.max(1, Number(res.order.ticketCount || 1)) }],
                method: toFirestorePaymentMethod(liveMethod),
                uiMethod: liveMethod,
                methodDisplayName: getSafepayMethodLabel(order.paymentMethod),
                receiptNote: '',
              };
            }

            if (!meta || meta.items.length === 0) {
              setVerifyStatusMessage(
                'Payment was verified, waiting for order details to issue your tickets. Tap "Check Again" to retry.'
              );
              return 'pending';
            }

            let issued: Awaited<ReturnType<typeof issueVerifiedGatewayTicketsTransaction>> | null = null;
            let issueError: unknown = null;
            let soldOutConflict = false;
            for (let attempt = 0; attempt < 3; attempt++) {
              try {
                issued = await withStepTimeout(
                  issueVerifiedGatewayTicketsTransaction({
                    items: meta.items,
                    user: liveUser,
                    method: meta.method,
                    senderAccountOverride:
                      meta.uiMethod === 'google_pay' ? 'Google Pay (PKR)' : undefined,
                    receiptNote: meta.receiptNote || `${meta.methodDisplayName} Order ${order.orderId}`,
                    safepaySession: {
                      orderId: order.orderId,
                      tracker: order.tracker,
                      checkoutUrl: order.checkoutUrl,
                      receiptHash: order.tracker,
                    },
                  }),
                  20000,
                  'Ticket issuance'
                );
                break;
              } catch (err) {
                issueError = err;
                const errCode = (err as Error & { code?: string })?.code;
                if (errCode === 'INVENTORY_SOLD_OUT') {
                  soldOutConflict = true;
                  break;
                }
                if (attempt < 2) {
                  await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
                }
              }
            }

            // Last-Ticket Protection: If the last ticket was sold out before this late payment settled,
            // NEVER issue a duplicate ticket — trigger automatic provider refund/void and show honest status.
            if (soldOutConflict) {
              setVerifyStatusMessage(
                'The last ticket was just purchased by another customer. Requesting automatic reversal from the payment provider...'
              );
              const refundRes = await requestOversoldRefundOrCancel({
                orderId: order.orderId,
                tracker: order.tracker,
                reason:
                  issueError instanceof Error
                    ? issueError.message
                    : 'Last ticket already sold out before payment settled',
              });
              settled = true;
              clearPendingLocalStorage();
              if (!active) return 'settled';
              const honestMessage = refundRes.providerConfirmed
                ? `The last ticket sold out before your payment completed. No duplicate ticket was issued. Refund confirmed by provider (Ref ${refundRes.refundReference}).`
                : `The last ticket sold out before your payment completed. No duplicate ticket was issued. ${refundRes.refundMessage}`;
              setSafepayRedirectSession(null);
              setCheckoutIframeSettling(false);
              setCheckoutIframeLoaded(false);
              setVerifyStatusMessage('');
              if (liveOnPaymentFailed) {
                liveOnPaymentFailed({
                  status: 'cancelled',
                  message: honestMessage,
                  orderId: res.order.orderId,
                  tracker: res.order.tracker,
                  amountPkr: res.order.amountPkr,
                });
              } else {
                setError(honestMessage);
              }
              return 'settled';
            }

            if (!issued || issued.allTicketNumbers.length === 0) {
              let detail = 'Unable to issue your tickets right now.';
              if (issueError instanceof Error && issueError.message) {
                try {
                  const parsed = JSON.parse(issueError.message) as { error?: string };
                  detail = parsed?.error || issueError.message;
                } catch {
                  detail = issueError.message;
                }
              }
              setVerifyStatusMessage(
                `Payment was confirmed, but ticket issuance could not finish (${detail}). Tap "Check Again" to retry.`
              );
              return 'pending';
            }

            idsToSync = issued.paymentIds;
            ticketNumbers = issued.allTicketNumbers;
            primaryMethod = meta.method;
            soldOutTriggered = issued.soldOutTriggered;
            drawScheduledAt = issued.drawScheduledAt;
            totalConfirmedPkr = issued.totalAmountPkr;
            for (const bucket of issued.ticketNumbersByPrize) {
              confirmedPrizeBuckets.push(bucket);
              if (!checkedOutPrizeIds.includes(bucket.prizeId)) {
                checkedOutPrizeIds.push(bucket.prizeId);
              }
            }
            confirmedAllTickets.push(...issued.allTicketNumbers);

            void linkSafepayPaymentIds({
              orderId: order.orderId,
              tracker: order.tracker,
              paymentIds: issued.paymentIds,
              ticketNumbers: issued.allTicketNumbers,
            });
            void releaseInventoryHold({
              orderId: order.orderId,
              tracker: order.tracker,
              reason: soldOutTriggered ? 'sold_out' : 'consumed',
              soldOutPrizeIds: soldOutTriggered ? checkedOutPrizeIds : [],
            });
            setSafepayRedirectSession((prev) => {
              if (!prev || prev.order.tracker !== order.tracker) return prev;
              const updated = {
                ...prev,
                paymentIds: issued.paymentIds,
                ticketNumbers: issued.allTicketNumbers,
              };
              activeSessionRef.current = updated;
              return updated;
            });
          } else if (!order.isTestPayment && idsToSync.length > 0) {
            for (const pid of idsToSync) {
              const snap = await getDoc(doc(db, 'payments', pid));
              if (!snap.exists()) continue;
              const payDoc = { id: snap.id, ...(snap.data() as Omit<Payment, 'id'>) };
              primaryMethod = payDoc.method;
              if (payDoc.status === 'pending') {
                let confirmError: unknown = null;
                let confirmSucceeded = false;
                for (let attempt = 0; attempt < 3; attempt++) {
                  try {
                    const confirmRes = await autoConfirmGatewayPayment({
                      payment: payDoc,
                      actorUid: liveUser.uid,
                      actorEmail: liveUser.email,
                      isAdmin: liveIsAdmin,
                    });
                    if (!confirmRes.confirmed) {
                      throw new Error('Ticket confirmation did not complete.');
                    }
                    if (confirmRes.soldOutTriggered) {
                      soldOutTriggered = true;
                      drawScheduledAt = confirmRes.drawScheduledAt || drawScheduledAt;
                    }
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
                  const detail =
                    confirmError instanceof Error
                      ? confirmError.message
                      : 'Unable to finalize tickets right now.';
                  setVerifyStatusMessage(
                    `Payment was confirmed, but ticket confirmation could not finish (${detail}). Tap "Check Again" to retry.`
                  );
                  return 'pending';
                }
              }
              confirmedPrizeBuckets.push({
                prizeId: payDoc.prizeId,
                prizeTitle: payDoc.prizeTitle,
                ticketNumbers: payDoc.ticketNumbers,
                amountPkr: payDoc.amountPkr,
              });
              confirmedAllTickets.push(...payDoc.ticketNumbers);
              totalConfirmedPkr += payDoc.amountPkr;
              if (!checkedOutPrizeIds.includes(payDoc.prizeId)) {
                checkedOutPrizeIds.push(payDoc.prizeId);
              }
            }
          }

          if (!order.isTestPayment && confirmedAllTickets.length === 0) {
            setVerifyStatusMessage(
              'Payment was confirmed, but no ticket record could be finalized yet. Tap "Check Again" to retry.'
            );
            return 'pending';
          }

          settled = true;
          clearPendingLocalStorage();

          if (!active) return 'settled';

          const finalTicketList =
            confirmedAllTickets.length > 0 ? confirmedAllTickets : ticketNumbers;
          const finalAmount = totalConfirmedPkr > 0 ? totalConfirmedPkr : res.order.amountPkr;
          const receiptHash = `QD-${res.order.orderId.slice(-8)}-${Date.now().toString(36).toUpperCase()}`;

          setSafepayRedirectSession(null);
          setCheckoutIframeSettling(false);
          setCheckoutIframeLoaded(false);
          setVerifyStatusMessage('');
          setReceipt({
            paymentIds: idsToSync,
            normalizedTransactionId: res.order.tracker || res.order.orderId,
            billingCountry: 'Pakistan',
            method: primaryMethod,
            totalAmountPkr: finalAmount,
            ticketNumbersByPrize:
              confirmedPrizeBuckets.length > 0
                ? confirmedPrizeBuckets
                : [
                    {
                      prizeId: livePrize?.id || '',
                      prizeTitle: res.order.prizeTitle || livePrize?.title || 'Ticket Order',
                      ticketNumbers: finalTicketList,
                      amountPkr: finalAmount,
                    },
                  ],
            allTicketNumbers: finalTicketList,
            receiptHash,
            confirmedImmediately: true,
            soldOutTriggered,
            drawScheduledAt,
          });
          liveOnSuccess({
            paymentId: idsToSync[0] || res.order.orderId,
            ticketNumbers: finalTicketList,
            receiptHash,
            soldOutTriggered,
            checkedOutPrizeIds,
          });
          return 'settled';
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
          clearPendingLocalStorage();

          const reasonText =
            res.order.failureReason ||
            (res.status === 'cancelled'
              ? 'Payment was cancelled. No tickets were issued.'
              : res.status === 'expired'
                ? 'Payment session expired without verification. No tickets were issued.'
                : 'Payment was not completed. No tickets were issued.');

          const { paymentIds: idsToRelease } = await resolvePaymentIdsAndTickets(
            res.order.paymentIds
          );
          for (const pid of idsToRelease) {
            try {
              const snap = await getDoc(doc(db, 'payments', pid));
              if (!snap.exists()) continue;
              const payDoc = { id: snap.id, ...(snap.data() as Omit<Payment, 'id'>) };
              if (payDoc.status === 'pending') {
                await autoReleaseGatewayPayment({
                  payment: payDoc,
                  reason: reasonText,
                  targetStatus: res.status,
                  actorUid: liveUser.uid,
                  actorEmail: liveUser.email,
                  isAdmin: liveIsAdmin,
                });
              }
            } catch {
              // Background reconciliation will retry any transient release error
            }
          }

          if (!active) return 'settled';
          setSafepayRedirectSession(null);
          setCheckoutIframeSettling(false);
          setCheckoutIframeLoaded(false);
          setVerifyStatusMessage('');
          checkoutAttemptNonceRef.current += 1;
          if (liveOnPaymentFailed) {
            liveOnPaymentFailed({
              status: res.status,
              message: reasonText,
              orderId: res.order.orderId,
              tracker: res.order.tracker,
              amountPkr: res.order.amountPkr,
            });
          } else {
            liveOnClose();
          }
          return 'settled';
        }

        if (manualTrigger) {
          setVerifyStatusMessage(
            'Payment is still awaiting confirmation. Complete payment in the checkout window — tickets will confirm automatically.'
          );
        }
        return 'pending';
      } catch (err) {
        if (manualTrigger) {
          setVerifyStatusMessage(
            err instanceof Error
              ? err.message
              : 'Unable to check payment right now. Retrying automatically...'
          );
        }
        return 'pending';
      } finally {
        inFlight = false;
        if (manualTrigger && active) {
          setVerifyingManual(false);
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

    triggerPollRef.current = verifyNowAndKeepChecking;

    const isDirectWalletPoll =
      order.checkoutFlow === 'direct_wallet' ||
      order.paymentMethod === 'easypaisa' ||
      order.paymentMethod === 'jazzcash';

    // Auto-verify active payment (gentle 8s for direct mobile wallets to avoid gateway rate limits; 2.5s for embedded iframe)
    activeAutoVerifyInterval = window.setInterval(
      () => {
        if (!active || settled || settlingStarted || serverConfirmedPaid) return;
        void pollOnce();
      },
      isDirectWalletPoll ? 8000 : 2500
    );

    // Mobile resume recovery: check immediately when returning from bank 3DS, mobile wallet app, or Safari/Chrome bfcache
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
      setCheckoutSecondsLeft(remaining);
      if (remaining === 0 && !expiryChecked && !settled && !serverConfirmedPaid) {
        expiryChecked = true;
        void pollOnce();
      }
    };
    syncCountdown();

    const countdownId = isCardNoTimer ? null : window.setInterval(syncCountdown, 1000);

    const handleReturnSignal = (payload: {
      type?: string;
      status?: string;
      orderId?: string;
      tracker?: string;
    } | null | undefined) => {
      if (!active || settled) return;
      if (!payload || payload.type !== 'QISMAT_SAFEPAY_RETURN') return;
      if (payload.tracker && payload.tracker !== order.tracker) return;
      if (payload.orderId && payload.orderId !== order.orderId) return;
      setCheckoutIframeSettling(true);
      if (!serverConfirmedPaid) {
        startFastVerifyLoop(payload.status === 'cancelled' ? 'cancelled' : 'success');
      }
    };

    // Listen for embedded checkout completion events (from our /payment-return bridge or the payment gateway)
    const handleGatewayMessage = (event: MessageEvent) => {
      if (settled) return;
      const origin = String(event.origin || '').toLowerCase();
      const allowedReturnOrigins = [window.location.origin.toLowerCase()];
      if (isRunningInsideNativeWrapper()) {
        const mobileApiOrigin = resolveMobileBackendOrigin().toLowerCase();
        if (mobileApiOrigin) allowedReturnOrigins.push(mobileApiOrigin);
      }
      if (allowedReturnOrigins.includes(origin)) {
        handleReturnSignal(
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
        handleReturnSignal(parsed);
      } catch {
        // Ignore malformed storage signals
      }
    };

    let broadcastChannel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        broadcastChannel = new BroadcastChannel('qismat_payment_return');
        broadcastChannel.onmessage = (ev) => {
          handleReturnSignal(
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
      triggerPollRef.current = null;
      stopAllPollingTimers();
      if (countdownId !== null) {
        window.clearInterval(countdownId);
      }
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
  }, [isOpen, activeSessionOrderId, activeSessionTracker]);

  useEffect(() => {
    if (visibleMethods.length > 0 && !visibleMethods.some((m) => m.id === method)) {
      setMethod(visibleMethods[0].id);
    }
  }, [
    isAdmin,
    method,
    safepayConfig,
    safepayConfigUnreachable,
    publicGateways,
    paymentSettings.showWallet,
    paymentSettings.showSafepay,
    paymentSettings.showCashmaal,
    paymentSettings.showVolzix,
    paymentSettings.showCard,
    paymentSettings.showGooglePay,
    paymentSettings.showEasypaisa,
    paymentSettings.showJazzcash,
    paymentSettings.showBankTransfer,
    paymentSettings.showRaast,
  ]);

  useEffect(() => {
    if (user?.displayName && !cardholderName) {
      setCardholderName(user.displayName);
    }
    if (user?.phone && !senderAccount) {
      setSenderAccount(user.phone);
    }
  }, [user]);

  useEffect(() => {
    setDisplayCurrency(activeCurrencyCode);
  }, [activeCurrencyCode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const activeItems = useMemo(() => {
    if (isCartBundle && cartItems) {
      return cartItems.map((item) => {
        const remainingInventory = Math.max(
          0,
          item.prize.totalTickets - item.prize.soldTickets
        );
        const usedByUser = userTicketCountByPrize[item.prize.id] ?? 0;
        const remainingUserQuota = Math.max(0, item.prize.maxTicketsPerUser - usedByUser);
        const maxAllowedNow = Math.min(remainingInventory, remainingUserQuota, 50);
        const rawQty = bundleQuantities[item.prize.id] ?? item.quantity;
        const safeQty = maxAllowedNow > 0 ? Math.max(1, Math.min(rawQty, maxAllowedNow)) : 0;
        return {
          prize: item.prize,
          quantity: safeQty,
          remainingInventory,
          remainingUserQuota,
          maxAllowedNow,
        };
      });
    }
    if (!prize) return [];
    const remainingInventory = Math.max(
      0,
      prize.totalTickets - prize.soldTickets
    );
    const remainingUserQuota = Math.max(0, prize.maxTicketsPerUser - userCurrentTicketCount);
    const maxAllowedNow = Math.min(remainingInventory, remainingUserQuota, 50);
    const safeQty = maxAllowedNow > 0 ? Math.max(1, Math.min(quantity, maxAllowedNow)) : 0;
    return [
      {
        prize,
        quantity: safeQty,
        remainingInventory,
        remainingUserQuota,
        maxAllowedNow,
      },
    ];
  }, [
    isCartBundle,
    cartItems,
    prize,
    bundleQuantities,
    quantity,
    userCurrentTicketCount,
    userTicketCountByPrize,
  ]);

  const blockedItem = activeItems.find(
    (item) =>
      item.prize.status !== 'active' ||
      Boolean(item.prize.isDisabled) ||
      item.maxAllowedNow <= 0 ||
      item.quantity <= 0
  );

  useEffect(() => {
    if (
      !isOpen ||
      !autoStartSafepay ||
      autoStartedRef.current ||
      !user ||
      blockedItem ||
      safepayRedirectSession ||
      receipt ||
      submitting ||
      safepayConfigUnreachable ||
      paymentSettings.showSafepay === false ||
      !safepayConfig?.configured ||
      mapToSafepayMethodId(method) === null
    ) {
      return;
    }
    autoStartedRef.current = true;
    onAutoStartConsumed?.();
    void submitCheckoutRef.current?.(method);
  }, [
    isOpen,
    autoStartSafepay,
    user,
    blockedItem,
    safepayRedirectSession,
    receipt,
    submitting,
    safepayConfigUnreachable,
    paymentSettings.showSafepay,
    safepayConfig?.configured,
    method,
    onAutoStartConsumed,
  ]);

  if (!prize && (!cartItems || cartItems.length === 0)) return null;

  const totalTickets = activeItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalPkr = activeItems.reduce(
    (sum, item) => sum + item.quantity * item.prize.ticketPricePkr,
    0
  );

  const primaryPrize = activeItems[0]?.prize || prize!;
  const availableWalletPkr = Math.max(0, Number(user?.walletBalancePkr ?? 0));
  const walletHasEnough = availableWalletPkr >= totalPkr;
  const walletShortfallPkr = Math.max(0, totalPkr - availableWalletPkr);

  const copyText = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(''), 1800);
    }
  };

  const submitCheckout = async (methodOverride?: CheckoutUiMethod) => {
    if (submittingLockRef.current) return;
    const activeMethod = methodOverride || method;
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');

    if (blockedItem) {
      setError(
        blockedItem.prize.isDisabled
          ? `"${blockedItem.prize.title}" is currently disabled.`
          : blockedItem.remainingInventory <= 0 || blockedItem.prize.status !== 'active'
            ? `Ticket sales are closed for "${blockedItem.prize.title}".`
            : `You have reached the maximum ticket limit (${blockedItem.prize.maxTicketsPerUser}) for "${blockedItem.prize.title}".`
      );
      return;
    }

    if (totalTickets < 1) {
      setError('Please select at least 1 ticket to proceed.');
      return;
    }

    if (totalTickets > 100) {
      setError('Single checkout supports up to 100 tickets per transaction.');
      return;
    }

    if (visibleMethods.length === 0 || !visibleMethods.some((m) => m.id === activeMethod)) {
      setError(
        'Selected payment method is currently unavailable. Please choose an enabled option.'
      );
      return;
    }

    if (activeMethod === 'wallet' && !walletHasEnough) {
      setError(
        `Insufficient wallet balance (${formatPrice(availableWalletPkr)}). Please add at least ${formatPrice(walletShortfallPkr)} to pay from your wallet.`
      );
      return;
    }

    const buildNativeSafepayUrl = (
      targetMethod: 'jazzcash' | 'easypaisa' | 'card' | 'google_pay' | 'raast'
    ): string => {
      const base = resolveMobileBackendOrigin() || window.location.origin;
      const params = new URLSearchParams();
      params.set('mobile_checkout', '1');
      params.set('purpose', 'ticket');
      params.set('method', targetMethod);
      if (activeItems.length === 1) {
        params.set('prizeId', activeItems[0].prize.id);
        params.set('qty', String(activeItems[0].quantity));
      } else if (activeItems.length > 1) {
        params.set(
          'items',
          activeItems.map((i) => `${i.prize.id}:${i.quantity}`).join(',')
        );
      }
      return `${base}/?${params.toString()}`;
    };

    const openInAppDirectMobileWalletPanel = (targetMethod: 'jazzcash' | 'easypaisa') => {
      const nowIso = new Date().toISOString();
      const randSuffix = Math.random().toString(16).slice(2, 8).toUpperCase();
      const orderId = `QD-${Date.now()}-${randSuffix}`;
      const tracker = `direct_mobile_${Date.now()}_${randSuffix}`;
      const checkoutItemsSnapshot = activeItems.map((i) => ({
        prize: i.prize,
        quantity: i.quantity,
      }));
      const localOrder: SafepayOrderRecord = {
        orderId,
        tracker,
        checkoutUrl: '',
        checkoutFlow: 'direct_wallet',
        environment: 'production',
        currency: 'PKR',
        amountPkr: totalPkr,
        amountPaisa: Math.round(totalPkr * 100),
        status: 'pending',
        safepayState: 'CREATED',
        isTestPayment: false,
        purpose: 'ticket',
        paymentMethod: targetMethod,
        safepayIntent: targetMethod === 'jazzcash' ? 'PAYFAST' : 'EASYPAISA',
        userId: user.uid,
        userName: user.displayName,
        userEmail: user.email,
        userPhone: user.phone || '',
        prizeId: checkoutItemsSnapshot.length === 1 ? checkoutItemsSnapshot[0].prize.id : 'cart_bundle',
        prizeTitle:
          checkoutItemsSnapshot.length === 1
            ? checkoutItemsSnapshot[0].prize.title
            : `Cart Bundle (${checkoutItemsSnapshot.length} campaigns)`,
        ticketCount: totalTickets,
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
      activeCheckoutMetaRef.current = {
        tracker,
        items: checkoutItemsSnapshot,
        method: targetMethod,
        uiMethod: targetMethod,
        methodDisplayName: targetMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash',
        receiptNote,
      };
      const directSession = {
        order: localOrder,
        paymentIds: [] as string[],
        ticketNumbers: [] as string[],
        isTest: false,
        autoRedirected: false,
        isDirectMobileOffline: true,
      };
      activeSessionRef.current = directSession;
      setCheckoutIframeLoaded(false);
      setCheckoutIframeSettling(false);
      setPaymentConfirmedOnServer(false);
      setVerifyStatusMessage('');
      setError('');
      setNativeWalletCheckoutOpenedUrl('');
      setSafepayRedirectSession(directSession);
    };

    const spMethodId = mapToSafepayMethodId(activeMethod);
    const safepayDefinitivelyDisabled =
      safepayConfig !== null &&
      (!safepayConfig.configured || !isSafepayMethodEnabledOnMerchant(activeMethod));

    const isNativeSafepayRedirect =
      isRunningInsideNativeWrapper() &&
      safepayConfigUnreachable &&
      paymentSettings.showSafepay !== false &&
      !manualFallback &&
      (activeMethod === 'google_pay' || activeMethod === 'raast');

    if (isNativeSafepayRedirect) {
      const handoffUrl = buildNativeSafepayUrl(activeMethod);
      setNativeWalletCheckoutOpenedUrl(handoffUrl);
      await openExternalUrlInBrowser(handoffUrl);
      return;
    }

    const isCashmaalEasypaisaCheckout =
      activeMethod === 'easypaisa' &&
      paymentSettings.showSafepay === false &&
      paymentSettings.showCashmaal === true &&
      isMultiGatewayReady('cashmaal') &&
      !manualFallback;
    const isExternalMultiGateway =
      activeMethod === 'cashmaal' || activeMethod === 'volzix' || isCashmaalEasypaisaCheckout;

    // Always attempt live Safepay session creation first when Safepay is enabled (even if the initial
    // background config probe timed out), so JazzCash/Easypaisa tests reach the Safepay server & history.
    const useAutoOnlineCheckout =
      isExternalMultiGateway ||
      (paymentSettings.showSafepay !== false &&
        spMethodId !== null &&
        !manualFallback &&
        !safepayDefinitivelyDisabled &&
        (!safepayConfigUnreachable ||
          activeMethod === 'jazzcash' ||
          activeMethod === 'easypaisa'));

    const firestoreMethod = toFirestorePaymentMethod(activeMethod);

    const resolvedCountry =
      billingCountry === 'Other Country' ? customCountry.trim() : billingCountry;
    if (!useAutoOnlineCheckout && firestoreMethod === 'card' && resolvedCountry.length < 2) {
      setError('Please enter your billing country name.');
      return;
    }

    submittingLockRef.current = true;
    setSubmitting(true);
    try {
      if (isExternalMultiGateway) {
        const gatewayId: 'cashmaal' | 'volzix' = isCashmaalEasypaisaCheckout
          ? 'cashmaal'
          : (activeMethod as 'cashmaal' | 'volzix');
        const gatewayLabel = isCashmaalEasypaisaCheckout
          ? 'Easypaisa (CashMaal)'
          : gatewayId === 'cashmaal'
            ? 'CashMaal'
            : 'Volzix';
        const checkoutItemsSnapshot = activeItems.map((i) => ({
          prize: i.prize,
          quantity: i.quantity,
        }));
        const idempotencyKey = `tkt_${user.uid.slice(0, 10)}_${gatewayId}${isCashmaalEasypaisaCheckout ? '_epa' : ''}_${checkoutItemsSnapshot.map((i) => `${i.prize.id}:${i.quantity}`).join('_')}_n${checkoutAttemptNonceRef.current}_${Math.floor(Date.now() / 15000)}`.slice(0, 96);
        const order = await createMultiGatewayCheckoutSession(gatewayId, {
          amountPkr: totalPkr,
          purpose: 'ticket',
          idempotencyKey,
          ...(isCashmaalEasypaisaCheckout ? { payMethod: 'epa' as const } : {}),
          items: checkoutItemsSnapshot.map((i) => ({
            prizeId: i.prize.id,
            quantity: i.quantity,
            totalTickets: i.prize.totalTickets,
            soldTickets: i.prize.soldTickets,
          })),
          userId: user.uid,
          userName: user.displayName,
          userEmail: user.email,
          userPhone: user.phone,
          prizeId: checkoutItemsSnapshot.length === 1 ? checkoutItemsSnapshot[0].prize.id : 'cart_bundle',
          prizeTitle:
            checkoutItemsSnapshot.length === 1
              ? checkoutItemsSnapshot[0].prize.title
              : `Cart Bundle (${checkoutItemsSnapshot.length} campaigns)`,
          ticketCount: totalTickets,
        });

        openedFullScreenRef.current = false;
        setCheckoutIframeLoaded(false);
        setCheckoutIframeSettling(false);
        setPaymentConfirmedOnServer(false);
        setCheckoutProcessing3ds(false);
        pendingReservationRef.current = null;
        activeCheckoutMetaRef.current = {
          tracker: order.tracker,
          items: checkoutItemsSnapshot,
          method: firestoreMethod,
          uiMethod: activeMethod,
          methodDisplayName: gatewayLabel,
          receiptNote,
        };

        const pendingPayload = JSON.stringify({
          orderId: order.orderId,
          tracker: order.tracker,
          paymentIds: [],
          method: firestoreMethod,
          uiMethod: activeMethod,
          methodDisplayName: gatewayLabel,
          receiptNote,
          items: checkoutItemsSnapshot.map((i) => ({
            prizeId: i.prize.id,
            quantity: i.quantity,
          })),
          createdAt: Date.now(),
        });
        try {
          window.sessionStorage.setItem('qismat_pending_checkout', pendingPayload);
          window.localStorage.setItem('qismat_pending_checkout', pendingPayload);
        } catch {
          // Ignore storage restrictions
        }

        const initialSession = {
          order,
          paymentIds: [] as string[],
          ticketNumbers: [] as string[],
          isTest: false,
          autoRedirected: true,
        };
        activeSessionRef.current = initialSession;
        setInlineMethodStep(null);
        setSafepayRedirectSession(initialSession);
        setOpeningMethodId(null);
        setSubmitting(false);
        return;
      }

      if (useAutoOnlineCheckout && spMethodId) {
        const selectedOptionMeta = METHODS.find((m) => m.id === activeMethod);
        const methodDisplayName = selectedOptionMeta?.label || getSafepayMethodLabel(spMethodId);
        const checkoutItemsSnapshot = activeItems.map((i) => ({
          prize: i.prize,
          quantity: i.quantity,
        }));
        const idempotencyKey = `tkt_${user.uid.slice(0, 10)}_${spMethodId}_${checkoutItemsSnapshot.map((i) => `${i.prize.id}:${i.quantity}`).join('_')}_n${checkoutAttemptNonceRef.current}_${Math.floor(Date.now() / 15000)}`.slice(0, 96);
        const order = await createSafepaySession({
          amountPkr: totalPkr,
          isTestPayment: false,
          purpose: 'ticket',
          paymentMethod: spMethodId,
          idempotencyKey,
          items: checkoutItemsSnapshot.map((i) => ({
            prizeId: i.prize.id,
            quantity: i.quantity,
            totalTickets: i.prize.totalTickets,
            soldTickets: i.prize.soldTickets,
          })),
          userId: user.uid,
          userName: user.displayName,
          userEmail: user.email,
          userPhone: user.phone,
          prizeId: checkoutItemsSnapshot.length === 1 ? checkoutItemsSnapshot[0].prize.id : 'cart_bundle',
          prizeTitle:
            checkoutItemsSnapshot.length === 1
              ? checkoutItemsSnapshot[0].prize.title
              : `Cart Bundle (${checkoutItemsSnapshot.length} campaigns)`,
          ticketCount: totalTickets,
        });

        setSafepayConfigUnreachable(false);
        openedFullScreenRef.current = false;
        setCheckoutIframeLoaded(false);
        setCheckoutIframeSettling(false);
        setPaymentConfirmedOnServer(false);
        setCheckoutProcessing3ds(false);
        pendingReservationRef.current = null;
        activeCheckoutMetaRef.current = {
          tracker: order.tracker,
          items: checkoutItemsSnapshot,
          method: firestoreMethod,
          uiMethod: activeMethod,
          methodDisplayName,
          receiptNote,
        };

        const pendingPayload = JSON.stringify({
          orderId: order.orderId,
          tracker: order.tracker,
          paymentIds: [],
          method: firestoreMethod,
          uiMethod: activeMethod,
          methodDisplayName,
          receiptNote,
          items: checkoutItemsSnapshot.map((i) => ({
            prizeId: i.prize.id,
            quantity: i.quantity,
          })),
          createdAt: Date.now(),
        });
        try {
          window.sessionStorage.setItem('qismat_pending_checkout', pendingPayload);
          window.localStorage.setItem('qismat_pending_checkout', pendingPayload);
        } catch {
          // Ignore storage restrictions
        }

        const initialSession = {
          order,
          paymentIds: [] as string[],
          ticketNumbers: [] as string[],
          isTest: false,
          autoRedirected: true,
        };
        activeSessionRef.current = initialSession;
        setInlineMethodStep(null);
        setSafepayRedirectSession(initialSession);
        setOpeningMethodId(null);
        setSubmitting(false);
        return;
      }

      const res = await purchaseCartBundleTransaction({
        items: activeItems.map((i) => ({ prize: i.prize, quantity: i.quantity })),
        user,
        method: firestoreMethod,
        transactionId,
        senderAccount,
        receiptNote,
        cardDetails:
          firestoreMethod === 'card'
            ? {
                cardNumber,
                cardholderName,
                expiryMonth,
                expiryYear,
                cvc,
                billingCountry: resolvedCountry,
                billingCurrency: displayCurrency,
              }
            : undefined,
      });

      let confirmedImmediately = res.confirmedImmediately;
      let soldOutTriggered = res.soldOutTriggered;
      let drawScheduledAt = res.drawScheduledAt;

      if (firestoreMethod === 'card' && isAdmin) {
        for (const createdPay of res.createdPayments) {
          const verifyOut = await verifyPaymentAndConfirmTickets(
            createdPay,
            user.uid,
            user.email
          );
          if (verifyOut.soldOutTriggered) {
            soldOutTriggered = true;
            drawScheduledAt = verifyOut.drawScheduledAt;
          }
        }
        confirmedImmediately = true;
      }

      if (firestoreMethod === 'card') {
        setCardNumber('');
        setExpiryMonth('');
        setExpiryYear('');
        setCvc('');
      }

      setInlineMethodStep(null);
      setReceipt({
        paymentIds: res.paymentIds,
        normalizedTransactionId: res.normalizedTransactionId,
        billingCountry: firestoreMethod === 'card' ? resolvedCountry : 'Pakistan',
        method: firestoreMethod,
        totalAmountPkr: res.totalAmountPkr,
        ticketNumbersByPrize: res.ticketNumbersByPrize,
        allTicketNumbers: res.allTicketNumbers,
        receiptHash: res.receiptHash,
        confirmedImmediately,
        soldOutTriggered,
        drawScheduledAt,
      });

      onSuccess({
        paymentId: res.paymentIds[0] || '',
        ticketNumbers: res.allTicketNumbers,
        receiptHash: res.receiptHash,
        soldOutTriggered,
        checkedOutPrizeIds: activeItems.map((i) => i.prize.id),
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Unable to complete ticket order.';
      if (
        useAutoOnlineCheckout &&
        /unreachable|unable to reach|failed to fetch|preview session refreshed|network/i.test(
          errMsg
        )
      ) {
        setSafepayConfigUnreachable(true);
        if (
          isRunningInsideNativeWrapper() &&
          paymentSettings.showSafepay !== false &&
          (activeMethod === 'jazzcash' || activeMethod === 'easypaisa')
        ) {
          openInAppDirectMobileWalletPanel(activeMethod);
          return;
        }
        if (
          isRunningInsideNativeWrapper() &&
          paymentSettings.showSafepay !== false &&
          (activeMethod === 'google_pay' || activeMethod === 'raast')
        ) {
          const handoffUrl = buildNativeSafepayUrl(activeMethod);
          setNativeWalletCheckoutOpenedUrl(handoffUrl);
          setError('');
          void openExternalUrlInBrowser(handoffUrl);
          return;
        }
        if (isRunningInsideNativeWrapper() && activeMethod === 'card') {
          setError('Enter your card details below to pay directly in the app, or tap Open Web Checkout for Safepay Card Checkout.');
          return;
        }
      }
      setError(errMsg);
    } finally {
      submittingLockRef.current = false;
      setOpeningMethodId(null);
      setSubmitting(false);
    }
  };

  submitCheckoutRef.current = submitCheckout;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCheckout();
  };

  const singleItem = activeItems[0];
  const singleRemaining = singleItem?.remainingInventory ?? 0;
  const quickPresets = [1, 3, 5, 10].filter((n) => n <= (singleItem?.maxAllowedNow ?? 1));

  const activeInlineMeta = inlineMethodStep
    ? METHODS.find((m) => m.id === inlineMethodStep) || null
    : null;

  const isOnNextPaymentStep = Boolean(safepayRedirectSession || inlineMethodStep);

  const getLocalizedMethodLabel = (id: CheckoutUiMethod, fallback: string) => {
    const key = `checkout.method.${id}` as TranslationKey;
    return t(key) || fallback;
  };
  const getLocalizedMethodSub = (id: CheckoutUiMethod, fallback: string) => {
    const key = `checkout.methodSub.${id}` as TranslationKey;
    return t(key) || fallback;
  };

  const headerTitle = safepayRedirectSession
    ? getSafepayMethodLabel(
        safepayRedirectSession.order.paymentMethod,
        safepayRedirectSession.order.gateway
      )
    : inlineMethodStep
      ? activeInlineMeta
        ? getLocalizedMethodLabel(activeInlineMeta.id, activeInlineMeta.label)
        : t('checkout.completePayment')
      : receipt
        ? t('checkout.orderConfirmed')
        : t('checkout.title');

  const ticketUnitLabel =
    totalTickets === 1 ? t('checkout.ticketSingular') : t('checkout.ticketPlural');

  const headerSubtitle = safepayRedirectSession
    ? t('checkout.secureCheckout')
    : inlineMethodStep
      ? `${totalTickets} ${ticketUnitLabel} · ${formatPrice(totalPkr)}`
      : receipt
        ? t('checkout.verifiedReceipt')
        : `${totalTickets} ${ticketUnitLabel} · ${formatPrice(totalPkr)}`;

  const isDirectMobileWalletSession = Boolean(
    safepayRedirectSession &&
      safepayRedirectSession.order.gateway !== 'cashmaal' &&
      safepayRedirectSession.order.gateway !== 'volzix' &&
      (safepayRedirectSession.order.checkoutFlow === 'direct_wallet' ||
        safepayRedirectSession.order.paymentMethod === 'easypaisa' ||
        safepayRedirectSession.order.paymentMethod === 'jazzcash')
  );

  const canMethodAutoLaunchOnline = (targetMethod: CheckoutUiMethod): boolean => {
    if (manualFallback) return false;
    if (targetMethod === 'cashmaal' || targetMethod === 'volzix') {
      return isMultiGatewayReady(targetMethod);
    }
    if (
      targetMethod === 'easypaisa' &&
      paymentSettings.showSafepay === false &&
      paymentSettings.showCashmaal === true &&
      isMultiGatewayReady('cashmaal')
    ) {
      return true;
    }
    const spId = mapToSafepayMethodId(targetMethod);
    if (!spId) return false;
    const gatewayReady =
      !safepayConfigUnreachable &&
      paymentSettings.showSafepay !== false &&
      (safepayConfig === null || (safepayConfig.configured && isSafepayMethodEnabledOnMerchant(targetMethod)));
    const nativeDirectReady =
      isRunningInsideNativeWrapper() &&
      safepayConfigUnreachable &&
      paymentSettings.showSafepay !== false &&
      (targetMethod === 'jazzcash' ||
        targetMethod === 'easypaisa' ||
        targetMethod === 'google_pay' ||
        targetMethod === 'raast');
    return gatewayReady || nativeDirectReady;
  };

  const handleSelectPaymentMethod = (targetMethod: CheckoutUiMethod) => {
    if (submitting || submittingLockRef.current) return;
    setMethod(targetMethod);
    setManualFallback(false);
    setNativeWalletCheckoutOpenedUrl('');
    setError('');

    if (!user) {
      onRequireAuth();
      return;
    }
    if (blockedItem || totalTickets < 1) return;

    // Immediately show the next step in the same checkout window for every payment method
    if (canMethodAutoLaunchOnline(targetMethod)) {
      setInlineMethodStep(null);
      setOpeningMethodId(targetMethod);
      void submitCheckout(targetMethod);
      return;
    }

    setInlineMethodStep(targetMethod);
    window.setTimeout(() => {
      if (scrollBodyRef.current) {
        scrollBodyRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 20);
  };

  const releaseActiveHoldIfOpen = () => {
    const activeOrder = activeSessionRef.current?.order;
    if (activeOrder && !activeOrder.isTestPayment) {
      void releaseInventoryHold({
        orderId: activeOrder.orderId,
        tracker: activeOrder.tracker,
        reason: 'released',
      });
    }
  };

  const handleCloseModal = () => {
    checkoutAttemptNonceRef.current += 1;
    releaseActiveHoldIfOpen();
    onClose();
  };

  const handleBackAction = () => {
    if (safepayRedirectSession) {
      checkoutAttemptNonceRef.current += 1;
      releaseActiveHoldIfOpen();
      setSafepayRedirectSession(null);
      setInlineMethodStep(null);
      setOpeningMethodId(null);
      setCheckoutIframeLoaded(false);
      setCheckoutIframeSettling(false);
      setPaymentConfirmedOnServer(false);
      setCheckoutProcessing3ds(false);
      setError('');
      return;
    }
    if (inlineMethodStep) {
      setInlineMethodStep(null);
      setManualFallback(false);
      setError('');
      return;
    }
    onClose();
  };

  const handleCheckoutIframeLoad = (e: React.SyntheticEvent<HTMLIFrameElement>) => {
    setCheckoutIframeLoaded(true);
    try {
      const iframeHref = e.currentTarget.contentWindow?.location?.href || '';
      if (iframeHref && iframeHref.startsWith(window.location.origin)) {
        // SafePay redirected the embedded frame back to our app (completed or cancelled)
        setCheckoutIframeSettling(true);
        const iframeParams = new URL(iframeHref).searchParams;
        const sfStatus = (iframeParams.get('safepay_status') || '').trim().toLowerCase();
        if (sfStatus === 'cancelled') {
          void triggerPollRef.current?.('cancelled');
        } else {
          void triggerPollRef.current?.('success');
        }
      }
    } catch {
      // Cross-origin frame (SafePay checkout itself is active) — keep polling normally
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal();
      }}
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isCartBundle ? 'Ticket Cart Checkout' : `Buy Tickets — ${primaryPrize.title}`}
        className={`bg-white border border-zinc-200 w-full max-w-[480px] sm:max-w-[500px] rounded-2xl flex flex-col overflow-hidden shadow-2xl ${
          safepayRedirectSession && !isDirectMobileWalletSession
            ? 'h-[min(86dvh,700px)]'
            : 'max-h-[88dvh]'
        }`}
      >
        {/* Top Bar with Non-Truncating Amount Pill */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 sm:px-4 min-h-14 py-2 bg-white border-b border-zinc-200/80">
          {isOnNextPaymentStep ? (
            <button
              type="button"
              onClick={handleBackAction}
              aria-label="Back to payment methods"
              className="w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 active:scale-95 text-zinc-900 flex items-center justify-center transition-all cursor-pointer shrink-0 touch-manipulation"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          ) : (
            <div className="w-9 h-9 rounded-xl bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] flex items-center justify-center shrink-0">
              <TicketIcon className="w-4 h-4" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="text-sm font-extrabold text-zinc-900 font-display tracking-tight leading-tight">
              {headerTitle}
            </div>
            {headerSubtitle && (
              <div className="text-[11px] font-medium text-zinc-500 leading-tight mt-0.5 font-mono-tabular">
                {headerSubtitle}
              </div>
            )}
          </div>

          {isOnNextPaymentStep && (
            <span className="shrink-0 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-xs font-extrabold text-zinc-950 font-mono-tabular whitespace-nowrap">
              {formatPkr(safepayRedirectSession ? safepayRedirectSession.order.amountPkr : totalPkr)}
            </span>
          )}

          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Close ticket purchase window"
            title="Close window"
            className="w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 active:scale-95 text-zinc-700 hover:text-zinc-950 flex items-center justify-center transition-all cursor-pointer shrink-0 touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Window Body */}
        <div
          ref={scrollBodyRef}
          className={`flex-1 min-h-0 ${
            safepayRedirectSession
              ? 'overflow-hidden bg-white p-0 flex flex-col'
              : 'overflow-y-auto p-3.5 sm:p-4 bg-[#F7F7FA]'
          }`}
        >
        {safepayRedirectSession ? (
          <div className="relative flex-1 min-h-0 flex flex-col bg-white">
            {/* Compact Status Strip inside Same-Window Checkout */}
            <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2 bg-[#F4F4F7] border-b border-zinc-200/80 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-700 min-w-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="truncate">
                  {safepayRedirectSession.order.paymentMethod === 'card' ||
                  safepayRedirectSession.order.paymentMethod === 'google_pay'
                    ? 'Secure Payment · Auto-verifies'
                    : checkoutProcessing3ds
                      ? 'Verifying payment...'
                      : checkoutSecondsLeft > 0
                        ? `Tickets reserved · ${
                            checkoutSecondsLeft >= 60
                              ? `${Math.floor(checkoutSecondsLeft / 60)}:${String(
                                  checkoutSecondsLeft % 60
                                ).padStart(2, '0')}`
                              : `${checkoutSecondsLeft}s`
                          }`
                        : 'Checking payment...'}
                </span>
              </span>
              <div className="flex items-center gap-2.5 shrink-0">
                {!isDirectMobileWalletSession &&
                  isTrustedGatewayCheckoutUrl(safepayRedirectSession.order.checkoutUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        redirectToSafepayCheckout(safepayRedirectSession.order.checkoutUrl);
                      }}
                      className="inline-flex items-center gap-1 font-bold text-[var(--qd-accent)] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      <Globe className="w-3 h-3" />
                      Browser
                    </button>
                  )}
                {!safepayRedirectSession.isDirectMobileOffline && (
                  <button
                    type="button"
                    disabled={verifyingManual}
                    onClick={() => {
                      void triggerPollRef.current?.(undefined, true);
                    }}
                    className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${verifyingManual ? 'animate-spin' : ''}`} />
                    {verifyingManual ? 'Checking...' : 'Verify'}
                  </button>
                )}
              </div>
            </div>

            {verifyStatusMessage && !checkoutIframeSettling && (
              <div className="shrink-0 px-3.5 py-2 bg-amber-50 border-b border-amber-200 text-[11px] font-medium text-amber-900 flex items-center justify-between gap-2">
                <span>{verifyStatusMessage}</span>
                <button
                  type="button"
                  onClick={() => setVerifyStatusMessage('')}
                  className="text-amber-800 hover:text-amber-950 font-bold shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="relative flex-1 min-h-0 flex flex-col">
              {checkoutIframeSettling && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white p-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] flex items-center justify-center">
                    <RefreshCw className="w-5 h-5 text-[var(--qd-accent)] animate-spin" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-base font-extrabold text-zinc-950 font-display">
                      Verifying Payment...
                    </div>
                    <p className="text-xs text-zinc-500 max-w-xs">
                      {verifyStatusMessage ||
                        'Confirming your payment securely and issuing your tickets automatically.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={verifyingManual}
                      onClick={() => void triggerPollRef.current?.('success', true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${verifyingManual ? 'animate-spin' : ''}`} />
                      {verifyingManual ? 'Issuing Tickets...' : 'Check Again'}
                    </button>
                    {!paymentConfirmedOnServer && (
                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutIframeLoaded(false);
                          setCheckoutIframeSettling(false);
                        }}
                        className="px-3.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-bold cursor-pointer"
                      >
                        Back to Checkout
                      </button>
                    )}
                  </div>
                </div>
              )}

              {isDirectMobileWalletSession ? (
                !checkoutIframeSettling && (
                  <SafepayMobileWalletPanel
                    key={safepayRedirectSession.order.orderId}
                    order={safepayRedirectSession.order}
                    defaultPhone={user?.phone || ''}
                    directMobileFallback={
                      safepayRedirectSession.isDirectMobileOffline
                        ? {
                            accountTitle:
                              safepayRedirectSession.order.paymentMethod === 'easypaisa'
                                ? paymentSettings.easypaisaTitle
                                : paymentSettings.jazzcashTitle,
                            accountNumber:
                              safepayRedirectSession.order.paymentMethod === 'easypaisa'
                                ? paymentSettings.easypaisaNumber
                                : paymentSettings.jazzcashNumber,
                            onSubmitDirectPayment: async ({ senderPhone, transactionId: tid }) => {
                              if (!user) {
                                throw new Error('Please sign in to complete your ticket order.');
                              }
                              const walletMethod: PaymentMethod =
                                safepayRedirectSession.order.paymentMethod === 'easypaisa'
                                  ? 'easypaisa'
                                  : 'jazzcash';
                              const targetItems =
                                activeCheckoutMetaRef.current?.items ||
                                activeItems.map((i) => ({ prize: i.prize, quantity: i.quantity }));
                              const res = await purchaseCartBundleTransaction({
                                items: targetItems,
                                user,
                                method: walletMethod,
                                transactionId: tid,
                                senderAccount: senderPhone,
                                receiptNote: receiptNote || `Mobile App ${walletMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} Checkout`,
                              });
                              setSafepayRedirectSession(null);
                              setReceipt({
                                paymentIds: res.paymentIds,
                                normalizedTransactionId: res.normalizedTransactionId,
                                billingCountry: 'Pakistan',
                                method: walletMethod,
                                totalAmountPkr: res.totalAmountPkr,
                                ticketNumbersByPrize: res.ticketNumbersByPrize,
                                allTicketNumbers: res.allTicketNumbers,
                                receiptHash: res.receiptHash,
                                confirmedImmediately: res.confirmedImmediately,
                                soldOutTriggered: res.soldOutTriggered,
                                drawScheduledAt: res.drawScheduledAt,
                              });
                              onSuccess({
                                paymentId: res.paymentIds[0] || '',
                                ticketNumbers: res.allTicketNumbers,
                                receiptHash: res.receiptHash,
                                soldOutTriggered: res.soldOutTriggered,
                                checkedOutPrizeIds: targetItems.map((i) => i.prize.id),
                              });
                            },
                          }
                        : undefined
                    }
                    onOrderUpdated={(updatedOrder) => {
                      if (
                        activeCheckoutMetaRef.current &&
                        activeSessionRef.current?.order.orderId === updatedOrder.orderId
                      ) {
                        activeCheckoutMetaRef.current = {
                          ...activeCheckoutMetaRef.current,
                          tracker: updatedOrder.tracker,
                        };
                      }
                      setSafepayRedirectSession((prev) => {
                        if (!prev || prev.order.orderId !== updatedOrder.orderId) return prev;
                        const next = { ...prev, order: updatedOrder };
                        activeSessionRef.current = next;
                        return next;
                      });
                    }}
                    onPaymentCaptured={() => {
                      setCheckoutIframeSettling(true);
                      void triggerPollRef.current?.('success', true);
                    }}
                  />
                )
              ) : (
                <>
                  {!checkoutIframeLoaded && !checkoutIframeSettling && (
                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white gap-2.5">
                      <RefreshCw className="w-5 h-5 text-[var(--qd-accent)] animate-spin" />
                      <span className="text-xs font-semibold text-zinc-600">
                        Loading {getSafepayMethodLabel(safepayRedirectSession.order.paymentMethod, safepayRedirectSession.order.gateway)}...
                      </span>
                    </div>
                  )}
                  {!checkoutIframeSettling &&
                    (isTrustedGatewayCheckoutUrl(safepayRedirectSession.order.checkoutUrl) ? (
                      <iframe
                        src={safepayRedirectSession.order.checkoutUrl}
                        title={`QismatDraw ${getSafepayMethodLabel(safepayRedirectSession.order.paymentMethod, safepayRedirectSession.order.gateway)} Checkout`}
                        allow="payment *; clipboard-write"
                        referrerPolicy="strict-origin-when-cross-origin"
                        onLoad={handleCheckoutIframeLoad}
                        className="w-full h-full flex-1 border-0 bg-white"
                      />
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
                        <div className="text-sm font-bold text-rose-700">
                          Unable to verify checkout gateway URL
                        </div>
                        <p className="text-xs text-zinc-600 max-w-xs">
                          Please go back and start checkout again.
                        </p>
                      </div>
                    ))}
                </>
              )}
            </div>
          </div>
        ) : receipt ? (
          <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-4">
            <h2 className="text-lg font-bold text-zinc-900 font-display">
              {receipt.soldOutTriggered
                ? 'Final Tickets Sold — Draw Scheduled!'
                : receipt.confirmedImmediately
                  ? `${receipt.allTicketNumbers.length} Ticket(s) Confirmed`
                  : `${receipt.allTicketNumbers.length} Ticket(s) Reserved`}
            </h2>
            <p className="text-sm text-zinc-600 leading-relaxed mb-6">
              {receipt.soldOutTriggered
                ? `All tickets for one or more selected prizes are now sold out. Ticket sales are closed and the live lucky draw is scheduled for ${formatPktDateTime(receipt.drawScheduledAt)}.`
                : receipt.method === 'wallet' && receipt.confirmedImmediately
                  ? 'Paid instantly from your QismatDraw Wallet. All serial ticket numbers below are officially confirmed and entered into the live draw.'
                  : receipt.confirmedImmediately
                    ? 'Your single payment was verified and all serial ticket numbers below are officially entered into their draw pools.'
                    : 'Your serial ticket numbers are locked. Tickets move to CONFIRMED / SOLD as soon as payment verification completes.'}
            </p>

            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-5 mb-6 space-y-4">
              <div className="space-y-2 border-b border-zinc-200 pb-3">
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>Total Paid ({receipt.allTicketNumbers.length} Tickets)</span>
                  <span className="font-mono-tabular font-bold text-zinc-900">
                    {formatPrice(receipt.totalAmountPkr)}
                    {activeCurrencyCode !== 'PKR' ? ` (${formatPkr(receipt.totalAmountPkr)})` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>Payment Reference{receipt.paymentIds.length > 1 ? 's' : ''}</span>
                  <span className="font-mono-tabular font-semibold text-zinc-900">
                    {receipt.paymentIds.join(', ')}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>
                    {receipt.method === 'wallet'
                      ? 'Wallet Payment Ref'
                      : receipt.method === 'card'
                        ? 'Card Authorization Ref'
                        : 'Transaction ID'}
                  </span>
                  <span className="font-mono-tabular font-semibold text-zinc-900">
                    {receipt.normalizedTransactionId}
                  </span>
                </div>
                {receipt.method === 'card' && (
                  <div className="flex items-center justify-between text-xs text-zinc-500">
                    <span>Card Issuing Country</span>
                    <span className="font-semibold text-zinc-900">{receipt.billingCountry}</span>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="text-xs text-zinc-500">
                  Issued Ticket Numbers ({receipt.confirmedImmediately ? 'Confirmed' : 'Pending'})
                </div>
                {receipt.ticketNumbersByPrize.map((group) => (
                  <div key={group.prizeId} className="space-y-1.5">
                    {receipt.ticketNumbersByPrize.length > 1 && (
                      <div className="text-xs font-bold text-zinc-800 flex items-center justify-between">
                        <span>{group.prizeTitle}</span>
                        <span className="font-mono-tabular text-zinc-500">
                          {formatPrice(group.amountPkr)}
                        </span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {group.ticketNumbers.map((num) => (
                        <span
                          key={num}
                          className={`font-mono-tabular text-xs font-semibold px-2.5 py-1 rounded-md border ${
                            receipt.confirmedImmediately
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                        >
                          {num}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-zinc-200">
                <div className="text-xs text-zinc-500 mb-1">Cryptographic Receipt SHA-256</div>
                <div className="font-mono-tabular text-[11px] text-zinc-700 break-all">
                  {receipt.receiptHash}
                </div>
              </div>
            </div>

            <button
              onClick={onClose}
              className="w-full py-3 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-sm font-bold rounded-full transition-colors cursor-pointer"
            >
              Done — View in Entries
            </button>
          </div>
        ) : (
          <form id="qismat-payment-form" onSubmit={handleSubmit} className="space-y-3.5">
            {/* Compact Prize + Ticket Quantity Card (Step 1 only; hidden once user enters method next step) */}
            {!inlineMethodStep && (isCartBundle ? (
              <div className="bg-white border border-zinc-200/90 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-zinc-900 uppercase tracking-wide">
                    Selected Campaigns ({activeItems.length})
                  </span>
                  <span className="text-xs font-bold font-mono-tabular text-[var(--qd-accent)]">
                    {totalTickets} {totalTickets === 1 ? 'Ticket' : 'Tickets'}
                  </span>
                </div>
                <div className="space-y-2.5 divide-y divide-zinc-100">
                  {activeItems.map((item) => (
                    <div key={item.prize.id} className="pt-2.5 first:pt-0 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PrizePhotoFrame
                          src={item.prize.imageUrl}
                          alt={item.prize.title}
                          fallbackTitle={item.prize.title}
                          aspectClassName="w-11 h-11"
                          roundedClassName="rounded-xl"
                          fitMode="fit"
                          className="shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-zinc-900 truncate">
                            {item.prize.title}
                          </div>
                          <div className="text-[11px] text-zinc-500 font-mono-tabular">
                            {formatPrice(item.prize.ticketPricePkr)} · {item.remainingInventory.toLocaleString('en-PK')} left
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 bg-zinc-100 rounded-full p-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={item.quantity <= 1}
                          onClick={() =>
                            setBundleQuantities((prev) => ({
                              ...prev,
                              [item.prize.id]: Math.max(1, item.quantity - 1),
                            }))
                          }
                          className="w-7 h-7 flex items-center justify-center rounded-full bg-white hover:bg-zinc-200 disabled:opacity-40 text-zinc-800 cursor-pointer"
                          aria-label={`Decrease quantity for ${item.prize.title}`}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, item.maxAllowedNow)}
                          inputMode="numeric"
                          aria-label={`Manual ticket quantity for ${item.prize.title}`}
                          value={item.quantity}
                          onChange={(e) => {
                            const raw = Number.parseInt(e.target.value, 10);
                            const clamped = Number.isFinite(raw)
                              ? Math.max(1, Math.min(item.maxAllowedNow, raw))
                              : 1;
                            setBundleQuantities((prev) => ({
                              ...prev,
                              [item.prize.id]: clamped,
                            }));
                          }}
                          className="w-8 text-center font-mono-tabular text-xs font-extrabold text-zinc-900 bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          disabled={item.quantity >= item.maxAllowedNow}
                          onClick={() =>
                            setBundleQuantities((prev) => ({
                              ...prev,
                              [item.prize.id]: Math.min(item.maxAllowedNow, item.quantity + 1),
                            }))
                          }
                          className="w-7 h-7 flex items-center justify-center rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-40 text-[var(--qd-buy-btn-text)] cursor-pointer"
                          aria-label={`Increase quantity for ${item.prize.title}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-white border border-zinc-200/90 rounded-2xl p-3.5 space-y-3">
                <div className="flex items-center gap-3">
                  <PrizePhotoFrame
                    src={primaryPrize.imageUrl}
                    alt={primaryPrize.title}
                    fallbackTitle={primaryPrize.title}
                    aspectClassName="w-14 h-14"
                    roundedClassName="rounded-xl"
                    fitMode="fit"
                    priority
                    className="shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <h2 className="text-sm font-extrabold text-zinc-900 font-display leading-snug line-clamp-1">
                      {primaryPrize.title}
                    </h2>
                    <div className="flex items-center gap-2 mt-0.5 text-xs">
                      <span className={`font-extrabold ${priceStyleClass}`} style={{ color: 'var(--qd-price-on-light)' }}>
                        {formatPrice(primaryPrize.ticketPricePkr)}
                      </span>
                      <span className="text-zinc-400">·</span>
                      <span className="text-emerald-700 font-semibold tabular-nums">
                        {singleRemaining.toLocaleString('en-PK')} left
                      </span>
                    </div>
                  </div>
                </div>

                {!blockedItem && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {quickPresets.map((preset) => {
                        const isSelected = (singleItem?.quantity ?? 1) === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setQuantity(preset)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold font-mono-tabular transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)]'
                                : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700'
                            }`}
                          >
                            {preset}x
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5 bg-zinc-100 rounded-full p-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={(singleItem?.quantity ?? 1) <= 1}
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                        className="w-8 h-8 flex items-center justify-center rounded-full bg-white hover:bg-zinc-200 active:scale-95 disabled:opacity-40 text-zinc-800 cursor-pointer"
                        aria-label="Decrease ticket quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, singleItem?.maxAllowedNow ?? 1)}
                        inputMode="numeric"
                        aria-label="Manual ticket quantity"
                        value={singleItem?.quantity ?? 1}
                        onChange={(e) => {
                          const maxNow = Math.max(1, singleItem?.maxAllowedNow ?? 1);
                          const raw = Number.parseInt(e.target.value, 10);
                          setQuantity(
                            Number.isFinite(raw) ? Math.max(1, Math.min(maxNow, raw)) : 1
                          );
                        }}
                        className="w-10 text-center font-mono-tabular text-sm font-extrabold text-zinc-900 bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        disabled={(singleItem?.quantity ?? 1) >= (singleItem?.maxAllowedNow ?? 1)}
                        onClick={() =>
                          setQuantity((q) =>
                            Math.min(singleItem?.maxAllowedNow ?? 1, q + 1)
                          )
                        }
                        className="w-8 h-8 flex items-center justify-center rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] active:scale-95 disabled:opacity-40 text-[var(--qd-buy-btn-text)] cursor-pointer"
                        aria-label="Increase ticket quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {!user ? (
              <div className="p-4 bg-white border border-zinc-200 rounded-2xl text-center space-y-3">
                <p className="text-xs text-zinc-600">
                  Sign in to pay with Card, JazzCash, Easypaisa, Raast, or Wallet.
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="w-full py-2.5 px-4 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full cursor-pointer"
                >
                  Sign In / Register to Pay
                </button>
              </div>
            ) : blockedItem ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900">
                {blockedItem.prize.isDisabled
                  ? `"${blockedItem.prize.title}" is currently disabled.`
                  : blockedItem.remainingInventory <= 0 || blockedItem.prize.status !== 'active'
                  ? `Ticket sales are closed for "${blockedItem.prize.title}".`
                  : `You reached the maximum ticket limit (${blockedItem.prize.maxTicketsPerUser}) for "${blockedItem.prize.title}".`}
              </div>
            ) : (
              <div className="space-y-3">
                {/* Compact Payment Method Grid (Step 1) */}
                {!inlineMethodStep && (
                <div className="bg-white border border-zinc-200/90 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-zinc-900 uppercase tracking-wide">
                      {t('checkout.paymentMethod')}
                    </span>
                    <div className="flex items-center gap-2">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setManageOptionsOpen((prev) => !prev)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                            manageOptionsOpen
                              ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] border-[var(--qd-buy-btn)]'
                              : 'bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] border-[var(--qd-accent-border)] hover:bg-[var(--qd-accent-soft-hover)]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>{manageOptionsOpen ? 'Done' : 'Payment Options'}</span>
                        </button>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {t('checkout.autoVerify')}
                      </span>
                    </div>
                  </div>

                  {isAdmin && manageOptionsOpen && (
                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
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
                            { key: 'showWallet' as const, label: 'Wallet Balance', active: paymentSettings.showWallet !== false },
                            { key: 'showBankTransfer' as const, label: 'Bank IBFT', active: paymentSettings.showBankTransfer !== false },
                          ]
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={togglingOptionKey === opt.key}
                            onClick={() => void handleAdminToggleCheckoutOption(opt.key, !opt.active)}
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
                              {togglingOptionKey === opt.key ? '...' : opt.active ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {isAdmin && unavailableSafepayMethods.length > 0 && (
                    <div className="px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      Safepay Sandbox merchant status currently disables:{' '}
                      <strong>{unavailableSafepayMethods.map((u) => u.label).join(', ')}</strong> for online checkout.
                    </div>
                  )}

                  {visibleMethods.length === 0 ? (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                      No payment methods are currently enabled.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {visibleMethods.map((m) => {
                        const selected = method === m.id;
                        const isOpeningThis = submitting && openingMethodId === m.id;
                        const disabledForCustomers = isAdmin && !isAdminOptionEnabled(m.id);
                        const badgeClass =
                          m.id === 'wallet'
                            ? 'bg-emerald-600 text-white'
                            : m.id === 'google_pay'
                              ? 'bg-zinc-950 text-white'
                              : m.id === 'card' || m.id === 'safepay'
                                ? 'bg-[#1434CB] text-white'
                                : m.id === 'easypaisa'
                                  ? 'bg-[#00A859] text-white'
                                  : m.id === 'jazzcash'
                                    ? 'bg-[#D71920] text-white'
                                    : m.id === 'raast'
                                      ? 'bg-[#0F766E] text-white'
                                      : m.id === 'cashmaal'
                                        ? 'bg-[#0369A1] text-white'
                                        : m.id === 'volzix'
                                          ? 'bg-[#6D28D9] text-white'
                                          : 'bg-zinc-900 text-white';
                        const badgeText =
                          m.id === 'wallet'
                            ? 'Wallet'
                            : m.id === 'google_pay'
                              ? 'GPay'
                              : m.id === 'card' || m.id === 'safepay'
                                ? 'CARD'
                                : m.id === 'easypaisa'
                                  ? 'EP'
                                  : m.id === 'jazzcash'
                                    ? 'JC'
                                    : m.id === 'raast'
                                      ? 'Raast'
                                      : m.id === 'cashmaal'
                                        ? 'CM'
                                        : m.id === 'volzix'
                                          ? 'VZ'
                                          : 'IBFT';

                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={submitting}
                            onClick={() => handleSelectPaymentMethod(m.id)}
                            className={`p-2.5 text-left rounded-xl transition-all cursor-pointer flex flex-col gap-1.5 touch-manipulation disabled:opacity-65 ${
                              selected
                                ? 'border-2 border-[var(--qd-accent)] bg-[var(--qd-accent-soft)]'
                                : disabledForCustomers
                                  ? 'border border-dashed border-amber-300 bg-amber-50/35 hover:border-amber-400'
                                  : 'border border-zinc-200 bg-white hover:border-zinc-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5 w-full">
                              <span
                                className={`inline-flex items-center justify-center h-6 px-2 rounded-md text-[10px] font-black tracking-tight shrink-0 ${badgeClass}`}
                              >
                                {badgeText}
                              </span>
                              <div className="flex items-center gap-1 min-w-0">
                                {disabledForCustomers && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold uppercase whitespace-nowrap">
                                    Off for Users
                                  </span>
                                )}
                                {isOpeningThis ? (
                                  <RefreshCw className="w-4 h-4 text-[var(--qd-accent)] animate-spin shrink-0" />
                                ) : selected ? (
                                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shrink-0">
                                    <Check className="w-2.5 h-2.5" />
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <div className="w-full min-w-0">
                              <div className="text-xs font-bold text-zinc-950 leading-snug break-words">
                                {isOpeningThis
                                  ? `${t('checkout.opening')} ${getLocalizedMethodLabel(m.id, m.label)}`
                                  : getLocalizedMethodLabel(m.id, m.label)}
                              </div>
                              <div className="text-[10.5px] text-zinc-500 mt-0.5 font-mono-tabular leading-tight break-words">
                                {m.id === 'wallet'
                                  ? formatPrice(availableWalletPkr)
                                  : getLocalizedMethodSub(m.id, m.subtitle)}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <MobileWalletDirectPanel
                    amountPkr={totalPkr}
                    defaultPhone={user?.phone || ''}
                    isAuthenticated={Boolean(user)}
                    isAdmin={isAdmin}
                    purpose="ticket"
                    onRequireAuth={onRequireAuth}
                  />
                </div>
                )}

                {visibleMethods.length === 0 ? null : method === 'wallet' ? (
                  inlineMethodStep === 'wallet' ? (
                    <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3.5 shadow-xs">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-600 text-white shrink-0">
                            <Wallet className="w-5 h-5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-zinc-950 leading-tight">
                              {t('checkout.walletTitle')}
                            </div>
                            <div className="text-xs text-zinc-500 leading-tight mt-0.5">
                              {t('checkout.walletSubtitle')}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-600">{t('checkout.availableWallet')}</span>
                          <span className="font-mono-tabular font-bold text-zinc-900">
                            {formatPrice(availableWalletPkr)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-600">
                            {t('checkout.orderTotal')} ({totalTickets} {ticketUnitLabel})
                          </span>
                          <span className={`font-bold ${priceStyleClass}`} style={{ color: 'var(--qd-price-on-light)' }}>
                            - {formatPrice(totalPkr)}
                          </span>
                        </div>
                        <div className="pt-2 border-t border-zinc-200 flex items-center justify-between">
                          <span className="font-bold text-zinc-900">
                            {walletHasEnough
                              ? t('checkout.balanceAfter')
                              : t('checkout.shortfallNeeded')}
                          </span>
                          <span
                            className={`font-mono-tabular font-extrabold ${
                              walletHasEnough ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {walletHasEnough
                              ? formatPrice(Math.max(0, availableWalletPkr - totalPkr))
                              : formatPrice(walletShortfallPkr)}
                          </span>
                        </div>
                      </div>

                      {!walletHasEnough && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-2.5">
                          <div className="text-[11px] text-amber-900 leading-snug">
                            Add{' '}
                            <strong className="font-mono-tabular">
                              {formatPrice(walletShortfallPkr)}
                            </strong>{' '}
                            to pay from your wallet, or tap Back to pick JazzCash / Easypaisa.
                          </div>
                          {onOpenWallet && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenWallet();
                              }}
                              className="px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-bold rounded-full shrink-0 cursor-pointer"
                            >
                              Recharge
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : !walletHasEnough ? (
                    <div className="p-3 bg-white border border-amber-200 rounded-xl flex items-center justify-between gap-2.5">
                      <div className="text-[11px] text-amber-900 leading-snug">
                        Need{' '}
                        <strong className="font-mono-tabular">
                          {formatPrice(walletShortfallPkr)}
                        </strong>{' '}
                        more in wallet, or pick Card/Google Pay/JazzCash/Easypaisa above.
                      </div>
                      {onOpenWallet && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenWallet();
                          }}
                          className="px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-bold rounded-full shrink-0 cursor-pointer"
                        >
                          Recharge
                        </button>
                      )}
                    </div>
                  ) : null
                ) : ((!safepayConfigUnreachable &&
                  paymentSettings.showSafepay !== false &&
                  mapToSafepayMethodId(method) !== null &&
                  !manualFallback &&
                  (safepayConfig === null || (safepayConfig.configured && isSafepayMethodEnabledOnMerchant(method)))) ||
                  (isRunningInsideNativeWrapper() &&
                    safepayConfigUnreachable &&
                    paymentSettings.showSafepay !== false &&
                    !manualFallback &&
                    (method === 'jazzcash' ||
                      method === 'easypaisa' ||
                      method === 'google_pay' ||
                      method === 'raast'))) ? (
                  (method === 'jazzcash' || method === 'easypaisa') ? (
                    <div className="p-3 bg-white border border-zinc-200 rounded-xl text-[11px] text-zinc-600 space-y-2">
                      <div className="font-bold text-zinc-900">
                        {method === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} Official Mobile Wallet Checkout
                      </div>
                      {user.phone && /^(\+?92|0092|0)?3\d{9}$/.test(user.phone.replace(/[^\d+]/g, '')) && (
                        <div className="font-mono-tabular text-zinc-700">
                          Registered mobile: <strong>{user.phone}</strong>
                        </div>
                      )}
                      <div>
                        Complete your {method === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} mobile wallet payment directly inside the app — no external web page required. Never enter your wallet PIN or MPIN inside QismatDraw.
                      </div>
                    </div>
                  ) : method === 'raast' ? (
                    <div className="p-3 bg-white border border-zinc-200 rounded-xl text-[11px] text-zinc-600 space-y-2">
                      <div>
                        <strong className="text-zinc-900">Raast Instant Pay:</strong> Pay via official Raast QR / Request to Pay. Your tickets issue automatically once verified.
                      </div>
                      {nativeWalletCheckoutOpenedUrl && (
                        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-2">
                          <div className="font-semibold leading-snug">
                            Safepay Raast Checkout opened in your secure browser. Return here after paying — your tickets sync automatically.
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void openExternalUrlInBrowser(nativeWalletCheckoutOpenedUrl);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                          >
                            Re-open Safepay Checkout
                          </button>
                        </div>
                      )}
                      {isRunningInsideNativeWrapper() && safepayConfigUnreachable && (
                        <div className="flex justify-end pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setManualFallback(true);
                              setNativeWalletCheckoutOpenedUrl('');
                              setError('');
                            }}
                            className="text-[11px] font-semibold text-zinc-500 hover:text-[var(--qd-accent)] underline cursor-pointer"
                          >
                            Prefer manual Raast TID receipt instead?
                          </button>
                        </div>
                      )}
                    </div>
                  ) : method === 'google_pay' && nativeWalletCheckoutOpenedUrl ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-950 space-y-2">
                      <div className="font-semibold leading-snug">
                        Google Pay Checkout opened in your secure browser. Return here after paying — your tickets sync automatically.
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void openExternalUrlInBrowser(nativeWalletCheckoutOpenedUrl);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                      >
                        Re-open Google Pay Checkout
                      </button>
                    </div>
                  ) : null
                ) : method === 'cashmaal' || method === 'volzix' ? (
                  isMultiGatewayReady(method) ? (
                    <div className="p-3.5 bg-white border border-zinc-200 rounded-xl text-[11px] text-zinc-700 space-y-1.5">
                      <div className="font-bold text-zinc-900">
                        {method === 'cashmaal' ? 'CashMaal' : 'Volzix'} Online PKR Gateway
                        {method === 'cashmaal'
                          ? ` (${publicGateways.find((g) => g.id === 'cashmaal')?.environment === 'production' ? 'Live' : 'Sandbox'})`
                          : ''}
                      </div>
                      <div>
                        Complete your payment via {method === 'cashmaal' ? 'CashMaal' : 'Volzix'}. Tickets are verified and issued automatically after confirmation.
                      </div>
                      {method === 'cashmaal' && (
                        <div className="text-[10.5px] text-zinc-500">
                          Official CashMaal checkout methods: Easypaisa (epa), JazzCash (jca), CashMaal Wallet (cm). Direct Visa/Mastercard card payments are not offered by CashMaal&apos;s Receive Money API.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed space-y-1.5">
                      <div className="font-bold">
                        {method === 'cashmaal' ? 'CashMaal' : 'Volzix'} Gateway Requires AI Studio Secrets
                      </div>
                      <div>
                        Set {method === 'cashmaal' ? 'CASHMAAL_WEB_ID / CASHMAAL_ENABLED' : 'VOLZIX_API_KEY / VOLZIX_ENABLED'} in AI Studio Secrets and toggle {method === 'cashmaal' ? 'CashMaal' : 'Volzix'} ON under Admin Panel → Payment Options.
                      </div>
                    </div>
                  )
                ) : method === 'safepay' ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed">
                    Online checkout is temporarily unavailable. Please choose Wallet Balance or try again shortly.
                  </div>
                ) : method === 'google_pay' ? (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed space-y-2">
                    <div className="font-bold">Google Pay requires Safepay Gateway</div>
                    <div>
                      Google Pay online checkout is currently inactive or disabled on your Safepay merchant settings. Enable Safepay Gateway or use Card Payment instead.
                    </div>
                  </div>
                ) : method === 'card' ? (
                  <div className="p-4 sm:p-5 bg-zinc-50 border border-zinc-200 rounded-2xl space-y-4">
                    {manualFallback && !safepayConfigUnreachable && paymentSettings.showSafepay !== false && (safepayConfig === null || safepayConfig.configured) && (
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-200/80 text-[11px]">
                        <span className="text-zinc-500">Manual form mode</span>
                        <button
                          type="button"
                          onClick={() => {
                            setManualFallback(false);
                            setError('');
                          }}
                          className="font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                        >
                          Switch back to Tap to Pay Auto Checkout
                        </button>
                      </div>
                    )}
                    {paymentSettings.showSafepay === false && paymentSettings.showCashmaal === true && (
                      <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-snug">
                        CashMaal&apos;s Receive Money API does not support direct Visa/Mastercard card checkout (it supports Easypaisa, JazzCash, and CashMaal Wallet). Use Easypaisa or CashMaal for automated gateway checkout, or enable SafePay for online card payments.
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-2 text-xs font-bold text-zinc-900">
                        <Globe className="w-4 h-4 text-[var(--qd-accent)]" />
                        Worldwide Card Checkout (Any Country Accepted)
                      </div>
                      <span className="text-[11px] font-semibold text-[var(--qd-accent)] font-mono-tabular">
                        {detectBrandLabel(cardNumber)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Card Issuing Country
                        </label>
                        <select
                          value={billingCountry}
                          onChange={(e) => {
                            const nextCountry = e.target.value;
                            setBillingCountry(nextCountry);
                            const mappedCurrency = COUNTRY_TO_CURRENCY_CODE[nextCountry] || 'USD';
                            setDisplayCurrency(mappedCurrency);
                            if (showAllCountriesSelector && onChangeDisplayCurrency) {
                              onChangeDisplayCurrency(mappedCurrency);
                            }
                          }}
                          className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        >
                          {ALL_COUNTRIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>

                      {billingCountry === 'Other Country' ? (
                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Enter Country Name
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={80}
                            value={customCountry}
                            onChange={(e) => setCustomCountry(e.target.value)}
                            placeholder="e.g. Switzerland, Egypt, Indonesia..."
                            className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-xs font-semibold text-zinc-700 mb-1">
                            Cardholder Name
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={80}
                            value={cardholderName}
                            onChange={(e) => setCardholderName(e.target.value)}
                            placeholder="Name on card"
                            className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                          />
                        </div>
                      )}
                    </div>

                    {billingCountry === 'Other Country' && (
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Cardholder Name
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={80}
                          value={cardholderName}
                          onChange={(e) => setCardholderName(e.target.value)}
                          placeholder="Name on card"
                          className="w-full px-3 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1">
                        Debit / Credit Card Number
                      </label>
                      <div className="relative">
                        <CreditCard className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          value={cardNumber}
                          onChange={(e) => setCardNumber(formatCardInput(e.target.value))}
                          placeholder="4242 4242 4242 4242"
                          className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Exp Month
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={2}
                          value={expiryMonth}
                          onChange={(e) =>
                            setExpiryMonth(e.target.value.replace(/\D/g, '').slice(0, 2))
                          }
                          placeholder="MM"
                          className="w-full px-3 py-2.5 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          Exp Year
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={4}
                          value={expiryYear}
                          onChange={(e) =>
                            setExpiryYear(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                          placeholder="YY / YYYY"
                          className="w-full px-3 py-2.5 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1">
                          CVV / CVC
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          required
                          maxLength={4}
                          value={cvc}
                          onChange={(e) => setCvc(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          placeholder="123"
                          className="w-full px-3 py-2.5 text-sm font-mono-tabular bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-white border border-zinc-200 rounded-xl">
                      <div>
                        <div className="text-[11px] font-semibold text-zinc-700">
                          {showAllCountriesSelector
                            ? 'All Countries Currency Display'
                            : 'Prize Currency & Settlement Total'}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Billed in {formatPkr(totalPkr)} at your card issuer&apos;s FX rate
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {showAllCountriesSelector ? (
                          <select
                            aria-label="Select country currency"
                            value={getCurrencyOption(displayCurrency).code}
                            onChange={(e) => {
                              const nextCode = e.target.value;
                              setDisplayCurrency(nextCode);
                              onChangeDisplayCurrency?.(nextCode);
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-zinc-50 border border-zinc-300 rounded-lg focus:outline-none focus:border-[var(--qd-accent)] max-w-[200px] truncate"
                          >
                            {WORLD_CURRENCIES.map((cur) => (
                              <option key={cur.code} value={cur.code}>
                                {cur.code} — {cur.country}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="px-2.5 py-1 text-xs font-semibold bg-zinc-100 text-zinc-700 rounded-lg">
                            {activeCurrencyCode}
                          </span>
                        )}
                        <span className="font-mono-tabular text-xs font-bold text-[var(--qd-accent)] whitespace-nowrap">
                          {formatMoneyFromPkr(
                            totalPkr,
                            showAllCountriesSelector ? displayCurrency : activeCurrencyCode,
                            paymentSettings
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Local Pakistani Account Details */}
                    <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-2xl text-xs space-y-2">
                      {manualFallback && !safepayConfigUnreachable && paymentSettings.showSafepay !== false && (safepayConfig === null || safepayConfig.configured) && (
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-200/80 text-[11px]">
                          <span className="text-zinc-500">Manual receipt mode</span>
                          <button
                            type="button"
                            onClick={() => {
                              setManualFallback(false);
                              setError('');
                            }}
                            className="font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                          >
                            Switch back to Tap to Pay Auto Checkout
                          </button>
                        </div>
                      )}
                      <div className="font-semibold text-zinc-900">
                        Transfer {formatPkr(totalPkr)}
                        {activeCurrencyCode !== 'PKR' ? ` (${formatPrice(totalPkr)})` : ''} to Official Escrow Account
                      </div>
                      {method === 'easypaisa' && (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div>
                            <div className="text-zinc-500">
                              Easypaisa ({paymentSettings.easypaisaTitle})
                            </div>
                            <div className="font-mono-tabular text-sm font-semibold text-zinc-900">
                              {paymentSettings.easypaisaNumber}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('ep', paymentSettings.easypaisaNumber)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-md text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                          >
                            {copiedField === 'ep' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedField === 'ep' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                      {method === 'jazzcash' && (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div>
                            <div className="text-zinc-500">
                              JazzCash ({paymentSettings.jazzcashTitle})
                            </div>
                            <div className="font-mono-tabular text-sm font-semibold text-zinc-900">
                              {paymentSettings.jazzcashNumber}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('jc', paymentSettings.jazzcashNumber)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-md text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                          >
                            {copiedField === 'jc' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedField === 'jc' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                      {method === 'bank_transfer' && (
                        <div className="space-y-1.5 pt-1">
                          <div className="text-zinc-600">
                            Bank: <strong className="text-zinc-900">{paymentSettings.bankName}</strong>{' '}
                            · Title:{' '}
                            <strong className="text-zinc-900">
                              {paymentSettings.bankAccountTitle}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-mono-tabular text-xs font-semibold text-zinc-900">
                              IBAN: {paymentSettings.bankIban}
                            </div>
                            <button
                              type="button"
                              onClick={() => copyText('iban', paymentSettings.bankIban)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-zinc-300 rounded-md text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                            >
                              {copiedField === 'iban' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedField === 'iban' ? 'Copied' : 'Copy IBAN'}
                            </button>
                          </div>
                        </div>
                      )}
                      {method === 'raast' && (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div>
                            <div className="text-zinc-500">
                              Raast ID ({paymentSettings.raastTitle})
                            </div>
                            <div className="font-mono-tabular text-sm font-semibold text-zinc-900">
                              {paymentSettings.raastId}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('raast', paymentSettings.raastId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-md text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                          >
                            {copiedField === 'raast' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedField === 'raast' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                          Transaction ID (TID / Reference)
                        </label>
                        <input
                          type="text"
                          required
                          minLength={6}
                          maxLength={80}
                          value={transactionId}
                          onChange={(e) => setTransactionId(e.target.value)}
                          placeholder="e.g. EP8942019384"
                          className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                          Sender Mobile / Account Title
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          maxLength={80}
                          value={senderAccount}
                          onChange={(e) => setSenderAccount(e.target.value)}
                          placeholder="e.g. 0300-1234567"
                          className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Payment Receipt Note (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={receiptNote}
                        onChange={(e) => setReceiptNote(e.target.value)}
                        placeholder="Timestamp or branch reference"
                        className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-accent)]"
                      />
                    </div>
                  </>
                )}

                {error && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 space-y-2">
                    <div>{error}</div>
                    {(error.toLowerCase().includes('unreachable') ||
                      error.toLowerCase().includes('unable to reach the payment server') ||
                      error.toLowerCase().includes('failed to fetch') ||
                      error.toLowerCase().includes('preview session refreshed')) && (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {visibleMethods.some((m) => m.id === 'wallet') &&
                          walletHasEnough &&
                          method !== 'wallet' && (
                            <button
                              type="button"
                              onClick={() => {
                                setMethod('wallet');
                                setManualFallback(false);
                                setError('');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Pay with Wallet Balance
                            </button>
                          )}
                        {(method === 'card' ||
                          method === 'google_pay' ||
                          method === 'jazzcash' ||
                          method === 'easypaisa' ||
                          method === 'raast') &&
                          !manualFallback && (
                            <button
                              type="button"
                              onClick={() => {
                                if (method === 'google_pay') {
                                  setMethod('card');
                                }
                                setManualFallback(true);
                                setError('');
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
                            Open Web Checkout
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </form>
        )}
        </div>

        {/* Single Fast Bottom Pay Bar */}
        {!safepayRedirectSession && !receipt && user && !blockedItem && (
          <div className="shrink-0 border-t border-zinc-200 bg-white px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-zinc-500 leading-tight">
                  {t('prize.total')} · {totalTickets} {ticketUnitLabel}
                </div>
                <div className={`text-lg font-black leading-tight truncate ${priceStyleClass}`} style={{ color: 'var(--qd-price-on-light)' }}>
                  {formatPrice(totalPkr)}
                </div>
                {activeCurrencyCode !== 'PKR' && (
                  <div className="text-[10px] font-mono-tabular text-zinc-500 leading-tight">
                    Billed: {formatPkr(totalPkr)}
                  </div>
                )}
              </div>
              <button
                type="submit"
                form="qismat-payment-form"
                disabled={
                  submitting ||
                  totalTickets < 1 ||
                  visibleMethods.length === 0 ||
                  (method === 'wallet' && !walletHasEnough) ||
                  (method === 'safepay' && (safepayConfigUnreachable || (safepayConfig !== null && !safepayConfig.configured))) ||
                  ((method === 'cashmaal' || method === 'volzix') && !isMultiGatewayReady(method))
                }
                style={{
                  backgroundColor: appearance.buyButtonColor,
                  color: 'var(--qd-buy-btn-text)',
                }}
                className="min-h-[46px] px-5 py-2.5 hover:brightness-95 active:scale-[0.98] disabled:opacity-50 text-xs sm:text-sm font-extrabold rounded-full transition-all cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 shadow-md shadow-[var(--qd-accent-shadow)] touch-manipulation"
              >
                {submitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                    <span>{method === 'wallet' ? t('checkout.confirming') : t('checkout.opening')}</span>
                  </>
                ) : (
                  <>
                    {method === 'wallet' ? (
                      <Wallet className="w-4 h-4 shrink-0" />
                    ) : (
                      <CreditCard className="w-4 h-4 shrink-0" />
                    )}
                    <span className="inline-flex items-center gap-1.5">
                      <span>
                        {method === 'wallet'
                          ? inlineMethodStep === 'wallet'
                            ? t('checkout.confirmAndPay')
                            : t('checkout.payWallet')
                          : method === 'bank_transfer'
                            ? t('checkout.submit')
                            : t('checkout.payNow')}
                      </span>
                      <span>·</span>
                      <span
                        className={priceStyleClass}
                        style={{ color: appearance.ticketPriceColor }}
                      >
                        {method === 'wallet' ? formatPrice(totalPkr) : formatPkr(totalPkr)}
                      </span>
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

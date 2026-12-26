import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  enableNetwork,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  sendDrawWinnerNotificationEmail,
  sendTicketPurchaseConfirmationEmail,
} from './emailFunctionService';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from './firebase';
import {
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
  resolveAppearanceSettings,
} from './appearanceTheme';
import {
  computeNextCalendarDayDrawIso,
  formatTicketNumber,
  generateId,
  phoneToAuthEmail,
} from './formatters';
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
} from './mobileSessionBridge';
import { notifyLiveDrawScheduleSync } from './liveBroadcastClient';
import { notifyGharKaDastarkhwanPaymentConfirmed } from './gharKaDastarkhwanClient';
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY } from './supportConfig';
import { dispatchWinnerNotificationsServer } from './winnerNotificationHelper';
import type {
  AndroidUpdateChannel,
  AppNotification,
  AppPlatform,
  AppReleaseSettings,
  AppUpdateLifecycleStatus,
  ClaimStatus,
  DrawResult,
  MaintenanceSettings,
  NotificationType,
  Payment,
  PaymentMethod,
  PaymentSettings,
  Prize,
  TestingModeSettings,
  TestingTicket,
  Ticket,
  UserProfile,
  WalletTopup,
  WalletTopupMethod,
  WinnerMediaItem,
  WinnerMediaType,
  WinnerMediaUploaderRole,
} from '../types/draw';

const BATCH_CHUNK_SIZE = 450;

export const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'qismatdraw@gmail.com',
  'qismatdraw789@gmail.com',
]);

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return BOOTSTRAPPED_ADMIN_EMAILS.has(String(email || '').trim().toLowerCase());
}

function resolveFullBuyerDisplayName(rawName?: string | null): string {
  const cleaned = String(rawName || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length >= 2) {
    return cleaned.slice(0, 100);
  }
  return 'Participant';
}

const inFlightProfileEnsures = new Map<string, Promise<UserProfile>>();

async function getFirebaseAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => undefined);
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in to continue.');
  }
  const token = await currentUser.getIdToken(forceRefresh);
  return { 'X-Firebase-Auth': token };
}

async function parseJsonResponse<T>(resp: Response, fallbackError: string): Promise<T> {
  const text = await resp.text();
  if (!text) {
    if (!resp.ok) {
      throw new Error(fallbackError);
    }
    return {} as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    if (
      resp.url.includes('__cookie_check') ||
      text.includes('__cookie_check') ||
      text.includes('_aistudio-iframe.js')
    ) {
      throw new Error('Preview session refreshed. Please reload the page and try again.');
    }
    throw new Error(resp.ok ? 'Received invalid server response.' : fallbackError);
  }
}

async function computeReceiptDigestClient(canonical: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const encoded = new TextEncoder().encode(canonical);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall through to deterministic JS fallback
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).repeat(4);
}

function randomHexUpper(byteCount = 4): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(byteCount);
      crypto.getRandomValues(bytes);
      return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    }
  } catch {
    // Fall through
  }
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(byteCount * 2, '0')
    .toUpperCase();
}

function luhnCheckDigits(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function detectClientCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'American Express';
  if (/^62/.test(digits)) return 'UnionPay';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  if (/^35/.test(digits)) return 'JCB';
  if (/^3(?:0[0-5]|[68])/.test(digits)) return 'Diners Club';
  return 'International Card';
}

async function fetchPaymentVerifyEndpoint<T extends { valid?: boolean; error?: string }>(
  path: string,
  payload: Record<string, unknown>,
  fallbackError: string
): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = isRunningInsideNativeWrapper() ? 2500 : 8000;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;
  try {
    const resp = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller?.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    if (timer !== null) window.clearTimeout(timer);
    if (resp.status >= 500) {
      return null;
    }
    const text = await resp.text();
    if (!text) {
      if (!resp.ok) {
        if (resp.status >= 400 && resp.status < 500) {
          throw new Error(fallbackError);
        }
        return null;
      }
      return null;
    }
    let parsed: T;
    try {
      parsed = JSON.parse(text) as T;
    } catch {
      // Proxy HTML page (e.g. AI Studio __cookie_check redirect in APK) -> fall back locally
      return null;
    }
    if (!resp.ok || !parsed.valid) {
      if (resp.status >= 400 && resp.status < 500) {
        throw new Error(parsed.error || fallbackError);
      }
      return null;
    }
    return parsed;
  } catch (err) {
    if (timer !== null) window.clearTimeout(timer);
    // Network errors (e.g. TypeError: Failed to fetch, AbortError) trigger resilient local verification;
    // explicit 4xx validation errors thrown above are rethrown immediately.
    if (err instanceof Error && err.name !== 'TypeError' && err.name !== 'AbortError') {
      const msg = err.message.toLowerCase();
      if (!msg.includes('failed to fetch') && !msg.includes('network') && !msg.includes('load failed')) {
        throw err;
      }
    }
    return null;
  }
}

async function verifyWalletPaymentDescriptor(params: {
  userId: string;
  amountPkr: number;
  prizeId: string;
  ticketNumbers: string[];
}): Promise<{ receiptHash: string; normalizedTransactionId: string }> {
  const cleanUserId = String(params.userId || '').trim();
  if (!cleanUserId) {
    throw new Error('User ID is required for wallet payment.');
  }
  const numericAmount = Number(params.amountPkr);
  if (!Number.isFinite(numericAmount) || numericAmount < 10 || numericAmount > 100000000) {
    throw new Error('Invalid PKR wallet payment amount.');
  }
  if (!Array.isArray(params.ticketNumbers) || params.ticketNumbers.length === 0) {
    throw new Error('At least one ticket number is required.');
  }

  const serverRes = await fetchPaymentVerifyEndpoint<{
    valid?: boolean;
    error?: string;
    receiptHash?: string;
    normalizedTransactionId?: string;
  }>('/api/payments/verify-wallet', params, 'Wallet payment verification failed.');

  if (serverRes?.receiptHash && serverRes?.normalizedTransactionId) {
    return {
      receiptHash: String(serverRes.receiptHash).slice(0, 128),
      normalizedTransactionId: String(serverRes.normalizedTransactionId).slice(0, 80),
    };
  }

  const verifiedAt = new Date().toISOString();
  const normalizedTransactionId = `WLT-${randomHexUpper(4)}`;
  const canonical = `${String(params.prizeId)}|wallet|${cleanUserId}|${normalizedTransactionId}|${numericAmount}|${params.ticketNumbers.join(',')}|${verifiedAt}`;
  const receiptHash = await computeReceiptDigestClient(canonical);
  return {
    receiptHash: receiptHash.slice(0, 128),
    normalizedTransactionId: normalizedTransactionId.slice(0, 80),
  };
}

async function verifyCardPaymentDescriptor(params: CardPaymentInput & {
  amountPkr: number;
  prizeId: string;
  ticketNumbers: string[];
}): Promise<{
  receiptHash: string;
  normalizedTransactionId: string;
  maskedCardSummary: string;
  billingCountry: string;
}> {
  const serverRes = await fetchPaymentVerifyEndpoint<{
    valid?: boolean;
    error?: string;
    receiptHash?: string;
    normalizedTransactionId?: string;
    maskedCardSummary?: string;
    billingCountry?: string;
  }>('/api/payments/verify-card', { ...params }, 'International card authorization failed.');

  if (serverRes?.receiptHash && serverRes?.normalizedTransactionId) {
    return {
      receiptHash: String(serverRes.receiptHash).slice(0, 128),
      normalizedTransactionId: String(serverRes.normalizedTransactionId).slice(0, 80),
      maskedCardSummary: String(serverRes.maskedCardSummary || 'Card Checkout').slice(0, 80),
      billingCountry: String(serverRes.billingCountry || params.billingCountry || 'Pakistan').slice(0, 80),
    };
  }

  const cleanDigits = String(params.cardNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(cleanDigits) || !luhnCheckDigits(cleanDigits)) {
    throw new Error('Please enter a valid international debit or credit card number.');
  }
  const cleanName = String(params.cardholderName || '').trim();
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error('Cardholder name must be 2–80 characters.');
  }
  const mm = Number.parseInt(String(params.expiryMonth || ''), 10);
  const rawYr = String(params.expiryYear || '').trim();
  const yrNum = Number.parseInt(rawYr, 10);
  const fullYear = rawYr.length === 2 ? 2000 + yrNum : yrNum;
  const now = new Date();
  if (
    !Number.isInteger(mm) ||
    mm < 1 ||
    mm > 12 ||
    !Number.isInteger(fullYear) ||
    fullYear < now.getFullYear() ||
    (fullYear === now.getFullYear() && mm < now.getMonth() + 1)
  ) {
    throw new Error('Card expiry date is invalid or expired.');
  }
  if (!/^\d{3,4}$/.test(String(params.cvc || '').trim())) {
    throw new Error('Security code (CVC/CVV) must be 3 or 4 digits.');
  }
  const country = String(params.billingCountry || '').trim();
  if (country.length < 2 || country.length > 80) {
    throw new Error('Billing country is required.');
  }
  const numericAmount = Number(params.amountPkr);
  const isWalletTopup = String(params.prizeId || '').trim() === 'wallet_topup';
  if (
    !Number.isFinite(numericAmount) ||
    (isWalletTopup
      ? numericAmount < 100 || numericAmount > 10000000
      : numericAmount < 10 || numericAmount > 100000000)
  ) {
    throw new Error(
      isWalletTopup
        ? 'Wallet recharge amount must be between PKR 100 and PKR 10,000,000.'
        : 'Invalid PKR payment amount.'
    );
  }
  if (!Array.isArray(params.ticketNumbers) || params.ticketNumbers.length === 0) {
    throw new Error('At least one ticket number is required.');
  }

  const brand = detectClientCardBrand(cleanDigits);
  const last4 = cleanDigits.slice(-4);
  const verifiedAt = new Date().toISOString();
  const authorizationId = `CARD-${brand.slice(0, 4).toUpperCase()}-${randomHexUpper(4)}`;
  const maskedCardSummary = `${brand} **** ${last4} (${country})`;
  const currencyTag = params.billingCurrency?.trim() ? params.billingCurrency.trim().slice(0, 8) : 'PKR';
  const bankTag = params.settlementBank?.trim() ? params.settlementBank.trim().slice(0, 80) : 'Card Checkout';
  const swiftTag = params.settlementSwift?.trim() ? params.settlementSwift.trim().slice(0, 24) : 'CARD';
  const canonical = `${String(params.prizeId)}|card|${authorizationId}|${maskedCardSummary}|${numericAmount}|${currencyTag}|${bankTag}|${swiftTag}|${params.ticketNumbers.join(',')}|${verifiedAt}`;
  const receiptHash = await computeReceiptDigestClient(canonical);

  return {
    receiptHash: receiptHash.slice(0, 128),
    normalizedTransactionId: authorizationId.slice(0, 80),
    maskedCardSummary: maskedCardSummary.slice(0, 80),
    billingCountry: country.slice(0, 80),
  };
}

async function verifyReceiptPaymentDescriptor(params: {
  method: string;
  transactionId: string;
  senderAccount: string;
  amountPkr: number;
  prizeId: string;
  ticketNumbers: string[];
}): Promise<{ receiptHash: string; normalizedTransactionId: string }> {
  const serverRes = await fetchPaymentVerifyEndpoint<{
    valid?: boolean;
    error?: string;
    receiptHash?: string;
    normalizedTransactionId?: string;
  }>('/api/payments/verify-receipt', params, 'Server payment verification failed.');

  if (serverRes?.receiptHash && serverRes?.normalizedTransactionId) {
    return {
      receiptHash: String(serverRes.receiptHash).slice(0, 128),
      normalizedTransactionId: String(serverRes.normalizedTransactionId).slice(0, 80),
    };
  }

  if (!['card', 'easypaisa', 'jazzcash', 'bank_transfer', 'raast'].includes(params.method)) {
    throw new Error('Unsupported payment method selected.');
  }
  const cleanTxId = String(params.transactionId || '').trim();
  if (cleanTxId.length < 6 || cleanTxId.length > 80 || !/^[A-Za-z0-9\-_]+$/.test(cleanTxId)) {
    throw new Error('Transaction ID must be 6–80 alphanumeric characters.');
  }
  const cleanSender = String(params.senderAccount || '').trim();
  if (cleanSender.length < 4 || cleanSender.length > 80) {
    throw new Error('Sender mobile number or IBAN is required.');
  }
  const numericAmount = Number(params.amountPkr);
  const isWalletTopup = String(params.prizeId || '').trim() === 'wallet_topup';
  if (
    !Number.isFinite(numericAmount) ||
    (isWalletTopup
      ? numericAmount < 100 || numericAmount > 10000000
      : numericAmount < 10 || numericAmount > 100000000)
  ) {
    throw new Error(
      isWalletTopup
        ? 'Wallet recharge amount must be between PKR 100 and PKR 10,000,000.'
        : 'Invalid PKR payment amount.'
    );
  }
  if (!Array.isArray(params.ticketNumbers) || params.ticketNumbers.length === 0) {
    throw new Error('At least one ticket number is required.');
  }

  const verifiedAt = new Date().toISOString();
  const canonical = `${String(params.prizeId)}|${params.method}|${cleanTxId}|${cleanSender}|${numericAmount}|${params.ticketNumbers.join(',')}|${verifiedAt}`;
  const receiptHash = await computeReceiptDigestClient(canonical);
  return {
    receiptHash: receiptHash.slice(0, 128),
    normalizedTransactionId: cleanTxId.toUpperCase().slice(0, 80),
  };
}

async function commitBatchedWrites(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((fn) => fn(batch));
    await batch.commit();
  }
}

export const DEFAULT_PAYMENT_SETTINGS: Omit<PaymentSettings, 'updatedAt'> = {
  id: 'paymentConfig',
  bankName: 'Habib Bank Limited (HBL)',
  bankAccountTitle: 'QismatDraw Pakistan (Pvt) Ltd',
  bankAccountNumber: '00427991845203',
  bankIban: 'PK36HABB0000427991845203',
  easypaisaTitle: 'QismatDraw Escrow Merchant',
  easypaisaNumber: '0345-8901234',
  jazzcashTitle: 'QismatDraw Escrow Merchant',
  jazzcashNumber: '0300-8901234',
  raastId: 'PK36HABB0000427991845203',
  raastTitle: 'QismatDraw Pakistan (Pvt) Ltd',
  showCard: true,
  showGooglePay: true,
  showEasypaisa: true,
  showJazzcash: true,
  showBankTransfer: true,
  showRaast: true,
  showWallet: true,
  showSafepay: true,
  showCashmaal: false,
  showVolzix: false,
  cardSettlementBank: '',
  cardSettlementHolder: '',
  cardSettlementIban: '',
  cardSettlementAccountNo: '',
  cardSettlementSwift: '',
  prizeCurrencyEnabled: false,
  prizeCurrencyCode: 'PKR',
  prizeCurrencyCustomRate: 0,
  showAllCountryCurrencies: true,
  publicShareOrigin: '',
  androidLatestVersion: '',
  androidUpdateUrl: '',
  androidUpdateNotes: '',
  forceAndroidUpdate: false,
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
  themeRevision: 0,
};

export const DEFAULT_MAINTENANCE_SETTINGS: Omit<MaintenanceSettings, 'updatedAt'> = {
  id: 'maintenance',
  enabled: false,
  title: 'Scheduled Maintenance',
  message:
    'Qismat Draw is currently paused for scheduled maintenance and system upgrades. All your purchased tickets, draw entries, and wallet balances remain completely safe. Please check back shortly.',
  estimatedReturn: '',
  updatedByUid: 'system',
};

export const DEFAULT_TESTING_MODE_SETTINGS: Omit<TestingModeSettings, 'updatedAt'> = {
  id: 'testingConfig',
  enabled: false,
  nextTestSequence: 1,
  activeTestRunId: '',
  updatedByUid: 'system',
  updatedByEmail: 'system@qismatdraw.local',
};

export const TESTING_TICKETS_COLLECTION = 'testingTickets';

export const SHARED_TESTING_CLEANUP_COLLECTIONS = [
  'tickets',
  'ticketLocks',
  'payments',
  'draws',
  'winnerMedia',
  'notifications',
  'emailOutbox',
  'walletTransactions',
  'auditLogs',
] as const;

export type SharedTestingCleanupCollection = (typeof SHARED_TESTING_CLEANUP_COLLECTIONS)[number];

export interface ActiveTestingRunMeta {
  isTesting: true;
  environment: 'testing';
  testRunId: string;
}

export function extractTestingMetaFromDoc(
  data?: { isTesting?: boolean; testRunId?: string } | null
): ActiveTestingRunMeta | null {
  if (!data || data.isTesting !== true) {
    return null;
  }
  const rawRunId = String(data.testRunId || '').trim();
  const safeRunId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawRunId) ? rawRunId : 'trun_legacy';
  return {
    isTesting: true,
    environment: 'testing',
    testRunId: safeRunId,
  };
}

function buildTestingMetadataFields(
  meta: ActiveTestingRunMeta | null
): { isTesting: true; environment: 'testing'; testRunId: string } | Record<string, never> {
  if (!meta) return {};
  return {
    isTesting: true,
    environment: 'testing',
    testRunId: meta.testRunId,
  };
}

export function isVerifiedCurrentBootstrappedAdmin(
  user?: Pick<UserProfile, 'uid' | 'email'> | null
): boolean {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.emailVerified !== true) return false;
  if (!isBootstrappedAdminEmail(currentUser.email)) return false;
  if (user?.email && !isBootstrappedAdminEmail(user.email)) return false;
  if (user?.uid && currentUser.uid !== user.uid) return false;
  return true;
}

/**
 * Resolves the active Testing Mode metadata ONLY for the signed-in, verified Admin account.
 * Regular customers ALWAYS receive null immediately with zero extra Firestore reads.
 */
export async function resolveActiveAdminTestingRun(
  user?: Pick<UserProfile, 'uid' | 'email'> | null
): Promise<ActiveTestingRunMeta | null> {
  if (!isVerifiedCurrentBootstrappedAdmin(user)) {
    return null;
  }
  try {
    const cfgSnap = await getDoc(doc(db, 'settings', 'testingConfig'));
    if (!cfgSnap.exists()) return null;
    const data = cfgSnap.data() as Partial<TestingModeSettings>;
    if (data.enabled !== true) return null;
    const rawRunId = String(data.activeTestRunId || '').trim();
    const safeRunId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawRunId) ? rawRunId : 'trun_active';
    return {
      isTesting: true,
      environment: 'testing',
      testRunId: safeRunId,
    };
  } catch {
    return null;
  }
}

export function formatTestingTicketNumber(prizeCode: string, sequence: number): string {
  const cleanCode = (prizeCode || 'TEST')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12) || 'TEST';
  const padded = String(Math.max(1, Math.floor(sequence))).padStart(4, '0');
  return `TEST-${cleanCode}-${padded}`;
}

export function formatTicketCleanupCountdown(
  ticketCleanupAtIso?: string,
  nowMs: number = Date.now()
): string {
  if (!ticketCleanupAtIso) return 'Pending schedule';
  const targetMs = Date.parse(ticketCleanupAtIso);
  if (!Number.isFinite(targetMs)) return 'Pending schedule';
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) return 'Due now';
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  photoURL: string,
  phone: string = ''
): Promise<UserProfile> {
  const existingInFlight = inFlightProfileEnsures.get(uid);
  if (existingInFlight) {
    return existingInFlight;
  }

  const cleanPhone = phone.trim().slice(0, 24);
  const task = (async (): Promise<UserProfile> => {
    const userRef = doc(db, 'users', uid);
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const existingProfile = snap.data() as UserProfile;
          const profileUpdates: Record<string, unknown> = {};
          if (cleanPhone && !existingProfile.phone) {
            profileUpdates.phone = cleanPhone;
          }
          const trimmedInputName = (displayName || '').trim().slice(0, 100);
          if (
            trimmedInputName.length >= 2 &&
            trimmedInputName !== 'Participant' &&
            (!existingProfile.displayName || existingProfile.displayName === 'Participant')
          ) {
            profileUpdates.displayName = trimmedInputName;
          }
          if (Object.keys(profileUpdates).length > 0) {
            profileUpdates.updatedAt = serverTimestamp();
            await updateDoc(userRef, profileUpdates);
          }
          const latest = await getDoc(userRef);
          return (latest.data() || existingProfile) as UserProfile;
        }

        const rawEmail = email.trim().slice(0, 160);
        const safeEmail =
          rawEmail.length >= 3
            ? rawEmail
            : cleanPhone
              ? phoneToAuthEmail(cleanPhone).slice(0, 160)
              : `user.${uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'acct'}@phone.qismatdraw.app`;
        const cleanName = (displayName || safeEmail.split('@')[0] || 'Participant')
          .trim()
          .slice(0, 100);
        const safeDisplayName = cleanName.length >= 2 ? cleanName : 'Participant';
        const payload = {
          uid,
          displayName: safeDisplayName,
          email: safeEmail,
          phone: cleanPhone,
          city: '',
          address: '',
          photoURL: (photoURL || '').slice(0, 500),
          role: 'user' as const,
          walletBalancePkr: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, payload);

        const fresh = await getDoc(userRef);
        return fresh.data() as UserProfile;
      } catch (err) {
        if (isFirestoreOfflineError(err)) {
          if (attempt < maxAttempts) {
            try {
              await enableNetwork(db);
            } catch {
              // Ignore network enable errors during offline retry
            }
            await new Promise((resolve) =>
              window.setTimeout(resolve, attempt === 1 ? 600 : 1400)
            );
            continue;
          }
          throw err;
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      }
    }
    throw new Error('Unable to initialize user profile.');
  })();

  inFlightProfileEnsures.set(uid, task);
  try {
    return await task;
  } finally {
    inFlightProfileEnsures.delete(uid);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName: string; phone: string; city: string; address: string }
): Promise<void> {
  const cleanName = updates.displayName.trim().slice(0, 100);
  if (cleanName.length < 2) {
    throw new Error('Full name must be at least 2 characters.');
  }
  const userRef = doc(db, 'users', uid);
  try {
    await updateDoc(userRef, {
      displayName: cleanName,
      phone: updates.phone.trim().slice(0, 24),
      city: updates.city.trim().slice(0, 60),
      address: updates.address.trim().slice(0, 250),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export interface CardPaymentInput {
  cardNumber: string;
  cardholderName: string;
  expiryMonth: string;
  expiryYear: string;
  cvc: string;
  billingCountry: string;
  billingCurrency?: string;
  settlementBank?: string;
  settlementSwift?: string;
}

export interface SafepaySessionInput {
  orderId: string;
  tracker: string;
  checkoutUrl: string;
  receiptHash: string;
}

export async function purchaseTicketsTransaction(params: {
  prize: Prize;
  quantity: number;
  user: UserProfile;
  method: PaymentMethod;
  transactionId: string;
  senderAccount: string;
  receiptNote: string;
  cardDetails?: CardPaymentInput;
  safepaySession?: SafepaySessionInput;
}): Promise<{
  paymentId: string;
  ticketNumbers: string[];
  receiptHash: string;
  normalizedTransactionId: string;
}> {
  const { prize, quantity, user, method, transactionId, senderAccount, receiptNote, cardDetails, safepaySession } = params;
  const qty = Math.floor(Number(quantity));
  if (qty < 1 || qty > 50) {
    throw new Error('Ticket quantity must be between 1 and 50.');
  }

  // Pre-calculate candidate numbers using current sequence for server receipt signature
  const candidateNumbers = Array.from({ length: qty }, (_, idx) =>
    formatTicketNumber(prize.code, prize.nextSequenceNumber + idx)
  );

  let receiptHash = '';
  let normalizedTxId = '';
  let resolvedSenderAccount = senderAccount.trim().slice(0, 80);
  let resolvedCountry = 'Pakistan';

  if (method === 'wallet') {
    const totalOrderPkr = qty * prize.ticketPricePkr;
    if (Number(user.walletBalancePkr ?? 0) < totalOrderPkr) {
      throw new Error(
        `Insufficient wallet balance. Available: PKR ${Number(user.walletBalancePkr ?? 0).toLocaleString('en-PK')}, Required: PKR ${totalOrderPkr.toLocaleString('en-PK')}.`
      );
    }
    const walletData = await verifyWalletPaymentDescriptor({
      userId: user.uid,
      amountPkr: totalOrderPkr,
      prizeId: prize.id,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = walletData.receiptHash;
    normalizedTxId = walletData.normalizedTransactionId;
    resolvedSenderAccount = 'QismatDraw Wallet';
    resolvedCountry = 'Pakistan';
  } else if (method === 'card') {
    if (!cardDetails) {
      throw new Error('Please enter your card details.');
    }
    const cardData = await verifyCardPaymentDescriptor({
      ...cardDetails,
      amountPkr: qty * prize.ticketPricePkr,
      prizeId: prize.id,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = cardData.receiptHash;
    normalizedTxId = cardData.normalizedTransactionId;
    resolvedSenderAccount = cardData.maskedCardSummary;
    resolvedCountry = cardData.billingCountry;
  } else if (method === 'safepay') {
    if (!safepaySession?.tracker || !safepaySession?.orderId || !safepaySession?.checkoutUrl) {
      throw new Error('Online checkout session is required.');
    }
    receiptHash = String(safepaySession.receiptHash || safepaySession.tracker).slice(0, 128);
    normalizedTxId = String(safepaySession.tracker).slice(0, 80);
    resolvedSenderAccount = 'Online Payment (PKR)';
    resolvedCountry = 'Pakistan';
  } else {
    const verifyData = await verifyReceiptPaymentDescriptor({
      method,
      transactionId,
      senderAccount,
      amountPkr: qty * prize.ticketPricePkr,
      prizeId: prize.id,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = verifyData.receiptHash;
    normalizedTxId = verifyData.normalizedTransactionId;
  }

  const paymentId = generateId('pay');
  const testingMeta = await resolveActiveAdminTestingRun(user);
  const testingFields = buildTestingMetadataFields(testingMeta);

  try {
    const allocatedNumbers: string[] = [];

    await runTransaction(db, async (tx) => {
      const prizeRef = doc(db, 'prizes', prize.id);
      const limitId = `${user.uid}_${prize.id}`;
      const limitRef = doc(db, 'userPrizeLimits', limitId);

      const prizeSnap = await tx.get(prizeRef);
      if (!prizeSnap.exists()) {
        throw new Error('Selected prize no longer exists.');
      }
      const livePrize = prizeSnap.data() as Prize;

      if (livePrize.status !== 'active' || livePrize.isDisabled) {
        throw new Error(
          livePrize.isDisabled
            ? 'This prize campaign is currently disabled.'
            : 'Ticket sales for this prize are currently closed.'
        );
      }

      const available = livePrize.totalTickets - livePrize.soldTickets;
      if (qty > available) {
        throw new Error(`Only ${available} tickets remain available for this prize.`);
      }

      const limitSnap = await tx.get(limitRef);
      const currentUserCount = limitSnap.exists() ? Number(limitSnap.data().ticketCount || 0) : 0;
      if (currentUserCount + qty > livePrize.maxTicketsPerUser) {
        const remainingQuota = Math.max(0, livePrize.maxTicketsPerUser - currentUserCount);
        throw new Error(
          `Customer purchase limit reached. You can buy at most ${remainingQuota} more ticket(s) for this prize.`
        );
      }

      const startSeq = livePrize.nextSequenceNumber;
      const ticketIds: string[] = [];
      const ticketNumbers: string[] = [];
      const lockReads = [];

      for (let i = 0; i < qty; i++) {
        const seq = startSeq + i;
        const lockId = `${livePrize.id}_${seq}`;
        lockReads.push({ seq, lockId, ref: doc(db, 'ticketLocks', lockId) });
      }

      for (const lockItem of lockReads) {
        const lockSnap = await tx.get(lockItem.ref);
        if (lockSnap.exists()) {
          throw new Error('Ticket sequence conflict detected. Please retry your purchase.');
        }
      }

      const userRef = doc(db, 'users', user.uid);
      let currentWalletBalance = 0;
      if (method === 'wallet') {
        const userSnap = await tx.get(userRef);
        if (!userSnap.exists()) {
          throw new Error('User profile not found for wallet payment.');
        }
        currentWalletBalance = Number((userSnap.data() as UserProfile).walletBalancePkr || 0);
        const requiredPkr = qty * livePrize.ticketPricePkr;
        if (currentWalletBalance < requiredPkr) {
          throw new Error(
            `Insufficient wallet balance. Available: PKR ${currentWalletBalance.toLocaleString('en-PK')}, Required: PKR ${requiredPkr.toLocaleString('en-PK')}.`
          );
        }
      }

      // Perform all writes atomically
      const isInstantWallet = method === 'wallet';
      const orderPkr = qty * livePrize.ticketPricePkr;
      const nextSoldTickets = livePrize.soldTickets + qty;
      const triggersSellout = isInstantWallet && nextSoldTickets >= livePrize.totalTickets;
      const scheduledDrawIso = triggersSellout ? computeNextCalendarDayDrawIso() : livePrize.drawScheduledAt;

      if (isInstantWallet) {
        const nextWalletBalance = currentWalletBalance - orderPkr;
        tx.update(userRef, {
          walletBalancePkr: nextWalletBalance,
          lastWalletPaymentId: paymentId,
          updatedAt: serverTimestamp(),
        });
        const wtxId = generateId('wtx');
        tx.set(doc(db, 'walletTransactions', wtxId), {
          id: wtxId,
          userId: user.uid,
          type: 'ticket_debit',
          amountPkr: orderPkr,
          balanceBeforePkr: currentWalletBalance,
          balanceAfterPkr: nextWalletBalance,
          referenceId: normalizedTxId,
          description: `Purchased ${qty} ticket(s) for ${livePrize.title}`.slice(0, 300),
          actorId: user.uid,
          ...testingFields,
          createdAt: serverTimestamp(),
        });

        if (triggersSellout) {
          tx.update(prizeRef, {
            soldTickets: nextSoldTickets,
            pendingTickets: 0,
            collectedAmountPkr: livePrize.collectedAmountPkr + orderPkr,
            nextSequenceNumber: startSeq + qty,
            status: 'sold_out',
            drawStatus: 'scheduled',
            drawScheduledAt: scheduledDrawIso,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(prizeRef, {
            soldTickets: nextSoldTickets,
            pendingTickets: 0,
            collectedAmountPkr: livePrize.collectedAmountPkr + orderPkr,
            nextSequenceNumber: startSeq + qty,
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        tx.update(prizeRef, {
          pendingTickets: 0,
          nextSequenceNumber: startSeq + qty,
          updatedAt: serverTimestamp(),
        });
      }

      if (limitSnap.exists()) {
        tx.update(limitRef, {
          ticketCount: currentUserCount + qty,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(limitRef, {
          id: limitId,
          userId: user.uid,
          prizeId: livePrize.id,
          ticketCount: qty,
          updatedAt: serverTimestamp(),
        });
      }

      const buyerSafeName = resolveFullBuyerDisplayName(user.displayName);

      for (const lockItem of lockReads) {
        const ticketId = generateId('tkt');
        const ticketNumber = formatTicketNumber(livePrize.code, lockItem.seq);
        ticketIds.push(ticketId);
        ticketNumbers.push(ticketNumber);
        allocatedNumbers.push(ticketNumber);

        tx.set(lockItem.ref, {
          id: lockItem.lockId,
          prizeId: livePrize.id,
          ticketNumber,
          ticketId,
          userId: user.uid,
          ...testingFields,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'tickets', ticketId), {
          id: ticketId,
          ticketNumber,
          sequenceNumber: lockItem.seq,
          prizeId: livePrize.id,
          prizeTitle: livePrize.title.slice(0, 140),
          userId: user.uid,
          buyerDisplayName: buyerSafeName.slice(0, 100),
          paymentId,
          pricePkr: livePrize.ticketPricePkr,
          status: isInstantWallet ? 'confirmed' : 'pending',
          ...testingFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const combinedNote = receiptNote.trim().slice(0, 300);

      const safePaymentUserName = (user.displayName || '').trim().slice(0, 100);
      tx.set(doc(db, 'payments', paymentId), {
        id: paymentId,
        userId: user.uid,
        userName: safePaymentUserName.length >= 2 ? safePaymentUserName : 'Participant',
        userPhone: (user.phone || resolvedSenderAccount).slice(0, 24),
        prizeId: livePrize.id,
        prizeTitle: livePrize.title.slice(0, 140),
        ticketIds,
        ticketNumbers,
        ticketCount: qty,
        amountPkr: orderPkr,
        method,
        billingCountry: resolvedCountry,
        transactionId: normalizedTxId,
        senderAccount: resolvedSenderAccount,
        receiptNote: combinedNote,
        receiptHash,
        ...(method === 'safepay' && safepaySession
          ? {
              safepayOrderId: safepaySession.orderId.slice(0, 128),
              safepayCheckoutUrl: safepaySession.checkoutUrl.slice(0, 1200),
            }
          : {}),
        status: isInstantWallet ? 'verified' : 'pending',
        verifiedBy: isInstantWallet ? 'wallet_auto' : '',
        rejectionReason: '',
        ...testingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: user.uid,
        title: isInstantWallet
          ? 'Wallet Ticket Purchase Confirmed!'
          : method === 'safepay'
            ? 'Online Checkout Created — Awaiting Payment Verification'
            : method === 'card'
              ? 'Card Order Authorized — Awaiting Confirmation'
              : 'Ticket Order Pending Verification',
        message: isInstantWallet
          ? `${qty} ticket(s) (${ticketNumbers.join(', ')}) confirmed instantly in the draw for ${livePrize.title}. Paid PKR ${orderPkr.toLocaleString('en-PK')} from Wallet (Ref ${normalizedTxId}).`.slice(0, 500)
          : `${qty} ticket(s) (${ticketNumbers.join(', ')}) reserved for ${livePrize.title}. Reference ${normalizedTxId} (${resolvedCountry}) is queued for confirmation.`.slice(0, 500),
        type: (isInstantWallet ? 'ticket_confirmed' : 'ticket_pending') as NotificationType,
        prizeId: livePrize.id,
        read: false,
        ...testingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (method === 'wallet') {
      void notifyGharKaDastarkhwanPaymentConfirmed(paymentId);
    }

    return {
      paymentId,
      ticketNumbers: allocatedNumbers,
      receiptHash,
      normalizedTransactionId: normalizedTxId,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'payments');
  }
}

export interface CartCheckoutLineInput {
  prize: Prize;
  quantity: number;
}

export interface CartBundleCheckoutResult {
  paymentIds: string[];
  createdPayments: Payment[];
  ticketNumbersByPrize: Array<{
    prizeId: string;
    prizeTitle: string;
    ticketNumbers: string[];
    amountPkr: number;
  }>;
  allTicketNumbers: string[];
  receiptHash: string;
  normalizedTransactionId: string;
  totalAmountPkr: number;
  confirmedImmediately: boolean;
  soldOutTriggered: boolean;
  drawScheduledAt: string;
}

export async function purchaseCartBundleTransaction(params: {
  items: CartCheckoutLineInput[];
  user: UserProfile;
  method: PaymentMethod;
  transactionId: string;
  senderAccount: string;
  receiptNote: string;
  cardDetails?: CardPaymentInput;
  safepaySession?: SafepaySessionInput;
}): Promise<CartBundleCheckoutResult> {
  const { items, user, method, transactionId, senderAccount, receiptNote, cardDetails, safepaySession } = params;

  // Deduplicate by prizeId in case of repeated entries
  const mergedMap = new Map<string, CartCheckoutLineInput>();
  for (const rawItem of items) {
    const qty = Math.floor(Number(rawItem.quantity));
    if (qty < 1) continue;
    const existing = mergedMap.get(rawItem.prize.id);
    if (existing) {
      mergedMap.set(rawItem.prize.id, {
        prize: rawItem.prize,
        quantity: existing.quantity + qty,
      });
    } else {
      mergedMap.set(rawItem.prize.id, { prize: rawItem.prize, quantity: qty });
    }
  }

  const cleanItems = Array.from(mergedMap.values());
  if (cleanItems.length === 0) {
    throw new Error('Your cart has no tickets selected for checkout.');
  }

  let totalTicketCount = 0;
  let totalAmountPkr = 0;
  const candidateNumbers: string[] = [];

  for (const item of cleanItems) {
    if (item.quantity < 1 || item.quantity > 50) {
      throw new Error(`Quantity for ${item.prize.title} must be between 1 and 50 tickets.`);
    }
    totalTicketCount += item.quantity;
    totalAmountPkr += item.quantity * item.prize.ticketPricePkr;
    for (let idx = 0; idx < item.quantity; idx++) {
      candidateNumbers.push(formatTicketNumber(item.prize.code, item.prize.nextSequenceNumber + idx));
    }
  }

  if (totalTicketCount > 100) {
    throw new Error('Single cart checkout supports up to 100 tickets per order.');
  }

  let receiptHash = '';
  let normalizedTxId = '';
  let resolvedSenderAccount = senderAccount.trim().slice(0, 80);
  let resolvedCountry = 'Pakistan';
  const prizeIdSummary = cleanItems.map((i) => i.prize.id).join(',').slice(0, 120);

  if (method === 'wallet') {
    if (Number(user.walletBalancePkr ?? 0) < totalAmountPkr) {
      throw new Error(
        `Insufficient wallet balance. Available: PKR ${Number(user.walletBalancePkr ?? 0).toLocaleString('en-PK')}, Required: PKR ${totalAmountPkr.toLocaleString('en-PK')}.`
      );
    }
    const walletData = await verifyWalletPaymentDescriptor({
      userId: user.uid,
      amountPkr: totalAmountPkr,
      prizeId: prizeIdSummary,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = walletData.receiptHash;
    normalizedTxId = walletData.normalizedTransactionId;
    resolvedSenderAccount = 'QismatDraw Wallet';
    resolvedCountry = 'Pakistan';
  } else if (safepaySession) {
    if (!safepaySession.tracker || !safepaySession.orderId || !safepaySession.checkoutUrl) {
      throw new Error('Online checkout session is required.');
    }
    receiptHash = String(safepaySession.receiptHash || safepaySession.tracker).slice(0, 128);
    normalizedTxId = String(safepaySession.tracker).slice(0, 80);
    const methodSenderLabel: Record<string, string> = {
      card: 'Card Checkout (PKR)',
      easypaisa: 'Easypaisa Checkout (PKR)',
      jazzcash: 'JazzCash Checkout (PKR)',
      bank_transfer: 'Bank IBFT Checkout (PKR)',
      raast: 'Raast Checkout (PKR)',
      safepay: 'Online Payment (PKR)',
    };
    resolvedSenderAccount = (methodSenderLabel[method] || 'Online Payment (PKR)').slice(0, 80);
    resolvedCountry = 'Pakistan';
  } else if (method === 'card') {
    if (!cardDetails) {
      throw new Error('Please enter your card details.');
    }
    const cardData = await verifyCardPaymentDescriptor({
      ...cardDetails,
      amountPkr: totalAmountPkr,
      prizeId: prizeIdSummary,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = cardData.receiptHash;
    normalizedTxId = cardData.normalizedTransactionId;
    resolvedSenderAccount = cardData.maskedCardSummary;
    resolvedCountry = cardData.billingCountry;
  } else {
    const verifyData = await verifyReceiptPaymentDescriptor({
      method,
      transactionId,
      senderAccount,
      amountPkr: totalAmountPkr,
      prizeId: prizeIdSummary,
      ticketNumbers: candidateNumbers,
    });
    receiptHash = verifyData.receiptHash;
    normalizedTxId = verifyData.normalizedTransactionId;
  }

  const testingMeta = await resolveActiveAdminTestingRun(user);
  const testingFields = buildTestingMetadataFields(testingMeta);

  try {
    const paymentIds: string[] = [];
    const createdPayments: Payment[] = [];
    const ticketNumbersByPrize: CartBundleCheckoutResult['ticketNumbersByPrize'] = [];
    const allTicketNumbers: string[] = [];
    let soldOutTriggered = false;
    let drawScheduledAt = '';

    // Instant, 1:1 atomic Wallet Checkout — confirms tickets immediately without pending wait
    if (method === 'wallet') {
      const preUserSnap = await getDoc(doc(db, 'users', user.uid));
      if (!preUserSnap.exists()) {
        await ensureUserProfile(
          user.uid,
          user.email || '',
          user.displayName || 'Participant',
          user.photoURL || '',
          user.phone || ''
        );
      }
      const buyerSafeName = resolveFullBuyerDisplayName(user.displayName);
      const safeBundleUserName = (user.displayName || '').trim().slice(0, 100);
      let actualTotalPaidPkr = 0;

      for (let entryIdx = 0; entryIdx < cleanItems.length; entryIdx++) {
        const item = cleanItems[entryIdx];
        const paymentId = generateId('pay');
        const subTxId =
          cleanItems.length === 1
            ? normalizedTxId
            : `${normalizedTxId}-${entryIdx + 1}`.slice(0, 80);

        const itemOut = await runTransaction(db, async (tx) => {
          const prizeRef = doc(db, 'prizes', item.prize.id);
          const limitId = `${user.uid}_${item.prize.id}`;
          const limitRef = doc(db, 'userPrizeLimits', limitId);
          const userRef = doc(db, 'users', user.uid);

          const [prizeSnap, limitSnap, userSnap] = await Promise.all([
            tx.get(prizeRef),
            tx.get(limitRef),
            tx.get(userRef),
          ]);
          if (!prizeSnap.exists()) {
            throw new Error(`Prize "${item.prize.title}" no longer exists.`);
          }
          const livePrize = prizeSnap.data() as Prize;

          if (livePrize.status !== 'active' || livePrize.isDisabled) {
            throw new Error(
              livePrize.isDisabled
                ? `"${livePrize.title}" is currently disabled.`
                : `Ticket sales for "${livePrize.title}" are currently closed.`
            );
          }

          const available = livePrize.totalTickets - livePrize.soldTickets;
          if (item.quantity > available) {
            throw new Error(
              `Only ${available} ticket(s) remain available for "${livePrize.title}".`
            );
          }

          const currentUserCount = limitSnap.exists() ? Number(limitSnap.data().ticketCount || 0) : 0;
          if (currentUserCount + item.quantity > livePrize.maxTicketsPerUser) {
            const remainingQuota = Math.max(0, livePrize.maxTicketsPerUser - currentUserCount);
            throw new Error(
              `Customer purchase limit reached for "${livePrize.title}". You can buy at most ${remainingQuota} more ticket(s).`
            );
          }

          const startSeq = livePrize.nextSequenceNumber;
          const lockReads: Array<{ seq: number; lockId: string; ref: ReturnType<typeof doc> }> = [];
          for (let i = 0; i < item.quantity; i++) {
            const seq = startSeq + i;
            const lockId = `${livePrize.id}_${seq}`;
            lockReads.push({ seq, lockId, ref: doc(db, 'ticketLocks', lockId) });
          }

          const lockSnaps = await Promise.all(lockReads.map((lockItem) => tx.get(lockItem.ref)));
          if (lockSnaps.some((lockSnap) => lockSnap.exists())) {
            throw new Error(
              `Ticket sequence conflict detected on "${livePrize.title}". Please retry checkout.`
            );
          }

          if (!userSnap.exists()) {
            throw new Error('User profile not found for wallet checkout.');
          }
          const currentWalletBalance = Number((userSnap.data() as UserProfile).walletBalancePkr || 0);
          const lineAmountPkr = item.quantity * livePrize.ticketPricePkr;
          if (currentWalletBalance < lineAmountPkr) {
            throw new Error(
              `Insufficient wallet balance. Available: PKR ${currentWalletBalance.toLocaleString('en-PK')}, Required: PKR ${lineAmountPkr.toLocaleString('en-PK')}.`
            );
          }

          const nextWalletBalance = currentWalletBalance - lineAmountPkr;
          const nextSoldTickets = livePrize.soldTickets + item.quantity;
          const itemSoldOut = nextSoldTickets >= livePrize.totalTickets;
          const itemScheduledIso = itemSoldOut
            ? computeNextCalendarDayDrawIso()
            : livePrize.drawScheduledAt;

          // Atomic writes
          tx.update(userRef, {
            walletBalancePkr: nextWalletBalance,
            lastWalletPaymentId: paymentId,
            updatedAt: serverTimestamp(),
          });

          const wtxId = generateId('wtx');
          tx.set(doc(db, 'walletTransactions', wtxId), {
            id: wtxId,
            userId: user.uid,
            type: 'ticket_debit',
            amountPkr: lineAmountPkr,
            balanceBeforePkr: currentWalletBalance,
            balanceAfterPkr: nextWalletBalance,
            referenceId: subTxId,
            description: `Bought ${item.quantity} ticket${item.quantity === 1 ? '' : 's'} for ${livePrize.title}`.slice(
              0,
              300
            ),
            actorId: user.uid,
            ...testingFields,
            createdAt: serverTimestamp(),
          });

          if (itemSoldOut) {
            tx.update(prizeRef, {
              soldTickets: nextSoldTickets,
              pendingTickets: 0,
              collectedAmountPkr: livePrize.collectedAmountPkr + lineAmountPkr,
              nextSequenceNumber: startSeq + item.quantity,
              status: 'sold_out',
              drawStatus: 'scheduled',
              drawScheduledAt: itemScheduledIso,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.update(prizeRef, {
              soldTickets: nextSoldTickets,
              pendingTickets: 0,
              collectedAmountPkr: livePrize.collectedAmountPkr + lineAmountPkr,
              nextSequenceNumber: startSeq + item.quantity,
              updatedAt: serverTimestamp(),
            });
          }

          if (limitSnap.exists()) {
            tx.update(limitRef, {
              ticketCount: currentUserCount + item.quantity,
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.set(limitRef, {
              id: limitId,
              userId: user.uid,
              prizeId: livePrize.id,
              ticketCount: item.quantity,
              updatedAt: serverTimestamp(),
            });
          }

          const ticketIds: string[] = [];
          const ticketNumbers: string[] = [];

          for (const lockItem of lockReads) {
            const ticketId = generateId('tkt');
            const ticketNumber = formatTicketNumber(livePrize.code, lockItem.seq);
            ticketIds.push(ticketId);
            ticketNumbers.push(ticketNumber);

            tx.set(lockItem.ref, {
              id: lockItem.lockId,
              prizeId: livePrize.id,
              ticketNumber,
              ticketId,
              userId: user.uid,
              ...testingFields,
              createdAt: serverTimestamp(),
            });

            tx.set(doc(db, 'tickets', ticketId), {
              id: ticketId,
              ticketNumber,
              sequenceNumber: lockItem.seq,
              prizeId: livePrize.id,
              prizeTitle: livePrize.title.slice(0, 140),
              userId: user.uid,
              buyerDisplayName: buyerSafeName.slice(0, 100),
              paymentId,
              pricePkr: livePrize.ticketPricePkr,
              status: 'confirmed',
              ...testingFields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          const combinedWalletNote = [receiptNote.trim(), 'Instant Wallet Checkout']
            .filter(Boolean)
            .join(' · ')
            .slice(0, 300);

          const paymentPayload: Payment = {
            id: paymentId,
            userId: user.uid,
            userName: safeBundleUserName.length >= 2 ? safeBundleUserName : 'Participant',
            userPhone: (user.phone || resolvedSenderAccount).slice(0, 24),
            prizeId: livePrize.id,
            prizeTitle: livePrize.title.slice(0, 140),
            ticketIds,
            ticketNumbers,
            ticketCount: item.quantity,
            amountPkr: lineAmountPkr,
            method: 'wallet',
            billingCountry: resolvedCountry,
            transactionId: subTxId,
            senderAccount: resolvedSenderAccount,
            receiptNote: combinedWalletNote,
            receiptHash,
            status: 'verified',
            verifiedBy: 'wallet_auto',
            rejectionReason: '',
            ...testingFields,
          };

          tx.set(doc(db, 'payments', paymentId), {
            ...paymentPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const notifId = generateId('ntf');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: user.uid,
            title: itemSoldOut
              ? `Final Tickets Confirmed — Draw Scheduled!`
              : `Wallet Purchase Confirmed (${item.quantity} Ticket${item.quantity === 1 ? '' : 's'})`,
            message: `${item.quantity} ticket(s) (${ticketNumbers.join(', ')}) confirmed instantly for ${livePrize.title}. Paid PKR ${lineAmountPkr.toLocaleString('en-PK')} from Wallet (Ref ${subTxId}).`.slice(
              0,
              500
            ),
            type: 'ticket_confirmed' as NotificationType,
            prizeId: livePrize.id,
            read: false,
            ...testingFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          return {
            paymentId,
            paymentPayload,
            prizeId: livePrize.id,
            prizeTitle: livePrize.title,
            ticketNumbers,
            lineAmountPkr,
            itemSoldOut,
            itemScheduledIso,
          };
        });

        paymentIds.push(itemOut.paymentId);
        createdPayments.push(itemOut.paymentPayload);
        ticketNumbersByPrize.push({
          prizeId: itemOut.prizeId,
          prizeTitle: itemOut.prizeTitle,
          ticketNumbers: itemOut.ticketNumbers,
          amountPkr: itemOut.lineAmountPkr,
        });
        allTicketNumbers.push(...itemOut.ticketNumbers);
        actualTotalPaidPkr += itemOut.lineAmountPkr;
        if (itemOut.itemSoldOut) {
          soldOutTriggered = true;
          drawScheduledAt = itemOut.itemScheduledIso;
        }
      }

      if (paymentIds.length > 0) {
        void notifyGharKaDastarkhwanPaymentConfirmed(paymentIds);
      }

      return {
        paymentIds,
        createdPayments,
        ticketNumbersByPrize,
        allTicketNumbers,
        receiptHash,
        normalizedTransactionId: normalizedTxId,
        totalAmountPkr: actualTotalPaidPkr,
        confirmedImmediately: true,
        soldOutTriggered,
        drawScheduledAt,
      };
    }

    await runTransaction(db, async (tx) => {
      // Phase 1: Perform ALL reads before ANY writes
      const prepared: Array<{
        item: CartCheckoutLineInput;
        prizeRef: ReturnType<typeof doc>;
        livePrize: Prize;
        limitId: string;
        limitRef: ReturnType<typeof doc>;
        limitExists: boolean;
        currentUserCount: number;
        startSeq: number;
        lockReads: Array<{ seq: number; lockId: string; ref: ReturnType<typeof doc> }>;
      }> = [];

      const itemRefs = cleanItems.map((item) => ({
        item,
        prizeRef: doc(db, 'prizes', item.prize.id),
        limitId: `${user.uid}_${item.prize.id}`,
        limitRef: doc(db, 'userPrizeLimits', `${user.uid}_${item.prize.id}`),
      }));

      const itemSnaps = await Promise.all(
        itemRefs.map(async (entry) => {
          const [prizeSnap, limitSnap] = await Promise.all([
            tx.get(entry.prizeRef),
            tx.get(entry.limitRef),
          ]);
          return { ...entry, prizeSnap, limitSnap };
        })
      );

      for (const entry of itemSnaps) {
        const { item, prizeRef, limitId, limitRef, prizeSnap, limitSnap } = entry;
        if (!prizeSnap.exists()) {
          throw new Error(`Prize "${item.prize.title}" no longer exists.`);
        }
        const livePrize = prizeSnap.data() as Prize;

        if (livePrize.status !== 'active' || livePrize.isDisabled) {
          throw new Error(
            livePrize.isDisabled
              ? `"${livePrize.title}" is currently disabled.`
              : `Ticket sales for "${livePrize.title}" are currently closed.`
          );
        }

        const available = livePrize.totalTickets - livePrize.soldTickets;
        if (item.quantity > available) {
          throw new Error(
            `Only ${available} ticket(s) remain available for "${livePrize.title}".`
          );
        }

        const currentUserCount = limitSnap.exists() ? Number(limitSnap.data().ticketCount || 0) : 0;
        if (currentUserCount + item.quantity > livePrize.maxTicketsPerUser) {
          const remainingQuota = Math.max(0, livePrize.maxTicketsPerUser - currentUserCount);
          throw new Error(
            `Customer purchase limit reached for "${livePrize.title}". You can buy at most ${remainingQuota} more ticket(s).`
          );
        }

        const startSeq = livePrize.nextSequenceNumber;
        const lockReads: Array<{ seq: number; lockId: string; ref: ReturnType<typeof doc> }> = [];
        for (let i = 0; i < item.quantity; i++) {
          const seq = startSeq + i;
          const lockId = `${livePrize.id}_${seq}`;
          lockReads.push({ seq, lockId, ref: doc(db, 'ticketLocks', lockId) });
        }

        prepared.push({
          item,
          prizeRef,
          livePrize,
          limitId,
          limitRef,
          limitExists: limitSnap.exists(),
          currentUserCount,
          startSeq,
          lockReads,
        });
      }

      const allLockChecks = prepared.flatMap((p) =>
        p.lockReads.map((lockItem) => ({ prizeTitle: p.livePrize.title, lockItem }))
      );
      const allLockSnaps = await Promise.all(
        allLockChecks.map((entry) => tx.get(entry.lockItem.ref))
      );
      for (let i = 0; i < allLockSnaps.length; i++) {
        if (allLockSnaps[i].exists()) {
          throw new Error(
            `Ticket sequence conflict detected on "${allLockChecks[i].prizeTitle}". Please retry checkout.`
          );
        }
      }

      // Phase 2: Perform ALL writes atomically
      const buyerSafeName = resolveFullBuyerDisplayName(user.displayName);
      const bundleSummary =
        prepared.length > 1
          ? `Cart Checkout (${prepared.length} campaigns · Total PKR ${totalAmountPkr.toLocaleString('en-PK')})`
          : '';
      const combinedNote = [receiptNote.trim(), bundleSummary]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 300);

      let runningAmountPkr = 0;

      prepared.forEach((entry, entryIdx) => {
        const {
          item,
          prizeRef,
          livePrize,
          limitId,
          limitRef,
          limitExists,
          currentUserCount,
          startSeq,
          lockReads,
        } = entry;

        const paymentId = generateId('pay');
        const subTxId =
          prepared.length === 1
            ? normalizedTxId
            : `${normalizedTxId}-${entryIdx + 1}`.slice(0, 80);

        tx.update(prizeRef, {
          pendingTickets: 0,
          nextSequenceNumber: startSeq + item.quantity,
          updatedAt: serverTimestamp(),
        });

        if (limitExists) {
          tx.update(limitRef, {
            ticketCount: currentUserCount + item.quantity,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(limitRef, {
            id: limitId,
            userId: user.uid,
            prizeId: livePrize.id,
            ticketCount: item.quantity,
            updatedAt: serverTimestamp(),
          });
        }

        const ticketIds: string[] = [];
        const ticketNumbers: string[] = [];

        for (const lockItem of lockReads) {
          const ticketId = generateId('tkt');
          const ticketNumber = formatTicketNumber(livePrize.code, lockItem.seq);
          ticketIds.push(ticketId);
          ticketNumbers.push(ticketNumber);
          allTicketNumbers.push(ticketNumber);

          tx.set(lockItem.ref, {
            id: lockItem.lockId,
            prizeId: livePrize.id,
            ticketNumber,
            ticketId,
            userId: user.uid,
            ...testingFields,
            createdAt: serverTimestamp(),
          });

          tx.set(doc(db, 'tickets', ticketId), {
            id: ticketId,
            ticketNumber,
            sequenceNumber: lockItem.seq,
            prizeId: livePrize.id,
            prizeTitle: livePrize.title.slice(0, 140),
            userId: user.uid,
            buyerDisplayName: buyerSafeName.slice(0, 100),
            paymentId,
            pricePkr: livePrize.ticketPricePkr,
            status: 'pending',
            ...testingFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const lineAmountPkr = item.quantity * livePrize.ticketPricePkr;
        runningAmountPkr += lineAmountPkr;

        const safeBundleUserName = (user.displayName || '').trim().slice(0, 100);
        const paymentPayload = {
          id: paymentId,
          userId: user.uid,
          userName: safeBundleUserName.length >= 2 ? safeBundleUserName : 'Participant',
          userPhone: (user.phone || resolvedSenderAccount).slice(0, 24),
          prizeId: livePrize.id,
          prizeTitle: livePrize.title.slice(0, 140),
          ticketIds,
          ticketNumbers,
          ticketCount: item.quantity,
          amountPkr: lineAmountPkr,
          method,
          billingCountry: resolvedCountry,
          transactionId: subTxId,
          senderAccount: resolvedSenderAccount,
          receiptNote: combinedNote,
          receiptHash,
          ...(safepaySession
            ? {
                safepayOrderId: safepaySession.orderId.slice(0, 128),
                safepayCheckoutUrl: safepaySession.checkoutUrl.slice(0, 1200),
              }
            : {}),
          status: 'pending' as const,
          verifiedBy: '',
          rejectionReason: '',
          ...testingFields,
        };

        tx.set(doc(db, 'payments', paymentId), {
          ...paymentPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        paymentIds.push(paymentId);
        createdPayments.push(paymentPayload);
        ticketNumbersByPrize.push({
          prizeId: livePrize.id,
          prizeTitle: livePrize.title,
          ticketNumbers,
          amountPkr: lineAmountPkr,
        });
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: user.uid,
        title:
          safepaySession || method === 'safepay'
            ? `Online Checkout Started (${totalTicketCount} Tickets)`
            : method === 'card'
              ? `Cart Card Order Authorized (${totalTicketCount} Tickets)`
              : `Cart Order Pending Verification (${totalTicketCount} Tickets)`,
        message: `${totalTicketCount} ticket(s) (${allTicketNumbers.join(', ')}) reserved via single checkout for PKR ${runningAmountPkr.toLocaleString('en-PK')}. Ref ${normalizedTxId}.`.slice(
          0,
          500
        ),
        type: 'ticket_pending' as NotificationType,
        prizeId: prepared[0]?.livePrize.id || '',
        read: false,
        ...testingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return {
      paymentIds,
      createdPayments,
      ticketNumbersByPrize,
      allTicketNumbers,
      receiptHash,
      normalizedTransactionId: normalizedTxId,
      totalAmountPkr,
      confirmedImmediately: false,
      soldOutTriggered: false,
      drawScheduledAt: '',
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'payments');
  }
}

/**
 * Atomically issues CONFIRMED tickets and a PAID payment record ONLY AFTER
 * Safepay gateway verification confirms the customer's payment as PAID.
 * Never reserves or subtracts tickets before payment is verified.
 */
export async function issueVerifiedGatewayTicketsTransaction(params: {
  items: CartCheckoutLineInput[];
  user: UserProfile;
  method: PaymentMethod;
  receiptNote?: string;
  senderAccountOverride?: string;
  safepaySession: SafepaySessionInput;
}): Promise<CartBundleCheckoutResult> {
  const { items, user, method, receiptNote = '', senderAccountOverride = '', safepaySession } = params;

  if (!safepaySession.tracker || !safepaySession.orderId) {
    throw new Error('Verified payment session details are required to issue tickets.');
  }

  const mergedMap = new Map<string, CartCheckoutLineInput>();
  for (const rawItem of items) {
    const qty = Math.floor(Number(rawItem.quantity));
    if (qty < 1) continue;
    const existing = mergedMap.get(rawItem.prize.id);
    if (existing) {
      mergedMap.set(rawItem.prize.id, {
        prize: rawItem.prize,
        quantity: existing.quantity + qty,
      });
    } else {
      mergedMap.set(rawItem.prize.id, { prize: rawItem.prize, quantity: qty });
    }
  }

  const cleanItems = Array.from(mergedMap.values());
  if (cleanItems.length === 0) {
    throw new Error('No tickets selected to issue.');
  }

  let totalTicketCount = 0;
  for (const item of cleanItems) {
    if (item.quantity < 1 || item.quantity > 50) {
      throw new Error(`Quantity for ${item.prize.title} must be between 1 and 50 tickets.`);
    }
    totalTicketCount += item.quantity;
  }
  if (totalTicketCount > 100) {
    throw new Error('Single checkout supports up to 100 tickets per order.');
  }

  const resolvedMethod: PaymentMethod = method === 'wallet' ? 'safepay' : method;
  const normalizedTxId = String(safepaySession.tracker).trim().slice(0, 80);
  const receiptHash = String(safepaySession.receiptHash || safepaySession.tracker).slice(0, 128);
  const methodSenderLabel: Record<string, string> = {
    card: 'Card Checkout (PKR)',
    easypaisa: 'Easypaisa Checkout (PKR)',
    jazzcash: 'JazzCash Checkout (PKR)',
    bank_transfer: 'Bank IBFT Checkout (PKR)',
    raast: 'Raast Checkout (PKR)',
    safepay: 'Online Payment (PKR)',
    cashmaal: 'CashMaal Gateway (PKR)',
    volzix: 'Volzix Gateway (PKR)',
  };
  const resolvedSenderAccount = (
    senderAccountOverride.trim() ||
    methodSenderLabel[resolvedMethod] ||
    'Online Payment (PKR)'
  ).slice(0, 80);
  const resolvedCountry = 'Pakistan';
  const testingMeta = await resolveActiveAdminTestingRun(user);
  const testingFields = buildTestingMetadataFields(testingMeta);

  try {
    // Idempotency guard: if tickets were already issued for this verified orderId / tracker, return them without duplicating
    try {
      const targetOrderId = safepaySession.orderId.slice(0, 128);
      const existingOrderSnap = await getDocs(
        query(collection(db, 'payments'), where('userId', '==', user.uid))
      );
      const alreadyPaid = existingOrderSnap.docs
        .map((d) => ({ ...(d.data() as Payment), id: d.id }))
        .filter((p) => {
          if (p.status !== 'paid' && p.status !== 'verified') return false;
          const matchesOrder = Boolean(targetOrderId && p.safepayOrderId === targetOrderId);
          const baseTx = String(p.transactionId || '').replace(/-\d+$/, '');
          const matchesTracker = Boolean(
            normalizedTxId && (p.transactionId === normalizedTxId || baseTx === normalizedTxId)
          );
          return matchesOrder || matchesTracker;
        });
      if (alreadyPaid.length > 0) {
        const allTicketNumbers = alreadyPaid.flatMap((p) => p.ticketNumbers || []);
        const totalAmountPkr = alreadyPaid.reduce((sum, p) => sum + Number(p.amountPkr || 0), 0);
        return {
          paymentIds: alreadyPaid.map((p) => p.id),
          createdPayments: alreadyPaid,
          ticketNumbersByPrize: alreadyPaid.map((p) => ({
            prizeId: p.prizeId,
            prizeTitle: p.prizeTitle,
            ticketNumbers: p.ticketNumbers || [],
            amountPkr: p.amountPkr,
          })),
          allTicketNumbers,
          receiptHash,
          normalizedTransactionId: normalizedTxId,
          totalAmountPkr,
          confirmedImmediately: true,
          soldOutTriggered: false,
          drawScheduledAt: '',
        };
      }
    } catch {
      // Proceed to atomic transaction if pre-check query is unavailable
    }

    const preUserSnap = await getDoc(doc(db, 'users', user.uid));
    if (!preUserSnap.exists()) {
      await ensureUserProfile(
        user.uid,
        user.email || '',
        user.displayName || 'Participant',
        user.photoURL || '',
        user.phone || ''
      );
    }

    const paymentIds: string[] = [];
    const createdPayments: Payment[] = [];
    const ticketNumbersByPrize: CartBundleCheckoutResult['ticketNumbersByPrize'] = [];
    const allTicketNumbers: string[] = [];
    let actualTotalPaidPkr = 0;
    let soldOutTriggered = false;
    let drawScheduledAt = '';

    const buyerSafeName = resolveFullBuyerDisplayName(user.displayName);
    const safeBundleUserName = (user.displayName || '').trim().slice(0, 100);

    for (let entryIdx = 0; entryIdx < cleanItems.length; entryIdx++) {
      const item = cleanItems[entryIdx];
      const paymentId = generateId('pay');
      const subTxId =
        cleanItems.length === 1
          ? normalizedTxId
          : `${normalizedTxId}-${entryIdx + 1}`.slice(0, 80);

      const itemOut = await runTransaction(db, async (tx) => {
        const prizeRef = doc(db, 'prizes', item.prize.id);
        const limitId = `${user.uid}_${item.prize.id}`;
        const limitRef = doc(db, 'userPrizeLimits', limitId);
        const userRef = doc(db, 'users', user.uid);

        const [prizeSnap, limitSnap, userSnap] = await Promise.all([
          tx.get(prizeRef),
          tx.get(limitRef),
          tx.get(userRef),
        ]);

        if (!prizeSnap.exists()) {
          throw new Error(`Prize "${item.prize.title}" no longer exists.`);
        }
        const livePrize = prizeSnap.data() as Prize;

        if (livePrize.status !== 'active' || livePrize.isDisabled) {
          const soldOutErr = new Error(
            livePrize.isDisabled
              ? `"${livePrize.title}" is currently disabled.`
              : `The last available ticket for "${livePrize.title}" was already sold out before your payment settled.`
          ) as Error & { code?: string };
          if (!livePrize.isDisabled) soldOutErr.code = 'INVENTORY_SOLD_OUT';
          throw soldOutErr;
        }

        const available = livePrize.totalTickets - livePrize.soldTickets;
        if (item.quantity > available) {
          const soldOutErr = new Error(
            available <= 0
              ? `The last available ticket for "${livePrize.title}" was already sold out before your payment settled.`
              : `Only ${available} ticket(s) remain available for "${livePrize.title}".`
          ) as Error & { code?: string };
          soldOutErr.code = 'INVENTORY_SOLD_OUT';
          throw soldOutErr;
        }

        const currentUserCount = limitSnap.exists() ? Number(limitSnap.data().ticketCount || 0) : 0;
        if (currentUserCount + item.quantity > livePrize.maxTicketsPerUser) {
          const remainingQuota = Math.max(0, livePrize.maxTicketsPerUser - currentUserCount);
          throw new Error(
            `Customer purchase limit reached for "${livePrize.title}". You can buy at most ${remainingQuota} more ticket(s).`
          );
        }

        if (!userSnap.exists()) {
          throw new Error('User profile is still syncing. Please retry.');
        }

        const startSeq = livePrize.nextSequenceNumber;
        const lockReads: Array<{ seq: number; lockId: string; ref: ReturnType<typeof doc> }> = [];
        for (let i = 0; i < item.quantity; i++) {
          const seq = startSeq + i;
          const lockId = `${livePrize.id}_${seq}`;
          lockReads.push({ seq, lockId, ref: doc(db, 'ticketLocks', lockId) });
        }

        const lockSnaps = await Promise.all(lockReads.map((lockItem) => tx.get(lockItem.ref)));
        if (lockSnaps.some((lockSnap) => lockSnap.exists())) {
          throw new Error(
            `Ticket sequence conflict detected on "${livePrize.title}". Please retry.`
          );
        }

        const lineAmountPkr = item.quantity * livePrize.ticketPricePkr;
        const nextSoldTickets = livePrize.soldTickets + item.quantity;
        const itemSoldOut = nextSoldTickets >= livePrize.totalTickets;
        const itemScheduledIso = itemSoldOut
          ? computeNextCalendarDayDrawIso()
          : livePrize.drawScheduledAt;

        tx.update(userRef, {
          lastGatewayPaymentId: paymentId,
          updatedAt: serverTimestamp(),
        });

        if (itemSoldOut) {
          tx.update(prizeRef, {
            soldTickets: nextSoldTickets,
            pendingTickets: 0,
            collectedAmountPkr: livePrize.collectedAmountPkr + lineAmountPkr,
            nextSequenceNumber: startSeq + item.quantity,
            status: 'sold_out',
            drawStatus: 'scheduled',
            drawScheduledAt: itemScheduledIso,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(prizeRef, {
            soldTickets: nextSoldTickets,
            pendingTickets: 0,
            collectedAmountPkr: livePrize.collectedAmountPkr + lineAmountPkr,
            nextSequenceNumber: startSeq + item.quantity,
            updatedAt: serverTimestamp(),
          });
        }

        if (limitSnap.exists()) {
          tx.update(limitRef, {
            ticketCount: currentUserCount + item.quantity,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(limitRef, {
            id: limitId,
            userId: user.uid,
            prizeId: livePrize.id,
            ticketCount: item.quantity,
            updatedAt: serverTimestamp(),
          });
        }

        const ticketIds: string[] = [];
        const ticketNumbers: string[] = [];

        for (const lockItem of lockReads) {
          const ticketId = generateId('tkt');
          const ticketNumber = formatTicketNumber(livePrize.code, lockItem.seq);
          ticketIds.push(ticketId);
          ticketNumbers.push(ticketNumber);

          tx.set(lockItem.ref, {
            id: lockItem.lockId,
            prizeId: livePrize.id,
            ticketNumber,
            ticketId,
            userId: user.uid,
            ...testingFields,
            createdAt: serverTimestamp(),
          });

          tx.set(doc(db, 'tickets', ticketId), {
            id: ticketId,
            ticketNumber,
            sequenceNumber: lockItem.seq,
            prizeId: livePrize.id,
            prizeTitle: livePrize.title.slice(0, 140),
            userId: user.uid,
            buyerDisplayName: buyerSafeName.slice(0, 100),
            paymentId,
            pricePkr: livePrize.ticketPricePkr,
            status: 'confirmed',
            ...testingFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const combinedNote = [
          receiptNote.trim(),
          `Verified Online Order ${safepaySession.orderId}`,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 300);

        const paymentPayload: Payment = {
          id: paymentId,
          userId: user.uid,
          userName: safeBundleUserName.length >= 2 ? safeBundleUserName : 'Participant',
          userPhone: (user.phone || resolvedSenderAccount).slice(0, 24),
          prizeId: livePrize.id,
          prizeTitle: livePrize.title.slice(0, 140),
          ticketIds,
          ticketNumbers,
          ticketCount: item.quantity,
          amountPkr: lineAmountPkr,
          method: resolvedMethod,
          billingCountry: resolvedCountry,
          transactionId: subTxId,
          senderAccount: resolvedSenderAccount,
          receiptNote: combinedNote,
          receiptHash,
          safepayOrderId: safepaySession.orderId.slice(0, 128),
          safepayCheckoutUrl: (safepaySession.checkoutUrl || '').slice(0, 1200),
          status: 'paid',
          verifiedBy: 'gateway_auto',
          rejectionReason: '',
          ...testingFields,
        };

        tx.set(doc(db, 'payments', paymentId), {
          ...paymentPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const notifId = generateId('ntf');
        tx.set(doc(db, 'notifications', notifId), {
          id: notifId,
          userId: user.uid,
          title: itemSoldOut
            ? 'Final Tickets Confirmed — Draw Scheduled!'
            : 'Payment Verified — Tickets Confirmed',
          message: `Your online payment (${subTxId}) for ${livePrize.title} was verified as PAID. Confirmed tickets: ${ticketNumbers.join(', ')}.`.slice(
            0,
            500
          ),
          type: 'ticket_confirmed' as NotificationType,
          prizeId: livePrize.id,
          read: false,
          ...testingFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        return {
          paymentId,
          paymentPayload,
          prizeId: livePrize.id,
          prizeTitle: livePrize.title,
          ticketNumbers,
          lineAmountPkr,
          itemSoldOut,
          itemScheduledIso,
        };
      });

      paymentIds.push(itemOut.paymentId);
      createdPayments.push(itemOut.paymentPayload);
      ticketNumbersByPrize.push({
        prizeId: itemOut.prizeId,
        prizeTitle: itemOut.prizeTitle,
        ticketNumbers: itemOut.ticketNumbers,
        amountPkr: itemOut.lineAmountPkr,
      });
      allTicketNumbers.push(...itemOut.ticketNumbers);
      actualTotalPaidPkr += itemOut.lineAmountPkr;
      if (itemOut.itemSoldOut) {
        soldOutTriggered = true;
        drawScheduledAt = itemOut.itemScheduledIso;
      }
    }

    if (paymentIds.length > 0) {
      void notifyGharKaDastarkhwanPaymentConfirmed(paymentIds);
    }

    return {
      paymentIds,
      createdPayments,
      ticketNumbersByPrize,
      allTicketNumbers,
      receiptHash,
      normalizedTransactionId: normalizedTxId,
      totalAmountPkr: actualTotalPaidPkr,
      confirmedImmediately: true,
      soldOutTriggered,
      drawScheduledAt,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'payments');
  }
}

export async function verifyPaymentAndConfirmTickets(
  payment: Payment,
  adminUid: string,
  adminEmail: string
): Promise<{ soldOutTriggered: boolean; drawScheduledAt: string }> {
  let soldOutTriggered = false;
  let scheduledAt = '';
  let buyerEmail = '';
  let buyerName = payment.userName;
  let confirmedPrize: Prize | null = null;
  let paymentTestingMeta: ActiveTestingRunMeta | null = extractTestingMetaFromDoc(payment);

  try {
    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'payments', payment.id);
      const prizeRef = doc(db, 'prizes', payment.prizeId);

      const paymentSnap = await tx.get(paymentRef);
      const prizeSnap = await tx.get(prizeRef);

      if (!paymentSnap.exists() || !prizeSnap.exists()) {
        throw new Error('Payment or prize record could not be found.');
      }

      const livePayment = paymentSnap.data() as Payment;
      const livePrize = prizeSnap.data() as Prize;

      if (livePayment.status === 'paid' || livePayment.status === 'verified') {
        return;
      }
      if (livePayment.status !== 'pending') {
        throw new Error('This payment has already been processed.');
      }

      // Read buyer profile BEFORE any writes in the Firestore transaction
      const buyerUserRef = doc(db, 'users', livePayment.userId);
      const buyerUserSnap = await tx.get(buyerUserRef);

      if (buyerUserSnap.exists()) {
        const buyerProfile = buyerUserSnap.data() as UserProfile;
        buyerEmail = buyerProfile.email || '';
        buyerName = buyerProfile.displayName || payment.userName;
      }
      confirmedPrize = livePrize;

      const newSold = livePrize.soldTickets + livePayment.ticketCount;
      const isNowSoldOut = newSold >= livePrize.totalTickets;
      const newPending = isNowSoldOut
        ? 0
        : Math.min(
            Math.max(0, livePrize.totalTickets - newSold),
            Math.max(0, livePrize.pendingTickets - livePayment.ticketCount)
          );
      const newCollected = livePrize.collectedAmountPkr + livePayment.amountPkr;

      if (newSold > livePrize.totalTickets) {
        throw new Error('Cannot verify payment because sold tickets would exceed inventory.');
      }

      soldOutTriggered = isNowSoldOut;
      scheduledAt = isNowSoldOut
        ? computeNextCalendarDayDrawIso()
        : livePrize.drawScheduledAt || '';

      tx.update(paymentRef, {
        status: 'paid',
        verifiedBy: livePayment.safepayOrderId ? 'gateway_auto' : adminUid,
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      for (const ticketId of livePayment.ticketIds) {
        tx.update(doc(db, 'tickets', ticketId), {
          status: 'confirmed',
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(prizeRef, {
        soldTickets: newSold,
        pendingTickets: newPending,
        collectedAmountPkr: newCollected,
        status: isNowSoldOut ? 'sold_out' : livePrize.status,
        drawStatus: isNowSoldOut ? 'scheduled' : livePrize.drawStatus,
        drawScheduledAt: scheduledAt,
        updatedAt: serverTimestamp(),
      });

      const liveTestingMeta = extractTestingMetaFromDoc(livePayment);
      paymentTestingMeta = liveTestingMeta;
      const liveTestingFields = buildTestingMetadataFields(liveTestingMeta);

      const buyerNotifId = generateId('ntf');
      tx.set(doc(db, 'notifications', buyerNotifId), {
        id: buyerNotifId,
        userId: livePayment.userId,
        title: 'Payment Verified — Tickets Confirmed',
        message: `Your payment (${livePayment.transactionId}) of PKR ${livePayment.amountPkr.toLocaleString('en-PK')} is verified. Tickets ${livePayment.ticketNumbers.join(', ')} are now CONFIRMED for ${livePrize.title}.`.slice(0, 500),
        type: 'ticket_confirmed' as NotificationType,
        prizeId: livePrize.id,
        read: false,
        ...liveTestingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'VERIFY_PAYMENT',
        targetType: 'payment',
        targetId: livePayment.id,
        details: `Verified ${livePayment.ticketCount} ticket(s) (${livePayment.amountPkr} PKR) for ${livePrize.title}${isNowSoldOut ? ' — PRIZE SOLD OUT, NEXT-DAY DRAW SCHEDULED' : ''}.`.slice(0, 500),
        ...liveTestingFields,
        createdAt: serverTimestamp(),
      });
    });

    // Notify all confirmed ticket holders if this verification sold out the prize
    if (soldOutTriggered) {
      const ticketsSnap = await getDocs(
        query(
          collection(db, 'tickets'),
          where('prizeId', '==', payment.prizeId),
          where('status', '==', 'confirmed')
        )
      );
      const holderIds = new Set<string>();
      ticketsSnap.forEach((docSnap) => {
        const t = docSnap.data() as Ticket;
        holderIds.add(t.userId);
      });

      const formattedSchedule = new Date(scheduledAt).toLocaleString('en-PK', {
        timeZone: 'Asia/Karachi',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      await commitBatchedWrites(
        Array.from(holderIds).map((holderId) => (batch) => {
          const notifId = generateId('ntf');
          batch.set(doc(db, 'notifications', notifId), {
            id: notifId,
            userId: holderId,
            title: 'Prize Sold Out — Lucky Draw Scheduled',
            message: `${payment.prizeTitle} has reached 100% ticket sellout. Sales are now closed and the live draw is scheduled for ${formattedSchedule} PKT.`.slice(0, 500),
            type: 'draw_scheduled' as NotificationType,
            prizeId: payment.prizeId,
            read: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        })
      );
    }

    // Trigger Firebase Cloud Function transactional receipt email for confirmed ticket purchase
    if (buyerEmail && confirmedPrize) {
      try {
        await sendTicketPurchaseConfirmationEmail({
          payment: { ...payment, status: 'verified', verifiedBy: adminUid },
          prize: confirmedPrize,
          recipientEmail: buyerEmail,
          recipientName: buyerName,
          drawScheduledAt: scheduledAt,
          triggeredByUid: adminUid,
          testingMeta: paymentTestingMeta,
        });
      } catch (emailErr) {
        console.warn('Transactional purchase email dispatch deferred:', emailErr);
      }
    }

    void notifyGharKaDastarkhwanPaymentConfirmed(payment.id);

    return { soldOutTriggered, drawScheduledAt: scheduledAt };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function rejectPaymentAndReleaseTickets(
  payment: Payment,
  reason: string,
  adminUid: string,
  adminEmail: string,
  targetStatus: 'failed' | 'cancelled' | 'expired' | 'rejected' = 'rejected'
): Promise<void> {
  const trimmedReason = reason.trim().slice(0, 300);
  const cleanReason =
    trimmedReason.length >= 4 ? trimmedReason : 'Payment could not be completed.';

  try {
    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'payments', payment.id);
      const prizeRef = doc(db, 'prizes', payment.prizeId);
      const limitRef = doc(db, 'userPrizeLimits', `${payment.userId}_${payment.prizeId}`);

      const paymentSnap = await tx.get(paymentRef);
      const prizeSnap = await tx.get(prizeRef);
      const limitSnap = await tx.get(limitRef);

      if (!paymentSnap.exists() || !prizeSnap.exists()) {
        throw new Error('Payment or prize not found.');
      }

      const livePayment = paymentSnap.data() as Payment;
      const livePrize = prizeSnap.data() as Prize;

      if (livePayment.status !== 'pending') {
        return;
      }

      const buyerRef = doc(db, 'users', livePayment.userId);
      const buyerSnap = livePayment.method === 'wallet' ? await tx.get(buyerRef) : null;

      tx.update(paymentRef, {
        status: targetStatus,
        verifiedBy: livePayment.safepayOrderId ? 'gateway_auto' : adminUid,
        rejectionReason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      for (const ticketId of livePayment.ticketIds) {
        tx.delete(doc(db, 'tickets', ticketId));
      }

      tx.update(prizeRef, {
        pendingTickets: Math.max(0, livePrize.pendingTickets - livePayment.ticketCount),
        updatedAt: serverTimestamp(),
      });

      if (limitSnap.exists()) {
        const currentLimitCount = Number(limitSnap.data().ticketCount || 0);
        tx.update(limitRef, {
          ticketCount: Math.max(0, currentLimitCount - livePayment.ticketCount),
          updatedAt: serverTimestamp(),
        });
      }

      const liveTestingFields = buildTestingMetadataFields(
        extractTestingMetaFromDoc(livePayment)
      );

      let refundedToWallet = false;
      if (livePayment.method === 'wallet' && buyerSnap && buyerSnap.exists()) {
        const currentWallet = Number((buyerSnap.data() as UserProfile).walletBalancePkr || 0);
        const nextWallet = currentWallet + livePayment.amountPkr;
        tx.update(buyerRef, {
          walletBalancePkr: nextWallet,
          updatedAt: serverTimestamp(),
        });
        const wtxId = generateId('wtx');
        tx.set(doc(db, 'walletTransactions', wtxId), {
          id: wtxId,
          userId: livePayment.userId,
          type: 'refund',
          amountPkr: livePayment.amountPkr,
          balanceBeforePkr: currentWallet,
          balanceAfterPkr: nextWallet,
          referenceId: livePayment.transactionId,
          description: `Automatic refund for rejected ticket order (${livePrize.title})`.slice(0, 300),
          actorId: adminUid,
          ...liveTestingFields,
          createdAt: serverTimestamp(),
        });
        refundedToWallet = true;
      }

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: livePayment.userId,
        title: refundedToWallet
          ? 'Payment Rejected — Refunded to Wallet'
          : 'Payment Rejected — Tickets Released',
        message: refundedToWallet
          ? `Your wallet order (${livePayment.transactionId}) for ${livePrize.title} was rejected (${cleanReason}). PKR ${livePayment.amountPkr.toLocaleString('en-PK')} has been refunded to your QismatDraw Wallet.`.slice(0, 500)
          : `Your payment (${livePayment.transactionId}) for ${livePrize.title} was rejected: ${cleanReason}`.slice(0, 500),
        type: 'payment_rejected' as NotificationType,
        prizeId: livePrize.id,
        read: false,
        ...liveTestingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'REJECT_PAYMENT',
        targetType: 'payment',
        targetId: livePayment.id,
        details: `Rejected payment ${livePayment.transactionId} (${livePayment.ticketCount} tickets)${refundedToWallet ? ` · Refunded PKR ${livePayment.amountPkr} to Wallet` : ''} — Reason: ${cleanReason}`.slice(0, 500),
        ...liveTestingFields,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function autoConfirmGatewayPayment(params: {
  payment: Payment;
  actorUid: string;
  actorEmail: string;
  isAdmin: boolean;
}): Promise<{ confirmed: boolean; soldOutTriggered: boolean; drawScheduledAt: string }> {
  const { payment, actorUid, actorEmail, isAdmin } = params;

  if (isAdmin) {
    const out = await verifyPaymentAndConfirmTickets(payment, actorUid, actorEmail);
    return {
      confirmed: true,
      soldOutTriggered: out.soldOutTriggered,
      drawScheduledAt: out.drawScheduledAt,
    };
  }

  let confirmed = false;
  let soldOutTriggered = false;
  let scheduledAt = '';

  try {
    // Guarantee the user profile doc exists in Firestore before the atomic gateway confirmation transaction
    const preUserSnap = await getDoc(doc(db, 'users', actorUid));
    if (!preUserSnap.exists()) {
      await ensureUserProfile(
        actorUid,
        actorEmail || '',
        payment.userName || 'Participant',
        '',
        payment.userPhone || ''
      );
    }

    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'payments', payment.id);
      const prizeRef = doc(db, 'prizes', payment.prizeId);
      const userRef = doc(db, 'users', actorUid);

      const [paymentSnap, prizeSnap, userSnap] = await Promise.all([
        tx.get(paymentRef),
        tx.get(prizeRef),
        tx.get(userRef),
      ]);

      if (!paymentSnap.exists()) {
        throw new Error('Payment reservation record was not found.');
      }
      if (!prizeSnap.exists()) {
        throw new Error('Prize campaign was not found.');
      }
      if (!userSnap.exists()) {
        throw new Error('User account profile is still syncing. Please retry.');
      }

      const livePayment = paymentSnap.data() as Payment;
      const livePrize = prizeSnap.data() as Prize;

      if (livePayment.status === 'paid' || livePayment.status === 'verified') {
        confirmed = true;
        return;
      }
      if (livePayment.status !== 'pending') {
        throw new Error(`Payment is already marked as ${livePayment.status}.`);
      }
      if (livePayment.userId !== actorUid) {
        throw new Error('You can only auto-confirm your own payment order.');
      }
      if (
        !livePayment.safepayOrderId ||
        !/^(track_|trk_)[a-zA-Z0-9_-]+$/.test(livePayment.transactionId || '')
      ) {
        throw new Error('Payment record is missing its verified Safepay reference.');
      }

      const newSold = livePrize.soldTickets + livePayment.ticketCount;
      if (newSold > livePrize.totalTickets) {
        throw new Error('Ticket capacity reached for this prize.');
      }

      const isNowSoldOut = newSold >= livePrize.totalTickets;
      const rawPending =
        livePrize.pendingTickets >= livePayment.ticketCount
          ? livePrize.pendingTickets - livePayment.ticketCount
          : 0;
      const newPending = isNowSoldOut
        ? 0
        : Math.min(Math.max(0, livePrize.totalTickets - newSold), rawPending);
      const newCollected = livePrize.collectedAmountPkr + livePayment.amountPkr;

      if (isNowSoldOut) {
        soldOutTriggered = true;
        scheduledAt = computeNextCalendarDayDrawIso();
      }

      tx.update(userRef, {
        lastGatewayPaymentId: livePayment.id,
        updatedAt: serverTimestamp(),
      });

      tx.update(paymentRef, {
        status: 'paid',
        verifiedBy: 'gateway_auto',
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      for (const ticketId of livePayment.ticketIds) {
        tx.update(doc(db, 'tickets', ticketId), {
          status: 'confirmed',
          updatedAt: serverTimestamp(),
        });
      }

      if (isNowSoldOut) {
        tx.update(prizeRef, {
          soldTickets: newSold,
          pendingTickets: 0,
          collectedAmountPkr: newCollected,
          status: 'sold_out',
          drawStatus: 'scheduled',
          drawScheduledAt: scheduledAt,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(prizeRef, {
          soldTickets: newSold,
          pendingTickets: newPending,
          collectedAmountPkr: newCollected,
          updatedAt: serverTimestamp(),
        });
      }

      const buyerNotifId = generateId('ntf');
      tx.set(doc(db, 'notifications', buyerNotifId), {
        id: buyerNotifId,
        userId: actorUid,
        title: 'Payment Verified — Tickets Confirmed',
        message: `Your online payment (${livePayment.transactionId}) for ${livePrize.title} was automatically verified as PAID. Confirmed tickets: ${livePayment.ticketNumbers.join(', ')}.`.slice(0, 500),
        type: 'ticket_confirmed' as NotificationType,
        prizeId: livePrize.id,
        read: false,
        ...buildTestingMetadataFields(extractTestingMetaFromDoc(livePayment)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      confirmed = true;
    });

    if (confirmed) {
      void notifyGharKaDastarkhwanPaymentConfirmed(payment.id);
    }

    return { confirmed, soldOutTriggered, drawScheduledAt: scheduledAt };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function autoReleaseGatewayPayment(params: {
  payment: Payment;
  reason: string;
  targetStatus?: 'failed' | 'cancelled' | 'expired';
  actorUid: string;
  actorEmail: string;
  isAdmin: boolean;
}): Promise<boolean> {
  const { payment, reason, targetStatus = 'failed', actorUid, actorEmail, isAdmin } = params;
  const trimmed = reason.trim().slice(0, 300);
  const cleanReason =
    trimmed.length >= 4
      ? trimmed
      : targetStatus === 'cancelled'
        ? 'Payment was cancelled before completion.'
        : targetStatus === 'expired'
          ? 'Payment expired before completion.'
          : 'Online payment failed.';

  if (isAdmin) {
    await rejectPaymentAndReleaseTickets(payment, cleanReason, actorUid, actorEmail, targetStatus);
    return true;
  }

  let released = false;

  try {
    const preUserSnap = await getDoc(doc(db, 'users', actorUid));
    if (!preUserSnap.exists()) {
      await ensureUserProfile(
        actorUid,
        actorEmail || '',
        payment.userName || 'Participant',
        '',
        payment.userPhone || ''
      );
    }

    await runTransaction(db, async (tx) => {
      const paymentRef = doc(db, 'payments', payment.id);
      const prizeRef = doc(db, 'prizes', payment.prizeId);
      const userRef = doc(db, 'users', actorUid);
      const limitRef = doc(db, 'userPrizeLimits', `${actorUid}_${payment.prizeId}`);

      const [paymentSnap, prizeSnap, userSnap, limitSnap] = await Promise.all([
        tx.get(paymentRef),
        tx.get(prizeRef),
        tx.get(userRef),
        tx.get(limitRef),
      ]);

      if (!paymentSnap.exists() || !prizeSnap.exists() || !userSnap.exists()) {
        return;
      }

      const livePayment = paymentSnap.data() as Payment;
      const livePrize = prizeSnap.data() as Prize;

      if (
        livePayment.status !== 'pending' ||
        livePayment.userId !== actorUid ||
        livePayment.method === 'wallet'
      ) {
        return;
      }

      const rawPending =
        livePrize.pendingTickets >= livePayment.ticketCount
          ? livePrize.pendingTickets - livePayment.ticketCount
          : 0;
      const newPending = Math.min(
        Math.max(0, livePrize.totalTickets - livePrize.soldTickets),
        rawPending
      );

      tx.update(userRef, {
        lastGatewayPaymentId: livePayment.id,
        updatedAt: serverTimestamp(),
      });

      tx.update(paymentRef, {
        status: targetStatus,
        verifiedBy: 'gateway_auto',
        rejectionReason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      for (const ticketId of livePayment.ticketIds) {
        tx.delete(doc(db, 'tickets', ticketId));
      }

      tx.update(prizeRef, {
        pendingTickets: newPending,
        updatedAt: serverTimestamp(),
      });

      if (limitSnap.exists()) {
        const currentLimitCount = Number(limitSnap.data().ticketCount || 0);
        const nextLimitCount =
          currentLimitCount >= livePayment.ticketCount
            ? currentLimitCount - livePayment.ticketCount
            : 0;
        tx.update(limitRef, {
          ticketCount: nextLimitCount,
          updatedAt: serverTimestamp(),
        });
      }

      const titleLabel =
        targetStatus === 'cancelled'
          ? 'Payment Cancelled — Unpaid Ticket Cleared'
          : targetStatus === 'expired'
            ? 'Unpaid Ticket Automatically Cleared (2 min)'
            : 'Payment Failed — Unpaid Ticket Cleared';

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: actorUid,
        title: titleLabel,
        message: `Your unpaid reservation (${livePayment.transactionId}) for ${livePrize.title} was ${targetStatus.toUpperCase()}: ${cleanReason}`.slice(0, 500),
        type: 'payment_rejected' as NotificationType,
        prizeId: livePrize.id,
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      released = true;
    });

    return released;
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function clearCancelledUnpaidTickets(params: {
  tickets: Ticket[];
  actorUid: string;
  isAdmin: boolean;
}): Promise<number> {
  const { tickets, actorUid, isAdmin } = params;
  const targets = tickets.filter(
    (t) => t.status === 'cancelled' && (isAdmin || t.userId === actorUid)
  );
  if (targets.length === 0) return 0;

  try {
    await commitBatchedWrites(
      targets.map((t) => (b) => {
        b.delete(doc(db, 'tickets', t.id));
      })
    );
    return targets.length;
  } catch {
    return 0;
  }
}

export async function executeLiveDrawServerBacked(
  prize: Prize,
  adminUid: string,
  adminEmail: string
): Promise<DrawResult> {
  // Fetch ONLY confirmed paid tickets for this prize
  let confirmedTickets: Ticket[] = [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'tickets'),
        where('prizeId', '==', prize.id),
        where('status', '==', 'confirmed')
      )
    );
    confirmedTickets = snap.docs.map((d) => d.data() as Ticket);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tickets');
  }

  if (confirmedTickets.length === 0) {
    throw new Error('Cannot execute draw: there are 0 confirmed paid tickets for this prize.');
  }

  // Call admin-authenticated backend CSPRNG endpoint
  const isNative = isRunningInsideNativeWrapper();
  const authHeaders = await getFirebaseAuthHeaders(false);
  const requestBody = JSON.stringify({
    prizeId: prize.id,
    eligibleTickets: confirmedTickets.map((t) => ({
      id: t.id,
      ticketNumber: t.ticketNumber,
      userId: t.userId,
      buyerDisplayName: t.buyerDisplayName,
    })),
  });
  const candidateUrls = isNative
    ? Array.from(
        new Set([
          `${resolveMobileBackendOrigin()}/api/draws/execute`,
          'https://qismatdraw.ai.studio/api/draws/execute',
        ])
      )
    : ['/api/draws/execute'];

  let response: Response | null = null;
  let lastFetchError: unknown = null;
  for (const endpointUrl of candidateUrls) {
    try {
      const attempt = await fetch(endpointUrl, {
        method: 'POST',
        credentials: isNative ? 'omit' : 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
        },
        body: requestBody,
      });
      const ct = (attempt.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') && endpointUrl !== candidateUrls[candidateUrls.length - 1]) {
        continue;
      }
      response = attempt;
      break;
    } catch (err) {
      lastFetchError = err;
    }
  }
  if (!response) {
    throw lastFetchError instanceof Error
      ? new Error(
          /failed to fetch/i.test(lastFetchError.message)
            ? 'Could not reach the Live Draw server. Please check your internet connection and try again.'
            : lastFetchError.message
        )
      : new Error('Could not reach the Live Draw server. Please try again.');
  }

  const result = await parseJsonResponse<{
    error?: string;
    winningTicket: {
      id: string;
      ticketNumber: string;
      userId: string;
      buyerDisplayName: string;
    };
    eligibleTicketCount: number;
    eligibleTicketSample: string[];
    eligiblePoolSha256: string;
    winningIndex: number;
    executedAt: string;
    algorithm: string;
    serverSeedHash: string;
    auditDigest: string;
  }>(response, 'Server failed to execute draw.');
  if (!response.ok) {
    throw new Error(result.error || 'Server failed to execute draw.');
  }

  const drawId = generateId('drw');
  const winningTicket = result.winningTicket;

  let resolvedWinnerFullName = resolveFullBuyerDisplayName(winningTicket.buyerDisplayName);
  try {
    const winnerUserSnap = await getDoc(doc(db, 'users', winningTicket.userId));
    if (winnerUserSnap.exists()) {
      const winnerProfile = winnerUserSnap.data() as Partial<UserProfile>;
      const profileFullName = String(winnerProfile.displayName || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (profileFullName.length >= 2) {
        resolvedWinnerFullName = profileFullName.slice(0, 100);
      }
    }
  } catch {
    // Fall back to ticket buyerDisplayName if profile lookup is unavailable
  }

  try {
    const batch = writeBatch(db);
    const drawRef = doc(db, 'draws', drawId);

    const announcedMs = Number.isFinite(Date.parse(result.executedAt))
      ? Date.parse(result.executedAt)
      : Date.now();
    const winnerAnnouncedAtIso = new Date(announcedMs).toISOString();
    const ticketCleanupAtIso = new Date(announcedMs + HISTORY_AUTO_CLEAR_MS).toISOString();

    // Mark a draw as testing ONLY when EVERY eligible confirmed ticket in the draw is a verified testing ticket.
    // Never tags a mixed or Production draw as testing.
    const allConfirmedAreTesting =
      confirmedTickets.length > 0 && confirmedTickets.every((t) => t.isTesting === true);
    const winningTicketDoc = confirmedTickets.find((t) => t.id === winningTicket.id);
    const drawTestingMeta: ActiveTestingRunMeta | null = allConfirmedAreTesting
      ? extractTestingMetaFromDoc(winningTicketDoc || confirmedTickets[0])
      : null;
    const drawTestingFields = buildTestingMetadataFields(drawTestingMeta);

    const drawDocPayload = {
      id: drawId,
      prizeId: prize.id,
      prizeTitle: prize.title.slice(0, 140),
      prizeImageUrl: prize.imageUrl,
      prizeValuePkr: prize.prizeValuePkr,
      ticketPricePkr: prize.ticketPricePkr,
      totalTickets: prize.totalTickets,
      eligibleTicketCount: result.eligibleTicketCount,
      eligibleTicketSample: result.eligibleTicketSample,
      eligiblePoolSha256: result.eligiblePoolSha256,
      winningTicketId: winningTicket.id,
      winningTicketNumber: winningTicket.ticketNumber,
      winningIndex: result.winningIndex,
      winnerUserId: winningTicket.userId,
      winnerDisplayName: resolvedWinnerFullName,
      drawScheduledAt: prize.drawScheduledAt || result.executedAt,
      executedAt: result.executedAt,
      executedBy: adminUid,
      algorithm: result.algorithm,
      serverSeedHash: result.serverSeedHash,
      auditDigest: result.auditDigest,
      claimStatus: 'unclaimed' as ClaimStatus,
      claimNotes: '',
      status: 'completed' as const,
      winnerAnnouncedAt: winnerAnnouncedAtIso,
      ticketCleanupAt: ticketCleanupAtIso,
      ticketCleanupStatus: 'pending' as const,
      cleanedTicketCount: 0,
      cleanedAt: '',
      winningTicketPreserved: true,
      ...drawTestingFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(drawRef, drawDocPayload);

    batch.update(doc(db, 'tickets', winningTicket.id), {
      status: 'won',
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'prizes', prize.id), {
      status: 'completed',
      drawStatus: 'completed',
      isDisabled: true,
      pendingTickets: 0,
      drawScheduledAt: prize.drawScheduledAt || result.executedAt,
      updatedAt: serverTimestamp(),
    });

    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: 'EXECUTE_LIVE_DRAW',
      targetType: 'draw',
      targetId: drawId,
      details: `Executed CSPRNG draw for ${prize.title}. Winner: ${winningTicket.ticketNumber} (${resolvedWinnerFullName}).`.slice(0, 500),
      ...drawTestingFields,
      createdAt: serverTimestamp(),
    });

    // Notify winner and participants (keep core batch <= 450 ops, chunk overflow)
    const participantIds = Array.from(new Set(confirmedTickets.map((t) => t.userId)));
    const orderedParticipantIds = [
      winningTicket.userId,
      ...participantIds.filter((uid) => uid !== winningTicket.userId),
    ];

    const buildNotifWrite = (uid: string) => (targetBatch: ReturnType<typeof writeBatch>) => {
      const isWinner = uid === winningTicket.userId;
      const notifId = generateId('ntf');
      targetBatch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: uid,
        title: isWinner ? 'Congratulations — You Won the Lucky Draw!' : 'Lucky Draw Completed',
        message: isWinner
          ? `Congratulations! Ticket ${winningTicket.ticketNumber} won ${prize.title} (PKR ${prize.prizeValuePkr.toLocaleString('en-PK')}). Open My Wins to claim or Contact Us: ${SUPPORT_EMAIL} | ${SUPPORT_PHONE_DISPLAY}`.slice(0, 500)
          : `Draw completed for ${prize.title}. Winning ticket: ${winningTicket.ticketNumber} (${resolvedWinnerFullName}).`.slice(0, 500),
        type: 'winner_announced' as NotificationType,
        prizeId: prize.id,
        read: false,
        ...drawTestingFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    };

    const firstBatchParticipants = orderedParticipantIds.slice(0, BATCH_CHUNK_SIZE - 4);
    const overflowParticipants = orderedParticipantIds.slice(BATCH_CHUNK_SIZE - 4);
    firstBatchParticipants.forEach((uid) => buildNotifWrite(uid)(batch));

    await batch.commit();

    if (overflowParticipants.length > 0) {
      await commitBatchedWrites(overflowParticipants.map((uid) => buildNotifWrite(uid)));
    }

    const saved = await getDoc(drawRef);
    const drawResult = saved.data() as DrawResult;

    // Automatically record email outbox AND trigger server-side Email + WhatsApp congratulation dispatch
    try {
      const winnerSnap = await getDoc(doc(db, 'users', winningTicket.userId));
      const winnerProfile = winnerSnap.exists() ? (winnerSnap.data() as UserProfile) : null;
      let outboxId = '';
      if (winnerProfile?.email) {
        const queuedEmail = await sendDrawWinnerNotificationEmail({
          draw: drawResult,
          prize,
          winnerEmail: winnerProfile.email,
          winnerName: winnerProfile.displayName || winningTicket.buyerDisplayName,
          triggeredByUid: adminUid,
          testingMeta: drawTestingMeta,
        });
        outboxId = queuedEmail.outboxId;
      }

      const dispatchRes = await dispatchWinnerNotificationsServer({
        draw: drawResult,
        prize,
        winner: winnerProfile || {
          displayName: winningTicket.buyerDisplayName,
          email: '',
          phone: '',
          city: '',
        },
        adminEmail: SUPPORT_EMAIL,
        adminPhone: SUPPORT_PHONE_DISPLAY,
      });

      if (outboxId && dispatchRes.email.status === 'sent') {
        await updateDoc(doc(db, 'emailOutbox', outboxId), {
          status: 'sent',
          providerMessageId: (dispatchRes.email.messageId || outboxId).slice(0, 160),
          errorMessage: '',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (emailErr) {
      console.warn('Automatic winner Email/WhatsApp dispatch deferred:', emailErr);
    }

    // Cancel any leftover stray pending tickets for this completed prize
    try {
      const strayPendingSnap = await getDocs(
        query(
          collection(db, 'tickets'),
          where('prizeId', '==', prize.id),
          where('status', '==', 'pending')
        )
      );
      if (!strayPendingSnap.empty) {
        await commitBatchedWrites(
          strayPendingSnap.docs.map((tDoc) => (b) => {
            b.update(doc(db, 'tickets', tDoc.id), {
              status: 'cancelled',
              updatedAt: serverTimestamp(),
            });
          })
        );
      }
    } catch {
      // Non-blocking cleanup
    }

    return drawResult;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `draws/${drawId}`);
  }
}

export async function deleteWinnerAnnouncement(
  draw: DrawResult,
  adminUid: string,
  adminEmail: string
): Promise<{ prizeRevertedTo: Prize['status'] | null; deletedMediaCount: number }> {
  const drawRef = doc(db, 'draws', draw.id);
  const prizeRef = doc(db, 'prizes', draw.prizeId);
  const winningTicketRef = doc(db, 'tickets', draw.winningTicketId);

  try {
    const [prizeSnap, ticketSnap, linkedMediaSnap, otherDrawsSnap] = await Promise.all([
      getDoc(prizeRef),
      getDoc(winningTicketRef),
      getDocs(query(collection(db, 'winnerMedia'), where('drawId', '==', draw.id))),
      getDocs(query(collection(db, 'draws'), where('prizeId', '==', draw.prizeId))),
    ]);

    const hasOtherDrawForPrize = otherDrawsSnap.docs.some((d) => d.id !== draw.id);
    const batch = writeBatch(db);

    batch.delete(drawRef);

    let deletedMediaCount = 0;
    linkedMediaSnap.docs.forEach((mDoc) => {
      batch.delete(doc(db, 'winnerMedia', mDoc.id));
      deletedMediaCount += 1;
    });

    if (ticketSnap.exists()) {
      const ticketData = ticketSnap.data() as Ticket;
      if (ticketData.status === 'won') {
        batch.update(winningTicketRef, {
          status: 'confirmed',
          updatedAt: serverTimestamp(),
        });
      }
    }

    let prizeRevertedTo: Prize['status'] | null = null;
    if (prizeSnap.exists() && !hasOtherDrawForPrize) {
      const livePrize = prizeSnap.data() as Prize;
      if (livePrize.status === 'completed' || livePrize.drawStatus === 'completed') {
        const isSoldOut = livePrize.totalTickets > 0 && livePrize.soldTickets >= livePrize.totalTickets;
        const nextStatus: Prize['status'] = isSoldOut ? 'sold_out' : 'active';
        const nextDrawStatus: Prize['drawStatus'] = isSoldOut ? 'scheduled' : 'pending';
        prizeRevertedTo = nextStatus;

        batch.update(prizeRef, {
          status: nextStatus,
          drawStatus: nextDrawStatus,
          pendingTickets: isSoldOut ? 0 : livePrize.pendingTickets,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: 'DELETE_WINNER_ANNOUNCEMENT',
      targetType: 'draw',
      targetId: draw.id,
      details: `Deleted winner announcement for "${draw.prizeTitle}" (Ticket ${draw.winningTicketNumber}, Winner: ${draw.winnerDisplayName})${prizeRevertedTo ? ` · Prize reverted to ${prizeRevertedTo}` : ''}${deletedMediaCount > 0 ? ` · Removed ${deletedMediaCount} linked media item(s)` : ''}.`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    return { prizeRevertedTo, deletedMediaCount };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `draws/${draw.id}`);
  }
}

async function notifyTicketHoldersOfDrawSchedule(
  prizeId: string,
  prizeTitle: string,
  scheduledIso: string
): Promise<void> {
  void notifyLiveDrawScheduleSync(prizeId);
  if (!prizeId || !scheduledIso) return;
  try {
    const parsed = new Date(scheduledIso);
    if (Number.isNaN(parsed.getTime())) return;
    const formattedSchedule = parsed.toLocaleString('en-PK', {
      timeZone: 'Asia/Karachi',
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    const ticketsSnap = await getDocs(
      query(
        collection(db, 'tickets'),
        where('prizeId', '==', prizeId),
        where('status', '==', 'confirmed')
      )
    );
    const holderIds = new Set<string>();
    ticketsSnap.forEach((docSnap) => {
      const t = docSnap.data() as Ticket;
      if (t?.userId) holderIds.add(t.userId);
    });
    if (holderIds.size === 0) return;

    await commitBatchedWrites(
      Array.from(holderIds).map((holderId) => (batch) => {
        const notifId = generateId('ntf');
        batch.set(doc(db, 'notifications', notifId), {
          id: notifId,
          userId: holderId,
          title: 'Live Draw Countdown Started',
          message: `The live draw for ${prizeTitle} is scheduled for ${formattedSchedule} PKT. Your countdown is live — the Live Draw screen will open automatically at zero.`.slice(
            0,
            500
          ),
          type: 'draw_scheduled' as NotificationType,
          prizeId,
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      })
    );
  } catch {
    // Non-blocking notification dispatch
  }
}

export async function setPrizeLiveDrawStatus(
  prizeId: string,
  nextDrawStatus: 'live' | 'scheduled' | 'pending'
): Promise<void> {
  const prizeRef = doc(db, 'prizes', prizeId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(prizeRef);
      if (!snap.exists()) return;
      const livePrize = snap.data() as Prize;
      if (livePrize.status === 'completed' || livePrize.drawStatus === 'completed') {
        return;
      }
      if (livePrize.drawStatus === nextDrawStatus) return;
      tx.update(prizeRef, {
        drawStatus: nextDrawStatus,
        updatedAt: serverTimestamp(),
      });
    });
    void notifyLiveDrawScheduleSync(prizeId);
  } catch {
    // Non-blocking Firestore live flag update
  }
}

export async function updatePrizeDrawSchedule(
  prize: Prize,
  drawScheduledAtIso: string,
  adminUid: string,
  adminEmail: string
): Promise<string> {
  const parsed = new Date(drawScheduledAtIso);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Please choose a valid announcement date and time.');
  }
  const normalizedIso = parsed.toISOString();
  if (normalizedIso.length > 64) {
    throw new Error('Announcement schedule format is invalid.');
  }

  const prizeRef = doc(db, 'prizes', prize.id);
  const logId = generateId('audit');
  const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
  let prizeTitleForNotif = prize.title;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(prizeRef);
      if (!snap.exists()) {
        throw new Error('Prize record not found.');
      }
      const livePrize = snap.data() as Prize;
      prizeTitleForNotif = livePrize.title || prize.title;
      if (livePrize.status === 'completed' || livePrize.drawStatus === 'completed') {
        throw new Error('This draw has already completed and its date can no longer be changed.');
      }
      const nextStatus: Prize['status'] =
        livePrize.status === 'sold_out' ? 'draw_scheduled' : livePrize.status;
      const nextDrawStatus: Prize['drawStatus'] =
        livePrize.drawStatus === 'live' ? 'live' : 'scheduled';

      tx.update(prizeRef, {
        drawScheduledAt: normalizedIso,
        drawStatus: nextDrawStatus,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: 'draw_schedule_updated',
        targetType: 'prize',
        targetId: prize.id,
        details: `Updated announcement date for "${livePrize.title}" (${livePrize.code}) to ${normalizedIso}`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      });
    });
    void notifyTicketHoldersOfDrawSchedule(prize.id, prizeTitleForNotif, normalizedIso);
    return normalizedIso;
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `prizes/${prize.id}`);
  }
}

export async function reconcilePrizePendingTickets(
  prize: Prize,
  adminUid: string,
  adminEmail: string
): Promise<{
  previousPending: number;
  nextPending: number;
  pendingPaymentsCount: number;
  soldTickets: number;
}> {
  const prizeRef = doc(db, 'prizes', prize.id);
  try {
    const [prizeSnap, pendingPaymentsSnap, prizeTicketsSnap] = await Promise.all([
      getDoc(prizeRef),
      getDocs(
        query(
          collection(db, 'payments'),
          where('prizeId', '==', prize.id),
          where('status', '==', 'pending')
        )
      ),
      getDocs(query(collection(db, 'tickets'), where('prizeId', '==', prize.id))),
    ]);

    if (!prizeSnap.exists()) {
      throw new Error('Prize record not found.');
    }

    const livePrize = prizeSnap.data() as Prize;
    const previousPending = Number(livePrize.pendingTickets || 0);
    const pendingPaymentsList = pendingPaymentsSnap.docs.map((d) => d.data() as Payment);
    const allTickets = prizeTicketsSnap.docs.map((d) => d.data() as Ticket);

    const confirmedTicketCount = allTickets.filter(
      (t) => t.status === 'confirmed' || t.status === 'won'
    ).length;
    const reconciledSold = Math.min(
      livePrize.totalTickets,
      Math.max(Number(livePrize.soldTickets || 0), confirmedTicketCount)
    );
    const isClosedOrFull =
      livePrize.status === 'completed' ||
      livePrize.drawStatus === 'completed' ||
      livePrize.status === 'sold_out' ||
      reconciledSold >= livePrize.totalTickets;

    if (isClosedOrFull) {
      // Release any stray pending payments (auto-refunds wallet orders safely)
      for (const pay of pendingPaymentsList) {
        try {
          await rejectPaymentAndReleaseTickets(
            pay,
            'Auto-released because this prize is already sold out or completed.',
            adminUid,
            adminEmail
          );
        } catch {
          // Continue clearing stale counters even if payment already changed
        }
      }

      // Clear any remaining orphaned pending/cancelled unpaid ticket documents
      const strayPendingTickets = allTickets.filter(
        (t) => t.status === 'pending' || t.status === 'cancelled'
      );
      if (strayPendingTickets.length > 0) {
        await commitBatchedWrites(
          strayPendingTickets.map((t) => (b) => {
            b.delete(doc(db, 'tickets', t.id));
          })
        );
      }

      await updateDoc(prizeRef, {
        soldTickets: reconciledSold,
        pendingTickets: 0,
        status:
          livePrize.status === 'completed' || livePrize.drawStatus === 'completed'
            ? 'completed'
            : reconciledSold >= livePrize.totalTickets
              ? 'sold_out'
              : livePrize.status,
        drawStatus:
          livePrize.status === 'completed' || livePrize.drawStatus === 'completed'
            ? 'completed'
            : reconciledSold >= livePrize.totalTickets
              ? 'scheduled'
              : livePrize.drawStatus,
        updatedAt: serverTimestamp(),
      });

      if (previousPending !== 0 || reconciledSold !== livePrize.soldTickets) {
        const logId = generateId('log');
        await setDoc(doc(db, 'auditLogs', logId), {
          id: logId,
          actorId: adminUid,
          actorEmail: adminEmail.slice(0, 160),
          action: 'RECONCILE_PENDING_TICKETS',
          targetType: 'prize',
          targetId: livePrize.id,
          details: `Cleared stale pendingTickets (${previousPending} -> 0) on sold/completed prize "${livePrize.title}" (confirmed sold: ${reconciledSold}/${livePrize.totalTickets}).`.slice(
            0,
            500
          ),
          createdAt: serverTimestamp(),
        });
      }

      return {
        previousPending,
        nextPending: 0,
        pendingPaymentsCount: 0,
        soldTickets: reconciledSold,
      };
    }

    // Active prize: tickets are never reserved without verified payment, so pendingTickets is always 0
    const activePendingPaymentIds = new Set(pendingPaymentsList.map((p) => p.id));
    const orphanedPendingTickets = allTickets.filter(
      (t) =>
        t.status === 'cancelled' ||
        (t.status === 'pending' && !activePendingPaymentIds.has(t.paymentId))
    );
    if (orphanedPendingTickets.length > 0) {
      await commitBatchedWrites(
        orphanedPendingTickets.map((t) => (b) => {
          b.delete(doc(db, 'tickets', t.id));
        })
      );
    }

    const nextPending = 0;

    if (nextPending !== previousPending || reconciledSold !== livePrize.soldTickets) {
      await updateDoc(prizeRef, {
        soldTickets: reconciledSold,
        pendingTickets: 0,
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'RECONCILE_PENDING_TICKETS',
        targetType: 'prize',
        targetId: livePrize.id,
        details: `Cleared unverified reserved ticket count on "${livePrize.title}": pendingTickets ${previousPending} -> 0, soldTickets ${livePrize.soldTickets} -> ${reconciledSold}.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      });
    }

    return {
      previousPending,
      nextPending,
      pendingPaymentsCount: pendingPaymentsList.length,
      soldTickets: reconciledSold,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `prizes/${prize.id}`);
  }
}

export async function createOrUpdatePrize(
  input: {
    id?: string;
    code: string;
    title: string;
    description: string;
    category: string;
    imageUrl: string;
    prizeValuePkr: number;
    ticketPricePkr: number;
    totalTickets: number;
    maxTicketsPerUser: number;
    drawScheduledAt?: string;
    status?: Prize['status'];
    drawStatus?: Prize['drawStatus'];
    isDisabled?: boolean;
  },
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const cleanCode = input.code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const cleanTitle = input.title.trim().slice(0, 140);
  const cleanDesc = input.description.trim().slice(0, 2000);
  const cleanCategory = input.category.trim().slice(0, 50);
  const prizeValuePkr = Math.round(Number(input.prizeValuePkr));
  const ticketPricePkr = Math.round(Number(input.ticketPricePkr));
  const totalTickets = Math.floor(Number(input.totalTickets));
  const maxTicketsPerUser = Math.floor(Number(input.maxTicketsPerUser));

  if (cleanCode.length < 2) {
    throw new Error('Prize code must contain at least 2 alphanumeric characters (A-Z, 0-9).');
  }
  if (cleanTitle.length < 3) {
    throw new Error('Prize name must be at least 3 characters.');
  }
  if (cleanDesc.length < 10) {
    throw new Error('Prize description must be at least 10 characters.');
  }
  if (cleanCategory.length < 2) {
    throw new Error('Category must be at least 2 characters.');
  }
  if (!Number.isFinite(prizeValuePkr) || prizeValuePkr < 100) {
    throw new Error('Prize value must equate to at least PKR 100.');
  }
  if (!Number.isFinite(ticketPricePkr) || ticketPricePkr < 10) {
    throw new Error('Ticket price must equate to at least PKR 10.');
  }
  if (!Number.isFinite(totalTickets) || totalTickets < 1 || totalTickets > 100000) {
    throw new Error('Total tickets must be between 1 and 100,000.');
  }
  if (!Number.isFinite(maxTicketsPerUser) || maxTicketsPerUser < 1 || maxTicketsPerUser > totalTickets) {
    throw new Error(`Max tickets per customer must be between 1 and ${totalTickets}.`);
  }

  const cleanImageUrl = input.imageUrl.trim();
  if (!cleanImageUrl) {
    throw new Error('Please upload or enter a prize photo URL.');
  }
  if (cleanImageUrl.length > 100000) {
    throw new Error(
      'Prize photo data exceeds the 100 KB storage limit. Use "Upload Prize Photo" so it is compressed cleanly.'
    );
  }

  const isEdit = Boolean(input.id);
  const prizeId = input.id || generateId('prz');
  const prizeRef = doc(db, 'prizes', prizeId);

  try {
    if (!isEdit) {
      await setDoc(prizeRef, {
        id: prizeId,
        code: cleanCode,
        title: cleanTitle,
        description: cleanDesc,
        category: cleanCategory,
        imageUrl: cleanImageUrl,
        prizeValuePkr,
        ticketPricePkr,
        totalTickets,
        maxTicketsPerUser,
        soldTickets: 0,
        pendingTickets: 0,
        collectedAmountPkr: 0,
        nextSequenceNumber: 1,
        status: 'active',
        drawStatus: input.drawScheduledAt ? 'scheduled' : 'pending',
        drawScheduledAt: input.drawScheduledAt || '',
        isDisabled: Boolean(input.isDisabled),
        createdBy: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingSnap = await getDoc(prizeRef);
      let nextStatus = input.status || 'active';
      let nextDrawStatus = input.drawStatus || (input.drawScheduledAt ? 'scheduled' : 'pending');
      let nextIsDisabled = Boolean(input.isDisabled);
      let previousSchedule = '';
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as Prize;
        previousSchedule = existingData.drawScheduledAt || '';
        const reservedCount = (existingData.soldTickets || 0) + (existingData.pendingTickets || 0);
        if (totalTickets < reservedCount) {
          throw new Error(
            `Total tickets cannot be reduced below ${reservedCount} (sold + pending tickets).`
          );
        }
        if (existingData.status === 'completed' || existingData.drawStatus === 'completed') {
          nextStatus = 'completed';
          nextDrawStatus = 'completed';
          nextIsDisabled = true;
        } else {
          if (existingData.drawStatus === 'live' && !input.drawStatus) {
            nextDrawStatus = 'live';
          }
          if (typeof input.isDisabled !== 'boolean') {
            nextIsDisabled = Boolean(existingData.isDisabled);
          }
        }
      }
      await updateDoc(prizeRef, {
        code: cleanCode,
        title: cleanTitle,
        description: cleanDesc,
        category: cleanCategory,
        imageUrl: cleanImageUrl,
        prizeValuePkr,
        ticketPricePkr,
        totalTickets,
        maxTicketsPerUser,
        drawScheduledAt: input.drawScheduledAt ?? '',
        drawStatus: nextDrawStatus,
        status: nextStatus,
        isDisabled: nextIsDisabled,
        updatedAt: serverTimestamp(),
      });
      if (input.drawScheduledAt && input.drawScheduledAt !== previousSchedule) {
        void notifyTicketHoldersOfDrawSchedule(prizeId, cleanTitle, input.drawScheduledAt);
      } else {
        void notifyLiveDrawScheduleSync(prizeId);
      }
    }

    if (!isEdit) {
      void notifyLiveDrawScheduleSync(prizeId);
    }

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: isEdit ? 'UPDATE_PRIZE' : 'CREATE_PRIZE',
      targetType: 'prize',
      targetId: prizeId,
      details: `${isEdit ? 'Updated' : 'Created'} prize "${cleanTitle}" (PKR ${ticketPricePkr}/ticket, ${totalTickets} tickets).`.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `prizes/${prizeId}`);
  }
}

export async function setPrizeDisabledByAdmin(
  prize: Prize,
  disabled: boolean,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  if (!disabled && (prize.status === 'completed' || prize.drawStatus === 'completed')) {
    throw new Error(
      'Winner-announced prizes are automatically disabled. Use "Edit & Relaunch" to publish a fresh active campaign.'
    );
  }

  const prizeRef = doc(db, 'prizes', prize.id);
  try {
    const batch = writeBatch(db);
    batch.update(prizeRef, {
      isDisabled: disabled,
      updatedAt: serverTimestamp(),
    });

    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: disabled ? 'DISABLE_PRIZE' : 'ENABLE_PRIZE',
      targetType: 'prize',
      targetId: prize.id,
      details: `${disabled ? 'Disabled' : 'Enabled'} prize "${prize.title}" (${prize.code}).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `prizes/${prize.id}`);
  }
}

export async function deletePrizeByAdmin(
  prize: Pick<Prize, 'id' | 'title'> &
    Partial<Pick<Prize, 'status' | 'soldTickets' | 'pendingTickets'>>,
  adminUid: string,
  adminEmail: string
): Promise<{
  deletedDrawsCount: number;
  deletedTicketsCount: number;
  deletedMediaCount: number;
}> {
  const prizeRef = doc(db, 'prizes', prize.id);
  try {
    const [prizeSnap, drawsSnap, ticketsSnap, limitsSnap, notifsSnap] = await Promise.all([
      getDoc(prizeRef),
      getDocs(query(collection(db, 'draws'), where('prizeId', '==', prize.id))),
      getDocs(query(collection(db, 'tickets'), where('prizeId', '==', prize.id))),
      getDocs(query(collection(db, 'userPrizeLimits'), where('prizeId', '==', prize.id))),
      getDocs(query(collection(db, 'notifications'), where('prizeId', '==', prize.id))),
    ]);

    const mediaRefsToDelete: ReturnType<typeof doc>[] = [];
    for (const dDoc of drawsSnap.docs) {
      const mediaSnap = await getDocs(
        query(collection(db, 'winnerMedia'), where('drawId', '==', dDoc.id))
      );
      mediaSnap.docs.forEach((mDoc) => {
        mediaRefsToDelete.push(doc(db, 'winnerMedia', mDoc.id));
      });
    }

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

    mediaRefsToDelete.forEach((mRef) => {
      writeOps.push((b) => b.delete(mRef));
    });
    drawsSnap.docs.forEach((dDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'draws', dDoc.id)));
    });
    ticketsSnap.docs.forEach((tDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'tickets', tDoc.id)));
    });
    limitsSnap.docs.forEach((lDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'userPrizeLimits', lDoc.id)));
    });
    notifsSnap.docs.forEach((nDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'notifications', nDoc.id)));
    });
    if (prizeSnap.exists()) {
      writeOps.push((b) => b.delete(prizeRef));
    }

    const statusLabel = prize.status || (prizeSnap.exists() ? (prizeSnap.data() as Prize).status : 'archived');
    const logId = generateId('log');
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'DELETE_PRIZE',
        targetType: 'prize',
        targetId: prize.id,
        details: `Deleted ${statusLabel} prize "${prize.title}" · Removed ${drawsSnap.size} draw(s), ${ticketsSnap.size} ticket(s), ${mediaRefsToDelete.length} winner media item(s).`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedDrawsCount: drawsSnap.size,
      deletedTicketsCount: ticketsSnap.size,
      deletedMediaCount: mediaRefsToDelete.length,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `prizes/${prize.id}`);
  }
}

export async function deletePrizeIfUnsold(
  prize: Prize,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  await deletePrizeByAdmin(prize, adminUid, adminEmail);
}

export async function deleteSoldTicketRecordByAdmin(
  ticket: Ticket,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const ticketRef = doc(db, 'tickets', ticket.id);
  const prizeRef = doc(db, 'prizes', ticket.prizeId);
  const limitRef = doc(db, 'userPrizeLimits', `${ticket.userId}_${ticket.prizeId}`);
  try {
    const [ticketSnap, prizeSnap, limitSnap, drawsSnap] = await Promise.all([
      getDoc(ticketRef),
      getDoc(prizeRef),
      getDoc(limitRef),
      getDocs(query(collection(db, 'draws'), where('prizeId', '==', ticket.prizeId))),
    ]);

    const prizeExists = prizeSnap.exists();
    const livePrize = prizeExists ? (prizeSnap.data() as Prize) : undefined;
    const winnerAnnounced =
      !prizeExists ||
      livePrize!.status === 'completed' ||
      livePrize!.drawStatus === 'completed' ||
      !drawsSnap.empty ||
      ticket.status === 'won';

    if (!winnerAnnounced) {
      throw new Error(
        'Sold ticket history can only be cleared after the winner is announced for this prize.'
      );
    }

    const batch = writeBatch(db);
    if (ticketSnap.exists()) {
      batch.delete(ticketRef);
    }

    if (limitSnap.exists()) {
      const limitData = limitSnap.data() as { ticketCount?: number };
      const nextCount = Math.max(0, (limitData.ticketCount ?? 0) - 1);
      if (nextCount === 0) {
        batch.delete(limitRef);
      } else {
        batch.update(limitRef, {
          ticketCount: nextCount,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: 'DELETE_SOLD_TICKET',
      targetType: 'ticket',
      targetId: ticket.id,
      details: `Cleared post-winner sold ticket ${ticket.ticketNumber} (${ticket.buyerDisplayName}) for "${ticket.prizeTitle}".`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `tickets/${ticket.id}`);
  }
}

export async function restoreSoldTicketByAdmin(
  ticket: Ticket,
  adminUid: string,
  adminEmail: string
): Promise<{
  restoredToAvailable: boolean;
  refundedToWallet: boolean;
  reopenedPrize: boolean;
}> {
  const ticketRef = doc(db, 'tickets', ticket.id);
  const prizeRef = doc(db, 'prizes', ticket.prizeId);
  const limitRef = doc(db, 'userPrizeLimits', `${ticket.userId}_${ticket.prizeId}`);
  const paymentRef = ticket.paymentId ? doc(db, 'payments', ticket.paymentId) : null;
  const buyerRef = doc(db, 'users', ticket.userId);

  try {
    // Prevent restoring tickets from an already-completed draw with an announced winner
    const drawsSnap = await getDocs(
      query(collection(db, 'draws'), where('prizeId', '==', ticket.prizeId))
    );
    if (!drawsSnap.empty || ticket.status === 'won') {
      throw new Error(
        'Cannot restore a ticket after the prize winner has already been announced. Use Delete to clear completed history.'
      );
    }

    let refundedToWallet = false;
    let reopenedPrize = false;

    await runTransaction(db, async (tx) => {
      const [ticketSnap, prizeSnap, limitSnap, paymentSnap, buyerSnap] = await Promise.all([
        tx.get(ticketRef),
        tx.get(prizeRef),
        tx.get(limitRef),
        paymentRef ? tx.get(paymentRef) : Promise.resolve(null),
        tx.get(buyerRef),
      ]);

      if (!ticketSnap.exists()) {
        throw new Error('Ticket record no longer exists.');
      }

      const liveTicket = ticketSnap.data() as Ticket;
      if (liveTicket.status !== 'confirmed') {
        throw new Error('Only confirmed sold tickets can be restored back to available inventory.');
      }

      if (!prizeSnap.exists()) {
        throw new Error('Associated prize campaign was not found.');
      }

      const livePrize = prizeSnap.data() as Prize;
      if (livePrize.status === 'completed' || livePrize.drawStatus === 'completed') {
        throw new Error(
          'Cannot restore a ticket on a completed draw. Use Delete to clear completed history.'
        );
      }

      const nextSoldTickets = Math.max(0, (livePrize.soldTickets || 0) - 1);
      const nextCollectedPkr = Math.max(
        0,
        (livePrize.collectedAmountPkr || 0) - (liveTicket.pricePkr || 0)
      );

      const wasSoldOutOrScheduled =
        livePrize.status === 'sold_out' ||
        livePrize.status === 'draw_scheduled' ||
        livePrize.drawStatus === 'scheduled';
      const shouldReopen = wasSoldOutOrScheduled && nextSoldTickets < livePrize.totalTickets;
      reopenedPrize = shouldReopen;

      // 1. Delete the sold ticket document so it leaves the draw pool & customer entries
      tx.delete(ticketRef);

      // 2. Restore +1 ticket to available prize inventory (and reopen prize if it had sold out)
      tx.update(prizeRef, {
        soldTickets: nextSoldTickets,
        collectedAmountPkr: nextCollectedPkr,
        ...(shouldReopen
          ? {
              status: 'active',
              drawStatus: 'pending',
              drawScheduledAt: '',
            }
          : {}),
        updatedAt: serverTimestamp(),
      });

      // 3. Restore buyer's per-prize ticket limit quota
      if (limitSnap.exists()) {
        const limitData = limitSnap.data() as { ticketCount?: number };
        const nextCount = Math.max(0, (limitData.ticketCount ?? 0) - 1);
        if (nextCount === 0) {
          tx.delete(limitRef);
        } else {
          tx.update(limitRef, {
            ticketCount: nextCount,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 4. If originally paid from QismatDraw Wallet, refund the ticket price back to buyer's wallet
      const livePayment = paymentSnap && paymentSnap.exists() ? (paymentSnap.data() as Payment) : null;
      if (
        livePayment &&
        livePayment.method === 'wallet' &&
        buyerSnap.exists() &&
        liveTicket.pricePkr > 0
      ) {
        const currentWallet = Number((buyerSnap.data() as UserProfile).walletBalancePkr || 0);
        const nextWallet = currentWallet + liveTicket.pricePkr;
        tx.update(buyerRef, {
          walletBalancePkr: nextWallet,
          updatedAt: serverTimestamp(),
        });
        const wtxId = generateId('wtx');
        tx.set(doc(db, 'walletTransactions', wtxId), {
          id: wtxId,
          userId: liveTicket.userId,
          type: 'refund',
          amountPkr: liveTicket.pricePkr,
          balanceBeforePkr: currentWallet,
          balanceAfterPkr: nextWallet,
          referenceId: liveTicket.ticketNumber,
          description: `Wallet refund for restored ticket ${liveTicket.ticketNumber} (${livePrize.title})`.slice(
            0,
            300
          ),
          actorId: adminUid,
          createdAt: serverTimestamp(),
        });
        refundedToWallet = true;
      }

      // 5. Notify buyer
      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: liveTicket.userId,
        title: refundedToWallet
          ? 'Ticket Restored — Refunded to Wallet'
          : 'Ticket Restored by Admin',
        message: refundedToWallet
          ? `Your ticket ${liveTicket.ticketNumber} for ${livePrize.title} was restored by admin. PKR ${liveTicket.pricePkr.toLocaleString('en-PK')} has been refunded to your QismatDraw Wallet.`.slice(
              0,
              500
            )
          : `Your ticket ${liveTicket.ticketNumber} for ${livePrize.title} was restored back to available inventory by admin.`.slice(
              0,
              500
            ),
        type: 'payment_rejected' as NotificationType,
        prizeId: livePrize.id,
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 6. Append immutable audit log
      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'RESTORE_SOLD_TICKET',
        targetType: 'ticket',
        targetId: liveTicket.id,
        details: `Restored sold ticket ${liveTicket.ticketNumber} (${liveTicket.buyerDisplayName}) back to available pool for "${livePrize.title}"${refundedToWallet ? ` · Refunded PKR ${liveTicket.pricePkr} to Wallet` : ''}${shouldReopen ? ' · Reopened prize to Active' : ''}.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      });
    });

    return { restoredToAvailable: true, refundedToWallet, reopenedPrize };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `tickets/${ticket.id}`);
  }
}

export async function restoreAllActiveSoldTicketsByAdmin(
  ticketsToRestore: Ticket[],
  adminUid: string,
  adminEmail: string
): Promise<{
  restoredCount: number;
  refundedCount: number;
  reopenedPrizesCount: number;
}> {
  let restoredCount = 0;
  let refundedCount = 0;
  const reopenedPrizeIds = new Set<string>();

  for (const ticket of ticketsToRestore) {
    const res = await restoreSoldTicketByAdmin(ticket, adminUid, adminEmail);
    if (res.restoredToAvailable) restoredCount += 1;
    if (res.refundedToWallet) refundedCount += 1;
    if (res.reopenedPrize) reopenedPrizeIds.add(ticket.prizeId);
  }

  return {
    restoredCount,
    refundedCount,
    reopenedPrizesCount: reopenedPrizeIds.size,
  };
}

export async function deletePaymentHistoryByAdmin(
  payment: Payment,
  adminUid: string,
  adminEmail: string
): Promise<{ deletedTicketsCount: number }> {
  const paymentRef = doc(db, 'payments', payment.id);
  const prizeRef = doc(db, 'prizes', payment.prizeId);
  const limitRef = doc(db, 'userPrizeLimits', `${payment.userId}_${payment.prizeId}`);
  try {
    const [paymentSnap, prizeSnap, limitSnap, linkedTicketsSnap, drawsSnap] = await Promise.all([
      getDoc(paymentRef),
      getDoc(prizeRef),
      getDoc(limitRef),
      getDocs(query(collection(db, 'tickets'), where('paymentId', '==', payment.id))),
      getDocs(query(collection(db, 'draws'), where('prizeId', '==', payment.prizeId))),
    ]);

    const prizeExists = prizeSnap.exists();
    const livePrize = prizeExists ? (prizeSnap.data() as Prize) : undefined;
    const winnerAnnounced =
      !prizeExists ||
      livePrize!.status === 'completed' ||
      livePrize!.drawStatus === 'completed' ||
      !drawsSnap.empty;

    const isUnsuccessfulStatus =
      payment.status === 'rejected' ||
      payment.status === 'failed' ||
      payment.status === 'cancelled' ||
      payment.status === 'expired';

    if (!isUnsuccessfulStatus && !winnerAnnounced) {
      throw new Error(
        'Sold ticket and payment history can only be cleared after the winner is announced for this prize.'
      );
    }

    const linkedTickets = linkedTicketsSnap.docs.map((d) => d.data() as Ticket);
    const activeCountRemoved = linkedTickets.filter(
      (t) => t.status === 'confirmed' || t.status === 'won' || t.status === 'pending'
    ).length;

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
    linkedTicketsSnap.docs.forEach((tDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'tickets', tDoc.id)));
    });
    if (paymentSnap.exists()) {
      writeOps.push((b) => b.delete(paymentRef));
    }

    if (limitSnap.exists() && activeCountRemoved > 0) {
      const limitData = limitSnap.data() as { ticketCount?: number };
      const nextCount = Math.max(0, (limitData.ticketCount ?? 0) - activeCountRemoved);
      if (nextCount === 0) {
        writeOps.push((b) => b.delete(limitRef));
      } else {
        writeOps.push((b) =>
          b.update(limitRef, {
            ticketCount: nextCount,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    const logId = generateId('log');
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'DELETE_PAYMENT_HISTORY',
        targetType: 'payment',
        targetId: payment.id,
        details: `Cleared ${payment.status} payment history (${payment.transactionId}, ${payment.userName}) for "${payment.prizeTitle}" · Removed ${linkedTicketsSnap.size} linked ticket(s).`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);
    return { deletedTicketsCount: linkedTicketsSnap.size };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `payments/${payment.id}`);
  }
}

export async function clearAllSoldTicketHistoryByAdmin(
  adminUid: string,
  adminEmail: string
): Promise<{
  deletedTicketsCount: number;
  deletedPaymentsCount: number;
  keptActiveTicketsCount: number;
}> {
  try {
    const [ticketsSnap, paymentsSnap, prizesSnap, limitsSnap, drawsSnap] = await Promise.all([
      getDocs(collection(db, 'tickets')),
      getDocs(collection(db, 'payments')),
      getDocs(collection(db, 'prizes')),
      getDocs(collection(db, 'userPrizeLimits')),
      getDocs(collection(db, 'draws')),
    ]);

    const prizeById = new Map<string, Prize>();
    prizesSnap.docs.forEach((prDoc) => {
      const pr = prDoc.data() as Prize;
      prizeById.set(pr.id, pr);
    });

    const announcedPrizeIds = new Set<string>();
    drawsSnap.docs.forEach((dDoc) => {
      const draw = dDoc.data() as DrawResult;
      if (draw.prizeId) announcedPrizeIds.add(draw.prizeId);
    });
    prizeById.forEach((pr) => {
      if (pr.status === 'completed' || pr.drawStatus === 'completed') {
        announcedPrizeIds.add(pr.id);
      }
    });

    const isWinnerAnnouncedForPrize = (prizeId: string): boolean =>
      announcedPrizeIds.has(prizeId) || !prizeById.has(prizeId);

    const winningTicketIds = new Set<string>();
    const winningTicketNumbers = new Set<string>();
    drawsSnap.docs.forEach((dDoc) => {
      const draw = dDoc.data() as DrawResult;
      if (draw.winningTicketId) winningTicketIds.add(draw.winningTicketId);
      if (draw.winningTicketNumber) winningTicketNumbers.add(draw.winningTicketNumber.trim().toUpperCase());
    });

    const ticketsToDelete = ticketsSnap.docs.filter((d) => {
      const t = d.data() as Ticket;
      // Winning ticket records are permanently preserved and never deleted by ticket cleanup
      if (
        t.status === 'won' ||
        winningTicketIds.has(d.id) ||
        winningTicketNumbers.has(String(t.ticketNumber || '').trim().toUpperCase())
      ) {
        return false;
      }
      const isHistoricalStatus = t.status === 'confirmed' || t.status === 'cancelled';
      if (!isHistoricalStatus) return false;
      return isWinnerAnnouncedForPrize(t.prizeId);
    });
    const ticketsToDeleteIdSet = new Set(ticketsToDelete.map((d) => d.id));

    const keptActiveTicketsCount = ticketsSnap.docs.filter((d) => {
      const t = d.data() as Ticket;
      return t.status === 'confirmed' && !ticketsToDeleteIdSet.has(d.id);
    }).length;

    const paymentsToDelete = paymentsSnap.docs.filter((d) => {
      const p = d.data() as Payment;
      if (p.status === 'pending') return false;
      return isWinnerAnnouncedForPrize(p.prizeId);
    });

    if (ticketsToDelete.length === 0 && paymentsToDelete.length === 0) {
      throw new Error(
        'No winner-announced sold ticket history to clear. Sold tickets for active or upcoming draws remain protected until their winner is announced.'
      );
    }

    const remainingCountByLimitId = new Map<string, number>();
    ticketsSnap.docs.forEach((d) => {
      if (ticketsToDeleteIdSet.has(d.id)) return;
      const t = d.data() as Ticket;
      if (t.status === 'cancelled') return;
      const key = `${t.userId}_${t.prizeId}`;
      remainingCountByLimitId.set(key, (remainingCountByLimitId.get(key) ?? 0) + 1);
    });

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

    ticketsToDelete.forEach((tDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'tickets', tDoc.id)));
    });
    paymentsToDelete.forEach((pDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'payments', pDoc.id)));
    });

    // Only update/remove userPrizeLimits for prizes whose tickets were cleared
    const touchedLimitIds = new Set<string>();
    ticketsToDelete.forEach((tDoc) => {
      const t = tDoc.data() as Ticket;
      touchedLimitIds.add(`${t.userId}_${t.prizeId}`);
    });
    limitsSnap.docs.forEach((lDoc) => {
      if (!touchedLimitIds.has(lDoc.id)) return;
      const remaining = remainingCountByLimitId.get(lDoc.id) ?? 0;
      if (remaining === 0) {
        writeOps.push((b) => b.delete(doc(db, 'userPrizeLimits', lDoc.id)));
      } else {
        writeOps.push((b) =>
          b.update(doc(db, 'userPrizeLimits', lDoc.id), {
            ticketCount: remaining,
            updatedAt: serverTimestamp(),
          })
        );
      }
    });

    const logId = generateId('log');
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'CLEAR_SOLD_TICKET_HISTORY',
        targetType: 'ticket',
        targetId: 'winner_announced_sold_tickets',
        details: `Cleared post-winner sold ticket history: removed ${ticketsToDelete.length} ticket(s) and ${paymentsToDelete.length} payment record(s); kept ${keptActiveTicketsCount} active-draw sold ticket(s) protected.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedTicketsCount: ticketsToDelete.length,
      deletedPaymentsCount: paymentsToDelete.length,
      keptActiveTicketsCount,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'tickets');
  }
}

export const HISTORY_AUTO_CLEAR_DAYS = 7;
export const HISTORY_AUTO_CLEAR_MS = HISTORY_AUTO_CLEAR_DAYS * 24 * 60 * 60 * 1000;

function extractTimestampMillis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      const ms = maybeTs.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof maybeTs.seconds === 'number' && Number.isFinite(maybeTs.seconds)) {
      return maybeTs.seconds * 1000;
    }
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

interface PrizeAnnouncementState {
  prizeExists: boolean;
  isAnnounced: boolean;
  announcedAtMs: number | null;
}

async function buildPrizeAnnouncementMap(): Promise<Map<string, PrizeAnnouncementState>> {
  const map = new Map<string, PrizeAnnouncementState>();
  const [prizesSnap, drawsSnap] = await Promise.all([
    getDocs(collection(db, 'prizes')),
    getDocs(collection(db, 'draws')),
  ]);

  const drawAnnouncedByPrize = new Map<string, number>();
  drawsSnap.docs.forEach((d) => {
    const draw = d.data() as DrawResult;
    if (!draw.prizeId) return;
    const ms =
      extractTimestampMillis(draw.executedAt) ??
      extractTimestampMillis(draw.createdAt) ??
      extractTimestampMillis(draw.updatedAt);
    if (ms !== null) {
      const prev = drawAnnouncedByPrize.get(draw.prizeId);
      if (prev === undefined || ms > prev) {
        drawAnnouncedByPrize.set(draw.prizeId, ms);
      }
    }
  });

  prizesSnap.docs.forEach((d) => {
    const prize = d.data() as Prize;
    const drawMs = drawAnnouncedByPrize.get(prize.id) ?? null;
    const isCompletedOrCancelled =
      prize.status === 'completed' ||
      prize.drawStatus === 'completed' ||
      prize.status === 'cancelled';
    const isAnnounced = isCompletedOrCancelled || drawMs !== null;
    const prizeUpdatedMs = isCompletedOrCancelled ? extractTimestampMillis(prize.updatedAt) : null;
    let announcedAtMs: number | null = null;
    if (drawMs !== null && prizeUpdatedMs !== null) {
      // Align with Firestore server-side prize.updatedAt check to prevent boundary clock-skew errors
      announcedAtMs = Math.max(drawMs, prizeUpdatedMs);
    } else {
      announcedAtMs = prizeUpdatedMs ?? drawMs;
    }
    map.set(prize.id, {
      prizeExists: true,
      isAnnounced,
      announcedAtMs,
    });
  });

  // Draws whose prize doc was later removed
  drawAnnouncedByPrize.forEach((drawMs, prizeId) => {
    if (!map.has(prizeId)) {
      map.set(prizeId, {
        prizeExists: false,
        isAnnounced: true,
        announcedAtMs: drawMs,
      });
    }
  });

  return map;
}

function shouldAutoClearPayment(
  payment: Payment,
  cutoffMs: number,
  announcementMap: Map<string, PrizeAnnouncementState>
): boolean {
  const isPending = payment.status === 'pending' || payment.status === 'processing';
  const createdMs =
    extractTimestampMillis(payment.createdAt) ?? extractTimestampMillis(payment.updatedAt);

  if (isPending) {
    return false;
  }

  const isUnsuccessful =
    payment.status === 'failed' ||
    payment.status === 'cancelled' ||
    payment.status === 'expired' ||
    payment.status === 'rejected';

  const info = payment.prizeId ? announcementMap.get(payment.prizeId) : undefined;

  if (info && info.prizeExists) {
    if (info.isAnnounced) {
      if (info.announcedAtMs !== null && info.announcedAtMs <= cutoffMs) {
        return true;
      }
      return isUnsuccessful && createdMs !== null && createdMs <= cutoffMs;
    }
    // Prize draw has not been announced yet: keep paid/verified receipts until 1 week after announcement
    return isUnsuccessful && createdMs !== null && createdMs <= cutoffMs;
  }

  if (info && info.isAnnounced && info.announcedAtMs !== null) {
    return info.announcedAtMs <= cutoffMs && createdMs !== null && createdMs <= cutoffMs;
  }

  // Fallback for payments without an existing prize document
  return createdMs !== null && createdMs <= cutoffMs;
}

function shouldAutoClearAlert(
  notification: AppNotification,
  cutoffMs: number,
  announcementMap: Map<string, PrizeAnnouncementState>
): boolean {
  const createdMs =
    extractTimestampMillis(notification.createdAt) ??
    extractTimestampMillis(notification.updatedAt);

  const info = notification.prizeId ? announcementMap.get(notification.prizeId) : undefined;

  if (info && info.prizeExists) {
    if (info.isAnnounced) {
      return info.announcedAtMs !== null && info.announcedAtMs <= cutoffMs;
    }
    // Prize draw has not been announced yet: keep active draw alerts until 1 week after announcement
    if (notification.type === 'payment_rejected') {
      return createdMs !== null && createdMs <= cutoffMs;
    }
    return false;
  }

  if (info && info.isAnnounced && info.announcedAtMs !== null) {
    return info.announcedAtMs <= cutoffMs;
  }

  return createdMs !== null && createdMs <= cutoffMs;
}

export async function clearPaymentHistoryByAdmin(
  adminUid: string,
  adminEmail: string,
  options?: {
    olderThanDays?: number;
    scopeUserId?: string;
    isAuto?: boolean;
  }
): Promise<{
  deletedPaymentsCount: number;
  keptPendingCount: number;
  totalDeleted: number;
}> {
  const olderThanDays = options?.olderThanDays;
  const scopeUserId = options?.scopeUserId?.trim() || '';
  const isAuto = Boolean(options?.isAuto);
  const cutoffMs =
    typeof olderThanDays === 'number' && olderThanDays > 0
      ? Date.now() - olderThanDays * 24 * 60 * 60 * 1000
      : null;

  try {
    const [paymentsSnap, announcementMap] = await Promise.all([
      scopeUserId
        ? getDocs(query(collection(db, 'payments'), where('userId', '==', scopeUserId)))
        : getDocs(collection(db, 'payments')),
      cutoffMs !== null
        ? buildPrizeAnnouncementMap()
        : Promise.resolve(new Map<string, PrizeAnnouncementState>()),
    ]);

    let keptPendingCount = 0;

    const paymentsToDelete = paymentsSnap.docs.filter((d) => {
      const p = d.data() as Payment;
      const isPending = p.status === 'pending' || p.status === 'processing';
      if (cutoffMs !== null) {
        if (isPending) {
          keptPendingCount += 1;
          return false;
        }
        return shouldAutoClearPayment(p, cutoffMs, announcementMap);
      }
      if (isPending) {
        // Protect live active checkouts (< 15 minutes old) during manual history clear
        const createdMs = extractTimestampMillis(p.createdAt);
        if (createdMs !== null && Date.now() - createdMs < 15 * 60 * 1000) {
          keptPendingCount += 1;
          return false;
        }
      }
      return true;
    });

    if (paymentsToDelete.length === 0) {
      return {
        deletedPaymentsCount: 0,
        keptPendingCount,
        totalDeleted: 0,
      };
    }

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
    paymentsToDelete.forEach((pDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'payments', pDoc.id)));
    });

    const logId = generateId('log');
    const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: isAuto ? 'AUTO_CLEAR_PAYMENT_HISTORY' : 'CLEAR_PAYMENT_HISTORY',
        targetType: 'payment',
        targetId: scopeUserId || 'all_payment_history',
        details: `${
          isAuto
            ? `Auto-cleared (${olderThanDays ?? HISTORY_AUTO_CLEAR_DAYS}d post-announcement)`
            : 'Admin cleared'
        } ${paymentsToDelete.length} payment history record(s). Wallet payments and saved payment details preserved.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedPaymentsCount: paymentsToDelete.length,
      keptPendingCount,
      totalDeleted: paymentsToDelete.length,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'payments');
  }
}

export async function clearAlertsHistoryByAdmin(
  adminUid: string,
  adminEmail: string,
  options?: {
    olderThanDays?: number;
    scopeUserId?: string;
    isAuto?: boolean;
  }
): Promise<{
  deletedAlertsCount: number;
}> {
  const olderThanDays = options?.olderThanDays;
  const scopeUserId = options?.scopeUserId?.trim() || '';
  const isAuto = Boolean(options?.isAuto);
  const cutoffMs =
    typeof olderThanDays === 'number' && olderThanDays > 0
      ? Date.now() - olderThanDays * 24 * 60 * 60 * 1000
      : null;

  try {
    const [notifsSnap, announcementMap] = await Promise.all([
      scopeUserId
        ? getDocs(query(collection(db, 'notifications'), where('userId', '==', scopeUserId)))
        : getDocs(collection(db, 'notifications')),
      cutoffMs !== null
        ? buildPrizeAnnouncementMap()
        : Promise.resolve(new Map<string, PrizeAnnouncementState>()),
    ]);

    const notifsToDelete = notifsSnap.docs.filter((d) => {
      if (cutoffMs === null) return true;
      const n = d.data() as AppNotification;
      return shouldAutoClearAlert(n, cutoffMs, announcementMap);
    });

    if (notifsToDelete.length === 0) {
      return { deletedAlertsCount: 0 };
    }

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
    notifsToDelete.forEach((nDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'notifications', nDoc.id)));
    });

    const logId = generateId('log');
    const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: isAuto ? 'AUTO_CLEAR_ALERTS_HISTORY' : 'CLEAR_ALERTS_HISTORY',
        targetType: 'notification',
        targetId: scopeUserId || 'all_alerts_history',
        details: `${
          isAuto
            ? `Auto-cleared (${olderThanDays ?? HISTORY_AUTO_CLEAR_DAYS}d post-announcement)`
            : 'Admin cleared'
        } ${notifsToDelete.length} alert notification(s).`.slice(0, 500),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return { deletedAlertsCount: notifsToDelete.length };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'notifications');
  }
}

export async function clearAuditLogsByAdmin(): Promise<{
  deletedAuditLogsCount: number;
}> {
  try {
    let deletedAuditLogsCount = 0;
    const maxLoops = 25;

    for (let i = 0; i < maxLoops; i += 1) {
      const snap = await getDocs(
        query(collection(db, 'auditLogs'), limit(BATCH_CHUNK_SIZE))
      );
      if (snap.empty) {
        break;
      }

      const batch = writeBatch(db);
      snap.docs.forEach((logDoc) => {
        batch.delete(doc(db, 'auditLogs', logDoc.id));
      });
      await batch.commit();
      deletedAuditLogsCount += snap.size;

      if (snap.size < BATCH_CHUNK_SIZE) {
        break;
      }
    }

    return { deletedAuditLogsCount };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'auditLogs');
  }
}

export async function runAutomaticTicketHistoryCleanup(params: {
  actorUid: string;
  actorEmail: string;
  nowMs?: number;
  targetDrawId?: string;
}): Promise<{
  processedDrawsCount: number;
  deletedTicketsCount: number;
  skippedDrawsCount: number;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const safeEmail = (params.actorEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
  const STALE_LOCK_MS = 15 * 60 * 1000;

  let processedDrawsCount = 0;
  let deletedTicketsCount = 0;
  let skippedDrawsCount = 0;

  const [drawsSnap, prizesSnap] = await Promise.all([
    getDocs(collection(db, 'draws')),
    getDocs(collection(db, 'prizes')),
  ]);

  const prizeMap = new Map<string, Prize>();
  prizesSnap.docs.forEach((pDoc) => {
    const p = pDoc.data() as Prize;
    if (p.id) prizeMap.set(p.id, p);
  });

  for (const dDoc of drawsSnap.docs) {
    const draw = dDoc.data() as DrawResult;
    if (params.targetDrawId && draw.id !== params.targetDrawId) continue;

    const hasAnnouncement =
      draw.status === 'completed' &&
      Boolean(draw.id && draw.prizeId && draw.winningTicketId && draw.winningTicketNumber && draw.winnerUserId);
    if (!hasAnnouncement) {
      skippedDrawsCount += 1;
      continue;
    }

    if (draw.ticketCleanupStatus === 'completed') {
      skippedDrawsCount += 1;
      continue;
    }

    if (draw.ticketCleanupStatus === 'processing') {
      const lockAge = extractTimestampMillis(draw.updatedAt);
      if (lockAge !== null && nowMs - lockAge < STALE_LOCK_MS) {
        skippedDrawsCount += 1;
        continue;
      }
    }

    const prize = prizeMap.get(draw.prizeId);
    if (
      prize &&
      (prize.status === 'active' ||
        prize.status === 'sold_out' ||
        prize.status === 'draw_scheduled' ||
        prize.drawStatus === 'pending' ||
        prize.drawStatus === 'scheduled' ||
        prize.drawStatus === 'live')
    ) {
      skippedDrawsCount += 1;
      continue;
    }

    const announcedMs =
      extractTimestampMillis(draw.winnerAnnouncedAt) ??
      extractTimestampMillis(draw.executedAt) ??
      extractTimestampMillis(draw.createdAt);
    const cleanupAtMs =
      extractTimestampMillis(draw.ticketCleanupAt) ??
      (announcedMs !== null ? announcedMs + HISTORY_AUTO_CLEAR_MS : null);

    if (cleanupAtMs === null || nowMs < cleanupAtMs) {
      skippedDrawsCount += 1;
      continue;
    }

    const drawRef = doc(db, 'draws', draw.id);
    try {
      // Idempotent lock prevents duplicate concurrent execution
      await updateDoc(drawRef, {
        ticketCleanupStatus: 'processing',
        winningTicketPreserved: true,
        updatedAt: serverTimestamp(),
      });

      let deletedForDraw = 0;
      const normalizedWinnerSerial = String(draw.winningTicketNumber || '').trim().toUpperCase();

      for (let loop = 0; loop < 10; loop += 1) {
        const ticketsSnap = await getDocs(
          query(collection(db, 'tickets'), where('prizeId', '==', draw.prizeId), limit(400))
        );
        const deletableDocs = ticketsSnap.docs.filter((tDoc) => {
          const t = tDoc.data() as Ticket;
          if (t.prizeId !== draw.prizeId) return false;
          if (t.status === 'won') return false;
          if (tDoc.id === draw.winningTicketId) return false;
          if (String(t.ticketNumber || '').trim().toUpperCase() === normalizedWinnerSerial) return false;
          return true;
        });
        if (deletableDocs.length === 0) break;

        await commitBatchedWrites(
          deletableDocs.map((tDoc) => (b) => b.delete(doc(db, 'tickets', tDoc.id)))
        );
        deletedForDraw += deletableDocs.length;
        if (ticketsSnap.docs.length < 400) break;
      }

      const cleanedAtIso = new Date().toISOString();
      const totalCleaned = Number(draw.cleanedTicketCount || 0) + deletedForDraw;
      await updateDoc(drawRef, {
        ticketCleanupStatus: 'completed',
        cleanedTicketCount: totalCleaned,
        cleanedAt: cleanedAtIso,
        winningTicketPreserved: true,
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: params.actorUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: 'AUTO_CLEAN_NON_WINNING_TICKETS',
        targetType: 'draw',
        targetId: draw.id,
        details: `7-day cleanup removed ${deletedForDraw} non-winning ticket(s) for "${draw.prizeTitle}". Winning ticket ${draw.winningTicketNumber} (${draw.winnerDisplayName}) preserved permanently.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      }).catch(() => {});

      processedDrawsCount += 1;
      deletedTicketsCount += deletedForDraw;
    } catch (err) {
      await updateDoc(drawRef, {
        ticketCleanupStatus: 'pending',
        winningTicketPreserved: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      throw err;
    }
  }

  return {
    processedDrawsCount,
    deletedTicketsCount,
    skippedDrawsCount,
  };
}

export async function autoClearExpiredHistory(params: {
  actorUid: string;
  actorEmail: string;
  isAdmin: boolean;
  olderThanDays?: number;
}): Promise<{
  deletedPaymentsCount: number;
  deletedAlertsCount: number;
  deletedNonWinningTicketsCount?: number;
}> {
  const days = params.olderThanDays ?? HISTORY_AUTO_CLEAR_DAYS;
  if (params.isAdmin) {
    const [payRes, alertRes, ticketRes] = await Promise.all([
      clearPaymentHistoryByAdmin(params.actorUid, params.actorEmail, {
        olderThanDays: days,
        isAuto: true,
      }).catch(() => ({
        deletedPaymentsCount: 0,
        keptPendingCount: 0,
        totalDeleted: 0,
      })),
      clearAlertsHistoryByAdmin(params.actorUid, params.actorEmail, {
        olderThanDays: days,
        isAuto: true,
      }).catch(() => ({ deletedAlertsCount: 0 })),
      runAutomaticTicketHistoryCleanup({
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      }).catch(() => ({
        processedDrawsCount: 0,
        deletedTicketsCount: 0,
        skippedDrawsCount: 0,
      })),
    ]);
    return {
      deletedPaymentsCount: payRes.deletedPaymentsCount,
      deletedAlertsCount: alertRes.deletedAlertsCount,
      deletedNonWinningTicketsCount: ticketRes.deletedTicketsCount,
    };
  }

  // Regular user: automatically clear ONLY own payment history and alert messages 1 week (7 days) after draw announcement
  // Wallet payments (walletTopups, walletTransactions) and saved payment details are never touched
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000 - 60_000;
  let deletedPaymentsCount = 0;
  let deletedAlertsCount = 0;

  try {
    const [announcementMap, myPaymentsSnap, myNotifsSnap] = await Promise.all([
      buildPrizeAnnouncementMap(),
      getDocs(query(collection(db, 'payments'), where('userId', '==', params.actorUid))),
      getDocs(query(collection(db, 'notifications'), where('userId', '==', params.actorUid))),
    ]);

    const expiredPayments = myPaymentsSnap.docs.filter((d) =>
      shouldAutoClearPayment(d.data() as Payment, cutoffMs, announcementMap)
    );

    const expiredAlerts = myNotifsSnap.docs.filter((d) =>
      shouldAutoClearAlert(d.data() as AppNotification, cutoffMs, announcementMap)
    );

    // Execute per collection so a boundary rejection on one collection never blocks the other
    if (expiredPayments.length > 0) {
      await commitBatchedWrites(
        expiredPayments.map((pDoc) => (b) => b.delete(doc(db, 'payments', pDoc.id)))
      )
        .then(() => {
          deletedPaymentsCount = expiredPayments.length;
        })
        .catch(() => undefined);
    }

    if (expiredAlerts.length > 0) {
      await commitBatchedWrites(
        expiredAlerts.map((nDoc) => (b) => b.delete(doc(db, 'notifications', nDoc.id)))
      )
        .then(() => {
          deletedAlertsCount = expiredAlerts.length;
        })
        .catch(() => undefined);
    }
  } catch {
    // Non-blocking background maintenance
  }

  return {
    deletedPaymentsCount,
    deletedAlertsCount,
  };
}

export async function clearAllWinnerHistoryByAdmin(
  adminUid: string,
  adminEmail: string
): Promise<{
  deletedDrawsCount: number;
  deletedMediaCount: number;
  deletedNotificationsCount: number;
}> {
  try {
    const [drawsSnap, mediaSnap, wonTicketsSnap, prizesSnap, notifsSnap] = await Promise.all([
      getDocs(collection(db, 'draws')),
      getDocs(collection(db, 'winnerMedia')),
      getDocs(query(collection(db, 'tickets'), where('status', '==', 'won'))),
      getDocs(collection(db, 'prizes')),
      getDocs(collection(db, 'notifications')),
    ]);

    const winnerNotifs = notifsSnap.docs.filter((d) => {
      const nType = (d.data() as { type?: string }).type;
      return nType === 'winner_announced' || nType === 'claim_update';
    });

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

    mediaSnap.docs.forEach((mDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'winnerMedia', mDoc.id)));
    });
    drawsSnap.docs.forEach((dDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'draws', dDoc.id)));
    });
    winnerNotifs.forEach((nDoc) => {
      writeOps.push((b) => b.delete(doc(db, 'notifications', nDoc.id)));
    });
    wonTicketsSnap.docs.forEach((tDoc) => {
      writeOps.push((b) =>
        b.update(doc(db, 'tickets', tDoc.id), {
          status: 'confirmed',
          updatedAt: serverTimestamp(),
        })
      );
    });
    prizesSnap.docs.forEach((prDoc) => {
      const pr = prDoc.data() as Prize;
      if (pr.status === 'completed' || pr.drawStatus === 'completed') {
        const isSoldOut = pr.totalTickets > 0 && pr.soldTickets >= pr.totalTickets;
        writeOps.push((b) =>
          b.update(doc(db, 'prizes', pr.id), {
            status: isSoldOut ? 'sold_out' : 'active',
            drawStatus: isSoldOut ? 'scheduled' : 'pending',
            pendingTickets: isSoldOut ? 0 : pr.pendingTickets,
            updatedAt: serverTimestamp(),
          })
        );
      }
    });

    const logId = generateId('log');
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'CLEAR_WINNER_HISTORY',
        targetType: 'draw',
        targetId: 'all_winners',
        details: `Cleared all winner history: removed ${drawsSnap.size} draw record(s), ${mediaSnap.size} winner media item(s), and ${winnerNotifs.length} winner notification(s).`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedDrawsCount: drawsSnap.size,
      deletedMediaCount: mediaSnap.size,
      deletedNotificationsCount: winnerNotifs.length,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'draws');
  }
}

export async function updateDrawClaimStatus(
  draw: DrawResult,
  claimStatus: ClaimStatus,
  claimNotes: string,
  actorUid: string,
  actorEmail: string,
  isAdminActor: boolean,
  winnerFullName?: string
): Promise<void> {
  try {
    const updatePayload: Record<string, unknown> = {
      claimStatus,
      claimNotes: claimNotes.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    };
    const cleanedWinnerFullName = String(winnerFullName || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
    if (
      isAdminActor &&
      cleanedWinnerFullName.length >= 2 &&
      cleanedWinnerFullName !== draw.winnerDisplayName
    ) {
      updatePayload.winnerDisplayName = cleanedWinnerFullName;
    }

    await updateDoc(doc(db, 'draws', draw.id), updatePayload);

    if (isAdminActor) {
      const batch = writeBatch(db);
      const notifId = generateId('ntf');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: draw.winnerUserId,
        title: 'Prize Claim Status Updated',
        message: `Claim status for ${draw.prizeTitle} (Ticket ${draw.winningTicketNumber}) updated to "${claimStatus.replace('_', ' ')}". ${claimNotes}`.slice(0, 500),
        type: 'claim_update' as NotificationType,
        prizeId: draw.prizeId,
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: actorUid,
        actorEmail: actorEmail.slice(0, 160),
        action: 'UPDATE_CLAIM_STATUS',
        targetType: 'draw',
        targetId: draw.id,
        details: `Updated claim status for ${draw.winningTicketNumber} to ${claimStatus}.`.slice(0, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `draws/${draw.id}`);
  }
}

export async function syncDrawWinnerFullNameByAdmin(
  drawId: string,
  winnerFullName: string
): Promise<void> {
  const cleaned = String(winnerFullName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  if (cleaned.length < 2) return;
  try {
    await updateDoc(doc(db, 'draws', drawId), {
      winnerDisplayName: cleaned,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort full name backfill for legacy masked draws
  }
}

function sanitizePaymentSettingsPayload(
  settings: Omit<PaymentSettings, 'updatedAt'>,
  originOverride?: string
) {
  const appearance = resolveAppearanceSettings(settings);
  return {
    id: 'paymentConfig',
    bankName: (settings.bankName || '').trim().slice(0, 100),
    bankAccountTitle: (settings.bankAccountTitle || '').trim().slice(0, 100),
    bankAccountNumber: (settings.bankAccountNumber || '').trim().slice(0, 60),
    bankIban: (settings.bankIban || '').trim().slice(0, 60),
    easypaisaTitle: (settings.easypaisaTitle || '').trim().slice(0, 100),
    easypaisaNumber: (settings.easypaisaNumber || '').trim().slice(0, 30),
    jazzcashTitle: (settings.jazzcashTitle || '').trim().slice(0, 100),
    jazzcashNumber: (settings.jazzcashNumber || '').trim().slice(0, 30),
    raastId: (settings.raastId || '').trim().slice(0, 60),
    raastTitle: (settings.raastTitle || '').trim().slice(0, 100),
    showCard: settings.showCard !== false,
    showGooglePay: settings.showGooglePay !== false,
    showEasypaisa: settings.showEasypaisa !== false,
    showJazzcash: settings.showJazzcash !== false,
    showBankTransfer: settings.showBankTransfer !== false,
    showRaast: settings.showRaast !== false,
    showWallet: settings.showWallet !== false,
    showSafepay: settings.showSafepay !== false,
    showCashmaal: settings.showCashmaal === true,
    showVolzix: settings.showVolzix === true,
    cardSettlementBank: '',
    cardSettlementHolder: '',
    cardSettlementIban: '',
    cardSettlementAccountNo: '',
    cardSettlementSwift: '',
    prizeCurrencyEnabled: Boolean(settings.prizeCurrencyEnabled),
    prizeCurrencyCode: (
      (settings.prizeCurrencyCode || 'PKR').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) ||
      'PKR'
    )
      .padEnd(3, 'R')
      .slice(0, 3),
    prizeCurrencyCustomRate:
      typeof settings.prizeCurrencyCustomRate === 'number' &&
      Number.isFinite(settings.prizeCurrencyCustomRate) &&
      settings.prizeCurrencyCustomRate > 0
        ? Math.min(100000, Math.max(0.001, Number(settings.prizeCurrencyCustomRate)))
        : 0,
    showAllCountryCurrencies: settings.showAllCountryCurrencies !== false,
    publicShareOrigin: (originOverride ?? settings.publicShareOrigin ?? '').trim().slice(0, 200),
    androidLatestVersion: (() => {
      const v = (settings.androidLatestVersion || '').trim().replace(/^v/i, '').slice(0, 24);
      return /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v) ? v : '';
    })(),
    androidUpdateUrl: (settings.androidUpdateUrl || '').trim().slice(0, 300),
    androidUpdateNotes: (settings.androidUpdateNotes || '').trim().slice(0, 300),
    forceAndroidUpdate: Boolean(settings.forceAndroidUpdate),
    ticketPriceColor: appearance.ticketPriceColor,
    buyButtonColor: appearance.buyButtonColor,
    textColor: appearance.textColor,
    ticketPriceFontFamily: appearance.ticketPriceFontFamily,
    ticketPriceFontWeight: appearance.ticketPriceFontWeight,
    ticketPriceItalic: appearance.ticketPriceItalic,
    ticketPriceSize: appearance.ticketPriceSize,
    appFontStyle: appearance.appFontStyle,
    appFontScale: appearance.appFontScale,
    appFontWeight: appearance.appFontWeight,
    headingFontSizePx: appearance.headingFontSizePx,
    subtitleFontSizePx: appearance.subtitleFontSizePx,
    paragraphFontSizePx: appearance.paragraphFontSizePx,
    buttonFontSizePx: appearance.buttonFontSizePx,
    buttonPriceTextSizePx: appearance.buttonPriceTextSizePx,
    labelFontSizePx: appearance.labelFontSizePx,
    navFontSizePx: appearance.navFontSizePx,
    lineHeight: appearance.lineHeight,
    letterSpacingEm: appearance.letterSpacingEm,
    mobileFontScale: appearance.mobileFontScale,
    tabletFontScale: appearance.tabletFontScale,
    themeRevision: appearance.themeRevision,
    updatedAt: serverTimestamp(),
  };
}

export async function savePaymentSettings(
  settings: Omit<PaymentSettings, 'updatedAt'>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  try {
    const cleanPayload = sanitizePaymentSettingsPayload(settings);
    await setDoc(doc(db, 'settings', 'paymentConfig'), cleanPayload);
    const hiddenLabels = [
      !cleanPayload.showSafepay && 'Safepay Gateway',
      !cleanPayload.showCashmaal && 'CashMaal Gateway',
      !cleanPayload.showVolzix && 'Volzix Gateway',
      !cleanPayload.showCard && 'Card Payment',
      !cleanPayload.showGooglePay && 'Google Pay',
      !cleanPayload.showBankTransfer && 'Bank IBFT',
      !cleanPayload.showEasypaisa && 'Easypaisa',
      !cleanPayload.showJazzcash && 'JazzCash',
      !cleanPayload.showRaast && 'Raast',
      !cleanPayload.showWallet && 'Wallet Balance',
    ].filter(Boolean);
    const currencySummary = cleanPayload.prizeCurrencyEnabled
      ? `Prize Currency: ON (${cleanPayload.prizeCurrencyCode}${cleanPayload.prizeCurrencyCustomRate > 0 ? ` @ ${cleanPayload.prizeCurrencyCustomRate} PKR` : ''})`
      : 'Prize Currency: OFF (PKR)';
    const allCountrySummary = cleanPayload.showAllCountryCurrencies
      ? 'All-Countries Selector: ON'
      : 'All-Countries Selector: OFF';
    const logId = generateId('log');
    const safeActorId = auth.currentUser?.uid || adminUid;
    const safeActorEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
      .trim()
      .slice(0, 160);
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: safeActorId,
      actorEmail: safeActorEmail.length >= 3 ? safeActorEmail : 'qismatdraw@gmail.com',
      action: 'UPDATE_PAYMENT_SETTINGS',
      targetType: 'settings',
      targetId: 'paymentConfig',
      details:
        `${currencySummary} · ${allCountrySummary} · ${
          hiddenLabels.length > 0
            ? `Disabled options: ${hiddenLabels.join(', ')}`
            : 'All payment options enabled'
        }.`.slice(0, 500),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/paymentConfig');
  }
}

export type PaymentSettingFlagPatch = Partial<
  Pick<
    Omit<PaymentSettings, 'updatedAt'>,
    | 'showCard'
    | 'showGooglePay'
    | 'showEasypaisa'
    | 'showJazzcash'
    | 'showBankTransfer'
    | 'showRaast'
    | 'showWallet'
    | 'showSafepay'
    | 'showCashmaal'
    | 'showVolzix'
    | 'androidLatestVersion'
    | 'androidUpdateUrl'
    | 'androidUpdateNotes'
    | 'forceAndroidUpdate'
  >
>;

/**
 * Updates specific payment option/release fields on settings/paymentConfig via targeted updateDoc
 * so toggling one gateway (e.g. showCashmaal) never overwrites unrelated settings or races with
 * theme/appearance updates. Falls back to full setDoc only if the document does not exist yet.
 */
export async function updatePaymentSettingFields(
  patch: PaymentSettingFlagPatch,
  adminUid: string,
  adminEmail: string,
  fallbackSettings?: Omit<PaymentSettings, 'updatedAt'>,
  options?: { verifyFromServer?: boolean }
): Promise<Partial<PaymentSettings>> {
  const settingsRef = doc(db, 'settings', 'paymentConfig');
  const sanitizedPatch: Record<string, unknown> = {};
  const boolKeys = [
    'showCard',
    'showGooglePay',
    'showEasypaisa',
    'showJazzcash',
    'showBankTransfer',
    'showRaast',
    'showWallet',
    'showSafepay',
    'showCashmaal',
    'showVolzix',
    'forceAndroidUpdate',
  ] as const;

  for (const key of boolKeys) {
    if (typeof patch[key] === 'boolean') {
      sanitizedPatch[key] = patch[key];
    }
  }
  if (typeof patch.androidLatestVersion === 'string') {
    const v = patch.androidLatestVersion.trim().replace(/^v/i, '').slice(0, 24);
    sanitizedPatch.androidLatestVersion = /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v) ? v : '';
  }
  if (typeof patch.androidUpdateUrl === 'string') {
    sanitizedPatch.androidUpdateUrl = patch.androidUpdateUrl.trim().slice(0, 300);
  }
  if (typeof patch.androidUpdateNotes === 'string') {
    sanitizedPatch.androidUpdateNotes = patch.androidUpdateNotes.trim().slice(0, 300);
  }

  try {
    try {
      await updateDoc(settingsRef, {
        ...sanitizedPatch,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code || '';
      if (code === 'not-found') {
        const cleanPayload = sanitizePaymentSettingsPayload({
          ...DEFAULT_PAYMENT_SETTINGS,
          ...(fallbackSettings || {}),
          ...(sanitizedPatch as Partial<Omit<PaymentSettings, 'updatedAt'>>),
        });
        await setDoc(settingsRef, cleanPayload);
      } else {
        throw updateErr;
      }
    }

    let verifiedData: Partial<PaymentSettings> = sanitizedPatch as Partial<PaymentSettings>;
    if (options?.verifyFromServer) {
      const snap = await getDocFromServer(settingsRef);
      if (!snap.exists()) {
        throw new Error('Payment settings document was not found after saving.');
      }
      const serverData = snap.data() as Partial<PaymentSettings>;
      for (const [k, expectedVal] of Object.entries(sanitizedPatch)) {
        if (typeof expectedVal === 'boolean' && serverData[k as keyof PaymentSettings] !== expectedVal) {
          throw new Error(
            `Database verification failed for ${k}: expected ${expectedVal ? 'ON' : 'OFF'}.`
          );
        }
      }
      verifiedData = serverData;
    }

    const summaryParts = Object.entries(sanitizedPatch).map(([k, v]) =>
      typeof v === 'boolean' ? `${k}: ${v ? 'ON' : 'OFF'}` : `${k}: ${String(v).slice(0, 80)}`
    );
    const logId = generateId('log');
    const safeActorId = auth.currentUser?.uid || adminUid;
    const safeActorEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
      .trim()
      .slice(0, 160);
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: safeActorId,
      actorEmail: safeActorEmail.length >= 3 ? safeActorEmail : 'qismatdraw@gmail.com',
      action: 'UPDATE_PAYMENT_OPTION_FLAGS',
      targetType: 'settings',
      targetId: 'paymentConfig',
      details: `Updated payment flags (${summaryParts.join(', ')}).`.slice(0, 500),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    return verifiedData;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/paymentConfig');
    throw err;
  }
}

export type AppearanceSettingPatch = Pick<
  Omit<PaymentSettings, 'updatedAt'>,
  | 'ticketPriceColor'
  | 'buyButtonColor'
  | 'textColor'
  | 'ticketPriceFontFamily'
  | 'ticketPriceFontWeight'
  | 'ticketPriceItalic'
  | 'ticketPriceSize'
  | 'appFontStyle'
  | 'appFontScale'
  | 'appFontWeight'
  | 'headingFontSizePx'
  | 'subtitleFontSizePx'
  | 'paragraphFontSizePx'
  | 'buttonFontSizePx'
  | 'buttonPriceTextSizePx'
  | 'labelFontSizePx'
  | 'navFontSizePx'
  | 'lineHeight'
  | 'letterSpacingEm'
  | 'mobileFontScale'
  | 'tabletFontScale'
  | 'themeRevision'
>;

export async function updateAppearanceSettings(
  settings: Partial<Omit<PaymentSettings, 'updatedAt'>>,
  adminUid: string,
  adminEmail: string,
  fallbackSettings?: Omit<PaymentSettings, 'updatedAt'>
): Promise<AppearanceSettingPatch> {
  const settingsRef = doc(db, 'settings', 'paymentConfig');
  const appearance = resolveAppearanceSettings(settings);
  const appearancePatch: AppearanceSettingPatch = {
    ticketPriceColor: appearance.ticketPriceColor,
    buyButtonColor: appearance.buyButtonColor,
    textColor: appearance.textColor,
    ticketPriceFontFamily: appearance.ticketPriceFontFamily,
    ticketPriceFontWeight: appearance.ticketPriceFontWeight,
    ticketPriceItalic: appearance.ticketPriceItalic,
    ticketPriceSize: appearance.ticketPriceSize,
    appFontStyle: appearance.appFontStyle,
    appFontScale: appearance.appFontScale,
    appFontWeight: appearance.appFontWeight,
    headingFontSizePx: appearance.headingFontSizePx,
    subtitleFontSizePx: appearance.subtitleFontSizePx,
    paragraphFontSizePx: appearance.paragraphFontSizePx,
    buttonFontSizePx: appearance.buttonFontSizePx,
    buttonPriceTextSizePx: appearance.buttonPriceTextSizePx,
    labelFontSizePx: appearance.labelFontSizePx,
    navFontSizePx: appearance.navFontSizePx,
    lineHeight: appearance.lineHeight,
    letterSpacingEm: appearance.letterSpacingEm,
    mobileFontScale: appearance.mobileFontScale,
    tabletFontScale: appearance.tabletFontScale,
    themeRevision: Math.min(999999999999999, Math.max(0, Math.round(appearance.themeRevision))),
  };

  try {
    try {
      await updateDoc(settingsRef, {
        ...appearancePatch,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code || '';
      if (code === 'not-found') {
        const cleanPayload = sanitizePaymentSettingsPayload({
          ...DEFAULT_PAYMENT_SETTINGS,
          ...(fallbackSettings || {}),
          ...appearancePatch,
        });
        await setDoc(settingsRef, cleanPayload);
      } else {
        throw updateErr;
      }
    }

    const logId = generateId('log');
    const safeActorId = auth.currentUser?.uid || adminUid;
    const safeActorEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
      .trim()
      .slice(0, 160);
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: safeActorId,
      actorEmail: safeActorEmail.length >= 3 ? safeActorEmail : 'qismatdraw@gmail.com',
      action: 'UPDATE_APPEARANCE_SETTINGS',
      targetType: 'settings',
      targetId: 'paymentConfig',
      details: `Updated theme & typography (${appearancePatch.appFontStyle}, ${appearancePatch.buyButtonColor}, rev ${appearancePatch.themeRevision}).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    return appearancePatch;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/paymentConfig');
    throw err;
  }
}

export type AccountsCurrencySettingPatch = Partial<
  Pick<
    Omit<PaymentSettings, 'updatedAt'>,
    | 'bankName'
    | 'bankAccountTitle'
    | 'bankAccountNumber'
    | 'bankIban'
    | 'easypaisaTitle'
    | 'easypaisaNumber'
    | 'jazzcashTitle'
    | 'jazzcashNumber'
    | 'raastId'
    | 'raastTitle'
    | 'cardSettlementBank'
    | 'cardSettlementHolder'
    | 'cardSettlementIban'
    | 'cardSettlementAccountNo'
    | 'cardSettlementSwift'
    | 'prizeCurrencyEnabled'
    | 'prizeCurrencyCode'
    | 'prizeCurrencyCustomRate'
    | 'showAllCountryCurrencies'
    | 'publicShareOrigin'
  >
>;

export async function updateAccountsCurrencySettings(
  patch: AccountsCurrencySettingPatch,
  adminUid: string,
  adminEmail: string,
  fallbackSettings?: Omit<PaymentSettings, 'updatedAt'>
): Promise<AccountsCurrencySettingPatch> {
  const settingsRef = doc(db, 'settings', 'paymentConfig');
  const sanitizedPatch: Record<string, unknown> = {};
  const strLimits: Array<[keyof AccountsCurrencySettingPatch, number]> = [
    ['bankName', 100],
    ['bankAccountTitle', 100],
    ['bankAccountNumber', 60],
    ['bankIban', 60],
    ['easypaisaTitle', 100],
    ['easypaisaNumber', 30],
    ['jazzcashTitle', 100],
    ['jazzcashNumber', 30],
    ['raastId', 60],
    ['raastTitle', 100],
    ['cardSettlementBank', 100],
    ['cardSettlementHolder', 100],
    ['cardSettlementIban', 60],
    ['cardSettlementAccountNo', 60],
    ['cardSettlementSwift', 24],
    ['publicShareOrigin', 200],
  ];

  for (const [key, maxLen] of strLimits) {
    const val = patch[key];
    if (typeof val === 'string') {
      sanitizedPatch[key] = val.trim().slice(0, maxLen);
    }
  }
  if (typeof patch.prizeCurrencyEnabled === 'boolean') {
    sanitizedPatch.prizeCurrencyEnabled = patch.prizeCurrencyEnabled;
  }
  if (typeof patch.showAllCountryCurrencies === 'boolean') {
    sanitizedPatch.showAllCountryCurrencies = patch.showAllCountryCurrencies;
  }
  if (typeof patch.prizeCurrencyCode === 'string') {
    sanitizedPatch.prizeCurrencyCode = (
      patch.prizeCurrencyCode.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'PKR'
    )
      .padEnd(3, 'R')
      .slice(0, 3);
  }
  if (typeof patch.prizeCurrencyCustomRate === 'number') {
    sanitizedPatch.prizeCurrencyCustomRate =
      Number.isFinite(patch.prizeCurrencyCustomRate) && patch.prizeCurrencyCustomRate > 0
        ? Math.min(100000, Math.max(0.001, Number(patch.prizeCurrencyCustomRate)))
        : 0;
  }

  try {
    try {
      await updateDoc(settingsRef, {
        ...sanitizedPatch,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code || '';
      if (code === 'not-found') {
        const cleanPayload = sanitizePaymentSettingsPayload({
          ...DEFAULT_PAYMENT_SETTINGS,
          ...(fallbackSettings || {}),
          ...(sanitizedPatch as Partial<Omit<PaymentSettings, 'updatedAt'>>),
        });
        await setDoc(settingsRef, cleanPayload);
      } else {
        throw updateErr;
      }
    }

    const logId = generateId('log');
    const safeActorId = auth.currentUser?.uid || adminUid;
    const safeActorEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
      .trim()
      .slice(0, 160);
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: safeActorId,
      actorEmail: safeActorEmail.length >= 3 ? safeActorEmail : 'qismatdraw@gmail.com',
      action: 'UPDATE_ACCOUNTS_CURRENCY_SETTINGS',
      targetType: 'settings',
      targetId: 'paymentConfig',
      details: `Updated accounts/currency fields (${Object.keys(sanitizedPatch).join(', ')}).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    return sanitizedPatch as AccountsCurrencySettingPatch;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/paymentConfig');
    throw err;
  }
}

export async function saveMaintenanceSettings(
  adminUid: string,
  adminEmail: string,
  input: {
    enabled: boolean;
    title: string;
    message: string;
    estimatedReturn: string;
  }
): Promise<Omit<MaintenanceSettings, 'updatedAt'>> {
  const cleanTitle = (input.title || DEFAULT_MAINTENANCE_SETTINGS.title).trim().slice(0, 120);
  const finalTitle = cleanTitle.length >= 2 ? cleanTitle : DEFAULT_MAINTENANCE_SETTINGS.title;
  const cleanMessage = (input.message || DEFAULT_MAINTENANCE_SETTINGS.message).trim().slice(0, 500);
  const finalMessage =
    cleanMessage.length >= 4 ? cleanMessage : DEFAULT_MAINTENANCE_SETTINGS.message;
  const cleanEstimatedReturn = (input.estimatedReturn || '').trim().slice(0, 100);
  const enabled = Boolean(input.enabled);

  const effectiveUid = auth.currentUser?.uid || adminUid;
  const rawEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
    .trim()
    .slice(0, 160);
  const effectiveEmail = rawEmail.length >= 3 ? rawEmail : 'qismatdraw@gmail.com';

  const payload = {
    id: 'maintenance' as const,
    enabled,
    title: finalTitle,
    message: finalMessage,
    estimatedReturn: cleanEstimatedReturn,
    updatedByUid: effectiveUid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'settings', 'maintenance'), payload);

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: effectiveUid,
      actorEmail: effectiveEmail,
      action: enabled ? 'STOP_APP_MAINTENANCE' : 'START_APP_LIVE',
      targetType: 'settings',
      targetId: 'maintenance',
      details: `${
        enabled ? 'Stopped application for maintenance' : 'Started application (Live)'
      } · Title: ${finalTitle}${
        cleanEstimatedReturn ? ` · Expected return: ${cleanEstimatedReturn}` : ''
      }.`.slice(0, 500),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    // Best-effort instant server cache sync so checkout guards respond immediately
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      if (token) {
        await fetch('/api/system/maintenance/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Auth': token,
          },
          body: JSON.stringify({
            enabled,
            title: finalTitle,
            message: finalMessage,
            estimatedReturn: cleanEstimatedReturn,
          }),
        }).catch(() => undefined);
      }
    } catch {
      // Non-blocking: server also auto-refreshes from Firestore every 5 seconds
    }

    return {
      id: 'maintenance',
      enabled,
      title: finalTitle,
      message: finalMessage,
      estimatedReturn: cleanEstimatedReturn,
      updatedByUid: effectiveUid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/maintenance');
    throw err;
  }
}

export async function savePublicShareOriginSetting(
  currentSettings: Omit<PaymentSettings, 'updatedAt'>,
  publicShareOrigin: string
): Promise<void> {
  const settingsRef = doc(db, 'settings', 'paymentConfig');
  const cleanOrigin = (publicShareOrigin || '').trim().slice(0, 200);
  try {
    await updateDoc(settingsRef, {
      publicShareOrigin: cleanOrigin,
      updatedAt: serverTimestamp(),
    });
  } catch (updateErr) {
    const code = (updateErr as { code?: string })?.code || '';
    if (code === 'not-found') {
      const cleanPayload = sanitizePaymentSettingsPayload(
        {
          ...DEFAULT_PAYMENT_SETTINGS,
          ...currentSettings,
          bankName: currentSettings.bankName || DEFAULT_PAYMENT_SETTINGS.bankName,
          bankAccountTitle:
            currentSettings.bankAccountTitle || DEFAULT_PAYMENT_SETTINGS.bankAccountTitle,
          bankAccountNumber:
            currentSettings.bankAccountNumber || DEFAULT_PAYMENT_SETTINGS.bankAccountNumber,
          bankIban: currentSettings.bankIban || DEFAULT_PAYMENT_SETTINGS.bankIban,
          easypaisaTitle: currentSettings.easypaisaTitle || DEFAULT_PAYMENT_SETTINGS.easypaisaTitle,
          easypaisaNumber:
            currentSettings.easypaisaNumber || DEFAULT_PAYMENT_SETTINGS.easypaisaNumber,
          jazzcashTitle: currentSettings.jazzcashTitle || DEFAULT_PAYMENT_SETTINGS.jazzcashTitle,
          jazzcashNumber: currentSettings.jazzcashNumber || DEFAULT_PAYMENT_SETTINGS.jazzcashNumber,
          raastId: currentSettings.raastId || DEFAULT_PAYMENT_SETTINGS.raastId,
          raastTitle: currentSettings.raastTitle || DEFAULT_PAYMENT_SETTINGS.raastTitle,
        },
        cleanOrigin
      );
      await setDoc(settingsRef, cleanPayload);
    } else {
      throw updateErr;
    }
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function sendCustomBroadcastNotification(
  userIds: string[],
  title: string,
  message: string,
  type: NotificationType,
  prizeId: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const cleanTitle = title.trim().slice(0, 140);
  const cleanMsg = message.trim().slice(0, 500);
  if (cleanTitle.length < 2 || cleanMsg.length < 2) {
    throw new Error('Notification title and message must each be at least 2 characters.');
  }
  const uniqueUserIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) {
    throw new Error('No recipients selected for broadcast.');
  }
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = uniqueUserIds.map(
      (uid) => (batch) => {
        const nid = generateId('ntf');
        batch.set(doc(db, 'notifications', nid), {
          id: nid,
          userId: uid,
          title: cleanTitle,
          message: cleanMsg,
          type,
          prizeId: prizeId || '',
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    );
    ops.push((batch) => {
      const logId = generateId('log');
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'SEND_NOTIFICATION',
        targetType: 'notification',
        targetId: prizeId || 'broadcast',
        details: `Sent "${cleanTitle}" to ${uniqueUserIds.length} participant(s).`.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    });
    await commitBatchedWrites(ops);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'notifications');
  }
}

export const DEFAULT_APP_RELEASE_SETTINGS: Omit<AppReleaseSettings, 'updatedAt'> = {
  id: 'appRelease',
  latestVersion: '1.0.9',
  androidVersion: '1.0.9',
  iosVersion: '1.0.9',
  webVersion: '1.0.9',
  minSupportedVersion: '1.0.0',
  mandatory: false,
  releaseNotes: '',
  publishedReleaseId: 'rel_1_0_9',
  androidChannel: 'verified_apk',
  androidPlayStoreUrl: '',
  androidApkUrl: '/downloads/qismatdraw.apk',
  iosAppStoreUrl: '',
  publishedByUid: '',
  publishedByEmail: '',
  publishedAt: '',
};

function sanitizeSemverInput(raw?: string, fallback = '1.0.9'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .slice(0, 24);
  return /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(cleaned) ? cleaned : fallback;
}

export async function publishAppRelease(
  input: {
    latestVersion: string;
    androidVersion?: string;
    iosVersion?: string;
    webVersion?: string;
    minSupportedVersion?: string;
    mandatory?: boolean;
    releaseNotes?: string;
    androidChannel?: AndroidUpdateChannel;
    androidPlayStoreUrl?: string;
    androidApkUrl?: string;
    iosAppStoreUrl?: string;
  },
  adminUid: string,
  adminEmail: string,
  currentPaymentSettings?: Omit<PaymentSettings, 'updatedAt'>
): Promise<Omit<AppReleaseSettings, 'updatedAt'>> {
  const latestVersion = sanitizeSemverInput(input.latestVersion, '');
  if (!latestVersion) {
    throw new Error('Please enter a valid Latest Version (for example 1.0.9).');
  }
  const androidVersion = sanitizeSemverInput(input.androidVersion, latestVersion);
  const iosVersion = sanitizeSemverInput(input.iosVersion, latestVersion);
  const webVersion = sanitizeSemverInput(input.webVersion, latestVersion);
  const minSupportedVersion = sanitizeSemverInput(input.minSupportedVersion, '1.0.0');
  const mandatory = Boolean(input.mandatory);
  const releaseNotes = String(input.releaseNotes || '').trim().slice(0, 1000);
  const androidChannel: AndroidUpdateChannel =
    input.androidChannel === 'play_store' || input.androidChannel === 'play_store_or_apk'
      ? input.androidChannel
      : 'verified_apk';
  const androidPlayStoreUrl = String(input.androidPlayStoreUrl || '')
    .trim()
    .slice(0, 300);
  const androidApkUrl = String(input.androidApkUrl || '').trim().slice(0, 300);
  const iosAppStoreUrl = String(input.iosAppStoreUrl || '').trim().slice(0, 300);

  const effectiveUid = auth.currentUser?.uid || adminUid;
  const rawEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
    .trim()
    .slice(0, 160);
  const effectiveEmail = rawEmail.length >= 3 ? rawEmail : 'qismatdraw@gmail.com';
  const publishedAt = new Date().toISOString();
  const publishedReleaseId = `rel_${latestVersion.replace(/\./g, '_')}_${Date.now().toString(36)}`
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);

  const releaseDoc: Omit<AppReleaseSettings, 'updatedAt'> = {
    id: 'appRelease',
    latestVersion,
    androidVersion,
    iosVersion,
    webVersion,
    minSupportedVersion,
    mandatory,
    releaseNotes,
    publishedReleaseId,
    androidChannel,
    androidPlayStoreUrl,
    androidApkUrl,
    iosAppStoreUrl,
    publishedByUid: effectiveUid,
    publishedByEmail: effectiveEmail,
    publishedAt,
  };

  try {
    await setDoc(doc(db, 'settings', 'appRelease'), {
      ...releaseDoc,
      updatedAt: serverTimestamp(),
    });

    // Keep legacy paymentConfig update fields synced without touching gateways or appearance
    if (currentPaymentSettings) {
      const rawUrl = (androidApkUrl || currentPaymentSettings.androidUpdateUrl || '').trim();
      const safeUrl =
        rawUrl && rawUrl !== '/' ? rawUrl.slice(0, 300) : '/downloads/qismatdraw.apk';
      await updateDoc(doc(db, 'settings', 'paymentConfig'), {
        androidLatestVersion: androidVersion,
        androidUpdateUrl: safeUrl,
        androidUpdateNotes: releaseNotes.slice(0, 300),
        forceAndroidUpdate: mandatory,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: effectiveUid,
      actorEmail: effectiveEmail,
      action: 'PUBLISH_APP_RELEASE',
      targetType: 'settings',
      targetId: 'appRelease',
      details: `Published v${latestVersion} (Android v${androidVersion}, iOS v${iosVersion}, Web v${webVersion}, Min v${minSupportedVersion}, Mandatory: ${mandatory ? 'YES' : 'NO'}).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    return releaseDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/appRelease');
    throw err;
  }
}

export async function upsertUserAppUpdateStatus(params: {
  userId: string;
  userEmail?: string;
  platform: AppPlatform;
  installedVersion: string;
  targetVersion: string;
  buildId: string;
  publishedReleaseId: string;
  status: AppUpdateLifecycleStatus;
  errorMessage?: string;
  verifiedAt?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid || params.userId;
  if (!uid) return;
  const docId = `${uid}_${params.platform}`;
  const statusRef = doc(db, 'appUpdateStatuses', docId);
  const cleanInstalled = sanitizeSemverInput(params.installedVersion, '1.0.9');
  const cleanTarget = sanitizeSemverInput(params.targetVersion, cleanInstalled);
  const payload = {
    userEmail: String(params.userEmail || auth.currentUser?.email || '').trim().slice(0, 160),
    installedVersion: cleanInstalled,
    targetVersion: cleanTarget,
    buildId: String(params.buildId || cleanInstalled).trim().slice(0, 80),
    publishedReleaseId: String(
      params.publishedReleaseId || `rel_${cleanTarget.replace(/\./g, '_')}`
    )
      .trim()
      .slice(0, 128),
    status: params.status,
    errorMessage: String(params.errorMessage || '').trim().slice(0, 300),
    verifiedAt: String(params.verifiedAt || new Date().toISOString()).trim().slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(statusRef);
    if (existingSnap.exists()) {
      await updateDoc(statusRef, payload);
    } else {
      await setDoc(statusRef, {
        id: docId,
        userId: uid,
        platform: params.platform,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    // Non-fatal telemetry failure; keep update UX smooth
    if (import.meta.env.DEV) {
      console.warn('Unable to sync app update status:', err);
    }
  }
}

export async function markAppUpdateNotificationsRead(
  notifications: AppNotification[],
  installedVersion: string
): Promise<number> {
  const toResolve = notifications.filter((n) => {
    if (n.type !== 'app_update' || n.read) return false;
    const rawTag = String(n.prizeId || '').trim();
    const tagMatch =
      /^(?:rel|app_update)_([0-9]+_[0-9]+(?:_[0-9]+)?)(?:_[A-Za-z0-9-]+)?$/.exec(rawTag) ||
      /([0-9]+_[0-9]+(?:_[0-9]+)?)$/.exec(rawTag);
    const titleMatch = !tagMatch
      ? /\bv?([0-9]+\.[0-9]+(?:\.[0-9]+)?)\b/.exec(String(n.title || ''))
      : null;
    const tagVer = tagMatch
      ? tagMatch[1].replace(/_/g, '.')
      : titleMatch
        ? titleMatch[1]
        : '';
    if (!tagVer) return false;
    const aParts = installedVersion.split('.').map((x) => parseInt(x, 10) || 0);
    const bParts = tagVer.split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(aParts.length, bParts.length, 3); i++) {
      const av = aParts[i] || 0;
      const bv = bParts[i] || 0;
      if (av > bv) return true;
      if (av < bv) return false;
    }
    return true;
  });

  if (toResolve.length === 0) return 0;
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = toResolve.map(
      (n) => (batch) => {
        batch.update(doc(db, 'notifications', n.id), {
          read: true,
          updatedAt: serverTimestamp(),
        });
      }
    );
    await commitBatchedWrites(ops);
    return toResolve.length;
  } catch {
    return 0;
  }
}

export async function sendAppUpdateNotificationToUsers(params: {
  userIds: string[];
  latestVersion: string;
  releaseId?: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
  adminUid: string;
  adminEmail: string;
}): Promise<number> {
  const cleanVersion = (params.latestVersion || '')
    .trim()
    .replace(/^v/i, '')
    .slice(0, 24);
  if (!/^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(cleanVersion)) {
    throw new Error('Please enter a valid version number (for example 1.0.9) before notifying users.');
  }
  const uniqueUserIds = Array.from(new Set(params.userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) {
    return 0;
  }
  const notes = (params.releaseNotes || '').trim();
  const title = (
    params.forceUpdate
      ? `Mandatory App Update Required (v${cleanVersion})`
      : `A New Version of Qismat Draw Is Available (v${cleanVersion})`
  ).slice(0, 140);
  const message = (
    notes
      ? `Version ${cleanVersion} is now ready. ${notes} Tap "Update Now" to install the latest version.`
      : `Version ${cleanVersion} of Qismat Draw is now available with the latest improvements. Tap "Update Now" to get the latest version.`
  ).slice(0, 500);
  const safeReleaseTag = (
    params.releaseId || `app_update_${cleanVersion.replace(/\./g, '_')}`
  )
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 64);

  // Strict duplicate prevention: skip users who already received a notification for this release or version tag
  const legacyTag = `app_update_${cleanVersion.replace(/\./g, '_')}`;
  const alreadyNotified = new Set<string>();
  try {
    const [byTagSnap, byLegacySnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'notifications'),
          where('type', '==', 'app_update'),
          where('prizeId', '==', safeReleaseTag)
        )
      ),
      safeReleaseTag !== legacyTag
        ? getDocs(
            query(
              collection(db, 'notifications'),
              where('type', '==', 'app_update'),
              where('prizeId', '==', legacyTag)
            )
          )
        : Promise.resolve(null),
    ]);
    byTagSnap.forEach((d) => {
      const uid = String((d.data() as { userId?: string }).userId || '').trim();
      if (uid) alreadyNotified.add(uid);
    });
    byLegacySnap?.forEach((d) => {
      const uid = String((d.data() as { userId?: string }).userId || '').trim();
      if (uid) alreadyNotified.add(uid);
    });
  } catch {
    // Proceed cleanly; deterministic IDs below also protect against duplicates
  }

  const pendingUserIds = uniqueUserIds.filter((uid) => !alreadyNotified.has(uid));
  if (pendingUserIds.length === 0) {
    return 0;
  }

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = pendingUserIds.map(
    (uid) => (batch) => {
      const deterministicId = `ntf_${safeReleaseTag}_${uid}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
      batch.set(doc(db, 'notifications', deterministicId), {
        id: deterministicId,
        userId: uid,
        title,
        message,
        type: 'app_update' as NotificationType,
        prizeId: safeReleaseTag,
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  );
  ops.push((batch) => {
    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: params.adminUid,
      actorEmail: params.adminEmail.slice(0, 160),
      action: 'SEND_APP_UPDATE_NOTIFICATION',
      targetType: 'notification',
      targetId: safeReleaseTag,
      details: `Sent "${title}" to ${pendingUserIds.length} user(s) (${alreadyNotified.size} duplicate(s) skipped).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    });
  });

  await commitBatchedWrites(ops);
  return pendingUserIds.length;
}

export async function seedStarterCatalogIfEmpty(adminUid: string, adminEmail: string): Promise<boolean> {
  try {
    const prizesSnap = await getDocs(collection(db, 'prizes'));
    const settingsSnap = await getDoc(doc(db, 'settings', 'paymentConfig'));

    const batch = writeBatch(db);
    let wroteSomething = false;

    if (!settingsSnap.exists()) {
      batch.set(doc(db, 'settings', 'paymentConfig'), {
        ...DEFAULT_PAYMENT_SETTINGS,
        updatedAt: serverTimestamp(),
      });
      wroteSomething = true;
    }

    if (prizesSnap.empty) {
      const starterPrizes = [
        {
          id: 'prize_suv_hybrid_2026',
          code: 'SUV01',
          title: '2026 Hybrid Crossover SUV — Pearl White Edition',
          description:
            'Brand-new zero-meter hybrid family SUV delivered anywhere in Pakistan with full registration and 3-year factory warranty. Draw schedules automatically for 1 week (7 days) later once all 500 tickets are sold.',
          category: 'Vehicles',
          imageUrl: '/src/assets/images/prize_electric_sedan_1794929357116.jpg',
          prizeValuePkr: 12500000,
          ticketPricePkr: 2500,
          totalTickets: 500,
          maxTicketsPerUser: 10,
        },
        {
          id: 'prize_gold_bullion_100g',
          code: 'GLD24',
          title: '24K Pure Swiss Gold Bullion Bar Set (100g)',
          description:
            'Assay-certified 999.9 pure 24-karat investment gold bullion bars in sealed tamper-proof packaging, insured courier delivery or direct vault handover in Karachi, Lahore, or Islamabad.',
          category: 'Gold & Bullion',
          imageUrl: '/src/assets/images/prize_gold_bullion_1794929357398.jpg',
          prizeValuePkr: 3200000,
          ticketPricePkr: 1000,
          totalTickets: 250,
          maxTicketsPerUser: 10,
        },
        {
          id: 'prize_creator_tech_suite',
          code: 'TECH9',
          title: 'Titanium Flagship Phone, Pro Laptop & Studio Audio',
          description:
            'Complete productivity flagship bundle featuring a 512GB Titanium Pro smartphone, 14-inch aluminum workstation laptop, and active noise-cancelling studio headphones with official PTA approval.',
          category: 'Electronics',
          imageUrl: '/src/assets/images/prize_flagship_tech_1794929358209.jpg',
          prizeValuePkr: 950000,
          ticketPricePkr: 500,
          totalTickets: 150,
          maxTicketsPerUser: 15,
        },
        {
          id: 'prize_solar_home_10kw',
          code: 'SLR10',
          title: '10kW Hybrid Solar Inverter & Lithium Battery System',
          description:
            'Complete residential solar independence package with IP65 10kW hybrid inverter, 10kWh LiFePO4 wall battery storage, Tier-1 panels, and certified installation across major Pakistani cities.',
          category: 'Home Energy',
          imageUrl: '/src/assets/images/prize_solar_home_system_1794929358294.jpg',
          prizeValuePkr: 2450000,
          ticketPricePkr: 1500,
          totalTickets: 100,
          maxTicketsPerUser: 8,
        },
      ];

      for (const p of starterPrizes) {
        batch.set(doc(db, 'prizes', p.id), {
          ...p,
          soldTickets: 0,
          pendingTickets: 0,
          collectedAmountPkr: 0,
          nextSequenceNumber: 1,
          status: 'active',
          drawStatus: 'pending',
          drawScheduledAt: '',
          createdBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const logId = generateId('log');
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'SEED_INITIAL_CATALOG',
        targetType: 'system',
        targetId: 'starter_catalog',
        details: 'Initialized 4 PKR prize draws and payment gateway settings.',
        createdAt: serverTimestamp(),
      });
      wroteSomething = true;
    }

    if (wroteSomething) {
      await batch.commit();
    }
    return wroteSomething;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'prizes');
  }
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export async function fitPrizePhotoToFrameDataUrl(
  sourceDataUrl: string,
  options?: {
    fitMode?: 'fit' | 'cover';
    focalPosition?: 'top' | 'center' | 'bottom';
    zoomPercent?: number;
    offsetXPercent?: number;
    offsetYPercent?: number;
    frameWidth?: number;
    frameHeight?: number;
    maxBytes?: number;
  }
): Promise<string> {
  const fitMode = options?.fitMode ?? 'fit';
  const focalPosition = options?.focalPosition ?? 'center';
  const zoomPercent = Math.max(40, Math.min(300, options?.zoomPercent ?? 100));
  const offsetXPercent = Math.max(-75, Math.min(75, options?.offsetXPercent ?? 0));
  const hasExplicitOffsetY = typeof options?.offsetYPercent === 'number';
  const offsetYPercent = Math.max(-75, Math.min(75, options?.offsetYPercent ?? 0));
  const frameWidth = options?.frameWidth ?? 800;
  const frameHeight = options?.frameHeight ?? 600;
  const maxBytes = options?.maxBytes ?? 85000;

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => reject(new Error('Invalid or inaccessible image format.'));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = frameWidth;
      canvas.height = frameHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }

      // Base soft studio background
      ctx.fillStyle = '#f4f4f5';
      ctx.fillRect(0, 0, frameWidth, frameHeight);

      const srcW = Math.max(1, img.width);
      const srcH = Math.max(1, img.height);

      // Subtle blurred ambient fill behind photo when in 'fit' mode or zoomed out below 100%
      if (fitMode === 'fit' || zoomPercent < 100) {
        const coverScale = Math.max(frameWidth / srcW, frameHeight / srcH);
        const bgW = srcW * coverScale * 1.1;
        const bgH = srcH * coverScale * 1.1;
        const bgX = (frameWidth - bgW) / 2;
        const bgY = (frameHeight - bgH) / 2;

        ctx.save();
        if ('filter' in ctx) {
          ctx.filter = 'blur(22px)';
        }
        ctx.globalAlpha = 0.28;
        ctx.drawImage(img, bgX, bgY, bgW, bgH);
        ctx.restore();
      }

      const baseScale =
        fitMode === 'cover'
          ? Math.max(frameWidth / srcW, frameHeight / srcH)
          : Math.min(frameWidth / srcW, frameHeight / srcH);

      const scale = baseScale * (zoomPercent / 100);
      const drawW = srcW * scale;
      const drawH = srcH * scale;

      const drawX = (frameWidth - drawW) / 2 + (offsetXPercent / 100) * frameWidth;
      let drawY: number;
      if (hasExplicitOffsetY || fitMode !== 'cover') {
        drawY = (frameHeight - drawH) / 2 + (offsetYPercent / 100) * frameHeight;
      } else {
        const yFactor = focalPosition === 'top' ? 0 : focalPosition === 'bottom' ? 1 : 0.5;
        drawY = (frameHeight - drawH) * yFactor;
      }

      ctx.drawImage(img, drawX, drawY, drawW, drawH);

      let quality = 0.82;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > maxBytes && quality > 0.35) {
        quality -= 0.08;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
      if (dataUrl.length > 98000) {
        reject(new Error('Image is too large even after compression. Please choose a smaller photo.'));
        return;
      }
      resolve(dataUrl);
    };
    img.src = sourceDataUrl;
  });
}

export async function compressImageFileToDataUrl(file: File, maxBytes = 85000): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);
  return fitPrizePhotoToFrameDataUrl(rawDataUrl, {
    fitMode: 'fit',
    focalPosition: 'center',
    zoomPercent: 100,
    offsetXPercent: 0,
    offsetYPercent: 0,
    frameWidth: 800,
    frameHeight: 600,
    maxBytes,
  });
}

const WINNER_MEDIA_EXT_TO_MIME: Record<string, { mimeType: string; mediaType: WinnerMediaType }> = {
  jpg: { mimeType: 'image/jpeg', mediaType: 'photo' },
  jpeg: { mimeType: 'image/jpeg', mediaType: 'photo' },
  png: { mimeType: 'image/png', mediaType: 'photo' },
  webp: { mimeType: 'image/webp', mediaType: 'photo' },
  mp4: { mimeType: 'video/mp4', mediaType: 'video' },
  m4v: { mimeType: 'video/mp4', mediaType: 'video' },
  webm: { mimeType: 'video/webm', mediaType: 'video' },
  mov: { mimeType: 'video/quicktime', mediaType: 'video' },
};

export function resolveWinnerMediaFileInfo(file: File): {
  mediaType: WinnerMediaType;
  mimeType: string;
  extension: string;
} | null {
  const rawMime = (file.type || '').split(';')[0].trim().toLowerCase();
  const normalizedMime =
    rawMime === 'video/x-m4v'
      ? 'video/mp4'
      : rawMime === 'image/pjpeg' || rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime === 'video/mov'
          ? 'video/quicktime'
          : rawMime;

  const rawExt = (file.name.split('.').pop() || '').trim().toLowerCase();
  const extMatch = rawExt ? WINNER_MEDIA_EXT_TO_MIME[rawExt] : undefined;

  if (normalizedMime.startsWith('image/')) {
    return {
      mediaType: 'photo',
      mimeType: normalizedMime,
      extension: rawExt || 'jpg',
    };
  }
  if (normalizedMime.startsWith('video/')) {
    return {
      mediaType: 'video',
      mimeType: normalizedMime,
      extension: rawExt || 'mp4',
    };
  }
  if (extMatch) {
    return {
      mediaType: extMatch.mediaType,
      mimeType: extMatch.mimeType,
      extension: rawExt,
    };
  }
  return null;
}

export async function uploadWinnerMediaFile(file: File): Promise<{
  mediaType: WinnerMediaType;
  mediaUrl: string;
  mimeType: string;
}> {
  const resolved = resolveWinnerMediaFileInfo(file);
  if (!resolved) {
    throw new Error('Please choose a photo (JPG, PNG, WebP) or a video (MP4, WebM, MOV).');
  }
  const isImage = resolved.mediaType === 'photo';
  const isVideo = resolved.mediaType === 'video';

  if (file.size > 25 * 1024 * 1024) {
    throw new Error('Media file size must be 25 MB or smaller.');
  }

  if (isImage) {
    try {
      const compressed = await compressImageFileToDataUrl(file, 95000);
      return {
        mediaType: 'photo',
        mediaUrl: compressed,
        mimeType: 'image/jpeg',
      };
    } catch {
      // Fall back to server file upload if canvas compression fails
    }
  }

  const authHeaders = await getFirebaseAuthHeaders(false);
  const uploadResp = await fetch('/api/winner-media/upload', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...authHeaders,
      'Content-Type': resolved.mimeType,
      'x-mime-type': resolved.mimeType,
      'x-file-ext': resolved.extension,
    },
    body: file,
  });

  const data = await parseJsonResponse<{
    url?: string;
    mimeType?: string;
    error?: string;
  }>(uploadResp, 'Failed to upload winner photo/video.');
  if (!uploadResp.ok || !data.url) {
    throw new Error(data.error || 'Failed to upload winner photo/video.');
  }

  return {
    mediaType: isVideo ? 'video' : 'photo',
    mediaUrl: data.url,
    mimeType: data.mimeType || resolved.mimeType,
  };
}

export async function createWinnerMediaEntry(params: {
  draw: DrawResult | null;
  mediaType: WinnerMediaType;
  mediaUrl: string;
  mimeType: string;
  caption: string;
  user: UserProfile;
  isAdmin: boolean;
}): Promise<WinnerMediaItem> {
  const { draw, mediaType, mediaUrl, mimeType, caption, user, isAdmin } = params;
  if (!isAdmin) {
    throw new Error('Only administrators can upload winner photos and videos.');
  }
  const mediaId = generateId('wm');
  const drawId = draw ? draw.id : 'general';
  const uploaderRole: WinnerMediaUploaderRole = 'admin';

  const safeUploaderName = (user.displayName || 'Admin').trim().slice(0, 100);
  const displayUploaderName = safeUploaderName;

  const payload = {
    id: mediaId,
    drawId,
    winnerUserId: draw?.winnerUserId ? draw.winnerUserId.trim().slice(0, 128) : '',
    prizeId: draw ? draw.prizeId : '',
    prizeTitle: (draw ? draw.prizeTitle : 'Winner Showcase').slice(0, 140),
    winningTicketNumber: draw ? draw.winningTicketNumber.slice(0, 40) : '',
    mediaType,
    mediaUrl: mediaUrl.slice(0, 250000),
    mimeType: mimeType.slice(0, 60),
    caption: caption.trim().slice(0, 300),
    uploaderUid: user.uid,
    uploaderName: displayUploaderName.length >= 2 ? displayUploaderName : 'Admin',
    uploaderRole,
    ...buildTestingMetadataFields(extractTestingMetaFromDoc(draw)),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'winnerMedia', mediaId), payload);
    const saved = await getDoc(doc(db, 'winnerMedia', mediaId));
    return saved.data() as WinnerMediaItem;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `winnerMedia/${mediaId}`);
  }
}

export async function syncWinnerMediaOwnerByAdmin(
  mediaId: string,
  winnerUserId: string
): Promise<void> {
  const cleanUid = winnerUserId.trim().slice(0, 128);
  if (!mediaId || !cleanUid) return;
  try {
    await updateDoc(doc(db, 'winnerMedia', mediaId), {
      winnerUserId: cleanUid,
    });
  } catch {
    // Non-blocking background metadata sync
  }
}

export async function deleteWinnerMediaEntry(mediaId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'winnerMedia', mediaId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `winnerMedia/${mediaId}`);
  }
}

export async function deleteOwnUserAccountData(uid: string): Promise<void> {
  try {
    const notifsSnap = await getDocs(
      query(collection(db, 'notifications'), where('userId', '==', uid))
    );
    if (!notifsSnap.empty) {
      await commitBatchedWrites(
        notifsSnap.docs.map((docSnap) => (batch) => {
          batch.delete(docSnap.ref);
        })
      );
    }
    await deleteDoc(doc(db, 'users', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}

export async function deleteCustomerByAdmin(
  targetUser: UserProfile,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  if (targetUser.uid === adminUid) {
    throw new Error('You cannot remove your own currently signed-in administrator account.');
  }
  if (isBootstrappedAdminEmail(targetUser.email)) {
    throw new Error(`The administrator account (${targetUser.email}) cannot be removed.`);
  }

  try {
    const notifsSnap = await getDocs(
      query(collection(db, 'notifications'), where('userId', '==', targetUser.uid))
    );
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = notifsSnap.docs.map(
      (docSnap) => (batch) => {
        batch.delete(docSnap.ref);
      }
    );
    ops.push((batch) => {
      batch.delete(doc(db, 'users', targetUser.uid));
    });
    ops.push((batch) => {
      const logId = generateId('log');
      batch.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'REMOVE_USER',
        targetType: 'user',
        targetId: targetUser.uid,
        details: `Removed user profile "${targetUser.displayName}" (${targetUser.phone || targetUser.email}).`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      });
    });
    await commitBatchedWrites(ops);
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, `users/${targetUser.uid}`);
  }
}

export async function cleanupOtherAdmins(
  mainAdminUid: string,
  mainAdminEmail: string
): Promise<void> {
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    const adminsSnap = await getDocs(collection(db, 'admins'));
    adminsSnap.docs.forEach((adminDoc) => {
      ops.push((batch) => {
        batch.delete(adminDoc.ref);
      });
    });

    const roleAdminsSnap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'admin'))
    );
    roleAdminsSnap.docs.forEach((userDoc) => {
      const data = userDoc.data() as UserProfile;
      if (!isBootstrappedAdminEmail(data.email)) {
        ops.push((batch) => {
          batch.update(userDoc.ref, {
            role: 'user',
            updatedAt: serverTimestamp(),
          });
        });
      }
    });

    if (ops.length > 0) {
      const removedCount = ops.length;
      ops.push((batch) => {
        const logId = generateId('log');
        batch.set(doc(db, 'auditLogs', logId), {
          id: logId,
          actorId: mainAdminUid,
          actorEmail: mainAdminEmail.slice(0, 160),
          action: 'REMOVE_OTHER_ADMINS',
          targetType: 'system',
          targetId: 'admins',
          details: `Removed ${removedCount} secondary admin record(s); enforced qismatdraw@gmail.com as sole main administrator.`.slice(
            0,
            500
          ),
          createdAt: serverTimestamp(),
        });
      });
      await commitBatchedWrites(ops);
    }
  } catch (err) {
    console.warn('Cleanup of legacy admin records skipped:', err);
  }
}

export async function recordAdminPasswordResetAction(params: {
  targetUser: UserProfile;
  method: 'email' | 'phone';
  deliveryTarget: string;
  adminUid: string;
  adminEmail: string;
  mode: 'email_link_sent' | 'security_alert';
}): Promise<void> {
  const { targetUser, method, deliveryTarget, adminUid, adminEmail, mode } = params;
  try {
    const batch = writeBatch(db);
    const notifId = generateId('ntf');
    const methodLabel = method === 'phone' ? 'Calling Number' : 'Email';
    const messageText =
      mode === 'email_link_sent'
        ? `An administrator sent a password reset link (${methodLabel} lookup) to ${deliveryTarget}. Check your inbox to set a new password.`
        : `An administrator issued a password reset reminder for your Calling Number account (${targetUser.phone || deliveryTarget}). Open Profile → Security & Password Reset to set a new password.`;

    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: targetUser.uid,
      title: `Password Reset (${methodLabel})`,
      message: messageText.slice(0, 500),
      type: 'password_reset' as NotificationType,
      prizeId: '',
      read: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const logId = generateId('log');
    batch.set(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: adminEmail.slice(0, 160),
      action: 'RESET_USER_PASSWORD',
      targetType: 'user',
      targetId: targetUser.uid,
      details: `${mode === 'email_link_sent' ? 'Sent password reset email' : 'Issued password reset alert'} for "${targetUser.displayName}" via ${methodLabel} (${deliveryTarget}).`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}

export async function submitWalletTopupRequest(params: {
  user: UserProfile;
  amountPkr: number;
  method: WalletTopupMethod;
  transactionId: string;
  senderAccount: string;
  receiptNote: string;
  cardDetails?: CardPaymentInput;
  safepaySession?: {
    orderId: string;
    tracker: string;
    checkoutUrl: string;
    receiptHash: string;
  };
}): Promise<{
  topupId: string;
  receiptHash: string;
  normalizedTransactionId: string;
}> {
  const {
    user,
    amountPkr,
    method,
    transactionId,
    senderAccount,
    receiptNote,
    cardDetails,
    safepaySession,
  } = params;
  const cleanAmountPkr = Math.round(Number(amountPkr));
  if (!Number.isFinite(cleanAmountPkr) || cleanAmountPkr < 100 || cleanAmountPkr > 10000000) {
    throw new Error('Wallet top-up amount must be between PKR 100 and PKR 10,000,000.');
  }

  let receiptHash = '';
  let normalizedTxId = '';
  let resolvedSenderAccount = senderAccount.trim().slice(0, 80);
  let resolvedCountry = 'Pakistan';

  if (safepaySession) {
    receiptHash = String(safepaySession.receiptHash || safepaySession.tracker).slice(0, 128);
    normalizedTxId = String(safepaySession.tracker).slice(0, 80);
    resolvedSenderAccount =
      resolvedSenderAccount.length >= 4 ? resolvedSenderAccount : 'QismatDraw Online Checkout (PKR)';
    resolvedCountry = 'Pakistan';

    // Idempotency check: prevent duplicate walletTopups docs for the same online order/tracker
    try {
      const existingTopupSnap = await getDocs(
        query(
          collection(db, 'walletTopups'),
          where('userId', '==', user.uid),
          where('safepayOrderId', '==', safepaySession.orderId.slice(0, 128))
        )
      );
      if (!existingTopupSnap.empty) {
        const existingDoc = existingTopupSnap.docs[0].data() as WalletTopup;
        return {
          topupId: existingDoc.id,
          receiptHash: existingDoc.receiptHash || receiptHash,
          normalizedTransactionId: existingDoc.transactionId || normalizedTxId,
        };
      }
    } catch {
      // Proceed to create fresh doc if pre-check query fails
    }
  } else if (method === 'card') {
    if (!cardDetails) {
      throw new Error('Please enter your card details for wallet top-up.');
    }
    const cardData = await verifyCardPaymentDescriptor({
      ...cardDetails,
      amountPkr: cleanAmountPkr,
      prizeId: 'wallet_topup',
      ticketNumbers: ['WALLET-TOPUP'],
    });
    receiptHash = cardData.receiptHash;
    normalizedTxId = cardData.normalizedTransactionId;
    resolvedSenderAccount = cardData.maskedCardSummary;
    resolvedCountry = cardData.billingCountry;
  } else {
    const verifyData = await verifyReceiptPaymentDescriptor({
      method,
      transactionId,
      senderAccount,
      amountPkr: cleanAmountPkr,
      prizeId: 'wallet_topup',
      ticketNumbers: ['WALLET-TOPUP'],
    });
    receiptHash = verifyData.receiptHash;
    normalizedTxId = verifyData.normalizedTransactionId;
  }

  const topupId = generateId('wtp');
  const safeUserName = (user.displayName || '').trim().slice(0, 100);
  const combinedNote = receiptNote.trim().slice(0, 300);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'walletTopups', topupId), {
      id: topupId,
      userId: user.uid,
      userName: safeUserName.length >= 2 ? safeUserName : 'Participant',
      userPhone: (user.phone || resolvedSenderAccount).slice(0, 24),
      amountPkr: cleanAmountPkr,
      method,
      billingCountry: resolvedCountry,
      transactionId: normalizedTxId,
      senderAccount: resolvedSenderAccount,
      receiptNote: combinedNote,
      receiptHash,
      ...(safepaySession
        ? {
            safepayOrderId: safepaySession.orderId.slice(0, 128),
            safepayCheckoutUrl: safepaySession.checkoutUrl.slice(0, 1200),
          }
        : {}),
      status: 'pending',
      verifiedBy: '',
      rejectionReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (!safepaySession) {
      const notifId = generateId('ntf');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: user.uid,
        title: 'Wallet Top-Up Request Submitted',
        message: `Your wallet top-up of PKR ${cleanAmountPkr.toLocaleString('en-PK')} (Ref ${normalizedTxId}) has been submitted and is queued for verification.`.slice(0, 500),
        type: 'wallet_topup_pending' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      topupId,
      receiptHash,
      normalizedTransactionId: normalizedTxId,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTopups/${topupId}`);
  }
}

export async function autoConfirmGatewayWalletTopup(params: {
  topup: WalletTopup;
  actorUid: string;
  actorEmail: string;
  isAdmin: boolean;
}): Promise<{ confirmed: boolean; newBalancePkr: number }> {
  const { topup, actorUid, actorEmail, isAdmin } = params;
  let confirmed = false;
  let nextBalance = 0;

  try {
    if (topup.userId === actorUid) {
      const preUserSnap = await getDoc(doc(db, 'users', topup.userId));
      if (!preUserSnap.exists()) {
        await ensureUserProfile(
          topup.userId,
          actorEmail || '',
          topup.userName || 'Participant',
          '',
          topup.userPhone || ''
        );
      }
    }

    await runTransaction(db, async (tx) => {
      const topupRef = doc(db, 'walletTopups', topup.id);
      const userRef = doc(db, 'users', topup.userId);

      const [topupSnap, userSnap] = await Promise.all([tx.get(topupRef), tx.get(userRef)]);
      if (!topupSnap.exists()) {
        throw new Error('Wallet recharge record was not found.');
      }
      if (!userSnap.exists()) {
        throw new Error('User account profile is still syncing. Please retry.');
      }

      const liveTopup = topupSnap.data() as WalletTopup;
      const liveUser = userSnap.data() as UserProfile;
      const beforeBalance = Number(liveUser.walletBalancePkr || 0);

      if (liveTopup.status === 'approved') {
        confirmed = true;
        nextBalance = beforeBalance;
        return;
      }
      if (liveTopup.status !== 'pending') {
        throw new Error(`Wallet recharge is already marked as ${liveTopup.status}.`);
      }
      if (
        !isAdmin &&
        (liveTopup.userId !== actorUid ||
          !liveTopup.safepayOrderId ||
          !/^(track_|trk_)[a-zA-Z0-9_-]+$/.test(liveTopup.transactionId || ''))
      ) {
        throw new Error('Wallet recharge record is missing its verified online payment reference.');
      }

      nextBalance = beforeBalance + liveTopup.amountPkr;

      tx.update(topupRef, {
        status: 'approved',
        verifiedBy: 'gateway_auto',
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      tx.update(userRef, {
        walletBalancePkr: nextBalance,
        lastGatewayTopupId: liveTopup.id,
        updatedAt: serverTimestamp(),
      });

      // Deterministic ID prevents duplicate wallet credits even under concurrent verification calls
      const wtxId = `wtx_${liveTopup.id}`.slice(0, 128);
      const isGooglePay = (liveTopup.senderAccount || '').toLowerCase().includes('google pay');
      const methodLabel = isGooglePay
        ? 'Google Pay'
        : liveTopup.method === 'card'
          ? 'Debit/Credit Card'
          : liveTopup.method === 'jazzcash'
            ? 'JazzCash'
            : liveTopup.method === 'easypaisa'
              ? 'Easypaisa'
              : liveTopup.method === 'raast'
                ? 'Raast'
                : liveTopup.method.replace('_', ' ');

      tx.set(doc(db, 'walletTransactions', wtxId), {
        id: wtxId,
        userId: liveTopup.userId,
        type: 'topup',
        amountPkr: liveTopup.amountPkr,
        balanceBeforePkr: beforeBalance,
        balanceAfterPkr: nextBalance,
        referenceId: liveTopup.transactionId,
        description: `Wallet recharge confirmed (${methodLabel})`.slice(0, 300),
        actorId: actorUid,
        createdAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: liveTopup.userId,
        title: 'Wallet Recharged!',
        message: `PKR ${liveTopup.amountPkr.toLocaleString('en-PK')} has been automatically credited to your QismatDraw Wallet via ${methodLabel} (Ref ${liveTopup.transactionId}). Available balance: PKR ${nextBalance.toLocaleString('en-PK')}.`.slice(
          0,
          500
        ),
        type: 'wallet_credited' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (isAdmin) {
        const logId = generateId('log');
        tx.set(doc(db, 'auditLogs', logId), {
          id: logId,
          actorId: actorUid,
          actorEmail: actorEmail.slice(0, 160),
          action: 'AUTO_APPROVE_GATEWAY_WALLET_TOPUP',
          targetType: 'walletTopup',
          targetId: liveTopup.id,
          details: `Gateway auto-verified wallet recharge of PKR ${liveTopup.amountPkr} for ${liveTopup.userName} (${liveTopup.transactionId}). New balance: PKR ${nextBalance}.`.slice(
            0,
            500
          ),
          createdAt: serverTimestamp(),
        });
      }

      confirmed = true;
    });

    return { confirmed, newBalancePkr: nextBalance };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTopups/${topup.id}`);
  }
}

export async function autoRejectGatewayWalletTopup(params: {
  topup: WalletTopup;
  reason: string;
  actorUid: string;
  actorEmail: string;
  isAdmin: boolean;
}): Promise<{ rejected: boolean }> {
  const { topup, reason, actorUid, actorEmail, isAdmin } = params;
  const trimmedReason = reason.trim().slice(0, 300);
  const cleanReason =
    trimmedReason.length >= 4
      ? trimmedReason
      : 'Online wallet recharge was not completed.';
  let rejected = false;

  try {
    await runTransaction(db, async (tx) => {
      const topupRef = doc(db, 'walletTopups', topup.id);
      const topupSnap = await tx.get(topupRef);
      if (!topupSnap.exists()) return;

      const liveTopup = topupSnap.data() as WalletTopup;
      if (liveTopup.status !== 'pending') return;
      if (
        !isAdmin &&
        (liveTopup.userId !== actorUid ||
          !liveTopup.safepayOrderId ||
          !/^(track_|trk_)[a-zA-Z0-9_-]+$/.test(liveTopup.transactionId || ''))
      ) {
        return;
      }

      tx.update(topupRef, {
        status: 'rejected',
        verifiedBy: 'gateway_auto',
        rejectionReason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: liveTopup.userId,
        title: 'Wallet Recharge Not Completed',
        message: `Your wallet recharge of PKR ${liveTopup.amountPkr.toLocaleString('en-PK')} (${liveTopup.transactionId}) was not completed: ${cleanReason}`.slice(
          0,
          500
        ),
        type: 'wallet_topup_rejected' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (isAdmin) {
        const logId = generateId('log');
        tx.set(doc(db, 'auditLogs', logId), {
          id: logId,
          actorId: actorUid,
          actorEmail: actorEmail.slice(0, 160),
          action: 'AUTO_REJECT_GATEWAY_WALLET_TOPUP',
          targetType: 'walletTopup',
          targetId: liveTopup.id,
          details: `Gateway auto-closed pending wallet recharge ${liveTopup.transactionId} (PKR ${liveTopup.amountPkr}): ${cleanReason}`.slice(
            0,
            500
          ),
          createdAt: serverTimestamp(),
        });
      }

      rejected = true;
    });

    return { rejected };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTopups/${topup.id}`);
  }
}

export async function approveWalletTopup(
  topup: WalletTopup,
  adminUid: string,
  adminEmail: string
): Promise<{ newBalancePkr: number }> {
  let nextBalance = 0;
  try {
    await runTransaction(db, async (tx) => {
      const topupRef = doc(db, 'walletTopups', topup.id);
      const userRef = doc(db, 'users', topup.userId);

      const topupSnap = await tx.get(topupRef);
      const userSnap = await tx.get(userRef);

      if (!topupSnap.exists()) {
        throw new Error('Wallet top-up request not found.');
      }
      if (!userSnap.exists()) {
        throw new Error('Customer profile not found.');
      }

      const liveTopup = topupSnap.data() as WalletTopup;
      if (liveTopup.status !== 'pending') {
        throw new Error('This wallet top-up request has already been processed.');
      }

      const liveUser = userSnap.data() as UserProfile;
      const beforeBalance = Number(liveUser.walletBalancePkr || 0);
      nextBalance = beforeBalance + liveTopup.amountPkr;

      tx.update(topupRef, {
        status: 'approved',
        verifiedBy: adminUid,
        updatedAt: serverTimestamp(),
      });

      tx.update(userRef, {
        walletBalancePkr: nextBalance,
        updatedAt: serverTimestamp(),
      });

      const wtxId = generateId('wtx');
      tx.set(doc(db, 'walletTransactions', wtxId), {
        id: wtxId,
        userId: liveTopup.userId,
        type: 'topup',
        amountPkr: liveTopup.amountPkr,
        balanceBeforePkr: beforeBalance,
        balanceAfterPkr: nextBalance,
        referenceId: liveTopup.transactionId,
        description: `Wallet top-up approved (${liveTopup.method.replace('_', ' ')})`.slice(0, 300),
        actorId: adminUid,
        createdAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: liveTopup.userId,
        title: 'Wallet Credited!',
        message: `PKR ${liveTopup.amountPkr.toLocaleString('en-PK')} has been credited to your QismatDraw Wallet (Ref ${liveTopup.transactionId}). Available balance: PKR ${nextBalance.toLocaleString('en-PK')}.`.slice(0, 500),
        type: 'wallet_credited' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'APPROVE_WALLET_TOPUP',
        targetType: 'walletTopup',
        targetId: liveTopup.id,
        details: `Approved wallet top-up of PKR ${liveTopup.amountPkr} for ${liveTopup.userName} (${liveTopup.transactionId}). New balance: PKR ${nextBalance}.`.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    });

    return { newBalancePkr: nextBalance };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTopups/${topup.id}`);
  }
}

export async function rejectWalletTopup(
  topup: WalletTopup,
  reason: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const cleanReason = reason.trim().slice(0, 300) || 'Top-up transaction could not be verified.';
  try {
    await runTransaction(db, async (tx) => {
      const topupRef = doc(db, 'walletTopups', topup.id);
      const topupSnap = await tx.get(topupRef);
      if (!topupSnap.exists()) {
        throw new Error('Wallet top-up request not found.');
      }
      const liveTopup = topupSnap.data() as WalletTopup;
      if (liveTopup.status !== 'pending') {
        throw new Error('Only pending wallet top-up requests can be rejected.');
      }

      tx.update(topupRef, {
        status: 'rejected',
        verifiedBy: adminUid,
        rejectionReason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: liveTopup.userId,
        title: 'Wallet Top-Up Rejected',
        message: `Your wallet top-up of PKR ${liveTopup.amountPkr.toLocaleString('en-PK')} (${liveTopup.transactionId}) was rejected: ${cleanReason}`.slice(0, 500),
        type: 'wallet_topup_rejected' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'REJECT_WALLET_TOPUP',
        targetType: 'walletTopup',
        targetId: liveTopup.id,
        details: `Rejected wallet top-up ${liveTopup.transactionId} (PKR ${liveTopup.amountPkr}) — Reason: ${cleanReason}`.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTopups/${topup.id}`);
  }
}

export async function adminAdjustUserWallet(params: {
  targetUser: UserProfile;
  action: 'credit' | 'debit';
  amountPkr: number;
  note: string;
  adminUid: string;
  adminEmail: string;
}): Promise<{ newBalancePkr: number }> {
  const { targetUser, action, amountPkr, note, adminUid, adminEmail } = params;
  const cleanAmount = Math.round(Number(amountPkr));
  if (!Number.isFinite(cleanAmount) || cleanAmount < 1 || cleanAmount > 10000000) {
    throw new Error('Adjustment amount must be between PKR 1 and PKR 10,000,000.');
  }
  const cleanNote = note.trim().slice(0, 240) || (action === 'credit' ? 'Administrator credit' : 'Administrator debit');

  let nextBalance = 0;
  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, 'users', targetUser.uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error('Customer account not found.');
      }
      const liveUser = userSnap.data() as UserProfile;
      const beforeBalance = Number(liveUser.walletBalancePkr || 0);
      if (action === 'debit' && beforeBalance < cleanAmount) {
        throw new Error(
          `Cannot debit PKR ${cleanAmount.toLocaleString('en-PK')}; customer only has PKR ${beforeBalance.toLocaleString('en-PK')}.`
        );
      }
      nextBalance = action === 'credit' ? beforeBalance + cleanAmount : beforeBalance - cleanAmount;

      tx.update(userRef, {
        walletBalancePkr: nextBalance,
        updatedAt: serverTimestamp(),
      });

      const wtxId = generateId('wtx');
      const refId = `ADJ-${wtxId.slice(-6).toUpperCase()}`;
      tx.set(doc(db, 'walletTransactions', wtxId), {
        id: wtxId,
        userId: targetUser.uid,
        type: action === 'credit' ? 'admin_credit' : 'admin_debit',
        amountPkr: cleanAmount,
        balanceBeforePkr: beforeBalance,
        balanceAfterPkr: nextBalance,
        referenceId: refId,
        description: cleanNote,
        actorId: adminUid,
        createdAt: serverTimestamp(),
      });

      const notifId = generateId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: targetUser.uid,
        title: action === 'credit' ? 'Wallet Credited by Admin' : 'Wallet Balance Adjusted',
        message:
          action === 'credit'
            ? `PKR ${cleanAmount.toLocaleString('en-PK')} has been credited to your QismatDraw Wallet (${cleanNote}). Available balance: PKR ${nextBalance.toLocaleString('en-PK')}.`.slice(0, 500)
            : `PKR ${cleanAmount.toLocaleString('en-PK')} was deducted from your QismatDraw Wallet (${cleanNote}). Available balance: PKR ${nextBalance.toLocaleString('en-PK')}.`.slice(0, 500),
        type: 'wallet_credited' as NotificationType,
        prizeId: '',
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const logId = generateId('log');
      tx.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: adminEmail.slice(0, 160),
        action: 'ADMIN_WALLET_ADJUST',
        targetType: 'user',
        targetId: targetUser.uid,
        details: `${action === 'credit' ? 'Credited' : 'Debited'} PKR ${cleanAmount} for "${targetUser.displayName}" (${cleanNote}). New balance: PKR ${nextBalance}.`.slice(0, 500),
        createdAt: serverTimestamp(),
      });
    });

    return { newBalancePkr: nextBalance };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}

export async function clearSafepayPaymentsHistory(params: {
  payments: Payment[];
  scope: 'pending' | 'rejected' | 'pending_and_rejected' | 'paid';
  adminUid: string;
  adminEmail: string;
}): Promise<{ clearedCount: number; releasedPendingCount: number }> {
  const { payments, scope, adminUid, adminEmail } = params;
  const targets = payments.filter((p) => {
    const isGateway = p.method === 'safepay' || Boolean(p.safepayOrderId);
    if (!isGateway) return false;
    const isUnsuccessful =
      p.status === 'rejected' ||
      p.status === 'failed' ||
      p.status === 'cancelled' ||
      p.status === 'expired';
    if (scope === 'paid') return p.status === 'paid' || p.status === 'verified';
    if (scope === 'pending') return p.status === 'pending';
    if (scope === 'rejected') return isUnsuccessful;
    return p.status === 'pending' || isUnsuccessful;
  });

  if (targets.length === 0) {
    return { clearedCount: 0, releasedPendingCount: 0 };
  }

  let clearedCount = 0;
  let releasedPendingCount = 0;

  try {
    for (const payment of targets) {
      if (payment.status === 'pending') {
        await rejectPaymentAndReleaseTickets(
          payment,
          'Expired/cleared from online payment history.',
          adminUid,
          adminEmail,
          'expired'
        );
        releasedPendingCount++;
      }
      await deleteDoc(doc(db, 'payments', payment.id));
      clearedCount++;
    }

    const logId = generateId('log');
    const safeActorId = auth.currentUser?.uid || adminUid;
    const safeActorEmail = (adminEmail || auth.currentUser?.email || 'qismatdraw@gmail.com')
      .trim()
      .slice(0, 160);
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: safeActorId,
      actorEmail: safeActorEmail.length >= 3 ? safeActorEmail : 'qismatdraw@gmail.com',
      action: 'CLEAR_SAFEPAY_HISTORY',
      targetType: 'payment',
      targetId: `safepay_${scope}`,
      details: `Cleared ${clearedCount} Safepay payment record(s) (scope: ${scope}${releasedPendingCount > 0 ? `, released ${releasedPendingCount} pending ticket reservation(s)` : ''}).`.slice(0, 500),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    return { clearedCount, releasedPendingCount };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'payments');
  }
}

export interface ClearAllUsersHistoryResult {
  deletedDocsCount: number;
  resetUsersCount: number;
  resetPrizesCount: number;
  collectionsCleared: string[];
}

/**
 * Admin-only account refresh for all users.
 * Refreshes user accounts (clearing transient checkout markers, finalized payment history,
 * alert notifications, and email outbox logs) while STRICTLY PRESERVING all tickets,
 * prize campaigns, draws, wallet balances, wallet payments (walletTopups & walletTransactions),
 * and every user's account/profile details.
 */
export async function clearAllUsersHistoryByAdmin(
  adminUid: string,
  adminEmail: string
): Promise<ClearAllUsersHistoryResult> {
  const collectionsToClear = ['payments', 'notifications', 'emailOutbox'];

  let deletedDocsCount = 0;
  let resetUsersCount = 0;

  try {
    // 1. Clear finalized payment history, alerts, and email logs only (preserve tickets & wallet payments)
    const [paymentsSnap, notifsSnap, emailSnap] = await Promise.all([
      getDocs(collection(db, 'payments')),
      getDocs(collection(db, 'notifications')),
      getDocs(collection(db, 'emailOutbox')),
    ]);

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

    paymentsSnap.docs.forEach((docSnap) => {
      const p = docSnap.data() as Payment;
      const isPending = p.status === 'pending' || p.status === 'processing';
      if (isPending) {
        const createdMs = extractTimestampMillis(p.createdAt);
        if (createdMs !== null && Date.now() - createdMs < 15 * 60 * 1000) {
          return;
        }
      }
      writeOps.push((b) => b.delete(docSnap.ref));
      deletedDocsCount += 1;
    });

    notifsSnap.docs.forEach((docSnap) => {
      writeOps.push((b) => b.delete(docSnap.ref));
      deletedDocsCount += 1;
    });

    emailSnap.docs.forEach((docSnap) => {
      writeOps.push((b) => b.delete(docSnap.ref));
      deletedDocsCount += 1;
    });

    // 2. Refresh user accounts (clear transient checkout markers ONLY; NEVER touch walletBalancePkr or profile)
    const usersSnap = await getDocs(collection(db, 'users'));
    usersSnap.docs.forEach((userDoc) => {
      writeOps.push((b) =>
        b.update(userDoc.ref, {
          lastWalletPaymentId: deleteField(),
          lastGatewayPaymentId: deleteField(),
          lastGatewayTopupId: deleteField(),
          updatedAt: serverTimestamp(),
        })
      );
      resetUsersCount += 1;
    });

    // 3. Record audit log
    const logId = generateId('log');
    const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: 'REFRESH_ALL_USER_ACCOUNTS',
        targetType: 'system',
        targetId: 'all_accounts_refresh',
        details: `Refreshed ${resetUsersCount} user account(s) and cleared ${deletedDocsCount} payment/alert record(s). Tickets, wallet balances, and wallet payments preserved.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedDocsCount,
      resetUsersCount,
      resetPrizesCount: 0,
      collectionsCleared: collectionsToClear,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'history_refresh');
  }
}

export interface ClearSelectedUsersHistoryResult {
  deletedDocsCount: number;
  resetUsersCount: number;
  updatedPrizesCount: number;
}

/**
 * Admin-only selective user account refresh.
 * Refreshes ONLY the selected user account(s) (clearing transient checkout markers, finalized
 * payment history, alert notifications, and email outbox logs) while STRICTLY PRESERVING all
 * tickets, prize campaigns, draws, wallet balances, wallet payments (walletTopups & walletTransactions),
 * and user account/profile details.
 */
export async function clearSelectedUsersHistoryByAdmin(
  targetUsers: Array<Pick<UserProfile, 'uid' | 'displayName' | 'email'>>,
  adminUid: string,
  adminEmail: string
): Promise<ClearSelectedUsersHistoryResult> {
  const uniqueUsersMap = new Map<string, Pick<UserProfile, 'uid' | 'displayName' | 'email'>>();
  targetUsers.forEach((u) => {
    const cleanUid = u.uid?.trim();
    if (cleanUid) {
      uniqueUsersMap.set(cleanUid, u);
    }
  });
  const uniqueUsers = Array.from(uniqueUsersMap.values());
  if (uniqueUsers.length === 0) {
    return { deletedDocsCount: 0, resetUsersCount: 0, updatedPrizesCount: 0 };
  }

  try {
    const deleteRefsMap = new Map<string, ReturnType<typeof doc>>();

    for (const target of uniqueUsers) {
      const uid = target.uid;
      const [paymentsSnap, notifsSnap, emailSnap] = await Promise.all([
        getDocs(query(collection(db, 'payments'), where('userId', '==', uid))),
        getDocs(query(collection(db, 'notifications'), where('userId', '==', uid))),
        getDocs(query(collection(db, 'emailOutbox'), where('recipientUid', '==', uid))),
      ]);

      paymentsSnap.docs.forEach((docSnap) => {
        const p = docSnap.data() as Payment;
        const isPending = p.status === 'pending' || p.status === 'processing';
        if (isPending) {
          const createdMs = extractTimestampMillis(p.createdAt);
          if (createdMs !== null && Date.now() - createdMs < 15 * 60 * 1000) {
            return;
          }
        }
        deleteRefsMap.set(docSnap.ref.path, docSnap.ref);
      });

      notifsSnap.docs.forEach((docSnap) => {
        deleteRefsMap.set(docSnap.ref.path, docSnap.ref);
      });

      emailSnap.docs.forEach((docSnap) => {
        deleteRefsMap.set(docSnap.ref.path, docSnap.ref);
      });
    }

    const writeOps: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
    deleteRefsMap.forEach((ref) => {
      writeOps.push((b) => b.delete(ref));
    });

    // Refresh ONLY transient checkout markers on the selected user accounts (preserve tickets, wallet balance, wallet payments & profiles)
    uniqueUsers.forEach((target) => {
      writeOps.push((b) =>
        b.update(doc(db, 'users', target.uid), {
          lastWalletPaymentId: deleteField(),
          lastGatewayPaymentId: deleteField(),
          lastGatewayTopupId: deleteField(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    const userNamesSummary = uniqueUsers
      .slice(0, 5)
      .map((u) => u.displayName || u.email || u.uid)
      .join(', ');
    const overflowNote =
      uniqueUsers.length > 5 ? ` +${uniqueUsers.length - 5} more` : '';
    const logId = generateId('log');
    const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
    writeOps.push((b) =>
      b.set(doc(db, 'auditLogs', logId), {
        id: logId,
        actorId: adminUid,
        actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
        action: 'REFRESH_SELECTED_USER_ACCOUNTS',
        targetType: 'user',
        targetId: uniqueUsers.length === 1 ? uniqueUsers[0].uid : 'selected_users',
        details: `Refreshed ${uniqueUsers.length} selected account(s) (${userNamesSummary}${overflowNote}): cleared ${deleteRefsMap.size} payment/alert record(s). Tickets, wallet balances, and wallet payments preserved.`.slice(
          0,
          500
        ),
        createdAt: serverTimestamp(),
      })
    );

    await commitBatchedWrites(writeOps);

    return {
      deletedDocsCount: deleteRefsMap.size,
      resetUsersCount: uniqueUsers.length,
      updatedPrizesCount: 0,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Missing or insufficient permissions')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, 'selected_users_history');
  }
}

export async function saveTestingModeSettings(
  adminUid: string,
  adminEmail: string,
  enabled: boolean
): Promise<Omit<TestingModeSettings, 'updatedAt'>> {
  const configRef = doc(db, 'settings', 'testingConfig');
  const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
  try {
    let nextSeq = 1;
    let activeTestRunId = '';
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(configRef);
      const nextRunId = enabled ? generateId('trun') : '';
      if (snap.exists()) {
        const prev = snap.data() as Partial<TestingModeSettings>;
        const existingSeq = Number(prev.nextTestSequence || 1);
        nextSeq = Number.isFinite(existingSeq) && existingSeq >= 1 ? Math.floor(existingSeq) : 1;
        activeTestRunId = enabled ? nextRunId : String(prev.activeTestRunId || '');
        tx.update(configRef, {
          enabled: Boolean(enabled),
          activeTestRunId,
          updatedByUid: adminUid,
          updatedByEmail: safeEmail,
          updatedAt: serverTimestamp(),
        });
      } else {
        activeTestRunId = nextRunId;
        tx.set(configRef, {
          id: 'testingConfig',
          enabled: Boolean(enabled),
          nextTestSequence: 1,
          activeTestRunId,
          updatedByUid: adminUid,
          updatedByEmail: safeEmail,
          updatedAt: serverTimestamp(),
        });
      }
    });

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
      action: enabled ? 'ENABLE_TESTING_MODE' : 'DISABLE_TESTING_MODE',
      targetType: 'settings',
      targetId: 'testingConfig',
      details: `Admin turned Testing Mode ${enabled ? `ON (Run ${activeTestRunId})` : 'OFF'}. Regular customers remain strictly in Production mode.`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => {});

    return {
      id: 'testingConfig',
      enabled: Boolean(enabled),
      nextTestSequence: nextSeq,
      activeTestRunId,
      updatedByUid: adminUid,
      updatedByEmail: safeEmail,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/testingConfig');
    throw err;
  }
}

export async function generateTestingTickets(params: {
  prize: Pick<Prize, 'id' | 'code' | 'title' | 'ticketPricePkr'>;
  quantity: number;
  buyerDisplayName: string;
  notes?: string;
  adminUid: string;
  adminEmail: string;
}): Promise<Array<Omit<TestingTicket, 'createdAt' | 'updatedAt'>>> {
  const qty = Math.min(50, Math.max(1, Math.floor(Number(params.quantity) || 1)));
  const safeEmail = (params.adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
  const safeBuyer = (params.buyerDisplayName || 'QA Test Buyer').trim().slice(0, 100);
  const finalBuyer = safeBuyer.length >= 2 ? safeBuyer : 'QA Test Buyer';
  const safeNotes = (params.notes || '').trim().slice(0, 300);
  const configRef = doc(db, 'settings', 'testingConfig');

  try {
    const created: Array<Omit<TestingTicket, 'createdAt' | 'updatedAt'>> = [];
    // Uses ONLY settings/testingConfig counter and testingTickets collection.
    // NEVER reads or writes production prizes, tickets, ticketLocks, payments, or users!
    await runTransaction(db, async (tx) => {
      const cfgSnap = await tx.get(configRef);
      if (!cfgSnap.exists() || !(cfgSnap.data() as Partial<TestingModeSettings>).enabled) {
        throw new Error('Enable Testing Mode first before generating test tickets.');
      }
      const startSeq = Math.max(
        1,
        Math.floor(Number((cfgSnap.data() as Partial<TestingModeSettings>).nextTestSequence || 1))
      );

      for (let i = 0; i < qty; i += 1) {
        const seq = startSeq + i;
        const ticketId = generateId('tst');
        const ticketNumber = formatTestingTicketNumber(params.prize.code, seq);
        const ticketPayload: Omit<TestingTicket, 'createdAt' | 'updatedAt'> = {
          id: ticketId,
          ticketNumber,
          sequenceNumber: seq,
          prizeId: params.prize.id,
          prizeTitle: params.prize.title.slice(0, 140),
          label: 'TEST TICKET',
          environment: 'testing',
          isTesting: true,
          pricePkr: Math.max(0, Number(params.prize.ticketPricePkr || 0)),
          buyerDisplayName: finalBuyer,
          notes: safeNotes,
          createdByUid: params.adminUid,
          createdByEmail: safeEmail,
          status: 'testing',
        };
        tx.set(doc(db, TESTING_TICKETS_COLLECTION, ticketId), {
          ...ticketPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        created.push(ticketPayload);
      }

      tx.update(configRef, {
        nextTestSequence: startSeq + qty,
        updatedByUid: params.adminUid,
        updatedByEmail: safeEmail,
        updatedAt: serverTimestamp(),
      });
    });

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: params.adminUid,
      actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
      action: 'GENERATE_TESTING_TICKETS',
      targetType: 'testingTicket',
      targetId: params.prize.id,
      details: `Generated ${created.length} isolated TEST TICKET(s) for "${params.prize.title}" (${created[0]?.ticketNumber || ''}${created.length > 1 ? `..${created[created.length - 1]?.ticketNumber}` : ''}). Zero production impact.`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => {});

    return created;
  } catch (err) {
    if (err instanceof Error && /Enable Testing Mode first/i.test(err.message)) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, TESTING_TICKETS_COLLECTION);
    throw err;
  }
}

export interface TestingHistoryCountsResult {
  totalCount: number;
  byCollection: Record<string, number>;
}

/**
 * Counts all internally tagged Testing Mode records (`isTesting == true`) across
 * shared Firestore collections plus any legacy `testingTickets` documents.
 */
export async function getTestingHistoryCountsByAdmin(): Promise<TestingHistoryCountsResult> {
  if (!isVerifiedCurrentBootstrappedAdmin()) {
    throw new Error('Only a verified administrator can inspect testing history counts.');
  }

  const byCollection: Record<string, number> = {};
  let totalCount = 0;

  await Promise.all([
    ...SHARED_TESTING_CLEANUP_COLLECTIONS.map(async (colName) => {
      try {
        const snap = await getCountFromServer(
          query(collection(db, colName), where('isTesting', '==', true))
        );
        const count = Number(snap.data().count || 0);
        byCollection[colName] = count;
        totalCount += count;
      } catch {
        byCollection[colName] = 0;
      }
    }),
    (async () => {
      try {
        const snap = await getCountFromServer(collection(db, TESTING_TICKETS_COLLECTION));
        const count = Number(snap.data().count || 0);
        byCollection[TESTING_TICKETS_COLLECTION] = count;
        totalCount += count;
      } catch {
        byCollection[TESTING_TICKETS_COLLECTION] = 0;
      }
    })(),
  ]);

  return { totalCount, byCollection };
}

export async function clearAllTestingHistoryByAdmin(
  adminUid: string,
  adminEmail: string
): Promise<{
  deletedCount: number;
  deletedByCollection: Record<string, number>;
}> {
  if (!isVerifiedCurrentBootstrappedAdmin({ uid: adminUid, email: adminEmail })) {
    throw new Error('Only a verified administrator can clear testing history.');
  }

  const safeEmail = (adminEmail || 'qismatdraw@gmail.com').trim().slice(0, 160);
  const deletedByCollection: Record<string, number> = {};
  let deletedCount = 0;
  // Track ONLY the verified admin's own deleted non-cancelled testing tickets so
  // customer userPrizeLimits and shared prize counters/serial numbers are NEVER modified.
  const adminTicketLimitDeltas = new Map<string, number>();

  try {
    // 1. Delete verified testing records (`isTesting === true`) from all shared collections
    for (const colName of SHARED_TESTING_CLEANUP_COLLECTIONS) {
      let colDeleted = 0;
      for (let loop = 0; loop < 500; loop += 1) {
        const snap = await getDocs(
          query(collection(db, colName), where('isTesting', '==', true), limit(400))
        );
        if (snap.empty) break;

        // Defense-in-depth: double-check exact boolean `isTesting === true` before deleting any doc
        const verifiedTestDocs = snap.docs.filter((d) => d.data()?.isTesting === true);
        if (verifiedTestDocs.length === 0) break;

        if (colName === 'tickets') {
          for (const tDoc of verifiedTestDocs) {
            const tData = tDoc.data() as Partial<Ticket>;
            if (
              tData.userId === adminUid &&
              tData.prizeId &&
              tData.status !== 'cancelled'
            ) {
              const key = `${adminUid}_${tData.prizeId}`;
              adminTicketLimitDeltas.set(key, (adminTicketLimitDeltas.get(key) || 0) + 1);
            }
          }
        }

        await commitBatchedWrites(
          verifiedTestDocs.map((d) => (b) => b.delete(doc(db, colName, d.id)))
        );
        colDeleted += verifiedTestDocs.length;
        if (snap.size < 400) break;
      }
      deletedByCollection[colName] = colDeleted;
      deletedCount += colDeleted;
    }

    // 2. Delete all legacy isolated `testingTickets` documents
    let legacyDeleted = 0;
    for (let loop = 0; loop < 500; loop += 1) {
      const snap = await getDocs(
        query(collection(db, TESTING_TICKETS_COLLECTION), limit(400))
      );
      if (snap.empty) break;
      await commitBatchedWrites(
        snap.docs.map((d) => (b) => b.delete(doc(db, TESTING_TICKETS_COLLECTION, d.id)))
      );
      legacyDeleted += snap.size;
      if (snap.size < 400) break;
    }
    deletedByCollection[TESTING_TICKETS_COLLECTION] = legacyDeleted;
    deletedCount += legacyDeleted;

    // 3. Safely decrement ONLY the verified admin's own userPrizeLimits entries
    //    for deleted testing tickets (never touches customer limits or shared prize counters/serials).
    for (const [limitId, delta] of adminTicketLimitDeltas.entries()) {
      if (delta <= 0) continue;
      try {
        await runTransaction(db, async (tx) => {
          const limitRef = doc(db, 'userPrizeLimits', limitId);
          const snap = await tx.get(limitRef);
          if (!snap.exists()) return;
          const current = Number(snap.data()?.ticketCount || 0);
          const nextCount = Math.max(0, current - delta);
          if (nextCount === 0) {
            tx.delete(limitRef);
          } else {
            tx.update(limitRef, {
              ticketCount: nextCount,
              updatedAt: serverTimestamp(),
            });
          }
        });
      } catch {
        // Non-fatal: never block testing cleanup if a limit doc was already adjusted
      }
    }

    // 4. Reset Testing Mode run pointer and legacy test sequence counter (settings/testingConfig is never deleted)
    const configRef = doc(db, 'settings', 'testingConfig');
    const cfgSnap = await getDoc(configRef);
    if (cfgSnap.exists()) {
      await updateDoc(configRef, {
        nextTestSequence: 1,
        activeTestRunId: '',
        updatedByUid: adminUid,
        updatedByEmail: safeEmail,
        updatedAt: serverTimestamp(),
      });
    }

    const summaryParts = Object.entries(deletedByCollection)
      .filter(([, count]) => count > 0)
      .map(([col, count]) => `${col}:${count}`)
      .join(', ');

    const logId = generateId('log');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorId: adminUid,
      actorEmail: safeEmail.length >= 3 ? safeEmail : 'qismatdraw@gmail.com',
      action: 'CLEAR_TESTING_HISTORY',
      targetType: 'testingHistory',
      targetId: 'all_testing_history',
      details: `Cleared ${deletedCount} verified testing record(s)${summaryParts ? ` (${summaryParts})` : ''}. Production records, counters, and serial numbers untouched.`.slice(
        0,
        500
      ),
      createdAt: serverTimestamp(),
    }).catch(() => {});

    return { deletedCount, deletedByCollection };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'testingHistory');
    throw err;
  }
}

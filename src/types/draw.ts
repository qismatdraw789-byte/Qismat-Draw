import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'user' | 'admin';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  city?: string;
  address?: string;
  photoURL?: string;
  role: UserRole;
  referralCode?: string;
  qismatPoints?: number;
  walletBalancePkr?: number;
  lastWalletPaymentId?: string;
  lastGatewayPaymentId?: string;
  lastGatewayTopupId?: string;
  referredBy?: string;
  firstPurchaseRewarded?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PrizeStatus = 'active' | 'sold_out' | 'draw_scheduled' | 'completed' | 'cancelled';
export type DrawStatus = 'pending' | 'scheduled' | 'live' | 'completed';

export interface Prize {
  id: string;
  code: string;
  title: string;
  description: string;
  category: string;
  imageUrl: string;
  prizeValuePkr: number;
  ticketPricePkr: number;
  totalTickets: number;
  maxTicketsPerUser: number;
  soldTickets: number;
  pendingTickets: number;
  collectedAmountPkr: number;
  nextSequenceNumber: number;
  status: PrizeStatus;
  drawStatus: DrawStatus;
  drawScheduledAt: string;
  isDisabled?: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TicketStatus = 'pending' | 'confirmed' | 'cancelled' | 'won';

export interface Ticket {
  id: string;
  ticketNumber: string;
  sequenceNumber: number;
  prizeId: string;
  prizeTitle: string;
  userId: string;
  buyerDisplayName: string;
  paymentId: string;
  pricePkr: number;
  status: TicketStatus;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PaymentMethod =
  | 'card'
  | 'easypaisa'
  | 'jazzcash'
  | 'bank_transfer'
  | 'raast'
  | 'wallet'
  | 'safepay'
  | 'cashmaal'
  | 'volzix';
export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'verified'
  | 'rejected';

export interface Payment {
  id: string;
  userId: string;
  userName: string;
  userPhone: string;
  prizeId: string;
  prizeTitle: string;
  ticketIds: string[];
  ticketNumbers: string[];
  ticketCount: number;
  amountPkr: number;
  method: PaymentMethod;
  billingCountry?: string;
  transactionId: string;
  senderAccount: string;
  receiptNote: string;
  receiptHash: string;
  safepayOrderId?: string;
  safepayCheckoutUrl?: string;
  status: PaymentStatus;
  verifiedBy: string;
  rejectionReason: string;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ClaimStatus =
  | 'unclaimed'
  | 'claimed'
  | 'claim_submitted'
  | 'processing'
  | 'dispatched'
  | 'delivered';

export type TicketCleanupStatus = 'pending' | 'processing' | 'completed';

export interface DrawResult {
  id: string;
  prizeId: string;
  prizeTitle: string;
  prizeImageUrl: string;
  prizeValuePkr: number;
  ticketPricePkr: number;
  totalTickets: number;
  eligibleTicketCount: number;
  eligibleTicketSample: string[];
  eligiblePoolSha256: string;
  winningTicketId: string;
  winningTicketNumber: string;
  winningIndex: number;
  winnerUserId: string;
  winnerDisplayName: string;
  drawScheduledAt: string;
  executedAt: string;
  executedBy: string;
  algorithm: string;
  serverSeedHash: string;
  auditDigest: string;
  claimStatus: ClaimStatus;
  claimNotes: string;
  status: 'completed';
  winnerAnnouncedAt?: string;
  ticketCleanupAt?: string;
  ticketCleanupStatus?: TicketCleanupStatus;
  cleanedTicketCount?: number;
  cleanedAt?: string;
  winningTicketPreserved?: boolean;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TestingModeSettings {
  id: 'testingConfig';
  enabled: boolean;
  nextTestSequence: number;
  activeTestRunId?: string;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt?: Timestamp;
}

export interface TestingTicket {
  id: string;
  ticketNumber: string;
  sequenceNumber: number;
  prizeId: string;
  prizeTitle: string;
  label: 'TEST TICKET';
  environment: 'testing';
  isTesting: true;
  pricePkr: number;
  buyerDisplayName: string;
  notes: string;
  createdByUid: string;
  createdByEmail: string;
  status: 'testing';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type NotificationType =
  | 'ticket_pending'
  | 'ticket_confirmed'
  | 'payment_rejected'
  | 'prize_sold_out'
  | 'draw_scheduled'
  | 'draw_live'
  | 'winner_announced'
  | 'claim_update'
  | 'referral_reward'
  | 'password_reset'
  | 'wallet_topup_pending'
  | 'wallet_credited'
  | 'wallet_topup_rejected'
  | 'app_update';

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: NotificationType;
  prizeId: string;
  read: boolean;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
}

export type TicketPriceFontFamily = 'mono' | 'sans' | 'display' | 'serif' | 'condensed';
export type TicketPriceFontWeight = 'semibold' | 'bold' | 'extrabold' | 'black';
export type TicketPriceSize = 'normal' | 'large';
export type AppFontStylePreset =
  | 'default'
  | 'outfit'
  | 'editorial'
  | 'condensed'
  | 'inter'
  | 'poppins'
  | 'roboto'
  | 'montserrat'
  | 'lato'
  | 'merriweather';
export type AppFontSizePreset = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AppFontWeightPreset = 'light' | 'regular' | 'medium' | 'bold';

export interface PaymentSettings {
  id: string;
  bankName: string;
  bankAccountTitle: string;
  bankAccountNumber: string;
  bankIban: string;
  easypaisaTitle: string;
  easypaisaNumber: string;
  jazzcashTitle: string;
  jazzcashNumber: string;
  raastId: string;
  raastTitle: string;
  showCard?: boolean;
  showGooglePay?: boolean;
  showEasypaisa?: boolean;
  showJazzcash?: boolean;
  showBankTransfer?: boolean;
  showRaast?: boolean;
  showWallet?: boolean;
  showSafepay?: boolean;
  showCashmaal?: boolean;
  showVolzix?: boolean;
  cardSettlementBank?: string;
  cardSettlementHolder?: string;
  cardSettlementIban?: string;
  cardSettlementAccountNo?: string;
  cardSettlementSwift?: string;
  prizeCurrencyEnabled?: boolean;
  prizeCurrencyCode?: string;
  prizeCurrencyCustomRate?: number;
  showAllCountryCurrencies?: boolean;
  publicShareOrigin?: string;
  androidLatestVersion?: string;
  androidUpdateUrl?: string;
  androidUpdateNotes?: string;
  forceAndroidUpdate?: boolean;
  ticketPriceColor?: string;
  buyButtonColor?: string;
  ticketPriceFontFamily?: TicketPriceFontFamily;
  ticketPriceFontWeight?: TicketPriceFontWeight;
  ticketPriceItalic?: boolean;
  ticketPriceSize?: TicketPriceSize;
  appFontStyle?: AppFontStylePreset;
  appFontScale?: AppFontSizePreset;
  appFontWeight?: AppFontWeightPreset;
  textColor?: string;
  headingFontSizePx?: number;
  subtitleFontSizePx?: number;
  paragraphFontSizePx?: number;
  buttonFontSizePx?: number;
  buttonPriceTextSizePx?: number;
  labelFontSizePx?: number;
  navFontSizePx?: number;
  lineHeight?: number;
  letterSpacingEm?: number;
  mobileFontScale?: number;
  tabletFontScale?: number;
  themeRevision?: number;
  updatedAt?: Timestamp;
}

export interface MaintenanceSettings {
  id: 'maintenance';
  enabled: boolean;
  title: string;
  message: string;
  estimatedReturn: string;
  updatedByUid: string;
  updatedAt?: Timestamp;
}

export interface UserPrizeLimit {
  id: string;
  userId: string;
  prizeId: string;
  ticketCount: number;
  updatedAt?: Timestamp;
}

export interface ReferralCodeRecord {
  code: string;
  ownerUid: string;
  ownerDisplayName: string;
  createdAt?: Timestamp;
}

export type ReferralStatus = 'invited' | 'rewarded';

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  referredUid: string;
  referredDisplayName: string;
  referralCodeUsed: string;
  status: ReferralStatus;
  pointsAwarded: number;
  rewardedPaymentId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TransactionalEmailEvent = 'ticket_purchase' | 'draw_winner';
export type EmailDispatchStatus = 'queued' | 'sent' | 'failed';

export interface EmailOutboxRecord {
  id: string;
  eventType: TransactionalEmailEvent;
  functionName: string;
  recipientUid: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  prizeId: string;
  referenceId: string;
  status: EmailDispatchStatus;
  providerMessageId: string;
  errorMessage: string;
  triggeredBy: string;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type WinnerMediaType = 'photo' | 'video';
export type WinnerMediaUploaderRole = 'winner' | 'customer' | 'admin';

export interface WinnerMediaItem {
  id: string;
  drawId: string;
  winnerUserId?: string;
  prizeId: string;
  prizeTitle: string;
  winningTicketNumber: string;
  mediaType: WinnerMediaType;
  mediaUrl: string;
  mimeType: string;
  caption: string;
  uploaderUid: string;
  uploaderName: string;
  uploaderRole: WinnerMediaUploaderRole;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
}

export type WalletTopupMethod =
  | 'card'
  | 'easypaisa'
  | 'jazzcash'
  | 'bank_transfer'
  | 'raast'
  | 'safepay'
  | 'cashmaal'
  | 'volzix';
export type WalletTopupStatus = 'pending' | 'approved' | 'rejected';

export interface WalletTopup {
  id: string;
  userId: string;
  userName: string;
  userPhone: string;
  amountPkr: number;
  method: WalletTopupMethod;
  billingCountry?: string;
  transactionId: string;
  senderAccount: string;
  receiptNote: string;
  receiptHash: string;
  safepayOrderId?: string;
  safepayCheckoutUrl?: string;
  status: WalletTopupStatus;
  verifiedBy: string;
  rejectionReason: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type WalletTransactionType =
  | 'topup'
  | 'ticket_debit'
  | 'refund'
  | 'admin_credit'
  | 'admin_debit';

export interface WalletTransaction {
  id: string;
  userId: string;
  type: WalletTransactionType;
  amountPkr: number;
  balanceBeforePkr: number;
  balanceAfterPkr: number;
  referenceId: string;
  description: string;
  actorId: string;
  isTesting?: boolean;
  environment?: 'production' | 'testing';
  testRunId?: string;
  createdAt?: Timestamp;
}

export type SafepayTxStatus =
  | 'pending'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired';
export type SafepayPaymentMethodId = 'card' | 'google_pay' | 'jazzcash' | 'easypaisa' | 'raast';
export type SafepayOrderPurpose = 'ticket' | 'wallet_topup';
export type SafepayRefundStatus =
  | 'none'
  | 'refund_pending'
  | 'refunded'
  | 'refund_failed'
  | 'unsupported';

export interface SafepayMethodCapability {
  id: SafepayPaymentMethodId;
  label: string;
  enabled: boolean;
  intent: string;
  checkoutFlow?: 'embedded' | 'hosted_v1';
  apiEngine?: 'payments_2_0' | 'legacy_v1';
  httpStatus?: number;
  reason: string;
  activationRequirement?: string;
}

export type PaymentGatewayId = 'safepay' | 'cashmaal' | 'volzix';

export interface SafepayOrderRecord {
  gateway?: PaymentGatewayId;
  orderId: string;
  tracker: string;
  checkoutUrl: string;
  apiVersion?: 'v1' | 'v3';
  checkoutFlow?: 'embedded' | 'hosted_v1' | 'direct_wallet';
  environment: 'sandbox' | 'production';
  currency: 'PKR';
  amountPkr: number;
  amountPaisa: number;
  status: SafepayTxStatus;
  safepayState: string;
  failureReason?: string;
  expiresAt?: string;
  holdExpiresAt?: string;
  inventoryHoldId?: string;
  idempotencyKey?: string;
  refundStatus?: SafepayRefundStatus;
  refundReference?: string;
  refundMessage?: string;
  refundAttemptedAt?: string;
  isTestPayment: boolean;
  purpose?: SafepayOrderPurpose;
  paymentMethod?: SafepayPaymentMethodId;
  cashmaalPayMethod?: 'epa' | 'jca' | 'cm' | 'pm' | 'btc' | '';
  safepayIntent?: string;
  topupId?: string;
  userId: string;
  userName: string;
  userEmail: string;
  userPhone: string;
  prizeId: string;
  prizeTitle: string;
  ticketCount: number;
  ticketNumbers: string[];
  paymentIds: string[];
  verifiedByWebhook: boolean;
  verifiedByReporter: boolean;
  webhookEventId: string;
  webhookSignatureValid: boolean;
  receiptHash: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt: string;
}

export interface SafepayConfigStatus {
  configured: boolean;
  publicApiKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookConfigured: boolean;
  environment: 'sandbox' | 'production';
  currency: 'PKR';
  customAmountAllowed?: boolean;
  dailyLimitEnabled?: boolean;
  repeatedTestsAllowed?: boolean;
  livePaymentsDisabled?: boolean;
  autoVerificationEnabled?: boolean;
  checkoutTimeoutSeconds?: number;
  inventoryHoldSeconds?: number;
  checkoutBaseUrl: string;
  paymentMethods?: Record<SafepayPaymentMethodId, SafepayMethodCapability>;
  supportedMethods?: SafepayPaymentMethodId[];
  capabilitiesCheckedAt?: string;
}

export type AppPlatform = 'android' | 'ios' | 'web';

export type AndroidUpdateChannel = 'play_store_or_apk' | 'play_store' | 'verified_apk';

export type AppUpdateLifecycleStatus =
  | 'up_to_date'
  | 'update_available'
  | 'updating'
  | 'updated'
  | 'failed';

export interface AppReleaseSettings {
  id: 'appRelease';
  latestVersion: string;
  androidVersion: string;
  iosVersion: string;
  webVersion: string;
  minSupportedVersion: string;
  mandatory: boolean;
  releaseNotes: string;
  publishedReleaseId: string;
  androidChannel: AndroidUpdateChannel;
  androidPlayStoreUrl?: string;
  androidApkUrl?: string;
  iosAppStoreUrl?: string;
  publishedByUid: string;
  publishedByEmail: string;
  publishedAt: string;
  updatedAt?: Timestamp;
}

export interface AppUpdateStatusRecord {
  id: string;
  userId: string;
  userEmail?: string;
  platform: AppPlatform;
  installedVersion: string;
  targetVersion: string;
  buildId: string;
  publishedReleaseId: string;
  status: AppUpdateLifecycleStatus;
  errorMessage: string;
  verifiedAt: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GatewayPublicStatus {
  id: PaymentGatewayId;
  name: string;
  subtitle: string;
  enabled: boolean;
  checkoutEnabled: boolean;
  configured: boolean;
  checkoutReady: boolean;
  environment: 'sandbox' | 'production';
  currency: 'PKR';
  apiKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookConfigured: boolean;
}


import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Ticket as TicketIcon,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatPkr } from '../lib/formatters';
import { getTicketPriceClassName, resolveAppearanceSettings } from '../lib/appearanceTheme';
import { fetchPublicPaymentGateways } from '../lib/paymentGatewayClient';
import type { GatewayPublicStatus, PaymentSettings, Prize, UserProfile } from '../types/draw';
import { CurrencySelector } from './CurrencySelector';
import { PrizePhotoFrame } from './PrizePhotoFrame';

export interface CartItem {
  prize: Prize;
  quantity: number;
}

interface CartViewProps {
  items: CartItem[];
  availablePrizes: Prize[];
  user?: UserProfile | null;
  userTicketCountByPrize?: Record<string, number>;
  formatMoney?: (amountPkr: number) => string;
  currencyCode?: string;
  adminDefaultCurrency?: string;
  hasCustomerCurrencyOverride?: boolean;
  showAllCountryCurrencies?: boolean;
  onChangeCurrency?: (code: string) => void;
  onResetCurrency?: () => void;
  onAddItem: (prize: Prize) => void;
  onUpdateQuantity: (prizeId: string, delta: number) => void;
  onRemoveItem: (prizeId: string) => void;
  onClearCart: () => void;
  onCheckoutAll: () => void;
  onCheckoutWithWallet?: () => void;
  isAdmin?: boolean;
  showWallet?: boolean;
  paymentSettings?: PaymentSettings;
  onBrowsePrizes: () => void;
}

export function CartView({
  items,
  availablePrizes,
  user = null,
  userTicketCountByPrize = {},
  formatMoney = formatPkr,
  currencyCode = 'PKR',
  adminDefaultCurrency = 'PKR',
  hasCustomerCurrencyOverride = false,
  showAllCountryCurrencies = false,
  onChangeCurrency,
  onResetCurrency,
  onAddItem,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onCheckoutAll,
  onCheckoutWithWallet,
  isAdmin = false,
  showWallet = true,
  paymentSettings,
  onBrowsePrizes,
}: CartViewProps) {
  const [publicGateways, setPublicGateways] = useState<GatewayPublicStatus[]>([]);
  useEffect(() => {
    let active = true;
    void fetchPublicPaymentGateways()
      .then((list) => {
        if (active) setPublicGateways(list);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const cashmaalReady = Boolean(publicGateways.find((g) => g.id === 'cashmaal')?.checkoutReady);
  const volzixReady = Boolean(publicGateways.find((g) => g.id === 'volzix')?.checkoutReady);
  const appearance = resolveAppearanceSettings(paymentSettings);
  const priceStyleClass = getTicketPriceClassName(appearance);
  const totalTickets = items.reduce((sum, item) => sum + item.quantity, 0);
  const grandTotal = items.reduce(
    (sum, item) => sum + item.prize.ticketPricePkr * item.quantity,
    0
  );

  const cartPrizeIds = new Set(items.map((i) => i.prize.id));
  const addablePrizes = availablePrizes.filter((p) => {
    const remaining = p.totalTickets - p.soldTickets;
    const usedByUser = userTicketCountByPrize[p.id] ?? 0;
    const remainingQuota = Math.max(0, p.maxTicketsPerUser - usedByUser);
    return (
      p.status === 'active' &&
      !p.isDisabled &&
      remaining > 0 &&
      remainingQuota > 0 &&
      !cartPrizeIds.has(p.id)
    );
  });

  const hasBlockedItem = items.some(({ prize, quantity }) => {
    const remaining = Math.max(0, prize.totalTickets - prize.soldTickets);
    const usedByUser = userTicketCountByPrize[prize.id] ?? 0;
    const remainingQuota = Math.max(0, prize.maxTicketsPerUser - usedByUser);
    const maxAllowed = Math.min(remaining, remainingQuota, 50);
    return prize.status !== 'active' || Boolean(prize.isDisabled) || maxAllowed <= 0 || quantity > maxAllowed;
  });

  const walletBalancePkr = Number(user?.walletBalancePkr ?? 0);

  return (
    <section className={`max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 space-y-4 ${items.length > 0 ? 'pb-32' : 'pb-12'}`}>
      {/* Top Header Bar (Back · Ticket Selection · Campaign(s) / Entries) */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBrowsePrizes}
          aria-label="Back to active campaigns"
          className="min-w-[44px] min-h-[44px] rounded-full bg-white border border-zinc-200 hover:bg-zinc-50 active:scale-95 flex items-center justify-center text-zinc-900 shadow-xs transition-all cursor-pointer shrink-0 touch-manipulation"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="text-center min-w-0">
          <h1 className="text-base sm:text-lg font-extrabold text-zinc-900 font-display tracking-tight truncate">
            Ticket Cart
          </h1>
        </div>

        <div className="text-right text-xs leading-snug text-zinc-600 shrink-0 tabular-nums">
          <div>
            Campaigns:{' '}
            <strong className="font-mono-tabular text-zinc-900">{items.length}</strong>
          </div>
          <div>
            Tickets:{' '}
            <strong className="font-mono-tabular text-[var(--qd-accent)]">{totalTickets}</strong>
          </div>
        </div>
      </div>

      {/* Currency Switcher & Clear Cart Action */}
      {(showAllCountryCurrencies || items.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {showAllCountryCurrencies && onChangeCurrency && (
              <CurrencySelector
                value={currencyCode}
                adminDefaultCode={adminDefaultCurrency}
                hasCustomerOverride={hasCustomerCurrencyOverride}
                onChange={onChangeCurrency}
                onResetToDefault={onResetCurrency}
              />
            )}
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={onClearCart}
              className="min-h-[36px] px-2.5 text-xs font-semibold text-zinc-500 hover:text-red-600 transition-colors cursor-pointer"
            >
              Clear All
            </button>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-3xl p-8 sm:p-12 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] flex items-center justify-center mx-auto">
            <ShoppingBag className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-zinc-900 font-display">Your Ticket Cart is Empty</h2>
          <p className="text-sm text-zinc-600 max-w-md mx-auto">
            Select tickets from any active campaign to view pricing, adjust quantities, and proceed to payment.
          </p>
          <button
            type="button"
            onClick={onBrowsePrizes}
            className="min-h-[48px] px-7 py-3 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] active:scale-[0.98] text-[var(--qd-buy-btn-text)] text-sm font-bold rounded-full transition-all cursor-pointer"
          >
            Browse Active Campaigns
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Selected Ticket Cards */}
          <div className="space-y-3">
            {items.map(({ prize, quantity }) => {
              const remaining = Math.max(
                0,
                prize.totalTickets - prize.soldTickets
              );
              const usedByUser = userTicketCountByPrize[prize.id] ?? 0;
              const remainingQuota = Math.max(0, prize.maxTicketsPerUser - usedByUser);
              const maxAllowed = Math.min(remaining, remainingQuota, 50);
              const isClosed = prize.status !== 'active' || Boolean(prize.isDisabled) || remaining <= 0;
              const isOverLimit = !isClosed && (remainingQuota <= 0 || quantity > maxAllowed);
              const lineSubtotal = prize.ticketPricePkr * quantity;

              return (
                <div
                  key={prize.id}
                  className={`bg-white border rounded-3xl p-4 sm:p-5 shadow-xs space-y-3 ${
                    isClosed || isOverLimit ? 'border-amber-300 bg-amber-50/30' : 'border-zinc-200/90'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <PrizePhotoFrame
                      src={prize.imageUrl}
                      alt={prize.title}
                      fallbackTitle={prize.title}
                      aspectClassName="w-20 h-20 sm:w-24 sm:h-24"
                      roundedClassName="rounded-2xl"
                      fitMode="fit"
                      className="shrink-0"
                    />

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="text-sm sm:text-base font-extrabold text-zinc-900 font-display leading-snug line-clamp-2">
                            {prize.title}
                          </h2>
                          <div className="text-xs font-semibold text-[var(--qd-accent)] mt-0.5 tabular-nums">
                            You will get {quantity} {quantity === 1 ? 'Ticket Entry' : 'Ticket Entries'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(prize.id)}
                          aria-label={`Remove ${prize.title} from cart`}
                          title="Remove from cart"
                          className="min-w-[40px] min-h-[40px] -mt-1 -mr-1.5 rounded-full flex items-center justify-center text-zinc-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                        <span>
                          <strong className="font-mono-tabular text-emerald-700">
                            {remaining.toLocaleString('en-PK')}
                          </strong>{' '}
                          available · Max {maxAllowed} for you
                        </span>
                        <span className="font-mono-tabular">
                          Subtotal:{' '}
                          <strong className="text-zinc-900 font-bold text-xs">
                            {formatMoney(lineSubtotal)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Unit Price + Touch-Friendly Stepper Row */}
                  <div className="flex items-center justify-between gap-2 bg-[#F4F4F7] rounded-2xl px-3.5 py-2">
                    <div className="min-w-0">
                      <div className={`text-sm font-extrabold leading-tight truncate ${priceStyleClass}`} style={{ color: 'var(--qd-price-on-light)' }}>
                        {formatMoney(prize.ticketPricePkr)}
                      </div>
                      <div className="text-[11px] text-zinc-500 leading-tight">
                        Price per ticket
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 bg-white border border-zinc-200/90 rounded-full p-1 shadow-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateQuantity(prize.id, -1)}
                        aria-label={`Decrease quantity for ${prize.title}`}
                        className="w-10 h-10 rounded-full bg-zinc-100 hover:bg-zinc-200 active:scale-95 flex items-center justify-center text-zinc-800 transition-all cursor-pointer touch-manipulation"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="min-w-[2.25rem] text-center font-mono-tabular text-sm font-extrabold text-zinc-900">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        disabled={isClosed || quantity >= maxAllowed}
                        onClick={() => onUpdateQuantity(prize.id, 1)}
                        aria-label={`Increase quantity for ${prize.title}`}
                        className="w-10 h-10 rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] active:scale-95 disabled:opacity-40 text-[var(--qd-buy-btn-text)] flex items-center justify-center transition-all cursor-pointer touch-manipulation"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {(isClosed || isOverLimit) && (
                    <div className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-3 py-2 rounded-xl">
                      {isClosed
                        ? 'Sales closed or sold out — remove this item to checkout.'
                        : remainingQuota <= 0
                          ? `Customer limit reached (max ${prize.maxTicketsPerUser} tickets) — remove item.`
                          : `Max ${maxAllowed} ticket(s) available for you — reduce quantity.`}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Available Campaigns Quick-Add Strip */}
          {addablePrizes.length > 0 && (
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-4 space-y-3 shadow-xs">
              <div className="text-xs font-bold text-zinc-800 flex items-center gap-1.5">
                <TicketIcon className="w-4 h-4 text-[var(--qd-accent)]" />
                Add Available Tickets from Other Campaigns
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {addablePrizes.slice(0, 4).map((p) => {
                  const avail = Math.max(0, p.totalTickets - p.soldTickets);
                  return (
                    <div
                      key={p.id}
                      className="bg-zinc-50 border border-zinc-200/90 rounded-2xl p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-zinc-900 truncate">{p.title}</div>
                        <div className="text-[11px] font-mono-tabular text-zinc-600 mt-0.5">
                          <strong className={priceStyleClass} style={{ color: 'var(--qd-price-on-light)' }}>{formatMoney(p.ticketPricePkr)}</strong> ·{' '}
                          {avail.toLocaleString('en-PK')} left
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onAddItem(p)}
                        className="min-h-[40px] px-3.5 py-2 text-xs font-bold bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] active:scale-95 text-[var(--qd-accent)] rounded-full shrink-0 cursor-pointer transition-all whitespace-nowrap touch-manipulation"
                      >
                        + Add
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Safe and Secure Payment Methods Strip */}
          <div className="bg-white border border-zinc-200/90 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-zinc-500 uppercase">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Safe &amp; Secure Payment Methods</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-extrabold">
              {(isAdmin || (showWallet && paymentSettings?.showWallet !== false)) && (
                <span
                  className={`px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 text-zinc-900 ${
                    isAdmin && paymentSettings?.showWallet === false ? 'opacity-55 border-dashed border-amber-400' : ''
                  }`}
                >
                  Wallet{isAdmin && paymentSettings?.showWallet === false ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || (paymentSettings?.showGooglePay !== false && paymentSettings?.showSafepay !== false)) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-zinc-950 text-white ${
                    isAdmin && (paymentSettings?.showGooglePay === false || paymentSettings?.showSafepay === false)
                      ? 'opacity-55'
                      : ''
                  }`}
                >
                  GPay{isAdmin && (paymentSettings?.showGooglePay === false || paymentSettings?.showSafepay === false) ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || paymentSettings?.showRaast !== false) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-[#0F766E] text-white ${
                    isAdmin && paymentSettings?.showRaast === false ? 'opacity-55' : ''
                  }`}
                >
                  Raast{isAdmin && paymentSettings?.showRaast === false ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || (paymentSettings?.showCashmaal === true && cashmaalReady)) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-[#0369A1] text-white ${
                    isAdmin && (!paymentSettings?.showCashmaal || !cashmaalReady) ? 'opacity-55' : ''
                  }`}
                >
                  CashMaal{isAdmin && (!paymentSettings?.showCashmaal || !cashmaalReady) ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || (paymentSettings?.showVolzix === true && volzixReady)) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-[#6D28D9] text-white ${
                    isAdmin && (!paymentSettings?.showVolzix || !volzixReady) ? 'opacity-55' : ''
                  }`}
                >
                  Volzix{isAdmin && (!paymentSettings?.showVolzix || !volzixReady) ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || paymentSettings?.showEasypaisa !== false) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-emerald-700 text-white ${
                    isAdmin && paymentSettings?.showEasypaisa === false ? 'opacity-55' : ''
                  }`}
                >
                  Easypaisa{isAdmin && paymentSettings?.showEasypaisa === false ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || paymentSettings?.showJazzcash !== false) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-rose-600 text-white ${
                    isAdmin && paymentSettings?.showJazzcash === false ? 'opacity-55' : ''
                  }`}
                >
                  JazzCash{isAdmin && paymentSettings?.showJazzcash === false ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || paymentSettings?.showBankTransfer !== false) && (
                <span
                  className={`px-2.5 py-1 rounded-md bg-zinc-700 text-white ${
                    isAdmin && paymentSettings?.showBankTransfer === false ? 'opacity-55' : ''
                  }`}
                >
                  IBFT{isAdmin && paymentSettings?.showBankTransfer === false ? ' (Off)' : ''}
                </span>
              )}
              {(isAdmin || paymentSettings?.showCard !== false) && (
                <span
                  className={`inline-flex items-center gap-1 ${
                    isAdmin && paymentSettings?.showCard === false ? 'opacity-55' : ''
                  }`}
                >
                  <span className="px-2.5 py-1 rounded-md bg-[#1A1F71] text-white tracking-wider">
                    VISA
                  </span>
                  <span
                    aria-label="Mastercard"
                    className="px-2 py-1 rounded-md bg-zinc-900 inline-flex items-center justify-center"
                  >
                    <span className="w-3 h-3 rounded-full bg-[#EB001B] inline-block" />
                    <span className="w-3 h-3 rounded-full bg-[#F79E1B] -ml-1.5 inline-block opacity-90" />
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Total & CONTINUE Checkout Bar */}
      {items.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-zinc-200 shadow-[0_-6px_24px_rgba(15,23,42,0.08)]">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-zinc-500 leading-tight">
                Total ({totalTickets} {totalTickets === 1 ? 'Ticket' : 'Tickets'})
                {user ? ` · Wallet: ${formatMoney(walletBalancePkr)}` : ''}
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono-tabular text-zinc-900 leading-tight truncate">
                {formatMoney(grandTotal)}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {user && showWallet && walletBalancePkr >= grandTotal && onCheckoutWithWallet && (
                <button
                  type="button"
                  disabled={hasBlockedItem}
                  onClick={onCheckoutWithWallet}
                  className="min-h-[48px] px-4 sm:px-5 py-3 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold tracking-wide rounded-full transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 shadow-md shadow-emerald-600/20 touch-manipulation"
                >
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>Pay with Wallet</span>
                </button>
              )}
              <button
                type="button"
                disabled={hasBlockedItem}
                onClick={onCheckoutAll}
                className="min-h-[48px] px-6 sm:px-8 py-3 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] active:scale-[0.98] disabled:opacity-50 text-[var(--qd-buy-btn-text)] text-sm sm:text-base font-extrabold tracking-wide rounded-full uppercase transition-all cursor-pointer inline-flex items-center justify-center whitespace-nowrap shrink-0 shadow-md shadow-[var(--qd-accent-shadow)] touch-manipulation"
              >
                CONTINUE
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

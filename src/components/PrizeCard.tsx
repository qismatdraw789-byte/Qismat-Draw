import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Share2, ShoppingBag, Ticket as TicketIcon, Trophy } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getTicketPriceClassName,
  isLightHexColor,
  resolveAppearanceSettings,
} from '../lib/appearanceTheme';
import {
  computeNextCalendarDayDrawIso,
  formatPkr,
  formatPktDateTime,
} from '../lib/formatters';
import type { DrawResult, PaymentSettings, Prize } from '../types/draw';
import { CountdownTimer } from './CountdownTimer';
import { getSyncedNowMs } from '../lib/liveBroadcastClient';
import { PrizePhotoFrame } from './PrizePhotoFrame';

interface PrizeCardProps {
  prize: Prize;
  winnerDraw?: DrawResult;
  paymentSettings?: Partial<PaymentSettings>;
  hasPurchasedTicket?: boolean;
  formatMoney?: (amountPkr: number) => string;
  onBuyTicket: (prize: Prize, quantity: number) => void;
  onAddToCart: (prize: Prize, quantity: number) => void;
  onInspectDraw: (prize: Prize) => void;
  onSharePrize?: (prize: Prize) => void;
}

export function PrizeCard({
  prize,
  winnerDraw,
  paymentSettings,
  hasPurchasedTicket = false,
  formatMoney = formatPkr,
  onBuyTicket,
  onAddToCart,
  onInspectDraw,
  onSharePrize,
}: PrizeCardProps) {
  const { isUrdu, t, translateCategory } = useLanguage();
  const appearance = resolveAppearanceSettings(paymentSettings);
  const priceHighlightClass = getTicketPriceClassName(appearance);
  const buyButtonIsLight = isLightHexColor(appearance.buyButtonColor);

  const isCompleted = prize.status === 'completed' || prize.drawStatus === 'completed';
  const isActuallySoldOut =
    !isCompleted &&
    (prize.status === 'sold_out' ||
      prize.status === 'draw_scheduled' ||
      prize.drawStatus === 'scheduled' ||
      prize.drawStatus === 'live' ||
      (prize.totalTickets > 0 && prize.soldTickets >= prize.totalTickets));
  const remainingTickets =
    isCompleted || isActuallySoldOut
      ? 0
      : Math.max(0, prize.totalTickets - prize.soldTickets);
  const maxSelectable = Math.max(1, Math.min(remainingTickets, prize.maxTicketsPerUser, 50));
  const [qtyInput, setQtyInput] = useState<string>('1');

  useEffect(() => {
    setQtyInput((prev) => {
      const parsed = Number.parseInt(prev, 10);
      if (!Number.isFinite(parsed) || parsed < 1) return '1';
      if (parsed > maxSelectable) return String(maxSelectable);
      return prev;
    });
  }, [maxSelectable]);

  const parsedQty = Number.parseInt(qtyInput, 10);
  const selectedQty = Number.isFinite(parsedQty)
    ? Math.max(1, Math.min(maxSelectable, parsedQty))
    : 1;

  const setClampedQty = (next: number) => {
    const clamped = Math.max(1, Math.min(maxSelectable, Math.floor(next)));
    setQtyInput(String(clamped));
  };

  const confirmedPercent = Math.min(
    100,
    Math.round((prize.soldTickets / Math.max(1, prize.totalTickets)) * 100)
  );
  const progressArcPercent =
    prize.soldTickets > 0 ? Math.max(4, confirmedPercent) : 0;

  const isSalesClosed = isCompleted || isActuallySoldOut || remainingTickets === 0;
  const fallbackDrawIso = useMemo(() => computeNextCalendarDayDrawIso(), []);
  const soldCountdownIso = prize.drawScheduledAt || fallbackDrawIso;
  const [countdownCompleted, setCountdownCompleted] = useState<boolean>(() => {
    if (!prize.drawScheduledAt) return false;
    const ms = Date.parse(prize.drawScheduledAt);
    return Number.isFinite(ms) && ms <= getSyncedNowMs();
  });

  useEffect(() => {
    if (!prize.drawScheduledAt) {
      setCountdownCompleted(false);
      return;
    }
    const ms = Date.parse(prize.drawScheduledAt);
    setCountdownCompleted(Number.isFinite(ms) && ms <= getSyncedNowMs());
  }, [prize.id, prize.drawScheduledAt]);

  const showScheduledCountdownStrip =
    !isCompleted &&
    (isActuallySoldOut || (hasPurchasedTicket && Boolean(prize.drawScheduledAt)));
  const isLaunchingAnnouncement =
    !isCompleted &&
    (isActuallySoldOut || hasPurchasedTicket) &&
    (prize.drawStatus === 'live' || countdownCompleted);

  const drawDateText =
    isCompleted
      ? winnerDraw
        ? `${t('prize.announced')}: ${formatPktDateTime(winnerDraw.executedAt)}`
        : t('prize.drawCompleted')
      : prize.drawScheduledAt
        ? `${t('prize.drawDate')}: ${formatPktDateTime(prize.drawScheduledAt)}`
        : `${t('prize.drawDate')}: ${t('prize.nextCalendarDay')}`;

  return (
    <article className="bg-white border border-zinc-200/90 rounded-3xl shadow-xs overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
      {/* Top Line: Countdown on Sold-Out or Ticket-Holder Scheduled Prizes, Winner Banner on Completed Prizes */}
      {isCompleted ? (
        <div className="qd-btn-compact bg-zinc-900 text-white px-4 py-2 flex items-center justify-between gap-2 tracking-wide">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="truncate">{t('prize.winnerAnnounced')}</span>
          </span>
          <span className="font-mono-tabular text-amber-300 truncate shrink-0">
            {winnerDraw
              ? winnerDraw.winningTicketNumber
              : `${prize.soldTickets.toLocaleString('en-PK')}/${prize.totalTickets.toLocaleString('en-PK')}`}
          </span>
        </div>
      ) : showScheduledCountdownStrip ? (
        <div className="qd-btn-compact bg-[#F43F5E] text-white px-4 py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 tracking-wide">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {isLaunchingAnnouncement && (
              <span className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0" />
            )}
            <span className="truncate">
              {isLaunchingAnnouncement
                ? 'LIVE NOW · Draw Opening'
                : t('prize.soldOutCountdown')}
            </span>
          </span>
          <span className="font-mono-tabular shrink-0">
            <CountdownTimer
              targetIso={soldCountdownIso}
              compact
              onComplete={() => {
                if (prize.drawScheduledAt) {
                  setCountdownCompleted(true);
                }
              }}
            />
          </span>
        </div>
      ) : null}

      {/* Top Green Capsule Progress Ring (Sold & Available Tickets) */}
      <div className="px-3.5 pt-3.5 pb-2.5 flex items-center justify-between gap-2.5">
        <div
          aria-label={`${prize.soldTickets} sold, ${remainingTickets} available out of ${prize.totalTickets} tickets`}
          className="relative w-[196px] max-w-[64%] h-[58px] shrink-0"
        >
          <svg
            viewBox="0 0 196 58"
            className="w-full h-full overflow-visible"
            aria-hidden="true"
          >
            <path
              d="M 98 4 H 167 A 25 25 0 0 1 167 54 H 29 A 25 25 0 0 1 29 4 Z"
              fill="#FFFFFF"
              stroke="#DCFCE7"
              strokeWidth="5.5"
            />
            {progressArcPercent > 0 && (
              <path
                d="M 98 4 H 167 A 25 25 0 0 1 167 54 H 29 A 25 25 0 0 1 29 4 Z"
                fill="none"
                stroke="#16A34A"
                strokeWidth="5.5"
                strokeLinecap="round"
                pathLength={100}
                strokeDasharray={100}
                strokeDashoffset={100 - progressArcPercent}
              />
            )}
          </svg>
          <div className="absolute inset-0 flex items-center justify-center px-3.5">
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center leading-none pr-1.5">
              <span className="qd-stat-num font-mono-tabular text-[var(--qd-text-color)]">
                {prize.soldTickets.toLocaleString('en-PK')}
              </span>
              <span
                className="font-bold tracking-wider uppercase text-[var(--qd-text-muted)] mt-0.5"
                style={{
                  fontSize: 'clamp(8px, calc(var(--qd-eff-label-size, 12px) * 0.78), 13px)',
                }}
              >
                {t('prize.sold')}
              </span>
            </div>
            <div className="w-px h-7 bg-zinc-200 shrink-0" />
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center leading-none pl-1.5">
              <span className="qd-stat-num font-mono-tabular text-[#15803D]">
                {remainingTickets.toLocaleString('en-PK')}
              </span>
              <span
                className="font-bold tracking-wider uppercase text-[var(--qd-text-muted)] mt-0.5"
                style={{
                  fontSize: 'clamp(8px, calc(var(--qd-eff-label-size, 12px) * 0.78), 13px)',
                }}
              >
                {t('prize.available')}
              </span>
            </div>
          </div>
        </div>

        <div className="qd-label text-right leading-tight font-mono-tabular min-w-0 break-words">
          <div className="font-bold text-[var(--qd-text-color)]">
            {t('prize.outOf')} {prize.totalTickets.toLocaleString('en-PK')}
          </div>
          <div className="mt-0.5 text-[var(--qd-text-muted)]">
            {t('prize.max')} {prize.maxTicketsPerUser}
            {t('prize.perUser')}
          </div>
        </div>
      </div>

      {/* Top Prize Image + Overlapping Coral WIN / Gold WINNER Emblem */}
      <div className="px-3.5">
        <PrizePhotoFrame
          src={prize.imageUrl}
          alt={prize.title}
          fallbackTitle={prize.title}
          aspectClassName="aspect-[4/3]"
          roundedClassName="rounded-2xl"
          fitMode="fit"
          onClick={() => (!isSalesClosed ? onBuyTicket(prize, selectedQty) : onInspectDraw(prize))}
        >
          {/* Subtle Category Marker Top-Left */}
          <div className="qd-label absolute top-3 left-3 z-10 bg-white/95 backdrop-blur-xs px-2.5 py-1 rounded-md text-[var(--qd-text-color)] border border-zinc-200/70">
            {translateCategory(prize.category)}
          </div>

          {onSharePrize && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSharePrize(prize);
              }}
              aria-label={`Share ${prize.title}`}
              title="Share campaign link"
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-white/95 hover:bg-white backdrop-blur-xs border border-zinc-200/80 flex items-center justify-center text-zinc-700 hover:text-[var(--qd-accent)] shadow-xs transition-colors cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          )}
        </PrizePhotoFrame>

        {/* Overlapping WIN / WINNER Emblem */}
        <div className="flex justify-center -mt-3.5 relative z-10">
          {prize.status === 'completed' ? (
            <div className="qd-btn-compact bg-emerald-700 text-white font-display font-extrabold tracking-wider px-6 py-1.5 rounded-full shadow-md inline-flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>{t('prize.winner')}</span>
            </div>
          ) : (
            <div className="qd-btn-compact bg-[#F43F5E] text-white font-display font-extrabold tracking-wider px-7 py-1.5 rounded-full shadow-md">
              {t('prize.win')}
            </div>
          )}
        </div>
      </div>

      {/* Centered Card Content */}
      <div className="px-5 pt-3 pb-5 flex-1 flex flex-col justify-between gap-4 text-center">
        <div>
          <div className="qd-heading font-display tracking-tight leading-snug">
            {formatMoney(prize.prizeValuePkr)}
          </div>
          <h3 className="qd-subtitle mt-1 line-clamp-2">
            {prize.title}
          </h3>
        </div>

        {/* Manual Ticket Quantity Selector + Buy / Cart Actions OR Winner Announcement Result */}
        <div className="space-y-2.5">
          {!isSalesClosed ? (
            <>
              <div className="bg-zinc-50 border border-zinc-200/90 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left">
                <div className="min-w-0">
                  <div className="qd-label">{t('prize.ticketsToBuy')}</div>
                  <div className="qd-label font-mono-tabular opacity-85">
                    {formatMoney(prize.ticketPricePkr)} {t('prize.each')} · {t('prize.total')}{' '}
                    <strong
                      style={{
                        color: buyButtonIsLight ? '#18181B' : appearance.buyButtonColor,
                      }}
                    >
                      {formatMoney(selectedQty * prize.ticketPricePkr)}
                    </strong>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 bg-white border border-zinc-200 rounded-full px-1.5 py-1 shrink-0">
                  <button
                    type="button"
                    disabled={selectedQty <= 1}
                    onClick={() => setClampedQty(selectedQty - 1)}
                    aria-label={`Decrease tickets for ${prize.title}`}
                    className="w-7 h-7 rounded-full hover:bg-zinc-100 disabled:opacity-40 flex items-center justify-center text-zinc-800 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={maxSelectable}
                    inputMode="numeric"
                    aria-label={`Number of tickets for ${prize.title}`}
                    value={qtyInput}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/\D/g, '');
                      if (raw === '') {
                        setQtyInput('');
                        return;
                      }
                      const num = Number.parseInt(raw, 10);
                      setQtyInput(String(Math.min(maxSelectable, Math.max(1, num))));
                    }}
                    onBlur={() => setClampedQty(selectedQty)}
                    className="qd-label w-11 text-center font-mono-tabular font-extrabold text-[var(--qd-text-color)] bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    disabled={selectedQty >= maxSelectable}
                    onClick={() => setClampedQty(selectedQty + 1)}
                    aria-label={`Increase tickets for ${prize.title}`}
                    className="w-7 h-7 rounded-full hover:bg-zinc-100 disabled:opacity-40 flex items-center justify-center text-[var(--qd-text-color)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onBuyTicket(prize, selectedQty)}
                  style={{
                    backgroundColor: appearance.buyButtonColor,
                    color: buyButtonIsLight ? '#18181B' : '#FFFFFF',
                  }}
                  className="qd-btn-text flex-1 min-w-0 min-h-[48px] px-3.5 sm:px-4 py-2.5 hover:brightness-90 active:scale-[0.99] tracking-wide rounded-full transition-all flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shadow-sm leading-tight text-center"
                >
                  <TicketIcon className="w-4 h-4 shrink-0" />
                  <span className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
                    <span>
                      {isUrdu
                        ? `${selectedQty} ${selectedQty === 1 ? t('prize.ticket') : t('prize.tickets')} ${t('prize.buy')}`
                        : `${t('prize.buy')} ${selectedQty} ${selectedQty === 1 ? t('prize.ticket') : t('prize.tickets')}`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <strong
                      className={priceHighlightClass}
                      style={{ color: appearance.ticketPriceColor }}
                    >
                      {formatMoney(selectedQty * prize.ticketPricePkr)}
                    </strong>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onAddToCart(prize, selectedQty)}
                  title={`Add ${selectedQty} ticket(s) to Cart`}
                  aria-label={`Add ${selectedQty} ticket(s) for ${prize.title} to cart`}
                  className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 transition-colors cursor-pointer shrink-0"
                >
                  <ShoppingBag className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              {prize.status === 'completed' && winnerDraw && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-left space-y-1.5">
                  <div className="qd-label flex items-center gap-1.5 font-bold uppercase tracking-wider text-emerald-800">
                    <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>{t('prize.officialWinner')}</span>
                  </div>
                  <div className="qd-label flex items-center justify-between gap-2">
                    <span className="text-[var(--qd-text-muted)] font-medium">{t('prize.winnerName')}</span>
                    <span className="font-bold text-[var(--qd-text-color)] truncate">
                      {winnerDraw.winnerDisplayName}
                    </span>
                  </div>
                  <div className="qd-label flex items-center justify-between gap-2">
                    <span className="text-[var(--qd-text-muted)] font-medium">{t('prize.ticketNo')}</span>
                    <span className="font-mono-tabular font-extrabold text-emerald-800 truncate">
                      {winnerDraw.winningTicketNumber}
                    </span>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => onInspectDraw(prize)}
                className="qd-btn-text w-full min-h-[48px] px-5 py-3 bg-zinc-900 hover:bg-zinc-800 text-white tracking-wide rounded-full transition-colors cursor-pointer"
              >
                {isCompleted
                  ? t('prize.viewResult')
                  : isLaunchingAnnouncement
                    ? 'Launching Live Announcement...'
                    : t('prize.viewNextDayDraw')}
              </button>
            </div>
          )}

          {/* Clean Unboxed Footer Line */}
          <div className="qd-label opacity-80 leading-relaxed break-words">
            <span>{drawDateText}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono-tabular">
              {t('prize.campaignId')}: {prize.code}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

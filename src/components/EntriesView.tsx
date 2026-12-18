import { useMemo, useState } from 'react';
import { Award, Ticket as TicketIcon } from 'lucide-react';
import type { Timestamp } from 'firebase/firestore';
import type { DrawResult, Prize, Ticket } from '../types/draw';
import { BrandLogo } from './BrandLogo';

interface EntriesViewProps {
  tickets: Ticket[];
  prizes: Prize[];
  draws: DrawResult[];
  onBuyMorePrize?: (prize: Prize) => void;
  onBrowsePrizes?: () => void;
  onOpenWinnersWindow?: () => void;
}

interface EntryCampaignGroup {
  prizeId: string;
  prize: Prize | undefined;
  draw: DrawResult | undefined;
  prizeTitle: string;
  prizeImageUrl: string;
  campaignCode: string;
  drawDateLabel: string;
  tickets: Ticket[];
  latestCreatedMs: number;
  canBuyMore: boolean;
  isExpired: boolean;
}

function toDateSafe(value: string | Timestamp | Date | undefined | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof (value as Timestamp).toDate === 'function') {
    const d = (value as Timestamp).toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function formatEntryIssuedOn(value: Timestamp | undefined): string {
  const date = toDateSafe(value);
  if (!date) return 'Issued recently';
  const datePart = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  }).format(date);
  const timePart = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Karachi',
  })
    .format(date)
    .toLowerCase();
  return `${datePart} at ${timePart}`;
}

function formatDrawDateLabel(value: string | undefined): string {
  const date = toDateSafe(value);
  if (!date) return 'Scheduled upon sell-out';
  const formatted = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  }).format(date);
  return `${formatted} or earlier.`;
}

function extractCampaignCodeFromTicket(ticketNumber: string): string {
  const parts = ticketNumber.split('-');
  if (parts.length >= 2 && parts[1]) {
    return parts[1];
  }
  return ticketNumber.slice(0, 10);
}

interface EntryThumbnailProps {
  src: string;
  alt: string;
}

function EntryThumbnail({ src, alt }: EntryThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const cleanSrc = src.trim();

  if (!cleanSrc || failed) {
    return (
      <div className="w-[114px] sm:w-[132px] h-[76px] sm:h-[86px] rounded-[14px] bg-[#E8E9EC] flex items-center justify-center shrink-0">
        <Award className="w-8 h-8 text-zinc-400" />
      </div>
    );
  }

  return (
    <div className="w-[114px] sm:w-[132px] h-[76px] sm:h-[86px] rounded-[14px] bg-[#E8E9EC] overflow-hidden shrink-0 flex items-center justify-center">
      <img
        src={cleanSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover object-center"
      />
    </div>
  );
}

interface EntryTicketCardProps {
  ticket: Ticket;
  prizeTitle: string;
  prizeImageUrl: string;
  campaignCode: string;
  drawDateLabel: string;
  badgeCount?: number;
  showStackedShadow?: boolean;
  showBrandMark?: boolean;
  isExpired?: boolean;
  onBadgeClick?: () => void;
}

function EntryTicketCard({
  ticket,
  prizeTitle,
  prizeImageUrl,
  campaignCode,
  drawDateLabel,
  badgeCount,
  showStackedShadow = false,
  showBrandMark = false,
  isExpired = false,
  onBadgeClick,
}: EntryTicketCardProps) {
  const issuedLabel = formatEntryIssuedOn(ticket.createdAt);

  return (
    <div className="relative">
      {/* Top-right crimson count badge (placed outside the masked card so it sits crisply on the corner) */}
      {typeof badgeCount === 'number' && badgeCount > 1 && (
        <button
          type="button"
          onClick={onBadgeClick}
          aria-label={`${badgeCount} entries in this campaign`}
          className="absolute -top-3 -right-2 z-20 min-w-[36px] h-9 px-2 rounded-full bg-[#E51B5D] hover:bg-[#cc1551] text-white text-sm font-extrabold font-mono-tabular flex items-center justify-center shadow-[0_4px_12px_rgba(229,27,93,0.35)] transition-transform active:scale-95 cursor-pointer"
        >
          {badgeCount}
        </button>
      )}

      {/* Drop-shadow wrapper so shadow hugs the semicircular top notch */}
      <div className="relative z-10 drop-shadow-[0_6px_18px_rgba(15,23,42,0.065)]">
        <article
          className={`entry-ticket-notch bg-white rounded-[22px] px-5 pt-6 pb-5 ${
            isExpired ? 'opacity-80' : ''
          }`}
        >
          {/* Top Row: Thumbnail + Entry Number & Issued Date */}
          <div className="flex items-center gap-3.5 sm:gap-4">
            <EntryThumbnail src={prizeImageUrl} alt={prizeTitle} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] sm:text-sm font-extrabold text-zinc-950 font-mono-tabular leading-snug break-all sm:break-normal">
                Entry No.: {ticket.ticketNumber}
              </div>
              <div className="text-[11px] sm:text-xs text-zinc-400 mt-1 leading-snug truncate">
                Entry issued on: {issuedLabel}
              </div>
              {ticket.status === 'pending' && (
                <div className="text-[11px] font-semibold text-amber-700 mt-1">
                  Processing payment · clears in 2 min if unpaid
                </div>
              )}
              {ticket.status === 'won' && (
                <div className="text-[11px] font-bold text-emerald-700 mt-1">
                  Winning Entry
                </div>
              )}
              {ticket.status === 'cancelled' && (
                <div className="text-[11px] font-semibold text-rose-600 mt-1">
                  Cancelled
                </div>
              )}
            </div>
          </div>

          {/* Prize Title */}
          <div className="mt-4 text-[15px] sm:text-base font-extrabold text-zinc-950 leading-snug">
            Prize: {prizeTitle}
          </div>

          {/* Campaign Code + Draw Date + Optional Brand Signature */}
          <div className="mt-3 flex items-end justify-between gap-3">
            <div className="min-w-0 space-y-0.5 text-xs sm:text-[13px] text-zinc-400 font-medium">
              <div className="truncate">Campaign: {campaignCode}</div>
              <div>Draw Date: {drawDateLabel}</div>
            </div>
            {showBrandMark && (
              <div className="shrink-0 opacity-85 pointer-events-none select-none">
                <BrandLogo size="sm" showWordmark />
              </div>
            )}
          </div>
        </article>
      </div>

      {/* Stacked ticket card peek layer when collapsed with multiple entries */}
      {showStackedShadow && (
        <div
          aria-hidden="true"
          className="relative z-0 mx-4 -mt-3.5 h-5 bg-white rounded-b-[18px] shadow-[0_6px_16px_rgba(15,23,42,0.06)] border-t border-zinc-100/80"
        />
      )}
    </div>
  );
}

export function EntriesView({
  tickets,
  prizes,
  draws,
  onBuyMorePrize,
  onBrowsePrizes,
  onOpenWinnersWindow,
}: EntriesViewProps) {
  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<string, boolean>>({});
  const [showExpired, setShowExpired] = useState(false);

  const { activeGroups, expiredGroups } = useMemo(() => {
    const prizeById = new Map(prizes.map((p) => [p.id, p]));
    const drawByPrizeId = new Map(draws.map((d) => [d.prizeId, d]));

    const activeMap = new Map<string, Ticket[]>();
    const expiredMap = new Map<string, Ticket[]>();

    for (const ticket of tickets) {
      // Unpaid / cancelled tickets are automatically cleared and never shown as entries
      if (ticket.status === 'cancelled') continue;
      const prize = prizeById.get(ticket.prizeId);
      const draw = drawByPrizeId.get(ticket.prizeId);
      const isTicketExpired =
        prize?.status === 'completed' ||
        prize?.status === 'cancelled' ||
        prize?.drawStatus === 'completed' ||
        Boolean(draw);

      const targetMap = isTicketExpired ? expiredMap : activeMap;
      const existing = targetMap.get(ticket.prizeId);
      if (existing) {
        existing.push(ticket);
      } else {
        targetMap.set(ticket.prizeId, [ticket]);
      }
    }

    const buildGroups = (
      sourceMap: Map<string, Ticket[]>,
      isExpired: boolean
    ): EntryCampaignGroup[] => {
      const groups: EntryCampaignGroup[] = [];
      for (const [prizeId, list] of sourceMap.entries()) {
        const prize = prizeById.get(prizeId);
        const draw = drawByPrizeId.get(prizeId);

        // Sort tickets ascending by sequence number so Entry No. reads sequentially (...0001, ...0002, ...)
        const sortedTickets = [...list].sort((a, b) => {
          const seqDiff = (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0);
          if (seqDiff !== 0) return seqDiff;
          return (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0);
        });

        const latestCreatedMs = sortedTickets.reduce(
          (max, t) => Math.max(max, t.createdAt?.toMillis?.() ?? 0),
          0
        );

        const remainingTickets = prize
          ? Math.max(0, prize.totalTickets - prize.soldTickets)
          : 0;
        const canBuyMore = Boolean(
          !isExpired &&
            prize &&
            prize.status === 'active' &&
            !prize.isDisabled &&
            prize.drawStatus !== 'completed' &&
            remainingTickets > 0
        );

        groups.push({
          prizeId,
          prize,
          draw,
          prizeTitle: prize?.title || draw?.prizeTitle || sortedTickets[0].prizeTitle,
          prizeImageUrl: prize?.imageUrl || draw?.prizeImageUrl || '',
          campaignCode:
            prize?.code || extractCampaignCodeFromTicket(sortedTickets[0].ticketNumber),
          drawDateLabel: formatDrawDateLabel(
            prize?.drawScheduledAt || draw?.drawScheduledAt || draw?.executedAt
          ),
          tickets: sortedTickets,
          latestCreatedMs,
          canBuyMore,
          isExpired,
        });
      }

      groups.sort((a, b) => b.latestCreatedMs - a.latestCreatedMs);
      return groups;
    };

    return {
      activeGroups: buildGroups(activeMap, false),
      expiredGroups: buildGroups(expiredMap, true),
    };
  }, [tickets, prizes, draws]);

  const toggleExpandGroup = (groupKey: string) => {
    setExpandedGroupIds((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  const renderGroup = (group: EntryCampaignGroup, keyPrefix: string) => {
    const groupKey = `${keyPrefix}:${group.prizeId}`;
    const hasMultiple = group.tickets.length > 1;
    const isExpanded = Boolean(expandedGroupIds[groupKey]);
    const visibleTickets = isExpanded ? group.tickets : [group.tickets[0]];

    return (
      <div key={groupKey} className="space-y-4">
        <div className="space-y-4">
          {visibleTickets.map((ticket, index) => (
            <EntryTicketCard
              key={ticket.id}
              ticket={ticket}
              prizeTitle={group.prizeTitle}
              prizeImageUrl={group.prizeImageUrl}
              campaignCode={group.campaignCode}
              drawDateLabel={group.drawDateLabel}
              badgeCount={index === 0 && hasMultiple ? group.tickets.length : undefined}
              showStackedShadow={!isExpanded && hasMultiple && index === 0}
              showBrandMark={!hasMultiple && !group.isExpired}
              isExpired={group.isExpired}
              onBadgeClick={hasMultiple ? () => toggleExpandGroup(groupKey) : undefined}
            />
          ))}
        </div>

        {/* Action Pill Buttons Row (SHOW ALL / SHOW LESS + BUY MORE) */}
        {(hasMultiple || group.canBuyMore || (group.isExpired && group.draw && onOpenWinnersWindow)) && (
          <div className="flex flex-wrap items-center gap-3 pt-0.5">
            {hasMultiple && (
              <button
                type="button"
                onClick={() => toggleExpandGroup(groupKey)}
                className="min-h-[44px] px-6 py-2.5 bg-white hover:bg-zinc-50 text-zinc-950 font-black text-xs sm:text-[13px] uppercase tracking-wide rounded-full shadow-[0_4px_14px_rgba(15,23,42,0.07)] transition-transform active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isExpanded ? 'SHOW LESS' : 'SHOW ALL'}
              </button>
            )}

            {group.canBuyMore && group.prize && onBuyMorePrize && (
              <button
                type="button"
                onClick={() => onBuyMorePrize(group.prize!)}
                className="min-h-[44px] px-7 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] font-black text-xs sm:text-[13px] uppercase tracking-wide rounded-full shadow-[0_4px_14px_var(--qd-accent-shadow)] transition-transform active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                BUY MORE
              </button>
            )}

            {group.isExpired && group.draw && onOpenWinnersWindow && (
              <button
                type="button"
                onClick={onOpenWinnersWindow}
                className="min-h-[44px] px-6 py-2.5 bg-zinc-900 hover:bg-zinc-800 text-white font-black text-xs sm:text-[13px] uppercase tracking-wide rounded-full shadow-[0_4px_14px_rgba(15,23,42,0.14)] transition-transform active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                VIEW WINNER
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Bold ENTRIES Heading */}
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-[28px] sm:text-[32px] font-black tracking-tight text-zinc-950 uppercase font-display leading-none">
          ENTRIES
        </h1>
      </div>

      {/* Active Entry Ticket Cards */}
      {activeGroups.length === 0 ? (
        <div className="max-w-xl">
          <div className="drop-shadow-[0_6px_18px_rgba(15,23,42,0.065)]">
            <div className="entry-ticket-notch bg-white rounded-[22px] px-6 py-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto">
                <TicketIcon className="w-6 h-6 text-zinc-500" />
              </div>
              <h2 className="text-base font-extrabold text-zinc-950">No active entries yet</h2>
              <p className="text-xs sm:text-sm text-zinc-500 max-w-sm mx-auto">
                Purchase tickets in any live prize campaign and your official entry stubs will appear stacked right here.
              </p>
              {onBrowsePrizes && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onBrowsePrizes}
                    className="min-h-[44px] px-7 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] font-black text-xs sm:text-[13px] uppercase tracking-wide rounded-full shadow-[0_4px_14px_var(--qd-accent-shadow)] transition-transform active:scale-[0.98] cursor-pointer"
                  >
                    BUY ENTRIES
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {activeGroups.map((group) => renderGroup(group, 'active'))}
        </div>
      )}

      {/* Expired Entries Toggle Button & Expiry Note */}
      <div className="pt-4 space-y-5">
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setShowExpired((prev) => !prev)}
            className="w-full max-w-md min-h-[52px] px-8 py-3.5 bg-white hover:bg-zinc-50 text-zinc-950 font-black text-xs sm:text-[13px] uppercase tracking-wide rounded-full shadow-[0_6px_20px_rgba(15,23,42,0.07)] transition-transform active:scale-[0.98] cursor-pointer"
          >
            {showExpired ? 'HIDE EXPIRED ENTRIES' : 'SHOW EXPIRED ENTRIES'}
          </button>
        </div>

        <div className="text-center text-xs sm:text-[13px] text-zinc-400 leading-relaxed max-w-sm mx-auto">
          <p className="font-semibold text-zinc-500">Note:</p>
          <p>Expired entries are automatically removed after 24 hours from expiry.</p>
        </div>

        {showExpired && (
          <div className="pt-2">
            {expiredGroups.length === 0 ? (
              <div className="max-w-md mx-auto bg-white/80 rounded-2xl px-5 py-6 text-center text-xs sm:text-sm text-zinc-500 shadow-xs">
                No expired entries found.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {expiredGroups.map((group) => renderGroup(group, 'expired'))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

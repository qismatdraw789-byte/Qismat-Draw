import type { DrawResult, Prize, Ticket } from '../types/draw';

export interface LiveBroadcastPhaseLike {
  active?: boolean;
  sessionId?: string;
  prizeId?: string;
  phase?: string;
  updatedAtMs?: number;
  countdownEndsAtMs?: number;
}

export interface EligibleScheduledDrawEntry {
  prize: Prize;
  scheduledAtMs: number;
  remainingMs: number;
  isDueNow: boolean;
  isLiveNow: boolean;
  userTicketCount: number;
}

export interface AutoOpenDecision {
  shouldOpen: boolean;
  key: string;
  prizeId: string;
  reason: 'countdown_zero' | 'broadcast_live' | null;
}

export function isEligibleTicketStatus(status: string | undefined | null): boolean {
  return status === 'confirmed' || status === 'won';
}

export function getUserConfirmedTicketCountByPrize(
  tickets: Ticket[],
  userId?: string | null
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ticket of tickets) {
    if (!ticket || !ticket.prizeId) continue;
    if (!isEligibleTicketStatus(ticket.status)) continue;
    if (userId && ticket.userId && ticket.userId !== userId) continue;
    counts.set(ticket.prizeId, (counts.get(ticket.prizeId) || 0) + 1);
  }
  return counts;
}

export function isPrizeCompletedOrCancelled(
  prize: Prize,
  completedPrizeIds: Set<string>
): boolean {
  return (
    prize.status === 'completed' ||
    prize.status === 'cancelled' ||
    prize.drawStatus === 'completed' ||
    completedPrizeIds.has(prize.id)
  );
}

export function getEligibleScheduledDraws(params: {
  prizes: Prize[];
  userTickets: Ticket[];
  draws: DrawResult[];
  recentlyCompletedPrizeIds?: string[];
  nowMs: number;
  userId?: string | null;
  includeAllSoldForAdmin?: boolean;
}): EligibleScheduledDrawEntry[] {
  const {
    prizes,
    userTickets,
    draws,
    recentlyCompletedPrizeIds = [],
    nowMs,
    userId,
    includeAllSoldForAdmin = false,
  } = params;

  const completedIds = new Set<string>([
    ...draws.map((d) => d.prizeId),
    ...recentlyCompletedPrizeIds,
  ]);
  const ticketCountByPrize = getUserConfirmedTicketCountByPrize(userTickets, userId);

  const entries: EligibleScheduledDrawEntry[] = [];
  for (const prize of prizes) {
    if (!prize || prize.isDisabled) continue;
    if (isPrizeCompletedOrCancelled(prize, completedIds)) continue;
    const schedMs = prize.drawScheduledAt ? Date.parse(prize.drawScheduledAt) : Number.NaN;
    const hasValidSchedule = Number.isFinite(schedMs) && schedMs > 0;
    const isMarkedLive = prize.drawStatus === 'live';
    if (!hasValidSchedule && !isMarkedLive) continue;

    const userCount = ticketCountByPrize.get(prize.id) || 0;
    const adminAllowed = includeAllSoldForAdmin && prize.soldTickets > 0;
    if (userCount <= 0 && !adminAllowed) continue;

    const effectiveSchedMs = hasValidSchedule ? schedMs : nowMs;
    const remainingMs = effectiveSchedMs - nowMs;
    const isDueNow = remainingMs <= 0;
    const isLiveNow = isMarkedLive || isDueNow;

    entries.push({
      prize,
      scheduledAtMs: effectiveSchedMs,
      remainingMs,
      isDueNow,
      isLiveNow,
      userTicketCount: userCount,
    });
  }

  entries.sort((a, b) => {
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    if (a.isDueNow !== b.isDueNow) return a.isDueNow ? -1 : 1;
    return a.scheduledAtMs - b.scheduledAtMs;
  });

  return entries;
}

export function evaluateCountdownZeroAutoOpen(params: {
  eligibleDraws: EligibleScheduledDrawEntry[];
  liveBroadcast: LiveBroadcastPhaseLike | null | undefined;
  openedOrDismissedKeys: Set<string>;
  isAdmin: boolean;
  isHostingLiveDraw: boolean;
  hasPendingAutoLaunch: boolean;
  nowMs?: number;
}): AutoOpenDecision {
  const {
    eligibleDraws,
    liveBroadcast,
    openedOrDismissedKeys,
    isAdmin,
    isHostingLiveDraw,
    hasPendingAutoLaunch,
    nowMs = Date.now(),
  } = params;

  if (isHostingLiveDraw || hasPendingAutoLaunch) {
    return { shouldOpen: false, key: '', prizeId: '', reason: null };
  }

  if (liveBroadcast?.active && liveBroadcast.prizeId && liveBroadcast.sessionId) {
    const isMotion =
      liveBroadcast.phase === 'countdown' ||
      liveBroadcast.phase === 'spinning' ||
      liveBroadcast.phase === 'slowing';
    const isFresh =
      !isMotion ||
      (liveBroadcast.phase === 'countdown' &&
      typeof liveBroadcast.countdownEndsAtMs === 'number' &&
      liveBroadcast.countdownEndsAtMs > 0
        ? nowMs <= liveBroadcast.countdownEndsAtMs + 10_000
        : !liveBroadcast.updatedAtMs || nowMs - liveBroadcast.updatedAtMs <= 45_000);
    if (isFresh) {
      const broadcastKey = `broadcast:${liveBroadcast.sessionId}:${liveBroadcast.phase || 'active'}`;
      const isActiveSequence =
        liveBroadcast.phase === 'countdown' ||
        liveBroadcast.phase === 'spinning' ||
        liveBroadcast.phase === 'slowing' ||
        liveBroadcast.phase === 'revealed';
      const isEligibleForStandby =
        liveBroadcast.phase === 'standby' &&
        eligibleDraws.some((d) => d.prize.id === liveBroadcast.prizeId);

      if ((isActiveSequence || isEligibleForStandby) && !openedOrDismissedKeys.has(broadcastKey)) {
        return {
          shouldOpen: true,
          key: broadcastKey,
          prizeId: liveBroadcast.prizeId,
          reason: 'broadcast_live',
        };
      }
    }
  }

  for (const entry of eligibleDraws) {
    if (!entry.isDueNow) continue;
    if (entry.prize.soldTickets <= 0) continue;
    if (entry.userTicketCount <= 0 && !isAdmin) continue;
    const scheduleTag = entry.prize.drawScheduledAt || String(entry.scheduledAtMs);
    const key = `zero:${entry.prize.id}:${scheduleTag}`;
    if (openedOrDismissedKeys.has(key)) continue;
    return {
      shouldOpen: true,
      key,
      prizeId: entry.prize.id,
      reason: 'countdown_zero',
    };
  }

  return { shouldOpen: false, key: '', prizeId: '', reason: null };
}

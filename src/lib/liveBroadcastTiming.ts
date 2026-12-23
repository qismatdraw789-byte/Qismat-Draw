export type LiveBroadcastTimingPhase =
  | 'standby'
  | 'countdown'
  | 'spinning'
  | 'slowing'
  | 'revealed';

export interface LiveBroadcastTimingLike {
  active?: boolean;
  phase?: LiveBroadcastTimingPhase | string;
  updatedAtMs?: number;
  countdownValue?: number;
  countdownStartValue?: number;
  countdownStepMs?: number;
  countdownStartedAtMs?: number;
  countdownEndsAtMs?: number;
}

export const LIVE_DRAW_MOTION_TTL_MS = 45_000;
export const LIVE_DRAW_REVEALED_TTL_MS = 25_000;

let serverClockOffsetMs = 0;

export function syncServerClockFromTimestamp(serverNowMs?: number): void {
  if (typeof serverNowMs !== 'number' || !Number.isFinite(serverNowMs) || serverNowMs <= 0) {
    return;
  }
  const sampleOffset = serverNowMs - Date.now();
  // Smooth small jitter while adjusting immediately for larger clock skew (> 1.5s)
  if (Math.abs(sampleOffset - serverClockOffsetMs) > 1500 || serverClockOffsetMs === 0) {
    serverClockOffsetMs = sampleOffset;
  } else {
    serverClockOffsetMs = Math.round(serverClockOffsetMs * 0.65 + sampleOffset * 0.35);
  }
}

export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export function getSyncedNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export function resetServerClockOffsetForTest(offsetMs = 0): void {
  serverClockOffsetMs = offsetMs;
}

/**
 * Derive the exact 10..1 countdown digit from server-synchronized timestamps so every
 * online viewer and the admin host stay locked together even across clock skew or dropped frames.
 */
export function computeSyncedCountdownValue(
  broadcast: Pick<
    LiveBroadcastTimingLike,
    'phase' | 'countdownValue' | 'countdownStartValue' | 'countdownStepMs' | 'countdownStartedAtMs'
  > | null | undefined,
  nowMs: number = getSyncedNowMs()
): number {
  if (!broadcast) return 0;
  if (
    broadcast.phase === 'countdown' &&
    typeof broadcast.countdownStartedAtMs === 'number' &&
    Number.isFinite(broadcast.countdownStartedAtMs) &&
    typeof broadcast.countdownStepMs === 'number' &&
    Number.isFinite(broadcast.countdownStepMs) &&
    broadcast.countdownStepMs > 0 &&
    typeof broadcast.countdownStartValue === 'number' &&
    Number.isFinite(broadcast.countdownStartValue) &&
    broadcast.countdownStartValue > 0
  ) {
    const elapsed = Math.max(0, nowMs - broadcast.countdownStartedAtMs);
    const step = Math.floor(elapsed / broadcast.countdownStepMs);
    return Math.max(1, Math.min(broadcast.countdownStartValue, broadcast.countdownStartValue - step));
  }
  return Math.max(0, Math.min(10, Math.floor(Number(broadcast.countdownValue) || 0)));
}

/**
 * Freshness guard anchored to server-synced time rather than raw device Date.now(),
 * preventing skewed client clocks from ignoring live countdowns, spins, or reveals.
 */
export function isLiveBroadcastFresh(
  broadcast: Pick<
    LiveBroadcastTimingLike,
    'active' | 'phase' | 'updatedAtMs' | 'countdownEndsAtMs'
  > | null | undefined,
  nowMs: number = getSyncedNowMs()
): boolean {
  if (!broadcast || !broadcast.active) return false;
  if (broadcast.phase === 'standby') return true;
  if (
    broadcast.phase === 'countdown' &&
    typeof broadcast.countdownEndsAtMs === 'number' &&
    Number.isFinite(broadcast.countdownEndsAtMs) &&
    broadcast.countdownEndsAtMs > 0
  ) {
    return nowMs <= broadcast.countdownEndsAtMs + 10_000;
  }
  if (typeof broadcast.updatedAtMs !== 'number' || !Number.isFinite(broadcast.updatedAtMs)) {
    return true;
  }
  const ageMs = nowMs - broadcast.updatedAtMs;
  const maxAgeMs =
    broadcast.phase === 'revealed' ? LIVE_DRAW_REVEALED_TTL_MS : LIVE_DRAW_MOTION_TTL_MS;
  return ageMs <= maxAgeMs;
}

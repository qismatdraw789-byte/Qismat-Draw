import { auth } from './firebase';
import { subscribeNativeBrowserReturn } from './mobileSessionBridge';
import {
  LIVE_DRAW_MOTION_TTL_MS,
  LIVE_DRAW_REVEALED_TTL_MS,
  computeSyncedCountdownValue,
  getServerClockOffsetMs,
  getSyncedNowMs,
  isLiveBroadcastFresh,
  resetServerClockOffsetForTest,
  syncServerClockFromTimestamp,
} from './liveBroadcastTiming';

export {
  LIVE_DRAW_MOTION_TTL_MS,
  LIVE_DRAW_REVEALED_TTL_MS,
  computeSyncedCountdownValue,
  getServerClockOffsetMs,
  getSyncedNowMs,
  isLiveBroadcastFresh,
  resetServerClockOffsetForTest,
  syncServerClockFromTimestamp,
};

export type LiveBroadcastPhase = 'standby' | 'countdown' | 'spinning' | 'slowing' | 'revealed';

export interface LiveBroadcastReelSlot {
  ticketNumber: string;
  buyerDisplayName: string;
}

export interface LiveBroadcastWinnerSummary {
  id: string;
  prizeId: string;
  prizeTitle: string;
  prizeImageUrl: string;
  prizeValuePkr: number;
  ticketPricePkr: number;
  totalTickets: number;
  eligibleTicketCount: number;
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
}

export interface LiveDrawBroadcastPayload {
  active: boolean;
  sessionId: string;
  prizeId: string;
  prizeTitle: string;
  prizeCode: string;
  prizeImageUrl: string;
  prizeValuePkr: number;
  phase: LiveBroadcastPhase;
  startedAtMs: number;
  updatedAtMs: number;
  serverPhaseStartedAtMs?: number;
  countdownStartValue?: number;
  countdownStepMs?: number;
  countdownStartedAtMs?: number;
  countdownEndsAtMs?: number;
  countdownValue: number;
  spinProgress: number;
  reelWindow: [
    LiveBroadcastReelSlot | null,
    LiveBroadcastReelSlot | null,
    LiveBroadcastReelSlot | null,
  ];
  eligibleCount: number;
  winnerDraw: LiveBroadcastWinnerSummary | null;
}

export interface LiveDrawBroadcastSnapshot {
  broadcast: LiveDrawBroadcastPayload | null;
  viewerCount: number;
  serverNowMs?: number;
  scheduleRevision?: number;
}

let lastObservedScheduleRevision = 0;

async function getAdminBearerHeader(): Promise<Record<string, string>> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => undefined);
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Admin sign-in is required to broadcast live draw updates.');
  }
  const token = await currentUser.getIdToken();
  return { 'X-Firebase-Auth': token };
}

export async function fetchLiveDrawBroadcastState(): Promise<LiveDrawBroadcastSnapshot> {
  try {
    const resp = await fetch('/api/live-draw/state', {
      cache: 'no-store',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      return { broadcast: null, viewerCount: 0 };
    }
    const data = (await resp.json().catch(() => ({}))) as Partial<LiveDrawBroadcastSnapshot>;
    syncServerClockFromTimestamp(data.serverNowMs);
    return {
      broadcast: data.broadcast && data.broadcast.active ? data.broadcast : null,
      viewerCount: typeof data.viewerCount === 'number' ? Math.max(0, data.viewerCount) : 0,
      serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : undefined,
      scheduleRevision:
        typeof data.scheduleRevision === 'number' ? data.scheduleRevision : undefined,
    };
  } catch {
    return { broadcast: null, viewerCount: 0 };
  }
}

export function subscribeLiveDrawBroadcast(
  onSnapshot: (snapshot: LiveDrawBroadcastSnapshot) => void,
  options?: {
    onScheduleRevisionChange?: (revision: number) => void;
  }
): () => void {
  let closed = false;
  let eventSource: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let fallbackPollTimer: number | null = null;

  const processSnapshot = (raw: Partial<LiveDrawBroadcastSnapshot>) => {
    if (closed) return;
    syncServerClockFromTimestamp(raw.serverNowMs);
    const rev = typeof raw.scheduleRevision === 'number' ? raw.scheduleRevision : 0;
    if (rev > 0 && rev !== lastObservedScheduleRevision) {
      const hadPrevious = lastObservedScheduleRevision > 0;
      lastObservedScheduleRevision = rev;
      if (hadPrevious) {
        options?.onScheduleRevisionChange?.(rev);
      }
    }
    onSnapshot({
      broadcast: raw.broadcast && raw.broadcast.active ? raw.broadcast : null,
      viewerCount: typeof raw.viewerCount === 'number' ? Math.max(0, raw.viewerCount) : 0,
      serverNowMs: typeof raw.serverNowMs === 'number' ? raw.serverNowMs : undefined,
      scheduleRevision: rev > 0 ? rev : undefined,
    });
  };

  const emitSnapshot = (raw: unknown) => {
    if (closed || !raw || typeof raw !== 'object') return;
    processSnapshot(raw as Partial<LiveDrawBroadcastSnapshot>);
  };

  const refreshNow = () => {
    if (closed) return;
    void fetchLiveDrawBroadcastState().then((snap) => {
      if (!closed) processSnapshot(snap);
    });
  };

  // Initial HTTP fetch for instant first-paint sync
  refreshNow();

  const connect = () => {
    if (closed || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    if (eventSource && eventSource.readyState !== EventSource.CLOSED) {
      return;
    }
    try {
      const es = new EventSource('/api/live-draw/stream', { withCredentials: true });
      eventSource = es;

      es.addEventListener('state', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data);
          emitSnapshot(parsed);
        } catch {
          // Ignore malformed SSE frames
        }
      });

      es.addEventListener('ping', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            serverNowMs?: number;
            scheduleRevision?: number;
          };
          syncServerClockFromTimestamp(parsed.serverNowMs);
          if (
            typeof parsed.scheduleRevision === 'number' &&
            parsed.scheduleRevision > 0 &&
            parsed.scheduleRevision !== lastObservedScheduleRevision
          ) {
            lastObservedScheduleRevision = parsed.scheduleRevision;
            options?.onScheduleRevisionChange?.(parsed.scheduleRevision);
            refreshNow();
          }
        } catch {
          // Ignore malformed ping frame
        }
      });

      es.onerror = () => {
        try {
          es.close();
        } catch {
          // ignore
        }
        if (eventSource === es) {
          eventSource = null;
        }
        if (!closed && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 1000);
        }
      };
    } catch {
      // Fallback poll handles environments without EventSource
    }
  };

  // Connect SSE immediately so viewers catch live draws with sub-second latency
  connect();

  // Re-sync & reconnect SSE immediately on native Android/iOS resume or network return
  const handleResumeOrOnline = () => {
    if (closed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refreshNow();
    if (!eventSource || eventSource.readyState !== EventSource.OPEN) {
      connect();
    }
  };

  const unsubNativeResume = subscribeNativeBrowserReturn(handleResumeOrOnline);
  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      handleResumeOrOnline();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleResumeOrOnline);
    window.addEventListener('focus', handleResumeOrOnline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    // Fast fallback poll (1.2s) whenever SSE is not currently OPEN (e.g. mobile/proxy buffering)
    fallbackPollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const isSseOpen = Boolean(eventSource && eventSource.readyState === EventSource.OPEN);
      if (!closed && !isSseOpen) {
        refreshNow();
      }
    }, 1200);
  }

  return () => {
    closed = true;
    unsubNativeResume();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleResumeOrOnline);
      window.removeEventListener('focus', handleResumeOrOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (fallbackPollTimer !== null) {
      window.clearInterval(fallbackPollTimer);
      fallbackPollTimer = null;
    }
    if (eventSource) {
      try {
        eventSource.close();
      } catch {
        // ignore
      }
      eventSource = null;
    }
  };
}

export async function notifyLiveDrawScheduleSync(prizeId?: string): Promise<void> {
  try {
    const authHeaders = await getAdminBearerHeader();
    await fetch('/api/live-draw/schedule-sync', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ prizeId: prizeId || '' }),
    });
  } catch {
    // Non-blocking sync notification; Firestore real-time listener still updates clients
  }
}

export async function publishLiveDrawBroadcast(
  payload: Omit<LiveDrawBroadcastPayload, 'active' | 'startedAtMs' | 'updatedAtMs'>
): Promise<LiveDrawBroadcastSnapshot | null> {
  try {
    const authHeaders = await getAdminBearerHeader();
    const resp = await fetch('/api/live-draw/broadcast', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        action: 'update',
        ...payload,
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as Partial<LiveDrawBroadcastSnapshot> | null;
    if (!data) return null;
    syncServerClockFromTimestamp(data.serverNowMs);
    return {
      broadcast: data.broadcast && data.broadcast.active ? data.broadcast : null,
      viewerCount: typeof data.viewerCount === 'number' ? Math.max(0, data.viewerCount) : 0,
      serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : undefined,
      scheduleRevision:
        typeof data.scheduleRevision === 'number' ? data.scheduleRevision : undefined,
    };
  } catch {
    // Non-blocking broadcast error; local draw execution still runs safely
    return null;
  }
}

export async function endLiveDrawBroadcast(sessionId?: string): Promise<void> {
  try {
    const authHeaders = await getAdminBearerHeader();
    await fetch('/api/live-draw/broadcast', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        action: 'end',
        sessionId: sessionId || '',
      }),
    });
  } catch {
    // Non-blocking
  }
}

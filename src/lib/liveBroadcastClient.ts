import { auth } from './firebase';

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
}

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
    return {
      broadcast: data.broadcast && data.broadcast.active ? data.broadcast : null,
      viewerCount: typeof data.viewerCount === 'number' ? Math.max(0, data.viewerCount) : 0,
    };
  } catch {
    return { broadcast: null, viewerCount: 0 };
  }
}

export function subscribeLiveDrawBroadcast(
  onSnapshot: (snapshot: LiveDrawBroadcastSnapshot) => void
): () => void {
  let closed = false;
  let eventSource: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let fallbackPollTimer: number | null = null;

  const emitSnapshot = (raw: unknown) => {
    if (closed || !raw || typeof raw !== 'object') return;
    const parsed = raw as Partial<LiveDrawBroadcastSnapshot>;
    onSnapshot({
      broadcast: parsed.broadcast && parsed.broadcast.active ? parsed.broadcast : null,
      viewerCount: typeof parsed.viewerCount === 'number' ? Math.max(0, parsed.viewerCount) : 0,
    });
  };

  // Initial HTTP fetch for instant first-paint sync
  void fetchLiveDrawBroadcastState().then((snap) => {
    if (!closed) onSnapshot(snap);
  });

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

  // Fast fallback poll (1.2s) whenever SSE is not currently OPEN (e.g. mobile/proxy buffering)
  if (typeof window !== 'undefined') {
    fallbackPollTimer = window.setInterval(() => {
      const isSseOpen = Boolean(eventSource && eventSource.readyState === EventSource.OPEN);
      if (!closed && !isSseOpen) {
        void fetchLiveDrawBroadcastState().then((snap) => {
          if (!closed) onSnapshot(snap);
        });
      }
    }, 1200);
  }

  return () => {
    closed = true;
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

export async function publishLiveDrawBroadcast(
  payload: Omit<LiveDrawBroadcastPayload, 'active' | 'startedAtMs' | 'updatedAtMs'>
): Promise<void> {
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
        action: 'update',
        ...payload,
      }),
    });
  } catch {
    // Non-blocking broadcast error; local draw execution still runs safely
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

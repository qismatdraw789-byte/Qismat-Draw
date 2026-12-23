import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Music,
  Pencil,
  Radio,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Ticket as TicketIcon,
  Trash2,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DrawAudioEngine } from '../lib/drawAudioEngine';
import {
  EMPTY_DRAW_MUSIC_CONFIG,
  fetchDrawMusicConfig,
  saveDrawMusicConfig,
  uploadDrawMusicFile,
  type DrawMusicConfig,
  type DrawMusicSlot,
} from '../lib/drawMusicClient';
import {
  deletePrizeByAdmin,
  deleteWinnerAnnouncement,
  executeLiveDrawServerBacked,
  setPrizeLiveDrawStatus,
  updateDrawClaimStatus,
  updatePrizeDrawSchedule,
} from '../lib/drawService';
import {
  computeSyncedCountdownValue,
  endLiveDrawBroadcast,
  getSyncedNowMs,
  isLiveBroadcastFresh,
  publishLiveDrawBroadcast,
  type LiveBroadcastPhase,
  type LiveBroadcastWinnerSummary,
  type LiveDrawBroadcastPayload,
  type LiveDrawBroadcastSnapshot,
} from '../lib/liveBroadcastClient';
import {
  computeNextCalendarDayDrawIso,
  formatPkr,
  formatPktDateTime,
  isoToPktDateAndTime,
  pktDateAndTimeToIso,
} from '../lib/formatters';
import type { DrawResult, Prize, Ticket, UserProfile } from '../types/draw';
import { CountdownTimer } from './CountdownTimer';
import { LiveDrawFullScreenModal, type TheaterPhase } from './LiveDrawFullScreenModal';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { SocialShareBar } from './SocialShareBar';

interface LiveDrawStageProps {
  prizes: Prize[];
  confirmedTickets: Ticket[];
  draws: DrawResult[];
  customers?: UserProfile[];
  user: UserProfile | null;
  isAdmin: boolean;
  initialPrizeId?: string;
  liveBroadcast?: LiveDrawBroadcastPayload | null;
  liveViewerCount?: number;
  autoWatchLive?: boolean;
  onConsumeAutoWatch?: () => void;
  autoLaunchRequest?: { prizeId: string; nonce: number } | null;
  onConsumeAutoLaunch?: () => void;
  autoLaunchEnabled?: boolean;
  onToggleAutoLaunch?: (next: boolean) => void;
  dismissedLiveStageKey?: string;
  onDismissLiveStage?: (sessionId: string, phase: LiveBroadcastPhase) => void;
  onHostingLiveChange?: (hosting: boolean) => void;
  formatMoney?: (amountPkr: number) => string;
  onRelaunchPrize?: (prize: Prize) => void;
  onOpenWinnersWindow?: (draw?: DrawResult | null) => void;
  recentlyCompletedPrizeIds?: string[];
  clipStatusByDrawId?: Record<string, 'recording' | 'posted' | 'error'>;
  onPostWinnerClip?: (draw: DrawResult, prize?: Prize | null, eligibleTickets?: Ticket[]) => void;
  publicShareOrigin?: string;
  onSavePublicShareOrigin?: (origin: string) => Promise<void> | void;
  onOpenSharedPrize?: (prize: Prize) => void;
}

function isSoldAwaitingDrawPrize(p: Prize, completedPrizeIds: Set<string>): boolean {
  if (p.status === 'cancelled') return false;
  if (p.status === 'completed' || p.drawStatus === 'completed' || completedPrizeIds.has(p.id)) {
    return false;
  }
  return (
    p.status === 'sold_out' ||
    p.status === 'draw_scheduled' ||
    p.drawStatus === 'scheduled' ||
    p.drawStatus === 'live' ||
    Boolean(p.drawScheduledAt && p.soldTickets > 0) ||
    (p.totalTickets > 0 && p.soldTickets >= p.totalTickets)
  );
}

function requestBrowserFullscreen(): void {
  try {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (!document.fullscreenElement) {
      if (typeof el.requestFullscreen === 'function') {
        void el.requestFullscreen().catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        void el.webkitRequestFullscreen();
      }
    }
  } catch {
    // Gracefully fall back to full-viewport modal overlay when iframe blocks native fullscreen
  }
}

function exitBrowserFullscreen(): void {
  try {
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      void document.exitFullscreen().catch(() => {});
    }
  } catch {
    // Ignore fullscreen exit errors
  }
}

export function LiveDrawStage({
  prizes,
  confirmedTickets,
  draws,
  customers = [],
  user,
  isAdmin,
  initialPrizeId,
  liveBroadcast = null,
  liveViewerCount = 0,
  autoWatchLive = false,
  onConsumeAutoWatch,
  dismissedLiveStageKey = '',
  onDismissLiveStage,
  onHostingLiveChange,
  autoLaunchRequest = null,
  onConsumeAutoLaunch,
  autoLaunchEnabled = true,
  onToggleAutoLaunch,
  formatMoney = formatPkr,
  onRelaunchPrize,
  onOpenWinnersWindow,
  recentlyCompletedPrizeIds = [],
  clipStatusByDrawId = {},
  onPostWinnerClip,
  publicShareOrigin = '',
  onSavePublicShareOrigin,
  onOpenSharedPrize,
}: LiveDrawStageProps) {
  // Full-Window Live Draw Theater & Suspense Choreography State (declared before drawCandidates so active reveals stay mounted)
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [modalPrizeId, setModalPrizeId] = useState<string>('');
  const [locallyCompletedPrizeIds, setLocallyCompletedPrizeIds] = useState<string[]>([]);

  const completedPrizeIds = useMemo(() => {
    const ids = new Set<string>(draws.map((d) => d.prizeId));
    recentlyCompletedPrizeIds.forEach((id) => ids.add(id));
    locallyCompletedPrizeIds.forEach((id) => ids.add(id));
    return ids;
  }, [draws, recentlyCompletedPrizeIds, locallyCompletedPrizeIds]);

  // Draws Window displays Sold-Out Prizes awaiting live draw, PLUS any prize currently broadcasting LIVE ONLINE
  // (even if Firestore already persisted the completed draw during the suspense countdown/spin!).
  const drawCandidates = useMemo(() => {
    const filtered = prizes
      .filter((p) => {
        if (fullScreenOpen && modalPrizeId && p.id === modalPrizeId) return true;
        if (liveBroadcast?.active && liveBroadcast.prizeId === p.id) {
          return true;
        }
        const isCompleted =
          p.status === 'completed' ||
          p.drawStatus === 'completed' ||
          completedPrizeIds.has(p.id);
        if (isCompleted) return false;
        if (isAdmin) {
          return p.status !== 'cancelled';
        }
        if (p.isDisabled) return false;
        return isSoldAwaitingDrawPrize(p, completedPrizeIds);
      })
      .sort((a, b) => {
        const rank = (item: Prize) => {
          if (item.drawStatus === 'live' || (liveBroadcast?.active && liveBroadcast.prizeId === item.id)) {
            return 0;
          }
          if (isSoldAwaitingDrawPrize(item, completedPrizeIds)) {
            return 1;
          }
          if (item.status === 'completed') return 4;
          return item.soldTickets > 0 ? 2 : 3;
        };
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        const tA = a.drawScheduledAt ? new Date(a.drawScheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
        const tB = b.drawScheduledAt ? new Date(b.drawScheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
        if (tA !== tB) return tA - tB;
        return (b.soldTickets || 0) - (a.soldTickets || 0);
      });

    // If a live broadcast is active for a prize not yet present in `prizes` (e.g. guest joining mid-draw),
    // synthesize a fallback Prize entry from the live broadcast payload so viewers ALWAYS see the live theater.
    if (
      liveBroadcast?.active &&
      liveBroadcast.prizeId &&
      !filtered.some((p) => p.id === liveBroadcast.prizeId)
    ) {
      const fallbackPrize: Prize = {
        id: liveBroadcast.prizeId,
        code: liveBroadcast.prizeCode || 'LIVE',
        title: liveBroadcast.prizeTitle || 'Live Lucky Draw',
        description: '',
        category: 'Live Draw',
        imageUrl: liveBroadcast.prizeImageUrl || '',
        prizeValuePkr: liveBroadcast.prizeValuePkr || 0,
        ticketPricePkr: 0,
        totalTickets: Math.max(1, liveBroadcast.eligibleCount || 1),
        maxTicketsPerUser: 1,
        soldTickets: Math.max(0, liveBroadcast.eligibleCount || 0),
        pendingTickets: 0,
        collectedAmountPkr: 0,
        nextSequenceNumber: Math.max(1, (liveBroadcast.eligibleCount || 0) + 1),
        status: 'draw_scheduled',
        drawStatus: 'live',
        drawScheduledAt: '',
        createdBy: '',
      };
      return [fallbackPrize, ...filtered];
    }

    return filtered;
  }, [
    prizes,
    completedPrizeIds,
    isAdmin,
    fullScreenOpen,
    modalPrizeId,
    liveBroadcast?.active,
    liveBroadcast?.prizeId,
    liveBroadcast?.phase,
    liveBroadcast?.prizeTitle,
    liveBroadcast?.prizeCode,
    liveBroadcast?.prizeImageUrl,
    liveBroadcast?.prizeValuePkr,
    liveBroadcast?.eligibleCount,
  ]);

  const fallbackDrawIso = useMemo(() => computeNextCalendarDayDrawIso(), []);

  const [selectedPrizeId, setSelectedPrizeId] = useState<string>(
    initialPrizeId || drawCandidates[0]?.id || ''
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [isDrawing, setIsDrawing] = useState(false);
  const [reelTicket, setReelTicket] = useState<string>('');
  const [drawError, setDrawError] = useState('');
  const [confirmDeleteDrawId, setConfirmDeleteDrawId] = useState<string | null>(null);
  const [deletingDrawId, setDeletingDrawId] = useState<string | null>(null);
  const [confirmDeletePrizeId, setConfirmDeletePrizeId] = useState<string | null>(null);
  const [deletingPrizeId, setDeletingPrizeId] = useState<string | null>(null);
  const [auditVerification, setAuditVerification] = useState<Record<string, boolean | null>>({});

  // Admin inline announcement date & time editor state
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleFeedback, setScheduleFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [showTicketsPool, setShowTicketsPool] = useState(false);

  const [initialMusicPanelOpen, setInitialMusicPanelOpen] = useState(false);
  const [theaterPhase, setTheaterPhase] = useState<TheaterPhase>('standby');
  const [countdownValue, setCountdownValue] = useState(10);
  const [spinProgress, setSpinProgress] = useState(0);
  const [reelWindow, setReelWindow] = useState<[Ticket | null, Ticket | null, Ticket | null]>([
    null,
    null,
    null,
  ]);
  const [revealedDrawOverride, setRevealedDrawOverride] = useState<DrawResult | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [autoMoveSecondsLeft, setAutoMoveSecondsLeft] = useState<number | null>(null);

  // Admin Custom Music State
  const [musicConfig, setMusicConfig] = useState<DrawMusicConfig>(EMPTY_DRAW_MUSIC_CONFIG);
  const [musicBusySlot, setMusicBusySlot] = useState<DrawMusicSlot | null>(null);
  const [musicNotice, setMusicNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [previewingSlot, setPreviewingSlot] = useState<DrawMusicSlot | null>(null);

  const audioRef = useRef<DrawAudioEngine | null>(null);
  const activeTimersRef = useRef<number[]>([]);
  const activeIntervalsRef = useRef<number[]>([]);
  const hostAnimStartedAtRef = useRef<number>(0);
  const autoMoveIntervalRef = useRef<number | null>(null);
  const runSeqRef = useRef(0);
  const isHostingLiveRef = useRef(false);
  const activeLiveSessionIdRef = useRef('');
  const activeLivePrizeIdRef = useRef('');
  const previousDrawStatusRef = useRef<'pending' | 'scheduled'>('scheduled');
  const hasAnnouncedWinnerRef = useRef(false);
  const announcedDrawRef = useRef<DrawResult | null>(null);
  const isManualReplayRef = useRef(false);
  const lastSpinBroadcastMsRef = useRef(0);
  const lastViewerPhaseRef = useRef<string>('');
  const lastViewerCountdownRef = useRef<number>(0);
  const viewerWatchedRevealRef = useRef(false);
  const viewerLastRevealedDrawRef = useRef<DrawResult | null>(null);
  const finalizeCloseAndMoveRef = useRef<
    (skipWinnersRedirect?: boolean, explicitWinnerDraw?: DrawResult | null) => void
  >(() => {});

  const cancelAutoMoveCountdown = () => {
    if (autoMoveIntervalRef.current !== null) {
      window.clearInterval(autoMoveIntervalRef.current);
      autoMoveIntervalRef.current = null;
    }
    setAutoMoveSecondsLeft(null);
  };

  const clearScheduledTimers = () => {
    activeTimersRef.current.forEach((id) => window.clearTimeout(id));
    activeTimersRef.current = [];
    activeIntervalsRef.current.forEach((id) => window.clearInterval(id));
    activeIntervalsRef.current = [];
  };

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    activeTimersRef.current.push(id);
    return id;
  };

  const scheduleInterval = (fn: () => void, ms: number) => {
    const id = window.setInterval(fn, ms);
    activeIntervalsRef.current.push(id);
    return id;
  };

  const getAudio = () => {
    if (!audioRef.current) {
      audioRef.current = new DrawAudioEngine();
      audioRef.current.setCustomTracks({
        suspenseTrackUrl: musicConfig.suspenseTrackUrl,
        winnerTrackUrl: musicConfig.winnerTrackUrl,
      });
    }
    return audioRef.current;
  };

  // Load saved admin draw music config from backend on mount
  useEffect(() => {
    let active = true;
    void fetchDrawMusicConfig()
      .then((cfg) => {
        if (!active) return;
        setMusicConfig(cfg);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Keep audio engine created & preloaded whenever musicConfig loads or changes
  useEffect(() => {
    const audio = getAudio();
    audio.setCustomTracks({
      suspenseTrackUrl: musicConfig.suspenseTrackUrl,
      winnerTrackUrl: musicConfig.winnerTrackUrl,
    });
  }, [musicConfig]);

  useEffect(() => {
    return () => {
      runSeqRef.current += 1;
      clearScheduledTimers();
      if (autoMoveIntervalRef.current !== null) {
        window.clearInterval(autoMoveIntervalRef.current);
        autoMoveIntervalRef.current = null;
      }
      if (isHostingLiveRef.current) {
        const sid = activeLiveSessionIdRef.current;
        const pid = activeLivePrizeIdRef.current;
        const winnerAlreadyAnnounced = hasAnnouncedWinnerRef.current;
        isHostingLiveRef.current = false;
        activeLiveSessionIdRef.current = '';
        activeLivePrizeIdRef.current = '';
        if (sid) {
          void endLiveDrawBroadcast(sid);
        }
        // NEVER revert a completed prize back after winner announcement!
        if (pid && !winnerAlreadyAnnounced) {
          void setPrizeLiveDrawStatus(pid, previousDrawStatusRef.current).catch(() => {});
        }
      }
      audioRef.current?.dispose();
      audioRef.current = null;
      onHostingLiveChange?.(false);
      exitBrowserFullscreen();
    };
  }, []);

  useEffect(() => {
    if (!autoWatchLive) return;
    const livePrizeId =
      (liveBroadcast?.active ? liveBroadcast.prizeId : '') ||
      (initialPrizeId && drawCandidates.some((p) => p.id === initialPrizeId)
        ? initialPrizeId
        : '') ||
      drawCandidates.find((p) => p.drawStatus === 'live')?.id ||
      '';
    if (livePrizeId && drawCandidates.some((p) => p.id === livePrizeId)) {
      setSelectedPrizeId(livePrizeId);
      setModalPrizeId(livePrizeId);
      setInitialMusicPanelOpen(false);
      setFullScreenOpen(true);
      const audio = getAudio();
      audio.setMuted(isMuted);
      audio.unlockForPlayback();
      onConsumeAutoWatch?.();
    } else if (!liveBroadcast?.active) {
      onConsumeAutoWatch?.();
    }
  }, [
    autoWatchLive,
    initialPrizeId,
    liveBroadcast?.active,
    liveBroadcast?.prizeId,
    drawCandidates,
    isMuted,
    onConsumeAutoWatch,
  ]);

  // Automatically open the Full-Screen Live Draw Theater for connected viewers the instant
  // the admin starts the live draw ("countdown" / "spinning" / "slowing" / "revealed") or opens the stage.
  useEffect(() => {
    if (isHostingLiveRef.current) return;
    if (!liveBroadcast?.active || !liveBroadcast.prizeId) return;

    const isActiveDrawMotion =
      liveBroadcast.phase === 'countdown' ||
      liveBroadcast.phase === 'spinning' ||
      liveBroadcast.phase === 'slowing' ||
      liveBroadcast.phase === 'revealed';
    if (!isLiveBroadcastFresh(liveBroadcast, getSyncedNowMs())) {
      return;
    }
    // Only skip standby for already-completed prizes; NEVER block an active
    // countdown/spinning/slowing/revealed broadcast when Firestore finishes in parallel.
    if (liveBroadcast.phase === 'standby' && completedPrizeIds.has(liveBroadcast.prizeId)) {
      return;
    }
    const stageKey =
      liveBroadcast.phase === 'standby'
        ? `${liveBroadcast.sessionId}:standby`
        : `${liveBroadcast.sessionId}:active`;

    if (dismissedLiveStageKey === stageKey) {
      return;
    }

    if (isActiveDrawMotion || liveBroadcast.phase === 'standby') {
      if (selectedPrizeId !== liveBroadcast.prizeId) {
        setSelectedPrizeId(liveBroadcast.prizeId);
      }
      if (!fullScreenOpen || modalPrizeId !== liveBroadcast.prizeId) {
        setModalPrizeId(liveBroadcast.prizeId);
        setInitialMusicPanelOpen(false);
        setFullScreenOpen(true);
      }
    }
  }, [
    liveBroadcast?.active,
    liveBroadcast?.sessionId,
    liveBroadcast?.prizeId,
    liveBroadcast?.phase,
    liveBroadcast?.updatedAtMs,
    liveBroadcast?.countdownEndsAtMs,
    completedPrizeIds,
    dismissedLiveStageKey,
    fullScreenOpen,
    modalPrizeId,
    selectedPrizeId,
  ]);

  useEffect(() => {
    if (
      liveBroadcast?.active &&
      liveBroadcast.prizeId &&
      isLiveBroadcastFresh(liveBroadcast, getSyncedNowMs()) &&
      drawCandidates.some((p) => p.id === liveBroadcast.prizeId)
    ) {
      if (selectedPrizeId !== liveBroadcast.prizeId) {
        setSelectedPrizeId(liveBroadcast.prizeId);
      }
      return;
    }
    if (initialPrizeId && drawCandidates.some((p) => p.id === initialPrizeId)) {
      setSelectedPrizeId(initialPrizeId);
    } else if (
      drawCandidates.length > 0 &&
      !drawCandidates.some((p) => p.id === selectedPrizeId)
    ) {
      setSelectedPrizeId(drawCandidates[0].id);
    }
  }, [
    initialPrizeId,
    drawCandidates,
    selectedPrizeId,
    liveBroadcast?.active,
    liveBroadcast?.prizeId,
    liveBroadcast?.phase,
    liveBroadcast?.updatedAtMs,
    liveBroadcast?.countdownEndsAtMs,
  ]);

  useEffect(() => {
    const isViewerActiveOnSelected = Boolean(
      liveBroadcast?.active &&
        liveBroadcast.prizeId === selectedPrizeId &&
        (liveBroadcast.phase === 'countdown' ||
          liveBroadcast.phase === 'spinning' ||
          liveBroadcast.phase === 'slowing')
    );
    if (
      theaterPhase === 'countdown' ||
      theaterPhase === 'spinning' ||
      theaterPhase === 'slowing' ||
      isViewerActiveOnSelected
    ) {
      return;
    }
    setRevealedDrawOverride(null);
    setDrawError('');
    setEditingSchedule(false);
    setScheduleFeedback(null);
  }, [selectedPrizeId]);

  // Local 100ms clock tick ONLY during viewer countdown phase so every online viewer renders
  // the exact server-synchronized 10 -> 1 digit in lockstep even between SSE frames.
  const [viewerSyncedCountdown, setViewerSyncedCountdown] = useState<number>(10);
  useEffect(() => {
    const isViewerCountdown = Boolean(
      !isHostingLiveRef.current &&
        liveBroadcast?.active &&
        liveBroadcast.phase === 'countdown' &&
        isLiveBroadcastFresh(liveBroadcast, getSyncedNowMs())
    );
    if (!isViewerCountdown || !liveBroadcast) return;

    const updateDigit = () => {
      const next = computeSyncedCountdownValue(liveBroadcast, getSyncedNowMs());
      setViewerSyncedCountdown((prev) => (prev === next ? prev : next));
    };
    updateDigit();
    const timerId = window.setInterval(updateDigit, 100);
    return () => window.clearInterval(timerId);
  }, [
    liveBroadcast?.active,
    liveBroadcast?.sessionId,
    liveBroadcast?.phase,
    liveBroadcast?.countdownValue,
    liveBroadcast?.countdownStartValue,
    liveBroadcast?.countdownStepMs,
    liveBroadcast?.countdownStartedAtMs,
    liveBroadcast?.countdownEndsAtMs,
    liveBroadcast?.updatedAtMs,
  ]);

  // Synchronize live online viewer audio cues + auto-move to Winners Window when winner is revealed
  useEffect(() => {
    const matchesActiveBroadcastPrize = Boolean(
      liveBroadcast?.prizeId &&
        (liveBroadcast.prizeId === selectedPrizeId || liveBroadcast.prizeId === modalPrizeId)
    );
    const isSyncedViewer = Boolean(
      fullScreenOpen &&
        !isHostingLiveRef.current &&
        liveBroadcast?.active &&
        matchesActiveBroadcastPrize
    );

    if (!isSyncedViewer || !liveBroadcast) {
      // Only auto-move to Winners Window when the revealed broadcast genuinely ENDED
      // (never while transitioning seamlessly into another live draw in full-screen mode!)
      const broadcastEndedAfterReveal = Boolean(
        !liveBroadcast?.active ||
          (viewerLastRevealedDrawRef.current?.prizeId &&
            liveBroadcast.prizeId !== viewerLastRevealedDrawRef.current.prizeId &&
            liveBroadcast.phase === 'revealed')
      );
      if (
        viewerWatchedRevealRef.current &&
        fullScreenOpen &&
        !isHostingLiveRef.current &&
        broadcastEndedAfterReveal
      ) {
        const revealedForViewer = viewerLastRevealedDrawRef.current;
        viewerWatchedRevealRef.current = false;
        viewerLastRevealedDrawRef.current = null;
        if (revealedForViewer?.prizeId) {
          setLocallyCompletedPrizeIds((prev) =>
            prev.includes(revealedForViewer.prizeId) ? prev : [...prev, revealedForViewer.prizeId]
          );
        }
        cancelAutoMoveCountdown();
        getAudio().stopAll();
        setFullScreenOpen(false);
        setModalPrizeId('');
        setTheaterPhase('standby');
        exitBrowserFullscreen();
        if (onOpenWinnersWindow) {
          onOpenWinnersWindow(revealedForViewer);
        }
      }
      if (!liveBroadcast?.active) {
        lastViewerPhaseRef.current = '';
        lastViewerCountdownRef.current = 0;
      }
      return;
    }

    const audio = getAudio();
    audio.setMuted(isMuted);

    const prevPhase = lastViewerPhaseRef.current;
    const prevCount = lastViewerCountdownRef.current;
    const nextPhase = liveBroadcast.phase;
    const effectiveDigit =
      nextPhase === 'countdown'
        ? computeSyncedCountdownValue(liveBroadcast, getSyncedNowMs())
        : liveBroadcast.countdownValue;

    if (nextPhase !== prevPhase) {
      if (nextPhase === 'standby') {
        viewerWatchedRevealRef.current = false;
        cancelAutoMoveCountdown();
        if (!isMuted) audio.startSuspenseMusic();
      } else if (nextPhase === 'countdown') {
        viewerWatchedRevealRef.current = false;
        cancelAutoMoveCountdown();
        if (!isMuted) {
          audio.startSuspenseMusic();
          if (effectiveDigit > 0) {
            audio.playCountdownPulse(effectiveDigit);
          }
        }
      } else if (nextPhase === 'spinning') {
        if (!isMuted) {
          audio.startSuspenseMusic();
          audio.playReelTick(false);
        }
      } else if (nextPhase === 'slowing') {
        if (!isMuted) {
          audio.playSuspenseRiser(2.6);
          audio.playReelTick(true);
        }
      } else if (nextPhase === 'revealed') {
        viewerWatchedRevealRef.current = true;
        if (liveBroadcast.winnerDraw) {
          viewerLastRevealedDrawRef.current = {
            ...liveBroadcast.winnerDraw,
            eligibleTicketSample: [],
            claimStatus: 'unclaimed',
            claimNotes: '',
            status: 'completed',
          };
          announcedDrawRef.current = viewerLastRevealedDrawRef.current;
        }
        hasAnnouncedWinnerRef.current = true;
        if (!isMuted) {
          audio.playWinnerLockImpact();
          audio.stopSuspenseMusic(0.3);
          audio.playWinnerFanfare();
        }
        startAutoMoveToWinnersCountdown(viewerLastRevealedDrawRef.current);
      }
      lastViewerPhaseRef.current = nextPhase;
      lastViewerCountdownRef.current = effectiveDigit;
      return;
    }

    if (!isMuted) {
      if (nextPhase === 'countdown' && effectiveDigit !== prevCount && effectiveDigit > 0) {
        audio.playCountdownPulse(effectiveDigit);
        lastViewerCountdownRef.current = effectiveDigit;
      } else if (nextPhase === 'spinning') {
        audio.playReelTick(false);
      } else if (nextPhase === 'slowing') {
        audio.playReelTick(true);
      }
    }
  }, [
    fullScreenOpen,
    isMuted,
    selectedPrizeId,
    modalPrizeId,
    liveBroadcast?.active,
    liveBroadcast?.prizeId,
    liveBroadcast?.phase,
    liveBroadcast?.countdownValue,
    liveBroadcast?.updatedAtMs,
    viewerSyncedCountdown,
  ]);

  const activePrize =
    (liveBroadcast?.active &&
      isLiveBroadcastFresh(liveBroadcast, getSyncedNowMs()) &&
      drawCandidates.find((p) => p.id === liveBroadcast.prizeId)) ||
    drawCandidates.find((p) => p.id === selectedPrizeId) ||
    drawCandidates[0];
  const rawCompletedDraw = draws.find((d) => d.prizeId === activePrize?.id);

  const isViewerAnimatingSuspense = Boolean(
    !isHostingLiveRef.current &&
      liveBroadcast?.active &&
      liveBroadcast.prizeId === activePrize?.id &&
      (liveBroadcast.phase === 'standby' ||
        liveBroadcast.phase === 'countdown' ||
        liveBroadcast.phase === 'spinning' ||
        liveBroadcast.phase === 'slowing')
  );
  const isAnimatingSuspense =
    theaterPhase === 'countdown' ||
    theaterPhase === 'spinning' ||
    theaterPhase === 'slowing' ||
    isViewerAnimatingSuspense;
  const completedDraw = isAnimatingSuspense ? undefined : rawCompletedDraw;

  const [syncedNowTick, setSyncedNowTick] = useState<number>(() => getSyncedNowMs());
  useEffect(() => {
    if (!activePrize?.drawScheduledAt) return;
    const targetMs = Date.parse(activePrize.drawScheduledAt);
    if (!Number.isFinite(targetMs)) return;
    setSyncedNowTick(getSyncedNowMs());
    if (targetMs <= getSyncedNowMs()) return;
    const id = window.setInterval(() => {
      const now = getSyncedNowMs();
      setSyncedNowTick(now);
      if (now >= targetMs) {
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [activePrize?.id, activePrize?.drawScheduledAt]);

  const eligiblePool = useMemo(() => {
    if (!activePrize) return [];
    return confirmedTickets
      .filter(
        (t) =>
          t.prizeId === activePrize.id &&
          (t.status === 'confirmed' || t.status === 'won')
      )
      .sort((a, b) => a.ticketNumber.localeCompare(b.ticketNumber));
  }, [confirmedTickets, activePrize]);

  const filteredPool = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return eligiblePool;
    return eligiblePool.filter(
      (t) =>
        t.ticketNumber.toLowerCase().includes(q) ||
        t.buyerDisplayName.toLowerCase().includes(q)
    );
  }, [eligiblePool, searchTerm]);

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    const audio = getAudio();
    audio.setMuted(next);
    if (!next && fullScreenOpen) {
      audio.unlockForPlayback();
      if (theaterPhase === 'standby' && !previewingSlot) {
        audio.startSuspenseMusic((reason) => setMusicNotice({ kind: 'error', text: reason }));
      } else if (theaterPhase === 'revealed' && !previewingSlot) {
        audio.playWinnerFanfare((reason) => setMusicNotice({ kind: 'error', text: reason }));
      }
    }
  };

  // Admin Music Handlers
  const handleUploadMusicFile = async (file: File, slot: DrawMusicSlot) => {
    setMusicNotice(null);
    setMusicBusySlot(slot);
    try {
      const updated = await uploadDrawMusicFile(file, slot);
      setMusicConfig(updated);
      setMusicNotice({
        kind: 'success',
        text: `${slot === 'winner' ? 'Winner announcement' : 'Suspense draw'} music uploaded: "${file.name}".`,
      });
    } catch (err) {
      setMusicNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to upload audio track.',
      });
    } finally {
      setMusicBusySlot(null);
    }
  };

  const handleSaveMusicUrl = async (slot: DrawMusicSlot, url: string, name?: string) => {
    setMusicNotice(null);
    setMusicBusySlot(slot);
    try {
      const patch =
        slot === 'winner'
          ? { winnerTrackUrl: url, winnerTrackName: name || 'Custom Winner Track' }
          : { suspenseTrackUrl: url, suspenseTrackName: name || 'Custom Suspense Track' };
      const updated = await saveDrawMusicConfig(patch);
      setMusicConfig(updated);
      setMusicNotice({
        kind: 'success',
        text: `Saved custom ${slot === 'winner' ? 'winner announcement' : 'suspense'} music URL.`,
      });
    } catch (err) {
      setMusicNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to save audio URL.',
      });
    } finally {
      setMusicBusySlot(null);
    }
  };

  const handleClearMusicSlot = async (slot: DrawMusicSlot) => {
    setMusicNotice(null);
    setMusicBusySlot(slot);
    getAudio().stopPreview();
    setPreviewingSlot(null);
    try {
      const patch =
        slot === 'winner'
          ? { winnerTrackUrl: '', winnerTrackName: '' }
          : { suspenseTrackUrl: '', suspenseTrackName: '' };
      const updated = await saveDrawMusicConfig(patch);
      setMusicConfig(updated);
      setMusicNotice({
        kind: 'success',
        text: `Reset ${slot === 'winner' ? 'winner' : 'suspense'} track to built-in soundtrack.`,
      });
    } catch (err) {
      setMusicNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to reset audio track.',
      });
    } finally {
      setMusicBusySlot(null);
    }
  };

  const handleTogglePreviewSlot = (slot: DrawMusicSlot) => {
    const audio = getAudio();
    audio.setCustomTracks({
      suspenseTrackUrl: musicConfig.suspenseTrackUrl,
      winnerTrackUrl: musicConfig.winnerTrackUrl,
    });
    if (previewingSlot === slot) {
      audio.stopPreview();
      audio.stopAll();
      setPreviewingSlot(null);
      setMusicNotice(null);
      return;
    }
    if (isMuted) {
      setIsMuted(false);
      audio.setMuted(false);
    }
    audio.stopAll();
    setPreviewingSlot(slot);
    const url = slot === 'winner' ? musicConfig.winnerTrackUrl : musicConfig.suspenseTrackUrl;
    const trackLabel =
      slot === 'winner'
        ? musicConfig.winnerTrackName || 'Built-In Grand Fanfare'
        : musicConfig.suspenseTrackName || 'Built-In Suspense Soundtrack';
    setMusicNotice({ kind: 'success', text: `Playing preview: ${trackLabel}` });

    if (url) {
      audio.previewTrack(
        url,
        () => setPreviewingSlot((curr) => (curr === slot ? null : curr)),
        (reason) => setMusicNotice({ kind: 'error', text: reason })
      );
    } else if (slot === 'winner') {
      audio.previewTrack(
        '',
        () => setPreviewingSlot((curr) => (curr === 'winner' ? null : curr)),
        (reason) => setMusicNotice({ kind: 'error', text: reason })
      );
    } else {
      audio.startSuspenseMusic((reason) => setMusicNotice({ kind: 'error', text: reason }));
      scheduleTimeout(() => {
        audio.stopSuspenseMusic(0.25);
        setPreviewingSlot((curr) => (curr === 'suspense' ? null : curr));
      }, 3200);
    }
  };

  const buildWinnerBroadcastSummary = (d: DrawResult): LiveBroadcastWinnerSummary => ({
    id: d.id,
    prizeId: d.prizeId,
    prizeTitle: d.prizeTitle,
    prizeImageUrl: d.prizeImageUrl,
    prizeValuePkr: d.prizeValuePkr,
    ticketPricePkr: d.ticketPricePkr,
    totalTickets: d.totalTickets,
    eligibleTicketCount: d.eligibleTicketCount,
    eligiblePoolSha256: d.eligiblePoolSha256,
    winningTicketId: d.winningTicketId,
    winningTicketNumber: d.winningTicketNumber,
    winningIndex: d.winningIndex,
    winnerUserId: d.winnerUserId,
    winnerDisplayName: d.winnerDisplayName,
    drawScheduledAt: d.drawScheduledAt,
    executedAt: d.executedAt,
    executedBy: d.executedBy,
    algorithm: d.algorithm,
    serverSeedHash: d.serverSeedHash,
    auditDigest: d.auditDigest,
  });

  const emitLiveBroadcastFrame = (
    prizeTarget: Prize,
    phase: LiveBroadcastPhase,
    opts: {
      countdownValue?: number;
      countdownStartValue?: number;
      countdownStepMs?: number;
      spinProgress?: number;
      reel?: [Ticket | null, Ticket | null, Ticket | null];
      eligibleCount?: number;
      winnerDraw?: DrawResult | null;
      throttleMs?: number;
    } = {}
  ): Promise<LiveDrawBroadcastSnapshot | null> => {
    if (!isAdmin || !isHostingLiveRef.current || !activeLiveSessionIdRef.current) {
      return Promise.resolve(null);
    }
    const now = Date.now();
    if (opts.throttleMs && now - lastSpinBroadcastMsRef.current < opts.throttleMs) {
      return Promise.resolve(null);
    }
    lastSpinBroadcastMsRef.current = now;

    const reelSlots: [
      { ticketNumber: string; buyerDisplayName: string } | null,
      { ticketNumber: string; buyerDisplayName: string } | null,
      { ticketNumber: string; buyerDisplayName: string } | null,
    ] = [null, null, null];
    if (opts.reel) {
      for (let i = 0; i < 3; i++) {
        const t = opts.reel[i];
        if (t) {
          reelSlots[i] = {
            ticketNumber: t.ticketNumber,
            buyerDisplayName: t.buyerDisplayName,
          };
        }
      }
    }

    return publishLiveDrawBroadcast({
      sessionId: activeLiveSessionIdRef.current,
      prizeId: prizeTarget.id,
      prizeTitle: prizeTarget.title,
      prizeCode: prizeTarget.code,
      prizeImageUrl: prizeTarget.imageUrl,
      prizeValuePkr: prizeTarget.prizeValuePkr,
      phase,
      countdownValue: opts.countdownValue ?? 0,
      ...(opts.countdownStartValue !== undefined
        ? { countdownStartValue: opts.countdownStartValue }
        : {}),
      ...(opts.countdownStepMs !== undefined ? { countdownStepMs: opts.countdownStepMs } : {}),
      spinProgress: opts.spinProgress ?? 0,
      reelWindow: reelSlots,
      eligibleCount: opts.eligibleCount ?? eligiblePool.length,
      winnerDraw: opts.winnerDraw ? buildWinnerBroadcastSummary(opts.winnerDraw) : null,
    });
  };

  const runSuspenseRevealSequence = (
    poolSnapshot: Ticket[],
    targetDrawPromise: Promise<DrawResult>,
    seq: number,
    broadcastPrize?: Prize | null
  ) => {
    const audio = getAudio();
    try {
      audio.stopPreview();
      setPreviewingSlot(null);
      audio.setCustomTracks({
        suspenseTrackUrl: musicConfig.suspenseTrackUrl,
        winnerTrackUrl: musicConfig.winnerTrackUrl,
      });
      audio.setMuted(isMuted);
      // Synchronously unlock winner track inside click gesture so delayed reveal plays reliably!
      audio.unlockForPlayback();
      audio.startSuspenseMusic((reason) => setMusicNotice({ kind: 'error', text: reason }));
    } catch {
      // Audio playback errors (e.g. autoplay policy during auto-launch) must never stall the draw sequence
    }

    hostAnimStartedAtRef.current = getSyncedNowMs();
    const COUNTDOWN_START = 10;
    const COUNTDOWN_STEP_MS = 1000;
    let countdownStartedAtMs = getSyncedNowMs();
    let lastCountdownStep = COUNTDOWN_START;
    let countdownFinished = false;

    let resolvedDraw: DrawResult | null = null;
    let drawFailure: Error | null = null;

    targetDrawPromise
      .then((res) => {
        resolvedDraw = res;
      })
      .catch((err) => {
        drawFailure = err instanceof Error ? err : new Error('Unable to execute draw.');
      });

    setTheaterPhase('countdown');
    setCountdownValue(COUNTDOWN_START);
    setSpinProgress(0);
    setRevealedDrawOverride(null);
    try {
      audio.playCountdownPulse(COUNTDOWN_START);
    } catch {
      // Ignore audio pulse error
    }
    if (broadcastPrize) {
      // Publish countdown start immediately and lock host countdown clock to the
      // authoritative server countdownStartedAtMs returned by the server.
      void emitLiveBroadcastFrame(broadcastPrize, 'countdown', {
        countdownValue: COUNTDOWN_START,
        countdownStartValue: COUNTDOWN_START,
        countdownStepMs: COUNTDOWN_STEP_MS,
        spinProgress: 0,
        eligibleCount: poolSnapshot.length,
      }).then((snap) => {
        if (runSeqRef.current !== seq || countdownFinished) return;
        const serverStart = snap?.broadcast?.countdownStartedAtMs;
        if (typeof serverStart === 'number' && Number.isFinite(serverStart) && serverStart > 0) {
          countdownStartedAtMs = serverStart;
        }
      });
    }

    const startSpinPhase = () => {
      if (runSeqRef.current !== seq || countdownFinished) return;
      countdownFinished = true;
      setTheaterPhase('spinning');

      const poolLen = poolSnapshot.length;
      let cursor = Math.floor(Math.random() * Math.max(1, poolLen));
      let fastTicks = 0;
      const minFastTicks = 30;

      const setWindowAt = (centerIndex: number): [Ticket | null, Ticket | null, Ticket | null] => {
        if (poolLen === 0) return [null, null, null];
        const prevIdx = (centerIndex - 1 + poolLen) % poolLen;
        const currIdx = ((centerIndex % poolLen) + poolLen) % poolLen;
        const nextIdx = (centerIndex + 1) % poolLen;
        const curr = poolSnapshot[currIdx];
        const win: [Ticket | null, Ticket | null, Ticket | null] = [
          poolSnapshot[prevIdx],
          curr,
          poolSnapshot[nextIdx],
        ];
        setReelWindow(win);
        setReelTicket(curr.ticketNumber);
        return win;
      };

      const startSlowdownToWinner = (winnerDraw: DrawResult) => {
        if (runSeqRef.current !== seq) return;
        setTheaterPhase('slowing');
        try {
          audio.playSuspenseRiser(2.85);
        } catch {
          // Ignore audio error
        }

        const winIdx = Math.max(
          0,
          poolSnapshot.findIndex((t) => t.ticketNumber === winnerDraw.winningTicketNumber)
        );
        const slowDelays = [115, 150, 195, 255, 340, 460, 610, 760];
        let stepIdx = 0;

        const runSlowStep = () => {
          if (runSeqRef.current !== seq) return;
          const remainingSteps = slowDelays.length - 1 - stepIdx;
          const idx =
            remainingSteps === 0
              ? winIdx
              : (winIdx - remainingSteps + poolLen * 10) % Math.max(1, poolLen);

          let currentWin: [Ticket | null, Ticket | null, Ticket | null] = [null, null, null];
          if (remainingSteps === 0 && poolLen > 0) {
            const winningTicketObj: Ticket = poolSnapshot[winIdx] || {
              id: winnerDraw.winningTicketId,
              ticketNumber: winnerDraw.winningTicketNumber,
              sequenceNumber: winnerDraw.winningIndex + 1,
              prizeId: winnerDraw.prizeId,
              prizeTitle: winnerDraw.prizeTitle,
              userId: winnerDraw.winnerUserId,
              buyerDisplayName: winnerDraw.winnerDisplayName,
              paymentId: '',
              pricePkr: winnerDraw.ticketPricePkr,
              status: 'won',
            };
            const prevIdx = (winIdx - 1 + poolLen) % poolLen;
            const nextIdx = (winIdx + 1) % poolLen;
            currentWin = [poolSnapshot[prevIdx], winningTicketObj, poolSnapshot[nextIdx]];
            setReelWindow(currentWin);
            setReelTicket(winningTicketObj.ticketNumber);
            try {
              audio.playWinnerLockImpact();
            } catch {
              // Ignore audio error
            }
          } else {
            currentWin = setWindowAt(idx);
            try {
              audio.playReelTick(true);
            } catch {
              // Ignore audio error
            }
          }

          const progressVal = 62 + Math.round(((stepIdx + 1) / slowDelays.length) * 38);
          setSpinProgress(progressVal);
          if (broadcastPrize) {
            emitLiveBroadcastFrame(broadcastPrize, 'slowing', {
              spinProgress: progressVal,
              reel: currentWin,
              eligibleCount: poolSnapshot.length,
            });
          }

          if (stepIdx < slowDelays.length - 1) {
            const delay = slowDelays[stepIdx];
            stepIdx += 1;
            scheduleTimeout(runSlowStep, delay);
          } else {
            scheduleTimeout(() => {
              if (runSeqRef.current !== seq) return;
              hasAnnouncedWinnerRef.current = true;
              announcedDrawRef.current = winnerDraw;
              setRevealedDrawOverride(winnerDraw);
              setTheaterPhase('revealed');
              setIsDrawing(false);
              try {
                audio.playWinnerFanfare((reason) => setMusicNotice({ kind: 'error', text: reason }));
              } catch {
                // Ignore audio error
              }
              if (broadcastPrize) {
                emitLiveBroadcastFrame(broadcastPrize, 'revealed', {
                  spinProgress: 100,
                  reel: currentWin,
                  eligibleCount: poolSnapshot.length,
                  winnerDraw,
                });
                // Auto-record & post the Official Winner Announcement Clip to the Winners window
                if (isAdmin && onPostWinnerClip) {
                  onPostWinnerClip(winnerDraw, broadcastPrize, poolSnapshot);
                }
                // Auto-move host to the Winners Window after the grand reveal celebration
                if (!isManualReplayRef.current) {
                  startAutoMoveToWinnersCountdown(winnerDraw);
                }
              }
            }, 520);
          }
        };

        runSlowStep();
      };

      const runFastTick = () => {
        if (runSeqRef.current !== seq) return;

        if (drawFailure) {
          try {
            audio.stopAll();
          } catch {
            // Ignore audio error
          }
          setIsDrawing(false);
          setTheaterPhase('standby');
          setDrawError(drawFailure.message);
          if (broadcastPrize) {
            emitLiveBroadcastFrame(broadcastPrize, 'standby', {
              spinProgress: 0,
              eligibleCount: poolSnapshot.length,
            });
          }
          return;
        }

        cursor = (cursor + 1) % Math.max(1, poolLen);
        const currentWin = setWindowAt(cursor);
        try {
          audio.playReelTick(false);
        } catch {
          // Ignore audio error
        }
        fastTicks += 1;
        const progressVal = Math.min(60, Math.round((fastTicks / minFastTicks) * 60));
        setSpinProgress(progressVal);
        if (broadcastPrize) {
          emitLiveBroadcastFrame(broadcastPrize, 'spinning', {
            spinProgress: progressVal,
            reel: currentWin,
            eligibleCount: poolSnapshot.length,
            throttleMs: 160,
          });
        }

        if (fastTicks >= minFastTicks && resolvedDraw) {
          startSlowdownToWinner(resolvedDraw);
          return;
        }

        if (fastTicks > 220) {
          try {
            audio.stopAll();
          } catch {
            // Ignore audio error
          }
          setIsDrawing(false);
          setTheaterPhase('standby');
          setDrawError('Draw server timed out. Please check your connection and try again.');
          if (broadcastPrize) {
            emitLiveBroadcastFrame(broadcastPrize, 'standby', {
              spinProgress: 0,
              eligibleCount: poolSnapshot.length,
            });
          }
          return;
        }

        scheduleTimeout(runFastTick, 70);
      };

      runFastTick();
    };

    const countdownIntervalId = scheduleInterval(() => {
      if (runSeqRef.current !== seq || countdownFinished) {
        window.clearInterval(countdownIntervalId);
        return;
      }

      if (drawFailure) {
        window.clearInterval(countdownIntervalId);
        countdownFinished = true;
        try {
          audio.stopAll();
        } catch {
          // Ignore audio error
        }
        setIsDrawing(false);
        setTheaterPhase('standby');
        setDrawError(drawFailure.message);
        if (broadcastPrize) {
          emitLiveBroadcastFrame(broadcastPrize, 'standby', {
            spinProgress: 0,
            eligibleCount: poolSnapshot.length,
          });
        }
        return;
      }

      const elapsedMs = Math.max(0, getSyncedNowMs() - countdownStartedAtMs);
      const nextStep = COUNTDOWN_START - Math.floor(elapsedMs / COUNTDOWN_STEP_MS);

      if (nextStep >= 1) {
        if (nextStep < lastCountdownStep) {
          lastCountdownStep = nextStep;
          setCountdownValue(nextStep);
          try {
            audio.playCountdownPulse(nextStep);
          } catch {
            // Ignore audio pulse error
          }
        }
        return;
      }

      window.clearInterval(countdownIntervalId);
      startSpinPhase();
    }, 80);
  };

  const startAutoMoveToWinnersCountdown = (winnerDraw: DrawResult | null) => {
    if (!onOpenWinnersWindow) return;
    cancelAutoMoveCountdown();
    let remaining = 6;
    setAutoMoveSecondsLeft(remaining);
    autoMoveIntervalRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        cancelAutoMoveCountdown();
        finalizeCloseAndMoveRef.current(false, winnerDraw);
      } else {
        setAutoMoveSecondsLeft(remaining);
      }
    }, 1000);
  };

  // Triggered from inside the Full-Screen Theater ("Start Live Draw Online & Reveal Winner") or automatically at countdown end
  const handleStartLiveDrawFromTheater = (prizeOverride?: Prize) => {
    const targetPrize = prizeOverride || activePrize;
    if (!targetPrize || !user || !isAdmin || isDrawing) {
      return;
    }
    const alreadyCompleted =
      targetPrize.status === 'completed' ||
      targetPrize.drawStatus === 'completed' ||
      completedPrizeIds.has(targetPrize.id) ||
      draws.some((d) => d.prizeId === targetPrize.id);
    if (alreadyCompleted) {
      return;
    }
    const targetPool = prizeOverride
      ? confirmedTickets
          .filter(
            (t) =>
              t.prizeId === targetPrize.id &&
              (t.status === 'confirmed' || t.status === 'won')
          )
          .sort((a, b) => a.ticketNumber.localeCompare(b.ticketNumber))
      : eligiblePool;
    if (targetPool.length === 0) {
      return;
    }

    cancelAutoMoveCountdown();
    hasAnnouncedWinnerRef.current = false;
    announcedDrawRef.current = null;
    isManualReplayRef.current = false;
    setDrawError('');
    setIsDrawing(true);
    setModalPrizeId(targetPrize.id);
    setFullScreenOpen(true);
    requestBrowserFullscreen();

    try {
      const audio = getAudio();
      audio.setCustomTracks({
        suspenseTrackUrl: musicConfig.suspenseTrackUrl,
        winnerTrackUrl: musicConfig.winnerTrackUrl,
      });
      audio.setMuted(isMuted);
      audio.unlockForPlayback();
    } catch {
      // Ignore audio autoplay restriction when launched from timer
    }

    // Ensure online live broadcast session is active
    if (!isHostingLiveRef.current) {
      previousDrawStatusRef.current =
        targetPrize.drawStatus === 'scheduled' ||
        targetPrize.status === 'sold_out' ||
        targetPrize.status === 'draw_scheduled' ||
        Boolean(targetPrize.drawScheduledAt)
          ? 'scheduled'
          : 'pending';
      isHostingLiveRef.current = true;
      onHostingLiveChange?.(true);
      activeLiveSessionIdRef.current = `live_${targetPrize.id}_${Date.now()}`;
      activeLivePrizeIdRef.current = targetPrize.id;
      void setPrizeLiveDrawStatus(targetPrize.id, 'live');
    }

    clearScheduledTimers();
    const seq = ++runSeqRef.current;
    const poolSnapshot = [...targetPool];
    const drawPromise = executeLiveDrawServerBacked(targetPrize, user.uid, user.email);

    runSuspenseRevealSequence(poolSnapshot, drawPromise, seq, targetPrize);
  };

  const startLiveDrawFromTheaterRef = useRef(handleStartLiveDrawFromTheater);
  startLiveDrawFromTheaterRef.current = handleStartLiveDrawFromTheater;
  const onConsumeAutoLaunchRef = useRef(onConsumeAutoLaunch);
  onConsumeAutoLaunchRef.current = onConsumeAutoLaunch;

  const consumedAutoLaunchNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!autoLaunchRequest || !isAdmin || !user) return;
    if (consumedAutoLaunchNonceRef.current === autoLaunchRequest.nonce) return;

    const targetPrize = prizes.find((p) => p.id === autoLaunchRequest.prizeId);
    if (!targetPrize) return;

    const alreadyCompleted =
      targetPrize.status === 'completed' ||
      targetPrize.drawStatus === 'completed' ||
      draws.some((d) => d.prizeId === targetPrize.id);
    if (alreadyCompleted) {
      consumedAutoLaunchNonceRef.current = autoLaunchRequest.nonce;
      onConsumeAutoLaunchRef.current?.();
      return;
    }

    const poolForTarget = confirmedTickets.filter(
      (t) =>
        t.prizeId === targetPrize.id &&
        (t.status === 'confirmed' || t.status === 'won')
    );
    if (poolForTarget.length === 0 || isDrawing) {
      return;
    }

    // Defer via setTimeout(0) so React StrictMode's simulated unmount/remount cancels pass 1
    // cleanly before any draw request or countdown timers are initialized.
    const launchNonce = autoLaunchRequest.nonce;
    const launchTimerId = window.setTimeout(() => {
      if (consumedAutoLaunchNonceRef.current === launchNonce) return;
      consumedAutoLaunchNonceRef.current = launchNonce;
      setSelectedPrizeId(targetPrize.id);
      onConsumeAutoLaunchRef.current?.();
      startLiveDrawFromTheaterRef.current(targetPrize);
    }, 0);

    return () => {
      window.clearTimeout(launchTimerId);
    };
  }, [
    autoLaunchRequest,
    isAdmin,
    user,
    prizes,
    draws,
    confirmedTickets,
    isDrawing,
  ]);

  // Tapping "Execute Live Draw Now" opens the Full-Screen Live Draw window AND goes LIVE ONLINE for all viewers!
  const handleOpenFullScreenStage = (openMusicManager = false) => {
    if (!activePrize) return;
    cancelAutoMoveCountdown();
    isManualReplayRef.current = false;
    setDrawError('');
    setMusicNotice(null);
    setInitialMusicPanelOpen(openMusicManager);
    setModalPrizeId(activePrize.id);
    setFullScreenOpen(true);
    requestBrowserFullscreen();

    const audio = getAudio();
    audio.setCustomTracks({
      suspenseTrackUrl: musicConfig.suspenseTrackUrl,
      winnerTrackUrl: musicConfig.winnerTrackUrl,
    });
    audio.setMuted(isMuted);
    audio.unlockForPlayback();

    if (rawCompletedDraw || completedPrizeIds.has(activePrize.id) || activePrize.status === 'completed') {
      // Already completed prize belongs in the Winners Window, not the Draws Window
      if (onOpenWinnersWindow) {
        setFullScreenOpen(false);
        setModalPrizeId('');
        exitBrowserFullscreen();
        onOpenWinnersWindow(rawCompletedDraw ?? null);
        return;
      }
      hasAnnouncedWinnerRef.current = true;
      announcedDrawRef.current = rawCompletedDraw ?? null;
      setRevealedDrawOverride(rawCompletedDraw ?? null);
      setTheaterPhase('revealed');
      if (!openMusicManager && !isMuted) {
        audio.playWinnerFanfare((reason) => setMusicNotice({ kind: 'error', text: reason }));
      }
    } else {
      hasAnnouncedWinnerRef.current = false;
      announcedDrawRef.current = null;
      setRevealedDrawOverride(null);
      setTheaterPhase('standby');
      if (isAdmin && !openMusicManager) {
        previousDrawStatusRef.current =
          activePrize.drawStatus === 'scheduled' ||
          activePrize.status === 'sold_out' ||
          activePrize.status === 'draw_scheduled' ||
          Boolean(activePrize.drawScheduledAt)
            ? 'scheduled'
            : 'pending';
        isHostingLiveRef.current = true;
        onHostingLiveChange?.(true);
        activeLiveSessionIdRef.current = `live_${activePrize.id}_${Date.now()}`;
        activeLivePrizeIdRef.current = activePrize.id;
        void setPrizeLiveDrawStatus(activePrize.id, 'live');
        emitLiveBroadcastFrame(activePrize, 'standby', {
          eligibleCount: eligiblePool.length,
        });
      }
      if (!openMusicManager && !isMuted) {
        audio.startSuspenseMusic((reason) => setMusicNotice({ kind: 'error', text: reason }));
      }
    }
  };

  const handleReplayReveal = () => {
    const target = announcedDrawRef.current || revealedDrawOverride || rawCompletedDraw;
    if (!target || eligiblePool.length === 0) return;
    if (!user?.uid || target.winnerUserId !== user.uid) return;
    cancelAutoMoveCountdown();
    clearScheduledTimers();
    isManualReplayRef.current = true;
    const seq = ++runSeqRef.current;
    setInitialMusicPanelOpen(false);
    if (activePrize) setModalPrizeId(activePrize.id);
    setFullScreenOpen(true);
    requestBrowserFullscreen();
    runSuspenseRevealSequence([...eligiblePool], Promise.resolve(target), seq, null);
  };

  const finalizeCloseAndMove = (
    skipWinnersRedirect = false,
    explicitWinnerDraw?: DrawResult | null
  ) => {
    cancelAutoMoveCountdown();
    const resolvedWinnerDraw =
      explicitWinnerDraw ||
      announcedDrawRef.current ||
      revealedDrawOverride ||
      rawCompletedDraw ||
      viewerLastRevealedDrawRef.current ||
      null;
    const wasWinnerAnnounced = Boolean(
      hasAnnouncedWinnerRef.current ||
        resolvedWinnerDraw ||
        theaterPhase === 'revealed' ||
        (liveBroadcast?.active && liveBroadcast.phase === 'revealed')
    );

    const completedPrizeIdToRemove =
      resolvedWinnerDraw?.prizeId ||
      (wasWinnerAnnounced ? modalPrizeId || activeLivePrizeIdRef.current || activePrize?.id || '' : '');
    if (wasWinnerAnnounced && completedPrizeIdToRemove) {
      setLocallyCompletedPrizeIds((prev) =>
        prev.includes(completedPrizeIdToRemove) ? prev : [...prev, completedPrizeIdToRemove]
      );
    }

    viewerWatchedRevealRef.current = false;
    viewerLastRevealedDrawRef.current = null;
    isManualReplayRef.current = false;
    getAudio().stopAll();
    setPreviewingSlot(null);
    setFullScreenOpen(false);
    setModalPrizeId('');
    setInitialMusicPanelOpen(false);
    setRevealedDrawOverride(null);
    setTheaterPhase('standby');

    if (!isHostingLiveRef.current && liveBroadcast?.active && liveBroadcast.sessionId) {
      onDismissLiveStage?.(liveBroadcast.sessionId, liveBroadcast.phase);
    }

    if (isHostingLiveRef.current) {
      const sid = activeLiveSessionIdRef.current;
      const pid = activeLivePrizeIdRef.current;
      isHostingLiveRef.current = false;
      onHostingLiveChange?.(false);
      activeLiveSessionIdRef.current = '';
      activeLivePrizeIdRef.current = '';
      if (wasWinnerAnnounced) {
        // Keep the revealed frame broadcast briefly so slower viewer networks finish seeing the reveal
        window.setTimeout(() => {
          void endLiveDrawBroadcast(sid);
        }, 3500);
      } else {
        void endLiveDrawBroadcast(sid);
      }
      if (pid && !wasWinnerAnnounced) {
        void setPrizeLiveDrawStatus(pid, previousDrawStatusRef.current);
      }
    }
    exitBrowserFullscreen();

    // Automatically move to the Winners Window once the winner has been announced!
    if (wasWinnerAnnounced && !skipWinnersRedirect && onOpenWinnersWindow) {
      onOpenWinnersWindow(resolvedWinnerDraw);
    }
  };

  finalizeCloseAndMoveRef.current = finalizeCloseAndMove;

  const handleCloseFullScreen = (skipWinnersRedirect = false) => {
    const isHostBusy =
      isHostingLiveRef.current &&
      (theaterPhase === 'countdown' || theaterPhase === 'spinning' || theaterPhase === 'slowing');
    if (isHostBusy) {
      const elapsedBusy = Date.now() - hostAnimStartedAtRef.current;
      if (elapsedBusy < 20000) return;
      // Emergency recovery if host animation stalled past 20s
      runSeqRef.current += 1;
      clearScheduledTimers();
      setIsDrawing(false);
    }
    finalizeCloseAndMove(skipWinnersRedirect);
  };

  const handleVerifyAudit = async (draw: DrawResult) => {
    if (!isAdmin || !user) return;
    try {
      const resp = await fetch('/api/draws/verify-audit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          prizeId: draw.prizeId,
          eligiblePoolSha256: draw.eligiblePoolSha256,
          serverSeedHash: draw.serverSeedHash,
          winningIndex: draw.winningIndex,
          winningTicketNumber: draw.winningTicketNumber,
          executedAt: draw.executedAt,
          auditDigest: draw.auditDigest,
        }),
      });
      const text = await resp.text();
      let data: { verified?: boolean } = {};
      try {
        data = text ? (JSON.parse(text) as { verified?: boolean }) : {};
      } catch {
        data = {};
      }
      const isAuthentic = resp.ok && Boolean(data.verified);
      setAuditVerification((prev) => ({
        ...prev,
        [draw.id]: isAuthentic,
      }));
      if (isAuthentic && draw.claimStatus === 'unclaimed') {
        await updateDrawClaimStatus(
          draw,
          'claimed',
          draw.claimNotes || 'Verified authentic via Admin Audit Proof.',
          user.uid,
          user.email,
          true
        );
      }
    } catch {
      setAuditVerification((prev) => ({ ...prev, [draw.id]: false }));
    }
  };

  const handleDeleteWinnerAnnouncement = async (draw: DrawResult) => {
    if (!isAdmin || !user) return;
    setDeletingDrawId(draw.id);
    setDrawError('');
    try {
      await deleteWinnerAnnouncement(draw, user.uid, user.email);
      setConfirmDeleteDrawId(null);
      if (revealedDrawOverride?.id === draw.id) {
        setRevealedDrawOverride(null);
      }
      if (fullScreenOpen && (revealedDrawOverride || rawCompletedDraw)?.id === draw.id) {
        setFullScreenOpen(false);
        setTheaterPhase('standby');
      }
    } catch (err) {
      setDrawError(
        err instanceof Error ? err.message : 'Unable to delete winner announcement.'
      );
    } finally {
      setDeletingDrawId(null);
    }
  };

  const handleDeleteSoldPrize = async (prizeToDelete: Prize) => {
    if (!isAdmin || !user) return;
    setDeletingPrizeId(prizeToDelete.id);
    setDrawError('');
    try {
      await deletePrizeByAdmin(prizeToDelete, user.uid, user.email);
      setConfirmDeletePrizeId(null);
      setLocallyCompletedPrizeIds((prev) =>
        prev.includes(prizeToDelete.id) ? prev : [...prev, prizeToDelete.id]
      );
    } catch (err) {
      setDrawError(
        err instanceof Error ? err.message : 'Unable to delete sold prize.'
      );
    } finally {
      setDeletingPrizeId(null);
    }
  };

  const handleOpenScheduleEditor = (currentIso: string) => {
    if (!isAdmin) return;
    const { date, time } = isoToPktDateAndTime(currentIso);
    setScheduleDate(date);
    setScheduleTime(time);
    setScheduleFeedback(null);
    setEditingSchedule(true);
  };

  const handleCancelScheduleEditor = () => {
    setEditingSchedule(false);
    setScheduleFeedback(null);
  };

  const handleSaveSchedule = async (prizeToUpdate: Prize) => {
    if (!isAdmin || !user) return;
    const nextIso = pktDateAndTimeToIso(scheduleDate, scheduleTime);
    if (!nextIso) {
      setScheduleFeedback({
        kind: 'error',
        text: 'Please select a valid date and time.',
      });
      return;
    }
    setSavingSchedule(true);
    setScheduleFeedback(null);
    try {
      const savedIso = await updatePrizeDrawSchedule(
        prizeToUpdate,
        nextIso,
        user.uid,
        user.email
      );
      setEditingSchedule(false);
      setScheduleFeedback({
        kind: 'success',
        text: `Announcement date updated to ${formatPktDateTime(savedIso)}.`,
      });
    } catch (err) {
      setScheduleFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to update announcement date right now.',
      });
    } finally {
      setSavingSchedule(false);
    }
  };

  if (!activePrize) {
    return (
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
        <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-3.5 max-w-2xl mx-auto">
          <Trophy className="w-9 h-9 text-amber-500 mx-auto" />
          <h2 className="text-xl font-bold text-zinc-900 font-display">
            {draws.length > 0
              ? 'All Announced Draws Have Moved to the Winners Window'
              : isAdmin
                ? 'No Active Prizes Available for Draw Yet'
                : 'No Sold-Out Prizes Ready for Draw Yet'}
          </h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            {draws.length > 0
              ? 'Completed prize draws are automatically removed from the Draws window and published in the official Winners window. New sold-out prizes will appear here automatically.'
              : isAdmin
                ? 'Create a prize campaign in Admin Dashboard and sell at least 1 confirmed ticket to start a Live Draw Online & Reveal Winner anytime.'
                : 'This Draws window displays sold-out prizes waiting for their live countdown and full-screen draw. Once all tickets for a campaign are sold, it moves here automatically.'}
          </p>
          {draws.length > 0 && onOpenWinnersWindow && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onOpenWinnersWindow(null)}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-bold transition-colors cursor-pointer shadow-sm"
              >
                <Trophy className="w-4 h-4 text-amber-300" />
                <span>Open Winners Window ({draws.length})</span>
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  const remainingTickets =
    activePrize.status === 'completed' ||
    activePrize.status === 'sold_out' ||
    activePrize.soldTickets >= activePrize.totalTickets
      ? 0
      : Math.max(0, activePrize.totalTickets - activePrize.soldTickets);
  const effectiveCountdownIso = activePrize.drawScheduledAt || fallbackDrawIso;
  const isCountdownDueNow = Boolean(
    !completedDraw &&
      activePrize.soldTickets > 0 &&
      activePrize.drawScheduledAt &&
      Number.isFinite(Date.parse(activePrize.drawScheduledAt)) &&
      Date.parse(activePrize.drawScheduledAt) <= syncedNowTick
  );
  const modalDraw = revealedDrawOverride || rawCompletedDraw || null;
  const hasCustomMusic = Boolean(musicConfig.suspenseTrackUrl || musicConfig.winnerTrackUrl);
  const isLiveOnlineBanner = Boolean(
    isHostingLiveRef.current ||
      (liveBroadcast?.active && liveBroadcast.prizeId === activePrize.id) ||
      activePrize.drawStatus === 'live' ||
      isCountdownDueNow
  );
  const activeCandidateIndex = Math.max(
    0,
    drawCandidates.findIndex((p) => p.id === activePrize.id)
  );
  const handleStepAnnouncement = (delta: number) => {
    if (drawCandidates.length <= 1) return;
    const nextIdx = (activeCandidateIndex + delta + drawCandidates.length) % drawCandidates.length;
    setSelectedPrizeId(drawCandidates[nextIdx].id);
  };

  return (
    <section className="max-w-lg mx-auto px-3.5 sm:px-5 py-4 sm:py-6 space-y-3.5">
      {/* Compact Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">
            Draw Announcement
          </p>
          <h1 className="text-lg sm:text-xl font-bold text-zinc-900 font-display tracking-tight leading-tight">
            Live Lucky Draw
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {drawCandidates.length > 1 && (
            <div className="inline-flex items-center gap-0.5 bg-white border border-zinc-200 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => handleStepAnnouncement(-1)}
                aria-label="Previous announcement"
                className="min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-md text-zinc-700 hover:bg-zinc-100 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-1 text-[11px] font-mono-tabular font-semibold text-zinc-700">
                {activeCandidateIndex + 1}/{drawCandidates.length}
              </span>
              <button
                type="button"
                onClick={() => handleStepAnnouncement(1)}
                aria-label="Next announcement"
                className="min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-md text-zinc-700 hover:bg-zinc-100 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {draws.length > 0 && onOpenWinnersWindow && (
            <button
              type="button"
              onClick={() => onOpenWinnersWindow(null)}
              className="min-h-[34px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-900 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-500" />
              <span>Winners ({draws.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleOpenFullScreenStage(false)}
            className="min-h-[34px] inline-flex items-center justify-center gap-1 px-3 py-1.5 text-[11px] font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Stage</span>
          </button>
        </div>
      </div>

      {/* Single Draw Announcement Card (Win-Window Prize Photo Style) */}
      <article className="bg-white border border-zinc-200/90 rounded-3xl overflow-hidden shadow-xs">
        {/* Framed Prize Preview Matching Win Window */}
        <div className="px-3.5 pt-3.5 pb-1">
          <PrizePhotoFrame
            src={activePrize.imageUrl}
            alt={activePrize.title}
            fallbackTitle={activePrize.title}
            aspectClassName="aspect-[4/3]"
            roundedClassName="rounded-2xl"
            fitMode="fit"
            priority
            className="w-full"
          >
            <div className="absolute top-3 left-3 z-10 bg-white/95 backdrop-blur-xs px-2.5 py-1 rounded-md text-[11px] font-semibold text-zinc-800 border border-zinc-200/70">
              {activePrize.category}
            </div>
          </PrizePhotoFrame>

          <div className="flex justify-center -mt-3.5 relative z-10">
            {completedDraw ? (
              <div className="bg-emerald-700 text-white font-display font-extrabold text-xs tracking-wider px-6 py-1.5 rounded-full shadow-md inline-flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-amber-300" />
                <span>WINNER</span>
              </div>
            ) : (
              <div className="bg-[#F43F5E] text-white font-display font-extrabold text-xs tracking-wider px-6 py-1.5 rounded-full shadow-md">
                {isLiveOnlineBanner ? 'LIVE DRAW' : 'DRAW'}
              </div>
            )}
          </div>
        </div>

        {/* Tight Announcement Body */}
        <div className="p-3.5 sm:p-4 space-y-3">
          {/* Quiet Metadata + Prize Name & Value */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-zinc-500">
              <div className="flex flex-wrap items-center gap-1 font-medium">
                <span className="font-semibold text-zinc-800">{activePrize.category}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{activePrize.code}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {activePrize.soldTickets.toLocaleString('en-PK')}/
                  {activePrize.totalTickets.toLocaleString('en-PK')} Sold
                </span>
              </div>
              {isLiveOnlineBanner && (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-rose-600">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  Live Now
                </span>
              )}
            </div>

            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-base sm:text-lg font-extrabold text-zinc-900 font-display leading-snug tracking-tight truncate">
                {activePrize.title}
              </h2>
              <div className="text-base sm:text-lg font-extrabold font-mono-tabular text-emerald-700 tracking-tight shrink-0">
                {formatMoney(activePrize.prizeValuePkr)}
              </div>
            </div>
          </div>

          {/* Scheduled Live Draw Countdown Box (or Winner Summary) */}
          {completedDraw ? (
            <div className="rounded-xl bg-zinc-950 text-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Winner Announced</span>
                </div>
                {user?.uid && completedDraw.winnerUserId === user.uid && (
                  <button
                    type="button"
                    onClick={handleReplayReveal}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Replay</span>
                  </button>
                )}
              </div>
              <div>
                <div className="text-[10px] text-zinc-400">Winning Ticket</div>
                <div className="text-xl font-bold font-mono-tabular tracking-tight text-amber-300">
                  {completedDraw.winningTicketNumber}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-zinc-800 text-xs">
                <div>
                  <div className="text-zinc-400 text-[10px]">Winner</div>
                  <div className="font-semibold text-white truncate">
                    {completedDraw.winnerDisplayName}
                  </div>
                </div>
                <div>
                  <div className="text-zinc-400 text-[10px]">Executed (PKT)</div>
                  <div className="font-mono-tabular text-zinc-200 truncate">
                    {formatPktDateTime(completedDraw.executedAt)}
                  </div>
                </div>
              </div>
              {isAdmin && (
                <div className="pt-2 border-t border-zinc-800 space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleVerifyAudit(completedDraw)}
                      className="min-h-[38px] py-1.5 px-2.5 bg-white text-zinc-900 hover:bg-zinc-100 text-[11px] font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-800" />
                      <span>
                        {auditVerification[completedDraw.id] === true ||
                        completedDraw.claimStatus === 'claimed'
                          ? 'Verified'
                          : auditVerification[completedDraw.id] === false
                            ? 'Failed'
                            : 'Verify Proof'}
                      </span>
                    </button>
                    {onRelaunchPrize && (
                      <button
                        type="button"
                        onClick={() => onRelaunchPrize(activePrize)}
                        className="min-h-[38px] py-1.5 px-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Relaunch</span>
                      </button>
                    )}
                  </div>
                  {confirmDeleteDrawId === completedDraw.id ? (
                    <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-800 space-y-2">
                      <p className="text-[11px] text-red-200">
                        Delete this winner announcement and revert prize status?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={deletingDrawId === completedDraw.id}
                          onClick={() => handleDeleteWinnerAnnouncement(completedDraw)}
                          className="flex-1 min-h-[34px] py-1.5 px-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                        >
                          {deletingDrawId === completedDraw.id ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingDrawId === completedDraw.id}
                          onClick={() => setConfirmDeleteDrawId(null)}
                          className="min-h-[34px] py-1.5 px-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDrawId(completedDraw.id)}
                      className="w-full min-h-[36px] py-1.5 px-3 bg-red-950/60 hover:bg-red-900/70 border border-red-800/80 text-red-200 text-[11px] font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Winner Announcement</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Rose-bordered Scheduled Live Draw Countdown Box matching user's preferred style */}
              <div className="rounded-2xl bg-gradient-to-br from-rose-50 via-amber-50/75 to-white border-2 border-[#F43F5E]/45 p-3 sm:p-3.5 shadow-sm shadow-rose-500/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-[#E11D48]">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E] shrink-0" />
                    <span>
                      {isAdmin && !activePrize.drawScheduledAt && remainingTickets > 0
                        ? 'Ready to Start Live Draw Anytime'
                        : 'Scheduled Live Draw Countdown'}
                    </span>
                  </div>
                  {isAdmin && !editingSchedule && (
                    <button
                      type="button"
                      onClick={() => handleOpenScheduleEditor(effectiveCountdownIso)}
                      className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/90 border border-rose-200 hover:border-[var(--qd-buy-btn)] hover:text-[var(--qd-accent)] text-[11px] font-semibold text-zinc-800 transition-colors cursor-pointer shrink-0"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{activePrize.drawScheduledAt ? 'Modify Date' : 'Set Date'}</span>
                    </button>
                  )}
                </div>

                {!(isAdmin && !activePrize.drawScheduledAt && remainingTickets > 0) && (
                  <div>
                    <span className="inline-flex items-center px-3 py-1 rounded-full bg-zinc-900 text-amber-300 font-mono-tabular text-xs font-bold tracking-tight">
                      {formatPktDateTime(effectiveCountdownIso)}
                    </span>
                  </div>
                )}

                {/* Inline Admin Date & Time Editor */}
                {isAdmin && editingSchedule && (
                  <div className="pt-2.5 border-t border-rose-200/70 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                          Date
                        </span>
                        <input
                          type="date"
                          value={scheduleDate}
                          onChange={(e) => setScheduleDate(e.target.value)}
                          className="w-full min-h-[38px] px-2 py-1.5 text-base sm:text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-[var(--qd-buy-btn)]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-600">
                          Time (PKT)
                        </span>
                        <input
                          type="time"
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                          className="w-full min-h-[38px] px-2 py-1.5 text-base sm:text-xs font-mono-tabular bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-[var(--qd-buy-btn)]"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingSchedule}
                        onClick={() => void handleSaveSchedule(activePrize)}
                        className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold transition-colors cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{savingSchedule ? 'Saving...' : 'Save Date & Time'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingSchedule}
                        onClick={handleCancelScheduleEditor}
                        className="min-h-[38px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  </div>
                )}

                {scheduleFeedback && (
                  <div
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${
                      scheduleFeedback.kind === 'success'
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border border-red-200 text-red-700'
                    }`}
                  >
                    {scheduleFeedback.text}
                  </div>
                )}

                {isAdmin && !activePrize.drawScheduledAt && remainingTickets > 0 ? (
                  <p className="text-xs text-zinc-700 leading-relaxed">
                    {eligiblePool.length > 0
                      ? `${eligiblePool.length.toLocaleString('en-PK')} of ${activePrize.totalTickets.toLocaleString('en-PK')} tickets sold. No need to wait for sold-out or countdown — start the Live Draw Online & reveal a winner anytime.`
                      : 'No confirmed paid tickets yet. At least 1 confirmed ticket is required before revealing a winner.'}
                  </p>
                ) : (
                  <CountdownTimer targetIso={effectiveCountdownIso} variant="refined" />
                )}
              </div>

              {drawError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {drawError}
                </div>
              )}

              {/* Primary Action: Live Viewer Watch OR Admin Controls */}
              {isAdmin ? (
                <div className="space-y-1.5">
                  {eligiblePool.length === 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium">
                      At least 1 confirmed paid ticket is required to reveal a winner.
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenFullScreenStage(false)}
                    disabled={isDrawing || eligiblePool.length === 0}
                    className="w-full min-h-[42px] py-2 px-4 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-zinc-950 text-xs sm:text-sm font-extrabold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <Radio className="w-4 h-4 text-rose-700" />
                    <span>
                      {isDrawing
                        ? reelTicket
                          ? `Drawing · ${reelTicket}`
                          : 'Running Live Online Draw...'
                        : 'Start Live Draw Online & Reveal Winner'}
                    </span>
                  </button>

                  {onToggleAutoLaunch && (
                    <button
                      type="button"
                      onClick={() => onToggleAutoLaunch(!autoLaunchEnabled)}
                      className={`w-full min-h-[36px] px-3 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        autoLaunchEnabled
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                          : 'bg-zinc-100 border-zinc-200 text-zinc-600 hover:bg-zinc-200'
                      }`}
                    >
                      <span>Auto-Launch Draw &amp; Announcement at Countdown End</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase shrink-0 ${
                          autoLaunchEnabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-300 text-zinc-700'
                        }`}
                      >
                        {autoLaunchEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  )}

                  {confirmDeletePrizeId === activePrize.id ? (
                    <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
                      <p className="text-[11px] text-red-800 leading-snug">
                        Permanently delete this sold prize &amp; its {eligiblePool.length} ticket(s)?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={deletingPrizeId === activePrize.id}
                          onClick={() => handleDeleteSoldPrize(activePrize)}
                          className="flex-1 min-h-[36px] py-1.5 px-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-xs font-bold rounded-lg cursor-pointer"
                        >
                          {deletingPrizeId === activePrize.id ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingPrizeId === activePrize.id}
                          onClick={() => setConfirmDeletePrizeId(null)}
                          className="min-h-[36px] py-1.5 px-3 bg-white border border-zinc-300 hover:bg-zinc-50 text-zinc-700 text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={handleToggleMute}
                        aria-label={isMuted ? 'Turn draw music on' : 'Turn draw music off'}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        {isMuted ? (
                          <>
                            <VolumeX className="w-3.5 h-3.5 text-zinc-500" />
                            <span>Muted</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                            <span>Sound</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFullScreenStage(true)}
                        disabled={isDrawing}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 disabled:opacity-50 text-zinc-800 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Music className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                        <span>{hasCustomMusic ? 'Music' : 'Add Music'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDrawing}
                        onClick={() => setConfirmDeletePrizeId(activePrize.id)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-red-200 disabled:opacity-50 text-red-700 text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : isLiveOnlineBanner ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-rose-600">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                      LIVE ONLINE NOW
                    </span>
                    <span className="inline-flex items-center gap-1 text-zinc-600 font-mono-tabular font-semibold">
                      <Users className="w-3.5 h-3.5 text-emerald-700" />
                      {Math.max(1, liveViewerCount)} Watching
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenFullScreenStage(false)}
                    className="w-full min-h-[42px] py-2 px-4 bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-extrabold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <Radio className="w-4 h-4 animate-pulse" />
                    <span>Watch Live Draw Online Now</span>
                  </button>
                </div>
              ) : null}
            </div>
          )}

          {/* Compact Share Bar */}
          <div className="pt-2.5 border-t border-zinc-100">
            <SocialShareBar
              prize={activePrize}
              user={user}
              isAdmin={isAdmin}
              formatMoney={formatMoney}
              publicShareOrigin={publicShareOrigin}
              onSavePublicShareOrigin={onSavePublicShareOrigin}
              onOpenSharedPrize={onOpenSharedPrize}
              logosOnly
            />
          </div>
        </div>
      </article>

      {/* Admin-only Collapsible Verified Sold Tickets Pool (hidden from regular users) */}
      {isAdmin && (
        <div className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowTicketsPool((prev) => !prev)}
            aria-expanded={showTicketsPool}
            className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-zinc-50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <TicketIcon className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="text-xs font-bold text-zinc-900 truncate">
                Verified Sold Tickets Pool ({eligiblePool.length.toLocaleString('en-PK')})
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500 shrink-0">
                · Admin Only
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-zinc-500 transition-transform shrink-0 ${
                showTicketsPool ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showTicketsPool && (
            <div className="px-5 pb-5 pt-2 border-t border-zinc-100 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-zinc-500 font-mono-tabular">
                  {activePrize.soldTickets.toLocaleString('en-PK')} Sold ·{' '}
                  {remainingTickets.toLocaleString('en-PK')} Remaining ·{' '}
                  {activePrize.totalTickets.toLocaleString('en-PK')} Total Tickets
                </p>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Find ticket or buyer name..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs border border-zinc-300 rounded-xl focus:outline-none focus:border-emerald-800"
                  />
                </div>
              </div>

              {filteredPool.length === 0 ? (
                <div className="py-8 text-center text-sm text-zinc-500">
                  No confirmed sold tickets match this draw pool yet.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                  {filteredPool.map((t) => {
                    const isWinner =
                      !isAnimatingSuspense &&
                      (completedDraw?.winningTicketNumber === t.ticketNumber || t.status === 'won');
                    return (
                      <div
                        key={t.id}
                        className={`p-2.5 rounded-lg border text-xs transition-colors ${
                          isWinner
                            ? 'bg-emerald-900 border-emerald-900 text-white shadow-sm'
                            : 'bg-zinc-50 border-zinc-200 text-zinc-900'
                        }`}
                      >
                        <div className="font-mono-tabular font-semibold flex items-center justify-between gap-1">
                          <span className="truncate">{t.ticketNumber}</span>
                          {isWinner && <CheckCircle2 className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                        </div>
                        <div
                          className={`truncate text-[11px] mt-0.5 ${
                            isWinner ? 'text-emerald-100' : 'text-zinc-500'
                          }`}
                        >
                          {t.buyerDisplayName}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full-Window Cinematic Live Draw Theater (Synced Online for Host & Viewers) */}
      {(() => {
        const isFreshBroadcast = isLiveBroadcastFresh(liveBroadcast, getSyncedNowMs());
        const isStaleStandbyCompleted = Boolean(
          liveBroadcast &&
            liveBroadcast.phase === 'standby' &&
            (rawCompletedDraw || completedPrizeIds.has(activePrize.id))
        );
        const syncedViewerActive = Boolean(
          !isHostingLiveRef.current &&
            liveBroadcast?.active &&
            liveBroadcast.prizeId === activePrize.id &&
            isFreshBroadcast &&
            !isStaleStandbyCompleted
        );
        const effectiveModalPhase: TheaterPhase = syncedViewerActive
          ? liveBroadcast!.phase
          : theaterPhase;
        const effectiveModalCountdown =
          syncedViewerActive && liveBroadcast!.phase === 'countdown'
            ? computeSyncedCountdownValue(liveBroadcast!, getSyncedNowMs())
            : syncedViewerActive
              ? liveBroadcast!.countdownValue
              : countdownValue;
        const effectiveModalProgress = syncedViewerActive
          ? liveBroadcast!.spinProgress
          : spinProgress;
        const effectiveModalReel: [Ticket | null, Ticket | null, Ticket | null] = syncedViewerActive
          ? (liveBroadcast!.reelWindow.map((slot, idx) =>
              slot
                ? {
                    id: `live_slot_${idx}_${slot.ticketNumber}`,
                    ticketNumber: slot.ticketNumber,
                    sequenceNumber: idx + 1,
                    prizeId: activePrize.id,
                    prizeTitle: activePrize.title,
                    userId: '',
                    buyerDisplayName: slot.buyerDisplayName,
                    paymentId: '',
                    pricePkr: activePrize.ticketPricePkr,
                    status: 'confirmed' as const,
                  }
                : null
            ) as [Ticket | null, Ticket | null, Ticket | null])
          : reelWindow;
        const syncedWinnerDraw: DrawResult | null =
          syncedViewerActive && liveBroadcast?.winnerDraw
            ? {
                ...liveBroadcast.winnerDraw,
                eligibleTicketSample: [],
                claimStatus: 'unclaimed',
                claimNotes: '',
                status: 'completed',
              }
            : null;
        const effectiveModalDraw = syncedViewerActive
          ? liveBroadcast!.phase === 'revealed'
            ? syncedWinnerDraw || modalDraw
            : null
          : modalDraw;
        const isLiveOnlineNow = Boolean(
          isHostingLiveRef.current ||
            (liveBroadcast?.active && liveBroadcast.prizeId === activePrize.id) ||
            activePrize.drawStatus === 'live'
        );

        return (
          <LiveDrawFullScreenModal
            open={fullScreenOpen}
            phase={effectiveModalPhase}
            countdownValue={effectiveModalCountdown}
            spinProgress={effectiveModalProgress}
            reelWindow={effectiveModalReel}
            prize={activePrize}
            countdownTargetIso={effectiveCountdownIso}
            eligiblePool={eligiblePool}
            revealedDraw={effectiveModalDraw}
            drawError={drawError}
            isAdmin={isAdmin}
            winnerProfile={
              effectiveModalDraw
                ? customers.find((c) => c.uid === effectiveModalDraw.winnerUserId) || null
                : null
            }
            isMuted={isMuted}
            musicConfig={musicConfig}
            musicBusySlot={musicBusySlot}
            musicNotice={musicNotice}
            previewingSlot={previewingSlot}
            initialMusicPanelOpen={initialMusicPanelOpen}
            auditVerified={effectiveModalDraw ? (auditVerification[effectiveModalDraw.id] ?? null) : null}
            isLiveOnline={isLiveOnlineNow}
            isCountdownDue={isCountdownDueNow}
            liveViewerCount={liveViewerCount}
            isLiveViewerMode={syncedViewerActive}
            liveEligibleCount={
              syncedViewerActive
                ? Math.max(liveBroadcast?.eligibleCount || 0, eligiblePool.length, activePrize.soldTickets)
                : eligiblePool.length
            }
            formatMoney={formatMoney}
            onToggleMute={handleToggleMute}
            onUploadMusicFile={handleUploadMusicFile}
            onSaveMusicUrl={handleSaveMusicUrl}
            onClearMusicSlot={handleClearMusicSlot}
            onTogglePreviewSlot={handleTogglePreviewSlot}
            onStartDraw={() => handleStartLiveDrawFromTheater()}
            onReplayReveal={handleReplayReveal}
            canReplayReveal={Boolean(
              user?.uid && effectiveModalDraw?.winnerUserId && user.uid === effectiveModalDraw.winnerUserId
            )}
            onVerifyAudit={handleVerifyAudit}
            onRelaunchPrize={onRelaunchPrize}
            onOpenWinnersWindow={
              onOpenWinnersWindow ? (d) => finalizeCloseAndMove(false, d) : undefined
            }
            autoMoveSecondsLeft={autoMoveSecondsLeft}
            onCancelAutoMove={cancelAutoMoveCountdown}
            clipPostStatus={
              effectiveModalDraw ? clipStatusByDrawId[effectiveModalDraw.id] : undefined
            }
            onRetryPostClip={
              onPostWinnerClip
                ? (d) => onPostWinnerClip(d, activePrize, eligiblePool)
                : undefined
            }
            onClose={handleCloseFullScreen}
          />
        );
      })()}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crown,
  Film,
  Link2,
  Minimize2,
  Music,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Ticket as TicketIcon,
  Trash2,
  Trophy,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DrawMusicConfig, DrawMusicSlot } from '../lib/drawMusicClient';
import { formatPkr, formatPktDateTime } from '../lib/formatters';
import type { DrawResult, Prize, Ticket, UserProfile } from '../types/draw';
import { AdminWinnerDetailsPanel } from './AdminWinnerDetailsPanel';
import { BrandLogo } from './BrandLogo';
import { CountdownTimer } from './CountdownTimer';
import { PrizePhotoFrame } from './PrizePhotoFrame';

export type TheaterPhase = 'standby' | 'countdown' | 'spinning' | 'slowing' | 'revealed';

interface LiveDrawFullScreenModalProps {
  open: boolean;
  phase: TheaterPhase;
  countdownValue: number;
  spinProgress: number; // 0 to 100
  reelWindow: [Ticket | null, Ticket | null, Ticket | null];
  prize: Prize;
  countdownTargetIso: string;
  eligiblePool: Ticket[];
  revealedDraw: DrawResult | null;
  winnerProfile?: UserProfile | null;
  drawError: string;
  isAdmin: boolean;
  isMuted: boolean;
  musicConfig: DrawMusicConfig;
  musicBusySlot: DrawMusicSlot | null;
  musicNotice: { kind: 'success' | 'error'; text: string } | null;
  previewingSlot: DrawMusicSlot | null;
  initialMusicPanelOpen?: boolean;
  auditVerified?: boolean | null;
  isLiveOnline?: boolean;
  isCountdownDue?: boolean;
  liveViewerCount?: number;
  isLiveViewerMode?: boolean;
  liveEligibleCount?: number;
  formatMoney?: (amountPkr: number) => string;
  onToggleMute: () => void;
  onUploadMusicFile: (file: File, slot: DrawMusicSlot) => Promise<void>;
  onSaveMusicUrl: (slot: DrawMusicSlot, url: string, name?: string) => Promise<void>;
  onClearMusicSlot: (slot: DrawMusicSlot) => Promise<void>;
  onTogglePreviewSlot: (slot: DrawMusicSlot) => void;
  onStartDraw: () => void;
  onReplayReveal: () => void;
  canReplayReveal?: boolean;
  onVerifyAudit: (draw: DrawResult) => void;
  onRelaunchPrize?: (prize: Prize) => void;
  onOpenWinnersWindow?: (draw?: DrawResult | null) => void;
  autoMoveSecondsLeft?: number | null;
  onCancelAutoMove?: () => void;
  clipPostStatus?: 'recording' | 'posted' | 'error';
  onRetryPostClip?: (draw: DrawResult) => void;
  onClose: (skipWinnersRedirect?: boolean) => void;
}

const CELEBRATION_RIBBONS = [
  { id: 1, left: '5%', delay: 0.0, duration: 3.1, color: '#F59E0B', rotate: 18 },
  { id: 2, left: '11%', delay: 0.22, duration: 3.5, color: '#10B981', rotate: -24 },
  { id: 3, left: '18%', delay: 0.08, duration: 2.9, color: '#FDE68A', rotate: 32 },
  { id: 4, left: '25%', delay: 0.36, duration: 3.4, color: '#FBBF24', rotate: -15 },
  { id: 5, left: '33%', delay: 0.14, duration: 3.0, color: '#FFFFFF', rotate: 40 },
  { id: 6, left: '41%', delay: 0.3, duration: 3.3, color: '#34D399', rotate: -28 },
  { id: 7, left: '49%', delay: 0.05, duration: 3.2, color: '#F59E0B', rotate: 22 },
  { id: 8, left: '57%', delay: 0.42, duration: 3.6, color: '#F43F5E', rotate: -34 },
  { id: 9, left: '65%', delay: 0.18, duration: 3.0, color: '#FDE68A', rotate: 28 },
  { id: 10, left: '73%', delay: 0.28, duration: 3.4, color: '#10B981', rotate: -18 },
  { id: 11, left: '81%', delay: 0.12, duration: 3.1, color: '#FBBF24', rotate: 14 },
  { id: 12, left: '89%', delay: 0.38, duration: 3.5, color: '#FFFFFF', rotate: -22 },
  { id: 13, left: '95%', delay: 0.2, duration: 3.2, color: '#F59E0B', rotate: 30 },
  { id: 14, left: '15%', delay: 0.78, duration: 3.3, color: '#FBBF24', rotate: -12 },
  { id: 15, left: '45%', delay: 0.72, duration: 3.4, color: '#34D399', rotate: 24 },
  { id: 16, left: '76%', delay: 0.68, duration: 3.1, color: '#FDE68A', rotate: -20 },
];

export function LiveDrawFullScreenModal({
  open,
  phase,
  countdownValue,
  spinProgress,
  reelWindow,
  prize,
  countdownTargetIso,
  eligiblePool,
  revealedDraw,
  winnerProfile = null,
  drawError,
  isAdmin,
  isMuted,
  musicConfig,
  musicBusySlot,
  musicNotice,
  previewingSlot,
  initialMusicPanelOpen = false,
  auditVerified = null,
  isLiveOnline = false,
  isCountdownDue = false,
  liveViewerCount = 0,
  isLiveViewerMode = false,
  liveEligibleCount,
  formatMoney = formatPkr,
  onToggleMute,
  onUploadMusicFile,
  onSaveMusicUrl,
  onClearMusicSlot,
  onTogglePreviewSlot,
  onStartDraw,
  onReplayReveal,
  canReplayReveal = false,
  onVerifyAudit,
  onRelaunchPrize,
  onOpenWinnersWindow,
  autoMoveSecondsLeft = null,
  onCancelAutoMove,
  clipPostStatus,
  onRetryPostClip,
  onClose,
}: LiveDrawFullScreenModalProps) {
  const isBusy = phase === 'countdown' || phase === 'spinning' || phase === 'slowing';
  const [stalledBusyUnlocked, setStalledBusyUnlocked] = useState(false);
  const [musicPanelOpen, setMusicPanelOpen] = useState(initialMusicPanelOpen);
  const [suspenseUrlInput, setSuspenseUrlInput] = useState('');
  const [winnerUrlInput, setWinnerUrlInput] = useState('');
  const suspenseFileRef = useRef<HTMLInputElement | null>(null);
  const winnerFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setMusicPanelOpen(initialMusicPanelOpen);
    }
  }, [open, initialMusicPanelOpen]);

  useEffect(() => {
    if (isBusy) {
      setMusicPanelOpen(false);
    }
  }, [isBusy]);

  // Safety failsafe: if a draw stays in a busy phase > 22s (e.g. network drop), unlock Exit Full Screen
  useEffect(() => {
    if (!open || !isBusy) {
      setStalledBusyUnlocked(false);
      return;
    }
    setStalledBusyUnlocked(false);
    const timer = window.setTimeout(() => {
      setStalledBusyUnlocked(true);
    }, 22000);
    return () => window.clearTimeout(timer);
  }, [open, isBusy, phase]);

  const canExitFullScreen = !isBusy || isLiveViewerMode || stalledBusyUnlocked;

  const soldPercent = useMemo(
    () => Math.min(100, Math.round((prize.soldTickets / Math.max(1, prize.totalTickets)) * 100)),
    [prize.soldTickets, prize.totalTickets]
  );
  const displayEligibleCount =
    typeof liveEligibleCount === 'number' && liveEligibleCount > 0
      ? liveEligibleCount
      : Math.max(eligiblePool.length, prize.soldTickets);

  // Lock background scroll and allow Escape to close when exit is permitted
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canExitFullScreen) {
        if (musicPanelOpen) {
          setMusicPanelOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, canExitFullScreen, musicPanelOpen, onClose]);

  if (!open) return null;

  const [prevTicket, currentTicket, nextTicket] = reelWindow;
  const hasCustomMusic = Boolean(musicConfig.suspenseTrackUrl || musicConfig.winnerTrackUrl);

  const handleFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>,
    slot: DrawMusicSlot
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadMusicFile(file, slot);
  };

  const handleUrlSubmit = async (e: React.FormEvent, slot: DrawMusicSlot) => {
    e.preventDefault();
    const raw = (slot === 'winner' ? winnerUrlInput : suspenseUrlInput).trim();
    if (!raw) return;
    await onSaveMusicUrl(slot, raw);
    if (slot === 'winner') {
      setWinnerUrlInput('');
    } else {
      setSuspenseUrlInput('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Live Draw Full-Screen Stage — ${prize.title}`}
      className="fixed inset-0 z-50 bg-[#050712] text-white overflow-y-auto overflow-x-hidden flex flex-col"
    >
      {/* Atmospheric Luxury Auditorium Spotlight Beams */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <motion.div
          animate={{
            opacity: phase === 'revealed' ? 0.34 : phase === 'slowing' ? 0.28 : 0.22,
            scale: phase === 'revealed' ? 1.08 : 1,
          }}
          transition={{ duration: 0.9 }}
          className={`absolute -top-36 left-1/2 -translate-x-1/2 w-[980px] h-[580px] rounded-full blur-3xl transition-colors duration-1000 ${
            phase === 'revealed'
              ? 'bg-amber-400'
              : phase === 'slowing'
                ? 'bg-rose-500'
                : 'bg-[var(--qd-buy-btn)]'
          }`}
        />

        <motion.div
          animate={{ rotate: [-14, 10, -14], opacity: phase === 'revealed' ? 0.16 : 0.08 }}
          transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-20 left-1/4 w-72 h-[120vh] origin-top bg-gradient-to-b from-amber-300/60 via-amber-400/10 to-transparent blur-2xl"
        />
        <motion.div
          animate={{ rotate: [14, -10, 14], opacity: phase === 'revealed' ? 0.16 : 0.08 }}
          transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-20 right-1/4 w-72 h-[120vh] origin-top bg-gradient-to-b from-[var(--qd-buy-btn)]/50 via-[var(--qd-buy-btn)]/10 to-transparent blur-2xl"
        />

        <div
          className={`absolute bottom-0 left-1/2 -translate-x-1/2 w-[840px] h-[360px] rounded-full blur-3xl transition-colors duration-1000 ${
            phase === 'revealed' ? 'bg-emerald-500/18' : 'bg-[var(--qd-accent-soft)]'
          }`}
        />

        {phase === 'revealed' &&
          CELEBRATION_RIBBONS.map((r) => (
            <motion.span
              key={r.id}
              initial={{ y: -40, opacity: 0, rotate: r.rotate }}
              animate={{
                y: ['0vh', '108vh'],
                opacity: [0, 0.95, 0.9, 0],
                rotate: [r.rotate, r.rotate + 240],
              }}
              transition={{
                duration: r.duration,
                delay: r.delay,
                repeat: 2,
                ease: 'easeIn',
              }}
              style={{
                left: r.left,
                backgroundColor: r.color,
              }}
              className="absolute top-0 w-2.5 h-5 rounded-xs"
            />
          ))}
      </div>

      {/* Top Stage Control Bar */}
      <header className="relative z-20 shrink-0 border-b border-white/10 bg-[#050712]/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 min-h-16 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="sm" showWordmark={false} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-sm font-bold text-white font-display truncate">
                  {prize.title}
                </div>
                {(isLiveOnline || isCountdownDue) && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    {isLiveOnline ? 'LIVE NOW' : 'LIVE NOW · OPENING'}
                  </span>
                )}
                {isLiveOnline && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono-tabular font-semibold text-zinc-200 shrink-0">
                    <Users className="w-3 h-3 text-emerald-400" />
                    {Math.max(1, liveViewerCount)} Watching
                  </span>
                )}
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular truncate">
                {prize.code} · {prize.soldTickets.toLocaleString('en-PK')} /{' '}
                {prize.totalTickets.toLocaleString('en-PK')} Sold Tickets ·{' '}
                {displayEligibleCount.toLocaleString('en-PK')} Confirmed in Pool
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && !isLiveViewerMode && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setMusicPanelOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                  musicPanelOpen
                    ? 'bg-amber-400 text-zinc-950 border-amber-300'
                    : hasCustomMusic
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/45 text-amber-200'
                      : 'bg-white/5 hover:bg-white/10 border-white/15 text-white'
                }`}
              >
                <Music className="w-4 h-4" />
                <span>{hasCustomMusic ? 'Custom Music' : 'Add Music'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Turn music on' : 'Turn music off'}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                isMuted
                  ? 'border-white/15 bg-white/5 hover:bg-white/10 text-zinc-300'
                  : 'border-amber-400/50 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200'
              }`}
            >
              {isMuted ? (
                <>
                  <VolumeX className="w-4 h-4 text-zinc-400" />
                  <span>Music Off</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-amber-300" />
                  <span>Music On</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!canExitFullScreen}
              onClick={() => onClose(false)}
              aria-label="Exit full-screen draw stage"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Minimize2 className="w-4 h-4" />
              <span>Exit Full Screen</span>
            </button>
          </div>
        </div>
      </header>

      {/* Admin Custom Music Manager Drawer inside Full-Screen Window */}
      {isAdmin && musicPanelOpen && !isBusy && (
        <div className="relative z-20 border-b border-white/10 bg-[#0B1024]/95 backdrop-blur-md">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Music className="w-4 h-4 text-amber-400" />
                  <span>Admin Live Draw Music Manager</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Upload MP3, WAV, M4A, OGG, AAC, or WebM tracks (up to 15 MB) or paste an HTTPS audio link. Leave empty to use the built-in suspense soundtrack.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMusicPanelOpen(false)}
                aria-label="Close music manager"
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {musicNotice && (
              <div
                className={`px-3.5 py-2.5 rounded-xl text-xs font-medium border ${
                  musicNotice.kind === 'success'
                    ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/60 border-red-700/60 text-red-200'
                }`}
              >
                {musicNotice.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Slot 1: Suspense / Spin Music */}
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-amber-300">
                      1. Countdown & Drum Spin Music
                    </div>
                    <div className="text-xs text-zinc-300 mt-0.5 truncate">
                      {musicConfig.suspenseTrackUrl
                        ? musicConfig.suspenseTrackName || 'Custom Suspense Track'
                        : 'Built-In Cinematic Suspense Soundtrack'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePreviewSlot('suspense')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      {previewingSlot === 'suspense' ? (
                        <>
                          <Square className="w-3 h-3 fill-current text-amber-300" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current text-amber-300" />
                          <span>Test</span>
                        </>
                      )}
                    </button>
                    {musicConfig.suspenseTrackUrl && (
                      <button
                        type="button"
                        disabled={musicBusySlot === 'suspense'}
                        onClick={() => onClearMusicSlot('suspense')}
                        title="Reset to Built-In Suspense Soundtrack"
                        className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-800/60 text-red-200 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  ref={suspenseFileRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.webm"
                  onChange={(e) => handleFilePicked(e, 'suspense')}
                  className="hidden"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={musicBusySlot === 'suspense'}
                    onClick={() => suspenseFileRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-50 text-xs font-semibold text-[var(--qd-buy-btn-text)] cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {musicBusySlot === 'suspense' ? 'Uploading...' : 'Upload Audio File'}
                    </span>
                  </button>
                </div>

                <form
                  onSubmit={(e) => handleUrlSubmit(e, 'suspense')}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1 min-w-0">
                    <Link2 className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      value={suspenseUrlInput}
                      onChange={(e) => setSuspenseUrlInput(e.target.value)}
                      placeholder="Or paste https://... audio URL"
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-black/35 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={musicBusySlot === 'suspense' || !suspenseUrlInput.trim()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    Save URL
                  </button>
                </form>
              </div>

              {/* Slot 2: Winner Announcement Celebration Music */}
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-emerald-300">
                      2. Winner Announcement Fanfare Music
                    </div>
                    <div className="text-xs text-zinc-300 mt-0.5 truncate">
                      {musicConfig.winnerTrackUrl
                        ? musicConfig.winnerTrackName || 'Custom Winner Track'
                        : 'Built-In Grand Orchestral Fanfare'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePreviewSlot('winner')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      {previewingSlot === 'winner' ? (
                        <>
                          <Square className="w-3 h-3 fill-current text-emerald-300" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current text-emerald-300" />
                          <span>Test</span>
                        </>
                      )}
                    </button>
                    {musicConfig.winnerTrackUrl && (
                      <button
                        type="button"
                        disabled={musicBusySlot === 'winner'}
                        onClick={() => onClearMusicSlot('winner')}
                        title="Reset to Built-In Winner Fanfare"
                        className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-800/60 text-red-200 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  ref={winnerFileRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.webm"
                  onChange={(e) => handleFilePicked(e, 'winner')}
                  className="hidden"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={musicBusySlot === 'winner'}
                    onClick={() => winnerFileRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {musicBusySlot === 'winner' ? 'Uploading...' : 'Upload Audio File'}
                    </span>
                  </button>
                </div>

                <form
                  onSubmit={(e) => handleUrlSubmit(e, 'winner')}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1 min-w-0">
                    <Link2 className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      value={winnerUrlInput}
                      onChange={(e) => setWinnerUrlInput(e.target.value)}
                      placeholder="Or paste https://... audio URL"
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-black/35 border border-white/15 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={musicBusySlot === 'winner' || !winnerUrlInput.trim()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                  >
                    Save URL
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Centered Theater Content */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-3 sm:px-6 lg:px-8 py-4 sm:py-10 w-full min-w-0">
        <div className="w-full max-w-5xl min-w-0">
          <AnimatePresence mode="wait">
            {/* STAGE 0: STANDBY (SOLD PRIZE WITH COUNTDOWN + ADMIN MUSIC & START DRAW) */}
            {phase === 'standby' && (
              <motion.div
                key="standby"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -14 }}
                transition={{ duration: 0.35 }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center bg-white/[0.04] border border-white/10 rounded-3xl p-6 sm:p-10 shadow-2xl"
              >
                <div className="lg:col-span-5">
                  <PrizePhotoFrame
                    src={prize.imageUrl}
                    alt={prize.title}
                    fallbackTitle={prize.title}
                    aspectClassName="aspect-[4/3]"
                    roundedClassName="rounded-2xl"
                    fitMode="fit"
                  />
                </div>
                <div className="lg:col-span-7 space-y-5">
                  <div className="text-xs font-semibold text-amber-400 tracking-wide">
                    Full-Screen Live Draw Stage · {prize.category} · {prize.code}
                  </div>
                  <h2 className="qd-exempt-type text-2xl sm:text-4xl font-extrabold font-display tracking-tight text-white">
                    {prize.title}
                  </h2>
                  <div className="text-lg sm:text-xl font-bold font-mono-tabular text-emerald-400">
                    Prize Value: {formatMoney(prize.prizeValuePkr)}
                  </div>

                  {/* Highlighted Live Draw Countdown */}
                  {countdownTargetIso && (
                    <div className="rounded-2xl bg-gradient-to-br from-rose-500/15 via-amber-400/10 to-white/5 border border-amber-400/40 p-4 space-y-3 mt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-300">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E] animate-pulse" />
                          Live Draw Countdown
                        </span>
                        <span className="text-[11px] font-mono-tabular font-bold text-zinc-200 bg-black/40 px-2.5 py-0.5 rounded-full border border-white/10">
                          {formatPktDateTime(countdownTargetIso)}
                        </span>
                      </div>
                      <CountdownTimer targetIso={countdownTargetIso} variant="stage" />
                    </div>
                  )}

                  {/* Sold Tickets Progress */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-xs font-mono-tabular">
                      <span className="text-zinc-300 font-semibold">
                        Sold Tickets: {prize.soldTickets.toLocaleString('en-PK')} /{' '}
                        {prize.totalTickets.toLocaleString('en-PK')} ({soldPercent}%)
                      </span>
                      <span className="text-emerald-400 font-semibold">
                        {displayEligibleCount.toLocaleString('en-PK')} Verified in Pool
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${Math.max(prize.soldTickets > 0 ? 4 : 0, soldPercent)}%` }}
                      />
                    </div>
                  </div>

                  {/* Music Controls: Admin gets full music setup; regular users get simple Music On / Off */}
                  {isAdmin && !isLiveViewerMode ? (
                    <div className="px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Music className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="text-zinc-300 truncate">
                          Music:{' '}
                          <strong className="text-white">
                            {musicConfig.suspenseTrackUrl
                              ? musicConfig.suspenseTrackName
                              : 'Built-In Suspense'}
                          </strong>
                          {' · '}
                          Winner:{' '}
                          <strong className="text-white">
                            {musicConfig.winnerTrackUrl
                              ? musicConfig.winnerTrackName
                              : 'Built-In Fanfare'}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onTogglePreviewSlot('suspense')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          {previewingSlot === 'suspense' ? (
                            <>
                              <Square className="w-3 h-3 fill-current text-amber-300" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3 fill-current text-amber-300" />
                              <span>Play Music</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setMusicPanelOpen((prev) => !prev)}
                          className="text-amber-300 hover:text-amber-200 font-bold whitespace-nowrap cursor-pointer"
                        >
                          {musicPanelOpen ? 'Hide Music' : 'Add / Change Music'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="px-4 py-3 rounded-xl bg-black/35 border border-white/10 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-bold text-white">
                        {isMuted ? (
                          <VolumeX className="w-4 h-4 text-zinc-400 shrink-0" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
                        )}
                        <span>Live Draw Music</span>
                      </div>
                      <div className="inline-flex items-center rounded-lg bg-white/5 border border-white/10 p-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (isMuted) onToggleMute();
                          }}
                          className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-colors cursor-pointer ${
                            !isMuted
                              ? 'bg-amber-400 text-zinc-950 shadow-xs'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          On
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isMuted) onToggleMute();
                          }}
                          className={`px-3 py-1.5 rounded-md text-xs font-extrabold transition-colors cursor-pointer ${
                            isMuted
                              ? 'bg-zinc-700 text-white shadow-xs'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          Off
                        </button>
                      </div>
                    </div>
                  )}

                  {isAdmin && !musicPanelOpen && musicNotice && musicNotice.kind === 'error' && (
                    <div className="p-3 rounded-xl bg-amber-950/70 border border-amber-700/80 text-xs text-amber-200">
                      {musicNotice.text}
                    </div>
                  )}

                  {drawError && (
                    <div className="p-3 rounded-xl bg-red-950/70 border border-red-700/80 text-xs text-red-200">
                      {drawError}
                    </div>
                  )}

                  {isAdmin && !isLiveViewerMode ? (
                    <div className="space-y-2.5 pt-1">
                      {eligiblePool.length === 0 && (
                        <div className="p-3 rounded-xl bg-amber-950/70 border border-amber-700/80 text-xs text-amber-200">
                          No confirmed paid tickets yet for this prize. At least 1 confirmed ticket is required to reveal a winner.
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={eligiblePool.length === 0}
                          onClick={onStartDraw}
                          className="flex-1 sm:flex-initial px-8 py-4 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-zinc-950 text-sm sm:text-base font-extrabold rounded-xl transition-all flex items-center justify-center gap-2.5 cursor-pointer shadow-lg shadow-amber-950/50 whitespace-nowrap"
                        >
                          <Play className="w-5 h-5 fill-current" />
                          <span>Start Live Draw Online & Reveal Winner</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setMusicPanelOpen((prev) => !prev)}
                          className="px-5 py-4 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                        >
                          <Music className="w-4 h-4 text-amber-300" />
                          <span>{hasCustomMusic ? 'Change Music' : 'Add Music'}</span>
                        </button>
                      </div>
                      {isLiveOnline && (
                        <div className="inline-flex items-center gap-2 text-xs text-emerald-300">
                          <Radio className="w-3.5 h-3.5 text-rose-400 animate-pulse shrink-0" />
                          <span>
                            Broadcasting LIVE ONLINE to {Math.max(1, liveViewerCount)} connected viewer{Math.max(1, liveViewerCount) === 1 ? '' : 's'} — countdown, drum spin &amp; winner reveal stream in real time.
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-3.5 space-y-2">
                      <div className="inline-flex items-center gap-2 text-xs font-bold text-rose-200">
                        <Radio className="w-4 h-4 text-rose-400 animate-pulse" />
                        <span>
                          {isLiveOnline
                            ? 'LIVE NOW · STREAM CONNECTED'
                            : isCountdownDue
                              ? 'LIVE NOW · DRAW WINDOW OPEN'
                              : 'LIVE DRAW STANDBY'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed">
                        {isLiveOnline
                          ? 'Stay on this screen — the 10-to-1 countdown, spinning ticket drum, and verified winner reveal will play automatically in real time as soon as the host starts the draw.'
                          : isCountdownDue
                            ? 'The scheduled countdown has reached zero — this Live Draw screen opened automatically. Stay here for the live reveal.'
                            : 'Waiting for the authorized administrator to launch the live online cryptographically verified draw.'}
                      </p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* STAGE 1: DRAMATIC 10-TO-1 COUNTDOWN */}
            {phase === 'countdown' && (
              <motion.div
                key="countdown"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.04 }}
                transition={{ duration: 0.3 }}
                className="text-center py-10 space-y-8"
              >
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-amber-400 tracking-wide">
                    Official Live Draw Starting · {prize.code}
                  </div>
                  <h2 className="qd-exempt-type text-2xl sm:text-4xl font-extrabold font-display text-white">
                    {prize.title}
                  </h2>
                  <p className="text-sm text-zinc-400 font-mono-tabular">
                    Locking {displayEligibleCount.toLocaleString('en-PK')} verified sold tickets into SHA-256 draw pool...
                  </p>
                </div>

                <div className="relative mx-auto w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center">
                  <motion.div
                    key={`outer-ring-${countdownValue}`}
                    initial={{ scale: 0.82, opacity: 0.9 }}
                    animate={{ scale: 1.28, opacity: 0 }}
                    transition={{ duration: 0.72, ease: 'easeOut' }}
                    className="absolute inset-0 rounded-full border-2 border-amber-400/80"
                  />
                  <motion.div
                    key={`inner-ring-${countdownValue}`}
                    initial={{ scale: 0.9, opacity: 0.6 }}
                    animate={{ scale: 1.12, opacity: 0 }}
                    transition={{ duration: 0.65, ease: 'easeOut', delay: 0.08 }}
                    className="absolute inset-4 rounded-full border border-[var(--qd-buy-btn)]/70"
                  />
                  <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-full bg-gradient-to-b from-amber-500/15 to-white/[0.03] border border-amber-400/50 flex items-center justify-center shadow-2xl">
                    <motion.span
                      key={countdownValue}
                      initial={{ scale: 0.5, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="text-6xl sm:text-8xl font-extrabold font-mono-tabular text-amber-300"
                    >
                      {countdownValue}
                    </motion.span>
                  </div>
                </div>

                <p className="text-xs text-zinc-400">
                  Server-side uniform random selection — every confirmed ticket has an equal chance
                </p>
              </motion.div>
            )}

            {/* STAGE 2: HIGH-SPEED REEL SPIN -> SUSPENSEFUL SLOWDOWN */}
            {(phase === 'spinning' || phase === 'slowing') && (
              <motion.div
                key="reel"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.3 }}
                className="space-y-8 text-center"
              >
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-amber-400 tracking-wide">
                    {phase === 'slowing'
                      ? 'Hold Your Breath · Locking Official Winning Ticket...'
                      : 'Live Selection Drum · Cycling Verified Sold Tickets'}
                  </div>
                  <h2 className="qd-exempt-type text-2xl sm:text-3xl font-extrabold font-display text-white">
                    {prize.title}
                  </h2>
                  <div className="text-xs font-mono-tabular text-zinc-400">
                    Prize Worth {formatMoney(prize.prizeValuePkr)} ·{' '}
                    {displayEligibleCount.toLocaleString('en-PK')} Sold Tickets Competing
                  </div>
                </div>

                {/* Luxury 3-Slot Drum Window with Side Pointer Chevrons */}
                <div className="w-full max-w-2xl mx-auto bg-white/[0.04] border border-white/15 rounded-2xl sm:rounded-3xl p-3.5 sm:p-8 shadow-2xl space-y-2.5 sm:space-y-3 overflow-hidden">
                  <div className="py-2.5 sm:py-3 px-3 sm:px-5 rounded-xl bg-white/[0.03] border border-white/5 opacity-40 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
                    <span className="font-mono-tabular text-sm sm:text-lg font-bold text-zinc-300 truncate">
                      {prevTicket?.ticketNumber || '—'}
                    </span>
                    <span className="text-[11px] sm:text-xs text-zinc-400 truncate">
                      {prevTicket?.buyerDisplayName || ''}
                    </span>
                  </div>

                  <div className="relative flex items-center gap-1.5 sm:gap-3 w-full min-w-0">
                    <ChevronRight
                      className={`w-4 h-4 sm:w-6 sm:h-6 shrink-0 transition-colors ${
                        phase === 'slowing' ? 'text-amber-400' : 'text-[var(--qd-buy-btn)]'
                      }`}
                    />
                    <div
                      className={`flex-1 min-w-0 py-4 sm:py-8 px-2.5 sm:px-6 rounded-xl sm:rounded-2xl border-2 transition-all duration-300 overflow-hidden ${
                        phase === 'slowing'
                          ? 'bg-gradient-to-r from-amber-500/25 via-amber-300/15 to-amber-500/25 border-amber-400 shadow-xl shadow-amber-500/20'
                          : 'bg-[var(--qd-accent-soft)] border-[var(--qd-buy-btn)]/80'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] font-bold text-amber-300 mb-1.5 sm:mb-2">
                        <TicketIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {phase === 'slowing' ? 'FINAL SUSPENSE LOCK' : 'LIVE SELECTION DRUM'}
                        </span>
                      </div>
                      <div className="text-[clamp(1.2rem,5.6vw,2.75rem)] leading-tight font-extrabold font-mono-tabular tracking-tight text-white whitespace-nowrap overflow-hidden text-ellipsis">
                        {currentTicket?.ticketNumber || 'SELECTING...'}
                      </div>
                      <div className="text-xs sm:text-base font-semibold text-zinc-200 mt-1.5 sm:mt-2 truncate">
                        {currentTicket?.buyerDisplayName || 'Verified Ticket Holder'}
                      </div>
                    </div>
                    <ChevronLeft
                      className={`w-4 h-4 sm:w-6 sm:h-6 shrink-0 transition-colors ${
                        phase === 'slowing' ? 'text-amber-400' : 'text-[var(--qd-buy-btn)]'
                      }`}
                    />
                  </div>

                  <div className="py-2.5 sm:py-3 px-3 sm:px-5 rounded-xl bg-white/[0.03] border border-white/5 opacity-40 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
                    <span className="font-mono-tabular text-sm sm:text-lg font-bold text-zinc-300 truncate">
                      {nextTicket?.ticketNumber || '—'}
                    </span>
                    <span className="text-[11px] sm:text-xs text-zinc-400 truncate">
                      {nextTicket?.buyerDisplayName || ''}
                    </span>
                  </div>
                </div>

                {/* Suspense Tension Progress Bar */}
                <div className="max-w-xl mx-auto space-y-2">
                  <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-150 ${
                        phase === 'slowing'
                          ? 'bg-gradient-to-r from-amber-500 to-amber-300'
                          : 'bg-[var(--qd-buy-btn)]'
                      }`}
                      style={{ width: `${Math.max(8, Math.min(100, spinProgress))}%` }}
                    />
                  </div>
                  <div className="text-xs text-zinc-400">
                    {phase === 'slowing'
                      ? 'Slowing down to unveil the official winner...'
                      : 'Cycling verified sold tickets via cryptographic CSPRNG'}
                  </div>
                </div>
              </motion.div>
            )}

            {/* STAGE 3: GRAND WINNER ANNOUNCEMENT */}
            {phase === 'revealed' && revealedDraw && (
              <motion.div
                key="revealed"
                initial={{ opacity: 0, scale: 0.9, y: 18 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-6"
              >
                <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-[1.5px] bg-gradient-to-br from-amber-300 via-amber-500/50 to-emerald-400/50 shadow-2xl shadow-amber-950/50">
                  <div className="relative rounded-[15px] sm:rounded-[22px] bg-gradient-to-b from-[#131836] via-[#0A0E22] to-[#080B1A] p-4 sm:p-10">
                    <div className="flex flex-col items-center text-center pb-4 sm:pb-6 mb-4 sm:mb-6 border-b border-white/10">
                      <motion.div
                        initial={{ scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: 0.08, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                        className="w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-zinc-950 flex items-center justify-center shadow-lg shadow-amber-500/30 mb-2.5 sm:mb-3"
                      >
                        <Trophy className="w-6 h-6 sm:w-8 sm:h-8" />
                      </motion.div>
                      <div className="inline-flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-bold text-amber-300 tracking-wide">
                        <Crown className="w-3.5 h-3.5 shrink-0" />
                        <span>Congratulations · Official Grand Prize Winner Announced</span>
                      </div>
                      <motion.div
                        initial={{ scale: 0.82, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: 0.16, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                        className="mt-2.5 sm:mt-3 w-full text-[clamp(1.35rem,6.5vw,3.5rem)] leading-tight font-extrabold font-mono-tabular tracking-tight text-amber-300 whitespace-nowrap overflow-hidden text-ellipsis px-1"
                      >
                        {revealedDraw.winningTicketNumber}
                      </motion.div>
                      <motion.div
                        initial={{ y: 8, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ delay: 0.26, duration: 0.45 }}
                        className="mt-2 text-xl sm:text-3xl font-extrabold font-display text-white break-words"
                      >
                        {revealedDraw.winnerDisplayName}
                      </motion.div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-center">
                      <div className="lg:col-span-7 space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 py-3.5 px-4 rounded-2xl bg-white/[0.04] border border-white/10">
                          <div>
                            <div className="text-xs text-zinc-400">Verified Draw Time (PKT)</div>
                            <div className="text-sm font-mono-tabular font-semibold text-white mt-1">
                              {formatPktDateTime(revealedDraw.executedAt)}
                            </div>
                          </div>
                          <div>
                            <div className="text-xs text-zinc-400">Sold Tickets in Draw</div>
                            <div className="text-sm font-mono-tabular font-semibold text-emerald-400 mt-1">
                              {revealedDraw.eligibleTicketCount.toLocaleString('en-PK')} Confirmed Paid
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-emerald-300/90 font-medium">
                          Winner announced! This prize has moved from the Draws window to the Winners window, and ticket sales are permanently closed.
                        </p>

                        {autoMoveSecondsLeft !== null && autoMoveSecondsLeft > 0 && onOpenWinnersWindow && (
                          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-xs text-emerald-100">
                            <div className="flex items-center gap-2 font-semibold">
                              <Trophy className="w-4 h-4 text-amber-300 shrink-0 animate-bounce" />
                              <span>
                                Auto-moving to Winners Window in{' '}
                                <strong className="font-mono-tabular text-amber-300 text-sm">
                                  {autoMoveSecondsLeft}s
                                </strong>
                                ...
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {onCancelAutoMove && (
                                <button
                                  type="button"
                                  onClick={onCancelAutoMove}
                                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Stay Here
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onClose(false)}
                                className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-extrabold cursor-pointer"
                              >
                                Move Now
                              </button>
                            </div>
                          </div>
                        )}

                        {isAdmin && (
                          <div
                            className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-xs ${
                              clipPostStatus === 'posted'
                                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                                : clipPostStatus === 'recording'
                                  ? 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-white'
                                  : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Film className="w-4 h-4 shrink-0 text-amber-300" />
                              <span className="font-semibold">
                                {clipPostStatus === 'posted'
                                  ? 'Official Winner Announcement Clip posted to Winners window!'
                                  : clipPostStatus === 'recording'
                                    ? 'Recording & posting Official Winner Announcement Clip to Winners window...'
                                    : clipPostStatus === 'error'
                                      ? 'Interactive clip ready in Winners window (HD video clip retry available).'
                                      : 'Official Winner Announcement Clip ready to post to Winners window.'}
                              </span>
                            </div>
                            {clipPostStatus !== 'posted' &&
                              clipPostStatus !== 'recording' &&
                              onRetryPostClip && (
                                <button
                                  type="button"
                                  onClick={() => onRetryPostClip(revealedDraw)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-[11px] cursor-pointer shrink-0"
                                >
                                  {clipPostStatus === 'error' ? 'Retry Clip Upload' : 'Post Clip Now'}
                                </button>
                              )}
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-5 space-y-3">
                        <div className="rounded-2xl overflow-hidden border border-amber-400/30 bg-white/5 p-2">
                          <PrizePhotoFrame
                            src={prize.imageUrl}
                            alt={prize.title}
                            fallbackTitle={prize.title}
                            aspectClassName="aspect-[4/3]"
                            roundedClassName="rounded-xl"
                            fitMode="fit"
                          />
                        </div>
                        <div className="text-center space-y-0.5">
                          <div className="text-xs text-zinc-400">
                            {prize.category} · {prize.code}
                          </div>
                          <div className="text-lg font-bold font-display text-white">
                            {prize.title}
                          </div>
                          <div className="text-base font-extrabold font-mono-tabular text-amber-300">
                            Worth {formatMoney(prize.prizeValuePkr)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="mt-6">
                        <AdminWinnerDetailsPanel
                          draw={revealedDraw}
                          prize={prize}
                          winner={winnerProfile}
                          formatMoney={formatMoney}
                          variant="dark"
                          autoDispatchedHint
                        />
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="mt-8 pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => onVerifyAudit(revealedDraw)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-zinc-900 hover:bg-zinc-100 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {auditVerified === true ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                          ) : (
                            <ShieldCheck className="w-4 h-4 text-emerald-800" />
                          )}
                          <span>
                            {auditVerified === true
                              ? 'Audit Digest Verified Authentic'
                              : auditVerified === false
                                ? 'Audit Mismatch Detected'
                                : 'Verify Draw Integrity'}
                          </span>
                        </button>

                        {canReplayReveal && (
                          <button
                            type="button"
                            onClick={onReplayReveal}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>Replay Winner Reveal</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {isAdmin && onRelaunchPrize && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose(true);
                              onRelaunchPrize(prize);
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>Edit & Relaunch New Prize</span>
                          </button>
                        )}

                        {onOpenWinnersWindow ? (
                          <button
                            type="button"
                            onClick={() => onClose(false)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap shadow-lg shadow-emerald-600/25"
                          >
                            <Trophy className="w-4 h-4 text-amber-300" />
                            <span>
                              {autoMoveSecondsLeft !== null && autoMoveSecondsLeft > 0
                                ? `Move to Winners Window (${autoMoveSecondsLeft}s)`
                                : 'Move to Winners Window'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onClose(false)}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Minimize2 className="w-4 h-4" />
                            <span>Back to Draw Room</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}

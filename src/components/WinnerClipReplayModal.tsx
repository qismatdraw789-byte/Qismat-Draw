import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  Film,
  RotateCcw,
  Share2,
  Ticket as TicketIcon,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DrawAudioEngine } from '../lib/drawAudioEngine';
import { fetchDrawMusicConfig } from '../lib/drawMusicClient';
import { formatPkr, formatPktDateTime } from '../lib/formatters';
import type { DrawResult, Prize } from '../types/draw';
import { BrandLogo } from './BrandLogo';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { WinnerVideoShareBar } from './WinnerVideoShareBar';

interface WinnerClipReplayModalProps {
  draw: DrawResult | null;
  prize?: Prize | null;
  videoUrl?: string;
  publicShareOrigin?: string;
  formatMoney?: (amountPkr: number) => string;
  onClose: () => void;
}

type ClipPhase = 'countdown' | 'spinning' | 'slowing' | 'revealed';

const RIBBONS = [
  { id: 1, left: '7%', delay: 0.0, duration: 3.0, color: '#F59E0B', rotate: 18 },
  { id: 2, left: '16%', delay: 0.2, duration: 3.3, color: '#10B981', rotate: -22 },
  { id: 3, left: '26%', delay: 0.1, duration: 2.9, color: '#FDE68A', rotate: 28 },
  { id: 4, left: '37%', delay: 0.32, duration: 3.4, color: '#FFFFFF', rotate: -18 },
  { id: 5, left: '48%', delay: 0.05, duration: 3.1, color: '#FBBF24', rotate: 24 },
  { id: 6, left: '59%', delay: 0.28, duration: 3.5, color: '#34D399', rotate: -30 },
  { id: 7, left: '70%', delay: 0.14, duration: 3.0, color: '#F43F5E', rotate: 22 },
  { id: 8, left: '81%', delay: 0.24, duration: 3.2, color: '#FDE68A', rotate: -14 },
  { id: 9, left: '91%', delay: 0.12, duration: 3.1, color: '#10B981', rotate: 26 },
];

export function WinnerClipReplayModal({
  draw,
  prize = null,
  videoUrl = '',
  publicShareOrigin = '',
  formatMoney = formatPkr,
  onClose,
}: WinnerClipReplayModalProps) {
  const [phase, setPhase] = useState<ClipPhase>('countdown');
  const [countdownVal, setCountdownVal] = useState(10);
  const [progress, setProgress] = useState(0);
  const [reelTickets, setReelTickets] = useState<[string, string, string]>(['—', '—', '—']);
  const [isMuted, setIsMuted] = useState(false);
  const [runNonce, setRunNonce] = useState(0);
  const [showSharePanel, setShowSharePanel] = useState(false);

  const audioRef = useRef<DrawAudioEngine | null>(null);
  const timersRef = useRef<number[]>([]);

  const ticketPool = useMemo(() => {
    if (!draw) return [];
    const set = new Set<string>(draw.eligibleTicketSample || []);
    set.add(draw.winningTicketNumber);
    return Array.from(set);
  }, [draw]);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    if (!draw) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [draw, onClose]);

  useEffect(() => {
    if (!draw) return;

    let cancelled = false;
    clearTimers();

    if (!audioRef.current) {
      audioRef.current = new DrawAudioEngine();
    }
    const audio = audioRef.current;
    audio.setMuted(isMuted);

    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (!cancelled) fn();
      }, ms);
      timersRef.current.push(id);
    };

    const startSequence = () => {
      if (cancelled) return;
      audio.unlockForPlayback();
      audio.startSuspenseMusic();
      const COUNTDOWN_START = 10;
      const COUNTDOWN_STEP_MS = 700;
      setPhase('countdown');
      setCountdownVal(COUNTDOWN_START);
      setProgress(0);
      audio.playCountdownPulse(COUNTDOWN_START);

      for (let step = COUNTDOWN_START - 1; step >= 1; step -= 1) {
        const delayMs = (COUNTDOWN_START - step) * COUNTDOWN_STEP_MS;
        schedule(() => {
          setCountdownVal(step);
          audio.playCountdownPulse(step);
        }, delayMs);
      }

      schedule(() => {
        setPhase('spinning');
        const pool = ticketPool.length > 0 ? ticketPool : [draw.winningTicketNumber];
        const winIdx = Math.max(0, pool.indexOf(draw.winningTicketNumber));

        const setWindow = (idx: number) => {
          const prev = pool[(idx - 1 + pool.length) % pool.length];
          const curr = pool[idx % pool.length];
          const next = pool[(idx + 1) % pool.length];
          setReelTickets([prev, curr, next]);
        };

        let fastTicks = 0;
        const maxFastTicks = 18;
        const runFast = () => {
          const idx = (fastTicks * 3 + 1) % pool.length;
          setWindow(idx);
          audio.playReelTick(false);
          fastTicks += 1;
          setProgress(Math.round((fastTicks / maxFastTicks) * 60));
          if (fastTicks < maxFastTicks) {
            schedule(runFast, 85);
          } else {
            setPhase('slowing');
            audio.playSuspenseRiser(2.0);
            const slowDelays = [120, 160, 210, 280, 380, 500];
            let sIdx = 0;
            const runSlow = () => {
              const rem = slowDelays.length - 1 - sIdx;
              const targetIdx =
                rem === 0 ? winIdx : (winIdx - rem + pool.length * 10) % pool.length;
              setWindow(targetIdx);
              if (rem === 0) {
                audio.playWinnerLockImpact();
              } else {
                audio.playReelTick(true);
              }
              setProgress(60 + Math.round(((sIdx + 1) / slowDelays.length) * 40));
              if (sIdx < slowDelays.length - 1) {
                const delay = slowDelays[sIdx];
                sIdx += 1;
                schedule(runSlow, delay);
              } else {
                schedule(() => {
                  setPhase('revealed');
                  audio.playWinnerFanfare();
                }, 420);
              }
            };
            runSlow();
          }
        };

        runFast();
      }, COUNTDOWN_START * COUNTDOWN_STEP_MS);
    };

    void fetchDrawMusicConfig()
      .then((cfg) => {
        if (cancelled) return;
        audio.setCustomTracks({
          suspenseTrackUrl: cfg.suspenseTrackUrl,
          winnerTrackUrl: cfg.winnerTrackUrl,
        });
        startSequence();
      })
      .catch(() => {
        startSequence();
      });

    return () => {
      cancelled = true;
      clearTimers();
      audio.stopAll();
    };
  }, [draw, ticketPool, runNonce]);

  useEffect(() => {
    audioRef.current?.setMuted(isMuted);
  }, [isMuted]);

  useEffect(() => {
    return () => {
      clearTimers();
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  if (!draw) return null;

  const prizeImage = prize?.imageUrl || draw.prizeImageUrl || '';
  const prizeCode = prize?.code || draw.winningTicketNumber.split('-')[1] || 'DRAW';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Winner Announcement Clip — ${draw.prizeTitle}`}
      className="fixed inset-0 z-50 bg-[#050712] text-white overflow-y-auto overflow-x-hidden flex flex-col"
    >
      {/* Background Glow & Confetti */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div
          className={`absolute -top-36 left-1/2 -translate-x-1/2 w-[920px] h-[540px] rounded-full blur-3xl transition-colors duration-700 ${
            phase === 'revealed'
              ? 'bg-amber-400/30'
              : phase === 'slowing'
                ? 'bg-rose-500/25'
                : 'bg-[var(--qd-buy-btn)]/30'
          }`}
        />
        {phase === 'revealed' &&
          RIBBONS.map((r) => (
            <motion.span
              key={`${runNonce}-${r.id}`}
              initial={{ y: -40, opacity: 0, rotate: r.rotate }}
              animate={{
                y: ['0vh', '108vh'],
                opacity: [0, 0.95, 0.9, 0],
                rotate: [r.rotate, r.rotate + 220],
              }}
              transition={{ duration: r.duration, delay: r.delay, repeat: 1, ease: 'easeIn' }}
              style={{ left: r.left, backgroundColor: r.color }}
              className="absolute top-0 w-2.5 h-5 rounded-xs"
            />
          ))}
      </div>

      {/* Top Bar */}
      <header className="relative z-20 shrink-0 border-b border-white/10 bg-[#050712]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <BrandLogo size="sm" showWordmark={false} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="text-sm font-bold text-white font-display truncate">
                  {draw.prizeTitle}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-[9px] sm:text-[10px] font-extrabold text-amber-200 uppercase tracking-wider shrink-0">
                  <Film className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                  Announcement Clip
                </span>
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular truncate">
                {prizeCode} · Executed {formatPktDateTime(draw.executedAt)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={() => setIsMuted((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[11px] sm:text-xs font-semibold text-white cursor-pointer"
            >
              {isMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-zinc-400" />
                  <span>Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400" />
                  <span>Sound On</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowSharePanel((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border text-[11px] sm:text-xs font-semibold cursor-pointer transition-colors ${
                showSharePanel
                  ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100'
                  : 'border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={() => setRunNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-amber-400/35 bg-amber-500/15 hover:bg-amber-500/25 text-[11px] sm:text-xs font-semibold text-amber-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Replay</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close announcement clip"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-white/15 bg-white/10 hover:bg-white/20 text-[11px] sm:text-xs font-semibold text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>Close</span>
            </button>
          </div>
        </div>

        {showSharePanel && phase !== 'revealed' && (
          <div className="max-w-4xl mx-auto px-3 sm:px-6 pb-3.5">
            <WinnerVideoShareBar
              draw={draw}
              prize={prize}
              videoUrl={videoUrl}
              publicShareOrigin={publicShareOrigin}
              formatMoney={formatMoney}
              theme="dark"
            />
          </div>
        )}
      </header>

      {/* Center Stage */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-3 sm:px-6 py-4 sm:py-8 w-full min-w-0">
        <div className="w-full max-w-4xl min-w-0">
          <AnimatePresence mode="wait">
            {phase === 'countdown' && (
              <motion.div
                key="clip-countdown"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="text-center py-8 space-y-6"
              >
                <div className="text-xs font-bold uppercase tracking-widest text-amber-300">
                  Official Winner Announcement Clip · {prizeCode}
                </div>
                <h2 className="text-2xl sm:text-4xl font-extrabold font-display text-white">
                  {draw.prizeTitle}
                </h2>
                <div className="mx-auto w-44 h-44 sm:w-52 sm:h-52 rounded-full bg-amber-500/15 border-2 border-amber-400/60 flex items-center justify-center shadow-2xl">
                  <motion.span
                    key={countdownVal}
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="text-6xl sm:text-8xl font-extrabold font-mono-tabular text-amber-300"
                  >
                    {countdownVal}
                  </motion.span>
                </div>
              </motion.div>
            )}

            {(phase === 'spinning' || phase === 'slowing') && (
              <motion.div
                key="clip-drum"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="space-y-6 text-center"
              >
                <div className="space-y-1.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-400">
                    {phase === 'slowing'
                      ? 'Locking Official Winning Ticket...'
                      : 'Verified Ticket Selection Drum'}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold font-display text-white">
                    {draw.prizeTitle}
                  </h2>
                </div>

                <div className="w-full max-w-xl mx-auto bg-white/[0.04] border border-white/15 rounded-2xl sm:rounded-3xl p-3.5 sm:p-7 space-y-2.5 sm:space-y-3 overflow-hidden">
                  <div className="py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl bg-white/[0.03] opacity-40 font-mono-tabular text-sm sm:text-base font-bold text-zinc-300 truncate">
                    {reelTickets[0]}
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2.5 w-full min-w-0">
                    <ChevronRight className="w-4 h-4 sm:w-6 sm:h-6 text-amber-400 shrink-0" />
                    <div
                      className={`flex-1 min-w-0 py-4 sm:py-6 px-2.5 sm:px-5 rounded-xl sm:rounded-2xl border-2 transition-colors overflow-hidden ${
                        phase === 'slowing'
                          ? 'bg-amber-500/20 border-amber-400'
                          : 'bg-[var(--qd-buy-btn)]/25 border-[var(--qd-buy-btn)]/80'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1.5 text-[10px] sm:text-[11px] font-bold text-amber-300 mb-1.5">
                        <TicketIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>{phase === 'slowing' ? 'FINAL LOCK' : 'LIVE DRUM'}</span>
                      </div>
                      <div className="text-[clamp(1.2rem,5.6vw,2.35rem)] leading-tight font-extrabold font-mono-tabular tracking-tight text-white whitespace-nowrap overflow-hidden text-ellipsis">
                        {reelTickets[1]}
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 sm:w-6 sm:h-6 text-amber-400 shrink-0" />
                  </div>
                  <div className="py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl bg-white/[0.03] opacity-40 font-mono-tabular text-sm sm:text-base font-bold text-zinc-300 truncate">
                    {reelTickets[2]}
                  </div>
                </div>

                <div className="max-w-md mx-auto h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-150"
                    style={{ width: `${Math.max(10, progress)}%` }}
                  />
                </div>
              </motion.div>
            )}

            {phase === 'revealed' && (
              <motion.div
                key="clip-revealed"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.55 }}
                className="w-full rounded-2xl sm:rounded-3xl p-[1.5px] bg-gradient-to-br from-amber-300 via-amber-500/60 to-emerald-400/60 shadow-2xl overflow-hidden"
              >
                <div className="rounded-[15px] sm:rounded-[22px] bg-gradient-to-b from-[#131836] via-[#0A0E22] to-[#080B1A] p-4 sm:p-9 space-y-4 sm:space-y-6">
                  <div className="text-center space-y-2 pb-4 sm:pb-5 border-b border-white/10">
                    <div className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-zinc-950 flex items-center justify-center shadow-lg">
                      <Trophy className="w-6 h-6 sm:w-7 sm:h-7" />
                    </div>
                    <div className="inline-flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-bold text-amber-300">
                      <Crown className="w-3.5 h-3.5 shrink-0" />
                      <span>Congratulations · Official Grand Prize Winner</span>
                    </div>
                    <div className="text-[clamp(1.35rem,6.5vw,3rem)] leading-tight font-extrabold font-mono-tabular tracking-tight text-amber-300 whitespace-nowrap overflow-hidden text-ellipsis px-1">
                      {draw.winningTicketNumber}
                    </div>
                    <div className="text-xl sm:text-3xl font-extrabold font-display text-white break-words">
                      {draw.winnerDisplayName}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 items-center">
                    <div className="md:col-span-7 space-y-3">
                      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                          Official Prize Won
                        </div>
                        <div className="text-lg font-bold text-white font-display">
                          {draw.prizeTitle}
                        </div>
                        <div className="text-sm font-extrabold font-mono-tabular text-amber-300">
                          Worth {formatMoney(draw.prizeValuePkr)} · {draw.eligibleTicketCount} Paid Tickets
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono-tabular">
                        <div className="text-zinc-300">
                          Verified Draw Time (PKT): {formatPktDateTime(draw.executedAt)}
                        </div>
                      </div>
                    </div>

                    <div className="md:col-span-5">
                      <div className="rounded-2xl overflow-hidden border border-amber-400/30 bg-white/5 p-2">
                        <PrizePhotoFrame
                          src={prizeImage}
                          alt={draw.prizeTitle}
                          fallbackTitle={draw.prizeTitle}
                          aspectClassName="aspect-[4/3]"
                          roundedClassName="rounded-xl"
                          fitMode="fit"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-white/10">
                    <WinnerVideoShareBar
                      draw={draw}
                      prize={prize}
                      videoUrl={videoUrl}
                      publicShareOrigin={publicShareOrigin}
                      formatMoney={formatMoney}
                      theme="dark"
                    />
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

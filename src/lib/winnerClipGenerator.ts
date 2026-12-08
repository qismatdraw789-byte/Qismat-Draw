import { formatPkr, formatPktDateTime } from './formatters';
import type { DrawResult, Prize, Ticket } from '../types/draw';

export const OFFICIAL_CLIP_CAPTION_PREFIX = 'Official Winner Announcement Clip';

export function buildOfficialClipCaption(draw: DrawResult): string {
  return `${OFFICIAL_CLIP_CAPTION_PREFIX} — ${draw.winnerDisplayName} won ${draw.prizeTitle} with Ticket ${draw.winningTicketNumber}`.slice(
    0,
    300
  );
}

export function isOfficialAnnouncementClip(caption: string, mediaType: string): boolean {
  return mediaType === 'video' && caption.startsWith(OFFICIAL_CLIP_CAPTION_PREFIX);
}

export function isWinnerClipRecordingSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof MediaRecorder === 'undefined') return false;
  const testCanvas = document.createElement('canvas');
  return typeof testCanvas.captureStream === 'function';
}

interface ConfettiPiece {
  x: number;
  yStart: number;
  vy: number;
  vx: number;
  sizeW: number;
  sizeH: number;
  color: string;
  rotSpeed: number;
  rotStart: number;
}

function createConfettiPieces(count: number): ConfettiPiece[] {
  const palette = ['#F59E0B', '#FDE68A', '#10B981', '#34D399', '#FFFFFF', '#F43F5E', '#818CF8'];
  const pieces: ConfettiPiece[] = [];
  for (let i = 0; i < count; i++) {
    const seed = (i * 9301 + 49297) % 233280;
    const r1 = seed / 233280;
    const r2 = ((seed * 3 + 17) % 233280) / 233280;
    const r3 = ((seed * 7 + 53) % 233280) / 233280;
    pieces.push({
      x: 40 + r1 * 1200,
      yStart: -40 - r2 * 320,
      vy: 165 + r3 * 190,
      vx: (r2 - 0.5) * 65,
      sizeW: 8 + r1 * 8,
      sizeH: 14 + r3 * 12,
      color: palette[i % palette.length],
      rotSpeed: (r1 - 0.5) * 6,
      rotStart: r2 * Math.PI * 2,
    });
  }
  return pieces;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}...`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
}

async function loadSafeCanvasImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  // Avoid cross-origin images that might taint canvas unless data URI or same-origin
  const isData = url.startsWith('data:');
  const isRelative = url.startsWith('/');
  const isSameOrigin =
    typeof window !== 'undefined' && url.startsWith(window.location.origin);

  return new Promise((resolve) => {
    const img = new Image();
    if (!isData && !isRelative && !isSameOrigin) {
      img.crossOrigin = 'anonymous';
    }
    const timer = window.setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      window.clearTimeout(timer);
      // Verify the image does not taint canvas by drawing onto a 1x1 test canvas
      try {
        const probe = document.createElement('canvas');
        probe.width = 2;
        probe.height = 2;
        const pCtx = probe.getContext('2d');
        if (!pCtx) {
          resolve(null);
          return;
        }
        pCtx.drawImage(img, 0, 0, 2, 2);
        pCtx.getImageData(0, 0, 1, 1);
        resolve(img);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function pickSupportedRecorderMime(): { mimeType: string; ext: 'mp4' | 'webm'; baseMime: string } {
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm'; baseMime: string }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', baseMime: 'video/mp4' },
    { mimeType: 'video/mp4', ext: 'mp4', baseMime: 'video/mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm', baseMime: 'video/webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm', baseMime: 'video/webm' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm', baseMime: 'video/webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm', baseMime: 'video/webm' },
    { mimeType: 'video/webm', ext: 'webm', baseMime: 'video/webm' },
  ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // ignore unsupported check
    }
  }
  return { mimeType: '', ext: 'webm', baseMime: 'video/webm' };
}

function createScheduledClipAudioTrack(): {
  stream: MediaStream | null;
  cleanup: () => void;
} {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return { stream: null, cleanup: () => {} };

    const ctx = new AudioCtx();
    const dest = ctx.createMediaStreamDestination();
    const master = ctx.createGain();
    master.gain.value = 0.28;
    master.connect(dest);

    const now = ctx.currentTime + 0.05;

    const scheduleTone = (
      freq: number,
      startOffset: number,
      duration: number,
      type: OscillatorType,
      peakGain: number
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    // 10 -> 1 countdown pulses (0.0s -> 5.0s, 0.5s per beat)
    for (let i = 0; i < 10; i += 1) {
      const freq = i === 9 ? 523.25 : i === 8 ? 440 : 330 + i * 12;
      scheduleTone(freq, 0.05 + i * 0.5, 0.25, 'triangle', 0.42 + i * 0.014);
    }

    // Reel spin ticks (5.05s -> 6.96s)
    const tickTimes = [
      5.05, 5.15, 5.25, 5.35, 5.45, 5.55, 5.66, 5.78, 5.92, 6.08, 6.26, 6.48, 6.72, 6.96,
    ];
    tickTimes.forEach((t, idx) => {
      const freq = 480 + idx * 32;
      scheduleTone(freq, t, 0.06, 'sine', 0.24);
    });

    // Winner lock impact & golden fanfare chord (7.1s -> 9.9s)
    scheduleTone(261.63, 7.1, 1.8, 'triangle', 0.45); // C4
    scheduleTone(329.63, 7.18, 1.8, 'triangle', 0.38); // E4
    scheduleTone(392.0, 7.26, 1.9, 'triangle', 0.4); // G4
    scheduleTone(523.25, 7.34, 2.1, 'sine', 0.48); // C5
    scheduleTone(659.25, 7.46, 1.9, 'sine', 0.35); // E5
    scheduleTone(783.99, 7.58, 2.0, 'sine', 0.32); // G5
    scheduleTone(1046.5, 7.74, 1.9, 'sine', 0.26); // C6

    void ctx.resume().catch(() => {});

    return {
      stream: dest.stream,
      cleanup: () => {
        try {
          void ctx.close();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    return { stream: null, cleanup: () => {} };
  }
}

export async function generateWinnerAnnouncementClipFile(params: {
  draw: DrawResult;
  prize?: Prize | null;
  eligibleTickets?: Ticket[];
  formatMoney?: (amountPkr: number) => string;
}): Promise<File> {
  const { draw, prize = null, eligibleTickets = [], formatMoney = formatPkr } = params;

  if (!isWinnerClipRecordingSupported()) {
    throw new Error('This browser does not support automatic video clip recording.');
  }

  const width = 1280;
  const height = 720;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize video canvas context.');
  }

  const prizeImageUrl = prize?.imageUrl || draw.prizeImageUrl || '';
  const prizeImg = await loadSafeCanvasImage(prizeImageUrl);
  const prizeCode = prize?.code || draw.winningTicketNumber.split('-')[1] || 'DRAW';
  const formattedValue = formatMoney(draw.prizeValuePkr);
  const formattedExecutedAt = formatPktDateTime(draw.executedAt);

  // Build realistic reel entries from confirmed pool or eligibleTicketSample
  const reelEntries: Array<{ ticketNumber: string; buyerName: string }> = [];
  if (eligibleTickets.length > 0) {
    for (const t of eligibleTickets.slice(0, 60)) {
      reelEntries.push({
        ticketNumber: t.ticketNumber,
        buyerName: t.buyerDisplayName || 'Verified Ticket Holder',
      });
    }
  } else if (draw.eligibleTicketSample && draw.eligibleTicketSample.length > 0) {
    for (const num of draw.eligibleTicketSample) {
      reelEntries.push({
        ticketNumber: num,
        buyerName:
          num === draw.winningTicketNumber ? draw.winnerDisplayName : 'Verified Sold Ticket',
      });
    }
  }
  if (!reelEntries.some((e) => e.ticketNumber === draw.winningTicketNumber)) {
    reelEntries.push({
      ticketNumber: draw.winningTicketNumber,
      buyerName: draw.winnerDisplayName,
    });
  }
  const winnerReelIdx = reelEntries.findIndex(
    (e) => e.ticketNumber === draw.winningTicketNumber
  );

  const confetti = createConfettiPieces(56);
  const videoStream = canvas.captureStream(30);
  const audioBundle = createScheduledClipAudioTrack();

  const chosen = pickSupportedRecorderMime();
  let recorder: MediaRecorder;
  const combinedTracks = [
    ...videoStream.getVideoTracks(),
    ...(audioBundle.stream ? audioBundle.stream.getAudioTracks() : []),
  ];

  const makeRecorder = (stream: MediaStream) => {
    const opts: MediaRecorderOptions = { videoBitsPerSecond: 2_600_000 };
    if (chosen.mimeType) {
      opts.mimeType = chosen.mimeType;
    }
    return new MediaRecorder(stream, opts);
  };

  try {
    recorder = makeRecorder(new MediaStream(combinedTracks));
  } catch {
    try {
      recorder = makeRecorder(videoStream);
    } catch {
      recorder = new MediaRecorder(videoStream);
    }
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const DURATION_MS = 10200;

  const drawFrame = (elapsedMs: number) => {
    const t = Math.min(elapsedMs / 1000, DURATION_MS / 1000);
    const isRevealed = t >= 7.1;
    const isSlowing = t >= 6.15 && t < 7.1;

    // 1. Luxury dark auditorium background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#070B1C');
    bgGrad.addColorStop(0.55, '#050712');
    bgGrad.addColorStop(1, '#080D1F');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Top radial spotlight glow
    const spotGrad = ctx.createRadialGradient(width / 2, 70, 30, width / 2, 180, 620);
    if (isRevealed) {
      spotGrad.addColorStop(0, 'rgba(251, 191, 36, 0.34)');
      spotGrad.addColorStop(0.5, 'rgba(16, 185, 129, 0.12)');
      spotGrad.addColorStop(1, 'rgba(5, 7, 18, 0)');
    } else if (isSlowing) {
      spotGrad.addColorStop(0, 'rgba(244, 63, 94, 0.30)');
      spotGrad.addColorStop(0.5, 'rgba(245, 158, 11, 0.14)');
      spotGrad.addColorStop(1, 'rgba(5, 7, 18, 0)');
    } else {
      spotGrad.addColorStop(0, 'rgba(49, 46, 203, 0.36)');
      spotGrad.addColorStop(0.55, 'rgba(79, 70, 229, 0.12)');
      spotGrad.addColorStop(1, 'rgba(5, 7, 18, 0)');
    }
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle decorative top header strip
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fillRect(0, 0, width, 74);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.fillRect(0, 74, width, 1);

    // Left brand title
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '800 22px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#FDE68A';
    ctx.fillText('QISMATDRAW', 44, 37);

    ctx.font = '600 14px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#A1A1AA';
    ctx.fillText(`·  OFFICIAL WINNER ANNOUNCEMENT CLIP  ·  ${prizeCode}`, 206, 37);

    // Right status pill
    drawRoundedRect(ctx, width - 252, 20, 208, 34, 17);
    ctx.fillStyle = isRevealed ? 'rgba(16, 185, 129, 0.22)' : 'rgba(225, 29, 72, 0.25)';
    ctx.fill();
    ctx.strokeStyle = isRevealed ? 'rgba(52, 211, 153, 0.6)' : 'rgba(251, 113, 133, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(width - 230, 37, 5, 0, Math.PI * 2);
    ctx.fillStyle = isRevealed ? '#34D399' : '#FB7185';
    ctx.fill();

    ctx.font = '800 12px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.fillText(isRevealed ? 'VERIFIED WINNER' : 'LIVE DRAW REPLAY', width - 216, 38);

    // STAGE 1: 10-TO-1 COUNTDOWN (0.0s -> 5.0s)
    if (t < 5.0) {
      const digit = Math.max(1, 10 - Math.floor(t / 0.5));
      const localPhase = (t % 0.5) / 0.5;

      ctx.textAlign = 'center';
      ctx.font = '700 16px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FBBF24';
      ctx.fillText(`OFFICIAL LIVE DRAW STARTING · ${prizeCode}`, width / 2, 148);

      ctx.font = '800 42px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncateText(ctx, draw.prizeTitle, 1080), width / 2, 206);

      ctx.font = '600 18px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#A1A1AA';
      ctx.fillText(
        `Prize Value ${formattedValue}  ·  ${draw.eligibleTicketCount.toLocaleString('en-PK')} Confirmed Paid Tickets`,
        width / 2,
        252
      );

      // Pulsing outer ring
      const pulseRadius = 112 + localPhase * 62;
      ctx.beginPath();
      ctx.arc(width / 2, 445, pulseRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(251, 191, 36, ${Math.max(0, 0.85 - localPhase * 0.85)})`;
      ctx.lineWidth = 4;
      ctx.stroke();

      // Inner circle
      ctx.beginPath();
      ctx.arc(width / 2, 445, 112, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
      ctx.lineWidth = 3;
      ctx.stroke();

      const scale = 0.72 + Math.min(1, localPhase * 2.2) * 0.28;
      ctx.save();
      ctx.translate(width / 2, 448);
      ctx.scale(scale, scale);
      ctx.font = '900 116px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(String(digit), 0, 0);
      ctx.restore();
    } else if (t < 7.1) {
      // STAGE 2: TICKET DRUM SPIN & SUSPENSE SLOWDOWN (5.0s -> 7.1s)
      const spinElapsed = t - 5.0;
      const spinNorm = Math.min(1, spinElapsed / 2.1);
      // Ease-out progress that lands exactly on winnerReelIdx at spinNorm >= 0.92
      const eased = 1 - Math.pow(1 - spinNorm, 2.6);
      const totalSteps = 26;
      const stepFloat = eased * totalSteps;
      const stepIndex =
        spinNorm >= 0.92
          ? winnerReelIdx
          : (winnerReelIdx - (totalSteps - Math.floor(stepFloat)) + reelEntries.length * 100) %
            reelEntries.length;

      const prevEntry =
        reelEntries[(stepIndex - 1 + reelEntries.length) % reelEntries.length];
      const currEntry = reelEntries[stepIndex];
      const nextEntry = reelEntries[(stepIndex + 1) % reelEntries.length];

      ctx.textAlign = 'center';
      ctx.font = '700 16px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = isSlowing ? '#FBBF24' : '#818CF8';
      ctx.fillText(
        isSlowing
          ? 'HOLD YOUR BREATH · LOCKING OFFICIAL WINNING TICKET...'
          : 'LIVE SELECTION DRUM · CYCLING VERIFIED SOLD TICKETS',
        width / 2,
        134
      );

      ctx.font = '800 36px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncateText(ctx, draw.prizeTitle, 1080), width / 2, 186);

      // Drum outer card
      const drumX = 220;
      const drumY = 236;
      const drumW = 840;
      const drumH = 340;
      drawRoundedRect(ctx, drumX, drumY, drumW, drumH, 28);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Top ghost slot
      drawRoundedRect(ctx, drumX + 36, drumY + 26, drumW - 72, 62, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.fill();
      ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(212, 212, 216, 0.42)';
      ctx.textAlign = 'left';
      ctx.fillText(prevEntry.ticketNumber, drumX + 62, drumY + 57);
      ctx.textAlign = 'right';
      ctx.font = '600 16px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateText(ctx, prevEntry.buyerName, 320), drumX + drumW - 62, drumY + 57);

      // Center active slot
      drawRoundedRect(ctx, drumX + 28, drumY + 104, drumW - 56, 132, 20);
      const centerGrad = ctx.createLinearGradient(drumX, drumY + 104, drumX + drumW, drumY + 236);
      if (isSlowing) {
        centerGrad.addColorStop(0, 'rgba(245, 158, 11, 0.28)');
        centerGrad.addColorStop(0.5, 'rgba(253, 230, 138, 0.16)');
        centerGrad.addColorStop(1, 'rgba(245, 158, 11, 0.28)');
      } else {
        centerGrad.addColorStop(0, 'rgba(49, 46, 203, 0.34)');
        centerGrad.addColorStop(0.5, 'rgba(99, 102, 241, 0.22)');
        centerGrad.addColorStop(1, 'rgba(49, 46, 203, 0.34)');
      }
      ctx.fillStyle = centerGrad;
      ctx.fill();
      ctx.strokeStyle = isSlowing ? '#FBBF24' : '#818CF8';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = '800 13px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(isSlowing ? 'FINAL SUSPENSE LOCK' : 'LIVE SELECTION DRUM', width / 2, drumY + 132);

      ctx.font = '900 50px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(currEntry.ticketNumber, width / 2, drumY + 178);

      ctx.font = '700 20px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#E4E4E7';
      ctx.fillText(truncateText(ctx, currEntry.buyerName, 640), width / 2, drumY + 216);

      // Bottom ghost slot
      drawRoundedRect(ctx, drumX + 36, drumY + 252, drumW - 72, 62, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.fill();
      ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(212, 212, 216, 0.42)';
      ctx.textAlign = 'left';
      ctx.fillText(nextEntry.ticketNumber, drumX + 62, drumY + 283);
      ctx.textAlign = 'right';
      ctx.font = '600 16px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(truncateText(ctx, nextEntry.buyerName, 320), drumX + drumW - 62, drumY + 283);

      // Progress bar
      const barX = 320;
      const barY = 616;
      const barW = 640;
      const barH = 12;
      drawRoundedRect(ctx, barX, barY, barW, barH, 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fill();
      drawRoundedRect(ctx, barX, barY, Math.max(40, barW * spinNorm), barH, 6);
      ctx.fillStyle = isSlowing ? '#FBBF24' : '#6366F1';
      ctx.fill();
    } else {
      // STAGE 3: GRAND WINNER ANNOUNCEMENT CELEBRATION (7.1s -> 10.2s)
      const revT = t - 7.1;
      const popScale = Math.min(1, 0.88 + revT * 0.45);

      // Falling celebratory confetti ribbons
      for (const p of confetti) {
        const py = p.yStart + revT * p.vy;
        const px = p.x + Math.sin(revT * 2.5 + p.rotStart) * 18 + revT * p.vx * 0.35;
        if (py > -30 && py < height + 30) {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(p.rotStart + revT * p.rotSpeed);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = 0.88;
          ctx.fillRect(-p.sizeW / 2, -p.sizeH / 2, p.sizeW, p.sizeH);
          ctx.restore();
        }
      }

      // Main golden-bordered winner card
      const cardX = 56;
      const cardY = 104;
      const cardW = width - 112;
      const cardH = 564;

      ctx.save();
      ctx.translate(width / 2, cardY + cardH / 2);
      ctx.scale(popScale, popScale);
      ctx.translate(-width / 2, -(cardY + cardH / 2));

      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 30);
      const cardBg = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
      cardBg.addColorStop(0, '#141B3E');
      cardBg.addColorStop(0.5, '#0B1026');
      cardBg.addColorStop(1, '#080C1C');
      ctx.fillStyle = cardBg;
      ctx.fill();

      const borderGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      borderGrad.addColorStop(0, '#FDE68A');
      borderGrad.addColorStop(0.5, '#F59E0B');
      borderGrad.addColorStop(1, '#34D399');
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 3;
      ctx.stroke();

      // Left column: Winner details
      const leftX = cardX + 52;
      const leftW = 640;

      // Golden Winner Pill
      drawRoundedRect(ctx, leftX, cardY + 38, 392, 34, 17);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.font = '800 13px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText('CONGRATULATIONS · OFFICIAL GRAND PRIZE WINNER', leftX + 18, cardY + 56);

      // Winning Ticket Label + Huge Ticket Number
      ctx.font = '700 14px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#A1A1AA';
      ctx.fillText('WINNING TICKET NUMBER', leftX, cardY + 114);

      ctx.font = '900 62px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#FCD34D';
      ctx.fillText(truncateText(ctx, draw.winningTicketNumber, leftW), leftX, cardY + 166);

      // Winner Display Name
      ctx.font = '700 14px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#A1A1AA';
      ctx.fillText('VERIFIED PRIZE WINNER', leftX, cardY + 232);

      ctx.font = '800 44px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncateText(ctx, draw.winnerDisplayName, leftW), leftX, cardY + 280);

      // Prize Title & Value box
      drawRoundedRect(ctx, leftX, cardY + 332, leftW, 112, 18);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '700 13px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#6EE7B7';
      ctx.fillText('OFFICIAL PRIZE WON', leftX + 22, cardY + 358);

      ctx.font = '800 24px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncateText(ctx, draw.prizeTitle, leftW - 44), leftX + 22, cardY + 390);

      ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(
        `Value: ${formattedValue}  ·  Pool: ${draw.eligibleTicketCount.toLocaleString('en-PK')} Sold Tickets`,
        leftX + 22,
        cardY + 422
      );

      // Footer Draw Time Box
      drawRoundedRect(ctx, leftX, cardY + 462, leftW, 52, 14);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = '600 14px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#D4D4D8';
      ctx.fillText(`Verified Draw Time (PKT): ${formattedExecutedAt}`, leftX + 18, cardY + 493);

      // Right column: Framed Prize Photo
      const frameX = cardX + cardW - 436;
      const frameY = cardY + 54;
      const frameW = 384;
      const frameH = 384;

      drawRoundedRect(ctx, frameX, frameY, frameW, frameH, 24);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (prizeImg) {
        const pad = 16;
        const innerW = frameW - pad * 2;
        const innerH = frameH - pad * 2;
        const scaleImg = Math.min(innerW / prizeImg.width, innerH / prizeImg.height);
        const drawW = prizeImg.width * scaleImg;
        const drawH = prizeImg.height * scaleImg;
        const dx = frameX + pad + (innerW - drawW) / 2;
        const dy = frameY + pad + (innerH - drawH) / 2;

        ctx.save();
        drawRoundedRect(ctx, frameX + pad, frameY + pad, innerW, innerH, 16);
        ctx.clip();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(frameX + pad, frameY + pad, innerW, innerH);
        ctx.drawImage(prizeImg, dx, dy, drawW, drawH);
        ctx.restore();
      } else {
        ctx.textAlign = 'center';
        ctx.font = '800 54px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#FDE68A';
        ctx.fillText('WINNER', frameX + frameW / 2, frameY + frameH / 2 - 18);
        ctx.font = '700 22px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#E4E4E7';
        ctx.fillText(truncateText(ctx, prizeCode, frameW - 40), frameX + frameW / 2, frameY + frameH / 2 + 34);
      }

      // Badge under prize frame
      drawRoundedRect(ctx, frameX, frameY + frameH + 20, frameW, 72, 16);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = '800 13px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FDE68A';
      ctx.fillText('OFFICIAL DRAW RESULT SEALED', frameX + frameW / 2, frameY + frameH + 45);
      ctx.font = '700 15px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('Published in QismatDraw Winners Window', frameX + frameW / 2, frameY + frameH + 71);

      ctx.restore();
    }
  };

  return new Promise<File>((resolve, reject) => {
    let stopped = false;
    let rafId = 0;

    recorder.onerror = () => {
      if (stopped) return;
      stopped = true;
      window.cancelAnimationFrame(rafId);
      audioBundle.cleanup();
      videoStream.getTracks().forEach((tr) => tr.stop());
      reject(new Error('Video recorder encountered an error while creating the clip.'));
    };

    recorder.onstop = () => {
      audioBundle.cleanup();
      videoStream.getTracks().forEach((tr) => tr.stop());
      const finalMime = (recorder.mimeType || chosen.baseMime || 'video/webm').split(';')[0];
      const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: finalMime });
      if (blob.size === 0) {
        reject(new Error('Recorded announcement clip was empty.'));
        return;
      }
      const safeId = draw.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const file = new File([blob], `winner_announcement_${safeId}.${ext}`, {
        type: finalMime,
      });
      resolve(file);
    };

    // Draw initial frame before starting recorder
    drawFrame(0);
    try {
      recorder.start(250);
    } catch (err) {
      audioBundle.cleanup();
      videoStream.getTracks().forEach((tr) => tr.stop());
      reject(err instanceof Error ? err : new Error('Unable to start clip recording.'));
      return;
    }

    const startTime = performance.now();
    const tick = (nowTs: number) => {
      if (stopped) return;
      const elapsed = nowTs - startTime;
      drawFrame(elapsed);
      if (elapsed >= DURATION_MS) {
        stopped = true;
        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        } catch {
          // ignore
        }
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
  });
}

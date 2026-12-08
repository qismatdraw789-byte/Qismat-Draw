import { formatPkr, formatPktDateTime } from './formatters';
import type { DrawResult, Prize } from '../types/draw';

export interface WinnerCertificateInput {
  draw: DrawResult;
  winnerFullName: string;
  prize?: Prize | null;
  formatMoney?: (amountPkr: number) => string;
}

export interface GeneratedWinnerCertificate {
  pngDataUrl: string;
  pngBlob: Blob;
  pdfBlob: Blob;
  baseFilename: string;
}

const CERT_WIDTH = 1600;
const CERT_HEIGHT = 1132; // Exact A4 landscape proportion (297:210)

function sanitizeFilenameSegment(raw: string): string {
  return (
    (raw || 'winner')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'winner'
  );
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const clean = (src || '').trim();
    if (!clean) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!clean.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    const timer = window.setTimeout(() => resolve(null), 3500);
    img.onload = () => {
      window.clearTimeout(timer);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = clean;
  });
}

async function loadPrizeImageWithFallbacks(
  draw: DrawResult,
  prize?: Prize | null
): Promise<HTMLImageElement | null> {
  const candidates: string[] = [];
  const rawUrl = (prize?.imageUrl || draw.prizeImageUrl || '').trim();
  if (rawUrl) {
    candidates.push(rawUrl);
  }
  if (draw.prizeId) {
    candidates.push(`/api/public/prize/${encodeURIComponent(draw.prizeId)}/og-image.jpg`);
  }
  if (draw.id) {
    candidates.push(`/api/public/draw/${encodeURIComponent(draw.id)}/og-image.jpg`);
  }

  for (const url of candidates) {
    const loaded = await loadImageSafe(url);
    if (loaded) {
      // Verify canvas readback will not be tainted before accepting external images
      try {
        const probe = document.createElement('canvas');
        probe.width = 4;
        probe.height = 4;
        const pctx = probe.getContext('2d');
        if (pctx) {
          pctx.drawImage(loaded, 0, 0, 4, 4);
          probe.toDataURL('image/png');
          return loaded;
        }
      } catch {
        // External URL without CORS headers — fall through to same-origin proxy endpoint
      }
    }
  }
  return null;
}

function drawRoundedRectPath(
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

function fitTextWithEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let truncated = clean;
  while (truncated.length > 3 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = (text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        lines.push(fitTextWithEllipsis(ctx, rest, maxWidth));
        return lines;
      }
    }
  }
  lines.push(fitTextWithEllipsis(ctx, current, maxWidth));
  return lines.slice(0, maxLines);
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  startPx: number,
  minPx: number,
  fontWeight: string,
  fontFamily: string
): number {
  let size = startPx;
  while (size > minPx) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
  const finalStr = fitTextWithEllipsis(ctx, text, maxWidth);
  ctx.fillText(finalStr, x, y);
  return ctx.measureText(finalStr).width;
}

function drawCornerFiligree(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  right: number,
  bottom: number
) {
  ctx.save();
  const corners: Array<[number, number, number, number]> = [
    [left, top, 1, 1],
    [right, top, -1, 1],
    [left, bottom, 1, -1],
    [right, bottom, -1, -1],
  ];

  for (const [x, y, dx, dy] of corners) {
    // Outer L-bracket
    ctx.strokeStyle = '#C99A3B';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(x, y + dy * 58);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * 58, y);
    ctx.stroke();

    // Inner hairline accent bracket
    ctx.strokeStyle = '#E3C36B';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(x + dx * 12, y + dy * 42);
    ctx.lineTo(x + dx * 12, y + dy * 12);
    ctx.lineTo(x + dx * 42, y + dy * 12);
    ctx.stroke();

    // Corner gold diamond
    ctx.fillStyle = '#C99A3B';
    const dcx = x + dx * 12;
    const dcy = y + dy * 12;
    ctx.beginPath();
    ctx.moveTo(dcx, dcy - 6);
    ctx.lineTo(dcx + 6, dcy);
    ctx.lineTo(dcx, dcy + 6);
    ctx.lineTo(dcx - 6, dcy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawOfficialGoldSeal(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save();

  // Dual royal ribbons beneath seal
  const drawRibbon = (angleOffset: number) => {
    ctx.save();
    ctx.translate(cx, cy + radius * 0.42);
    ctx.rotate(angleOffset);
    const ribGrad = ctx.createLinearGradient(-22, 0, 22, 110);
    ribGrad.addColorStop(0, '#0E2E96');
    ribGrad.addColorStop(1, '#06154A');
    ctx.fillStyle = ribGrad;
    ctx.beginPath();
    ctx.moveTo(-21, 0);
    ctx.lineTo(21, 0);
    ctx.lineTo(21, 96);
    ctx.lineTo(0, 78);
    ctx.lineTo(-21, 96);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  };
  drawRibbon(-0.24);
  drawRibbon(0.24);

  // Seal shadow
  ctx.shadowColor = 'rgba(7, 24, 84, 0.22)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;

  // Starburst metallic gold outer seal
  const spikes = 32;
  const outerR = radius;
  const innerR = radius * 0.9;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / spikes - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const goldGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  goldGrad.addColorStop(0, '#F5DB8B');
  goldGrad.addColorStop(0.45, '#CFA03D');
  goldGrad.addColorStop(1, '#986C18');
  ctx.fillStyle = goldGrad;
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Royal navy medallion ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.78, 0, Math.PI * 2);
  ctx.fillStyle = '#091E6E';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#F5DC8E';
  ctx.stroke();

  // Dotted inner accent circle
  ctx.save();
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.68, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(245, 220, 142, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // Inner emerald core
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.46, 0, Math.PI * 2);
  ctx.fillStyle = '#065F46';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#A7F3D0';
  ctx.stroke();

  // Crisp white checkmark
  ctx.beginPath();
  ctx.moveTo(cx - radius * 0.17, cy + radius * 0.01);
  ctx.lineTo(cx - radius * 0.04, cy + radius * 0.14);
  ctx.lineTo(cx + radius * 0.19, cy - radius * 0.13);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Seal top & bottom lettering
  ctx.fillStyle = '#FDE68A';
  ctx.font = '800 11px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('OFFICIAL', cx, cy - radius * 0.58);
  ctx.fillText('VERIFIED', cx, cy + radius * 0.58);

  ctx.restore();
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Builds a spec-compliant single-page A4 Landscape PDF (PDF 1.4) wrapping
 * the high-resolution JPEG certificate image with exact byte-accurate xref offsets.
 */
function buildSinglePageA4LandscapePdfFromJpeg(
  jpegBytes: Uint8Array,
  imgWidth: number,
  imgHeight: number
): Blob {
  const encoder = new TextEncoder();
  const pageWidthPt = '841.89';
  const pageHeightPt = '595.28';
  const contentStream = `q\n${pageWidthPt} 0 0 ${pageHeightPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = encoder.encode(contentStream);

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };
  const pushAscii = (str: string) => pushBytes(encoder.encode(str));

  pushBytes(
    new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xff, 0xff, 0xff, 0xff, 0x0a,
    ])
  );

  const offsets: number[] = [0];

  offsets.push(offset);
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets.push(offset);
  pushAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets.push(offset);
  pushAscii(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt} ${pageHeightPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(offset);
  pushAscii(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushAscii('\nendstream\nendobj\n');

  offsets.push(offset);
  pushAscii(`5 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
  pushBytes(contentBytes);
  pushAscii('endstream\nendobj\n');

  const xrefOffset = offset;
  pushAscii(`xref\n0 ${offsets.length}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushAscii(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushAscii(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const totalSize = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const pdfBytes = new Uint8Array(totalSize);
  let cursor = 0;
  for (const chunk of chunks) {
    pdfBytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return new Blob([pdfBytes], { type: 'application/pdf' });
}

export async function generateWinnerCertificate(
  input: WinnerCertificateInput
): Promise<GeneratedWinnerCertificate> {
  const { draw, winnerFullName, prize, formatMoney = formatPkr } = input;
  const canvas = document.createElement('canvas');
  canvas.width = CERT_WIDTH;
  canvas.height = CERT_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize canvas for certificate generation.');
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => window.setTimeout(resolve, 400)),
    ]);
  }

  const [logoImg, prizeImg] = await Promise.all([
    loadImageSafe('/pwa-192x192.png?v=2'),
    loadPrizeImageWithFallbacks(draw, prize),
  ]);

  const centerX = CERT_WIDTH / 2;

  // 1. Royal Navy Outer Presentation Frame
  const outerGrad = ctx.createLinearGradient(0, 0, CERT_WIDTH, CERT_HEIGHT);
  outerGrad.addColorStop(0, '#071752');
  outerGrad.addColorStop(0.5, '#0D2989');
  outerGrad.addColorStop(1, '#061447');
  ctx.fillStyle = outerGrad;
  ctx.fillRect(0, 0, CERT_WIDTH, CERT_HEIGHT);

  // Subtle gold outer hairline border inside navy band
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, CERT_WIDTH - 40, CERT_HEIGHT - 40);

  // 2. Archival Ivory Inner Parchment Card
  const pad = 38;
  ctx.fillStyle = '#FDFBF6';
  ctx.fillRect(pad, pad, CERT_WIDTH - pad * 2, CERT_HEIGHT - pad * 2);

  // Warm soft gallery spotlight on parchment
  const glow = ctx.createRadialGradient(
    centerX,
    CERT_HEIGHT * 0.35,
    60,
    centerX,
    CERT_HEIGHT * 0.45,
    CERT_WIDTH * 0.62
  );
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
  glow.addColorStop(1, 'rgba(232, 222, 198, 0.36)');
  ctx.fillStyle = glow;
  ctx.fillRect(pad, pad, CERT_WIDTH - pad * 2, CERT_HEIGHT - pad * 2);

  // Subtle diagonal watermark security pattern across parchment
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad + 26, pad + 26, CERT_WIDTH - (pad + 26) * 2, CERT_HEIGHT - (pad + 26) * 2);
  ctx.clip();
  ctx.translate(centerX, CERT_HEIGHT / 2);
  ctx.rotate(-Math.PI / 10);
  ctx.fillStyle = 'rgba(11, 34, 122, 0.024)';
  ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let wy = -700; wy <= 700; wy += 160) {
    for (let wx = -900; wx <= 900; wx += 420) {
      ctx.fillText('QISMATDRAW OFFICIAL', wx, wy);
    }
  }
  ctx.restore();

  // Inner metallic gold double border & classical corner filigree
  ctx.strokeStyle = '#C99A3B';
  ctx.lineWidth = 3;
  ctx.strokeRect(56, 56, CERT_WIDTH - 112, CERT_HEIGHT - 112);

  ctx.strokeStyle = 'rgba(11, 34, 122, 0.16)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(68, 68, CERT_WIDTH - 136, CERT_HEIGHT - 136);

  drawCornerFiligree(ctx, 56, 56, CERT_WIDTH - 56, CERT_HEIGHT - 56);

  // 3. Executive Top Brand Header
  const logoSize = 62;
  const headerBrandW = 360;
  const logoX = centerX - headerBrandW / 2;
  const logoY = 92;

  ctx.save();
  drawRoundedRectPath(ctx, logoX, logoY, logoSize, logoSize, 15);
  ctx.fillStyle = '#04145E';
  ctx.fill();
  ctx.clip();
  if (logoImg) {
    ctx.drawImage(logoImg, logoX, logoY, logoSize, logoSize);
  } else {
    ctx.fillStyle = '#F5C451';
    ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Q', logoX + logoSize / 2, logoY + logoSize / 2 + 2);
  }
  ctx.restore();

  drawRoundedRectPath(ctx, logoX, logoY, logoSize, logoSize, 15);
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0B227A';
  ctx.font = '800 36px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('QismatDraw', logoX + logoSize + 16, logoY + 38);

  ctx.fillStyle = '#9A7426';
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('OFFICIAL VERIFIED LUCKY DRAW', logoX + logoSize + 18, logoY + 57);

  // Ornamental gold rule with center diamond
  ctx.strokeStyle = '#D4AF37';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(160, 178);
  ctx.lineTo(centerX - 18, 178);
  ctx.moveTo(centerX + 18, 178);
  ctx.lineTo(CERT_WIDTH - 160, 178);
  ctx.stroke();

  ctx.fillStyle = '#C99A3B';
  ctx.beginPath();
  ctx.moveTo(centerX, 170);
  ctx.lineTo(centerX + 8, 178);
  ctx.lineTo(centerX, 186);
  ctx.lineTo(centerX - 8, 178);
  ctx.closePath();
  ctx.fill();

  // Grand Certificate Title
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0B227A';
  ctx.font = '800 50px Georgia, "Times New Roman", serif';
  ctx.fillText('CERTIFICATE OF WINNING', centerX, 242);

  // 4. Main Two-Column Executive Showcase
  const leftX = 114;
  const leftW = 842;

  // "PROUDLY PRESENTED TO"
  ctx.textAlign = 'left';
  ctx.fillStyle = '#9A7426';
  ctx.font = '800 14px "DM Sans", system-ui, sans-serif';
  ctx.fillText('PROUDLY PRESENTED TO', leftX, 304);

  // Winner Full Name (Grand Serif)
  const cleanWinnerName = (winnerFullName || draw.winnerDisplayName || 'Verified Winner').trim();
  ctx.fillStyle = '#090D1F';
  const renderedNameW = drawFittedText(
    ctx,
    cleanWinnerName,
    leftX,
    370,
    leftW,
    58,
    32,
    '800',
    'Georgia, "Times New Roman", serif'
  );

  // Gold accent bar under winner name
  const barW = Math.min(leftW, Math.max(260, renderedNameW + 24));
  const nameBarGrad = ctx.createLinearGradient(leftX, 386, leftX + barW, 386);
  nameBarGrad.addColorStop(0, '#C99A3B');
  nameBarGrad.addColorStop(0.65, '#E5C76B');
  nameBarGrad.addColorStop(1, 'rgba(201, 154, 59, 0)');
  ctx.fillStyle = nameBarGrad;
  ctx.fillRect(leftX, 388, barW, 3.5);

  // Citation sentence
  ctx.fillStyle = '#475569';
  ctx.font = '500 19px "DM Sans", system-ui, sans-serif';
  const citationLines = wrapTextLines(
    ctx,
    'In official recognition of winning the verified live prize draw conducted on QismatDraw.',
    leftW,
    2
  );
  citationLines.forEach((line, idx) => {
    ctx.fillText(line, leftX, 430 + idx * 27);
  });

  // Clean Executive Award Details Panel (Left Column)
  const detailsY = 486;
  const detailsH = 312;
  drawRoundedRectPath(ctx, leftX, detailsY, leftW, detailsH, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1.75;
  ctx.strokeStyle = '#E5DEC9';
  ctx.stroke();

  // Left accent bar inside details card
  ctx.save();
  drawRoundedRectPath(ctx, leftX, detailsY, leftW, detailsH, 20);
  ctx.clip();
  ctx.fillStyle = '#0B227A';
  ctx.fillRect(leftX, detailsY, 8, detailsH);
  ctx.restore();

  const innerX = leftX + 34;
  const innerW = leftW - 64;

  // Top section of Details Card: Prize Awarded + Value
  ctx.fillStyle = '#64748B';
  ctx.font = '700 13px "DM Sans", system-ui, sans-serif';
  ctx.fillText('OFFICIAL PRIZE AWARDED', innerX, detailsY + 38);

  ctx.fillStyle = '#090D1F';
  drawFittedText(
    ctx,
    draw.prizeTitle,
    innerX,
    detailsY + 76,
    innerW,
    30,
    20,
    '800',
    '"Plus Jakarta Sans", system-ui, sans-serif'
  );

  // Prize value pill + category
  const formattedPrizeVal = formatMoney(draw.prizeValuePkr);
  const prizeSubLine = [
    `Prize Value: ${formattedPrizeVal}`,
    prize?.category ? prize.category : '',
    prize?.code ? `Campaign ${prize.code}` : '',
  ]
    .filter(Boolean)
    .join('   ·   ');
  ctx.fillStyle = '#047857';
  ctx.font = '700 17px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(fitTextWithEllipsis(ctx, prizeSubLine, innerW), innerX, detailsY + 109);

  // Horizontal divider
  ctx.strokeStyle = '#EFE9DA';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(innerX, detailsY + 136);
  ctx.lineTo(leftX + leftW - 30, detailsY + 136);
  ctx.stroke();

  // 2x2 Key Draw Facts Grid (Winning Ticket, Draw Date, Verified Pool, Status)
  const colA = innerX;
  const colB = innerX + innerW * 0.52;
  const colAW = innerW * 0.48;
  const colBW = innerW * 0.48;

  // Row 1 Col A: Winning Ticket
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('WINNING TICKET NUMBER', colA, detailsY + 170);

  ctx.fillStyle = '#065F46';
  ctx.font = '800 26px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(fitTextWithEllipsis(ctx, draw.winningTicketNumber, colAW), colA, detailsY + 204);

  // Row 1 Col B: Draw Date
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('OFFICIAL DRAW DATE', colB, detailsY + 170);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitTextWithEllipsis(ctx, formatPktDateTime(draw.executedAt), colBW),
    colB,
    detailsY + 202
  );

  // Row 2 Col A: Verified Draw Pool
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('CONFIRMED DRAW POOL', colA, detailsY + 252);

  ctx.fillStyle = '#1E293B';
  ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    `${draw.eligibleTicketCount.toLocaleString('en-PK')} Verified Tickets`,
    colA,
    detailsY + 280
  );

  // Row 2 Col B: Draw Verification Code (clean compact ID — NOT an ugly wall of 3 raw hashes!)
  const shortVerificationCode = (draw.auditDigest || draw.id || '')
    .trim()
    .slice(0, 16)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1-');
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('VERIFICATION CODE', colB, detailsY + 252);

  ctx.fillStyle = '#0B227A';
  ctx.font = '700 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(
    fitTextWithEllipsis(ctx, shortVerificationCode || 'VERIFIED', colBW),
    colB,
    detailsY + 280
  );

  // 5. Right Column: Luxury Framed Prize Photo Showcase
  const photoCardX = 994;
  const photoCardY = 286;
  const photoCardW = 492;
  const photoCardH = 512;

  ctx.save();
  ctx.shadowColor = 'rgba(11, 34, 122, 0.12)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  drawRoundedRectPath(ctx, photoCardX, photoCardY, photoCardW, photoCardH, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  drawRoundedRectPath(ctx, photoCardX, photoCardY, photoCardW, photoCardH, 24);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#D4AF37';
  ctx.stroke();

  // Inner Studio Photo Well (4:3 framing matching Win window!)
  const imgPad = 18;
  const imgBoxX = photoCardX + imgPad;
  const imgBoxY = photoCardY + imgPad;
  const imgBoxW = photoCardW - imgPad * 2;
  const imgBoxH = 356;

  ctx.save();
  drawRoundedRectPath(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  const wellGrad = ctx.createLinearGradient(imgBoxX, imgBoxY, imgBoxX, imgBoxY + imgBoxH);
  wellGrad.addColorStop(0, '#F8FAFC');
  wellGrad.addColorStop(1, '#F1F5F9');
  ctx.fillStyle = wellGrad;
  ctx.fill();
  ctx.clip();

  if (prizeImg) {
    // Aspect-ratio-preserving contain fit with clean breathing padding
    const innerPad = 10;
    const availW = imgBoxW - innerPad * 2;
    const availH = imgBoxH - innerPad * 2;
    const imgRatio = prizeImg.naturalWidth / prizeImg.naturalHeight;
    const boxRatio = availW / availH;

    let drawW = availW;
    let drawH = availH;
    if (imgRatio > boxRatio) {
      drawH = availW / imgRatio;
    } else {
      drawW = availH * imgRatio;
    }
    const drawX = imgBoxX + (imgBoxW - drawW) / 2;
    const drawY = imgBoxY + (imgBoxH - drawH) / 2;
    ctx.drawImage(prizeImg, drawX, drawY, drawW, drawH);
  } else {
    // Elegant fallback medallion if prize image unavailable
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(imgBoxX + imgBoxW / 2, imgBoxY + imgBoxH / 2 - 12, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B227A';
    ctx.font = '800 40px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', imgBoxX + imgBoxW / 2, imgBoxY + imgBoxH / 2 - 10);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#475569';
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(
      fitTextWithEllipsis(ctx, draw.prizeTitle, imgBoxW - 48),
      imgBoxX + imgBoxW / 2,
      imgBoxY + imgBoxH / 2 + 74
    );
  }
  ctx.restore();

  // Subtle hairline frame around photo well
  drawRoundedRectPath(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Overlapping emerald "OFFICIAL WINNER PRIZE" ribbon pill (echoing Win window!)
  const pillW = 216;
  const pillH = 34;
  const pillX = photoCardX + (photoCardW - pillW) / 2;
  const pillY = imgBoxY + imgBoxH - pillH / 2;
  drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 17);
  ctx.fillStyle = '#065F46';
  ctx.fill();
  ctx.strokeStyle = '#F5DC8E';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 12px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('★  OFFICIAL PRIZE  ★', photoCardX + photoCardW / 2, pillY + 21);

  // Caption beneath Prize Photo inside Showcase Card
  ctx.textAlign = 'center';
  ctx.fillStyle = '#090D1F';
  ctx.font = '800 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitTextWithEllipsis(ctx, draw.prizeTitle, photoCardW - 44),
    photoCardX + photoCardW / 2,
    photoCardY + photoCardH - 62
  );

  ctx.fillStyle = '#047857';
  ctx.font = '800 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitTextWithEllipsis(ctx, formattedPrizeVal, photoCardW - 44),
    photoCardX + photoCardW / 2,
    photoCardY + photoCardH - 26
  );

  // 6. Formal Authority Footer (Signature · Official Seal · Date & Registry)
  const footerDividerY = 838;
  ctx.strokeStyle = '#E6DEC8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(114, footerDividerY);
  ctx.lineTo(CERT_WIDTH - 114, footerDividerY);
  ctx.stroke();

  // Left: Signature Block
  const sigCenterX = 330;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0B227A';
  ctx.font = 'italic 700 32px Georgia, "Times New Roman", serif';
  ctx.fillText('QismatDraw Board', sigCenterX, 944);

  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sigCenterX - 165, 962);
  ctx.lineTo(sigCenterX + 165, 962);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('AUTHORIZED DRAW AUTHORITY', sigCenterX, 986);
  ctx.fillStyle = '#64748B';
  ctx.font = '600 12px "DM Sans", system-ui, sans-serif';
  ctx.fillText('QismatDraw Verified Prize Operations', sigCenterX, 1006);

  // Center: Official Gold Starburst Seal with Ribbons
  drawOfficialGoldSeal(ctx, centerX, 932, 76);

  // Right: Certification & Issue Details Block
  const rightSigX = CERT_WIDTH - 330;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    fitTextWithEllipsis(ctx, formatPktDateTime(draw.executedAt), 330),
    rightSigX,
    944
  );

  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rightSigX - 165, 962);
  ctx.lineTo(rightSigX + 165, 962);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '800 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('OFFICIAL DRAW CERTIFICATION', rightSigX, 986);
  ctx.fillStyle = '#64748B';
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`Certificate Ref: ${draw.winningTicketNumber}`, rightSigX, 1006);

  // Quiet bottom archival line
  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 11px "DM Sans", system-ui, sans-serif';
  ctx.fillText(
    `QismatDraw Official Winner Certificate  ·  Tamper-Evident Verified Draw Record  ·  Issued ${formatPktDateTime(new Date().toISOString())}`,
    centerX,
    CERT_HEIGHT - 74
  );

  // Export high-resolution PNG and embedded-JPEG A4 Landscape PDF
  const pngDataUrl = canvas.toDataURL('image/png');
  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode certificate PNG.'))),
      'image/png'
    );
  });

  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const jpegBase64 = jpegDataUrl.split(',')[1] || '';
  const jpegBytes = base64ToUint8Array(jpegBase64);
  const pdfBlob = buildSinglePageA4LandscapePdfFromJpeg(jpegBytes, CERT_WIDTH, CERT_HEIGHT);

  const safeTicket = sanitizeFilenameSegment(draw.winningTicketNumber);
  const safeName = sanitizeFilenameSegment(cleanWinnerName);
  const baseFilename = `QismatDraw-Certificate-${safeTicket}-${safeName}`;

  return {
    pngDataUrl,
    pngBlob,
    pdfBlob,
    baseFilename,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

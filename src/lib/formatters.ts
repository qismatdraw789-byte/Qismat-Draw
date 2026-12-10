import type { Timestamp } from 'firebase/firestore';

export function formatPkr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `PKR ${safe.toLocaleString('en-PK')}`;
}

export function formatPkrCompact(amount: number): string {
  if (amount >= 10000000) {
    return `PKR ${(amount / 10000000).toFixed(2)} Cr`;
  }
  if (amount >= 100000) {
    return `PKR ${(amount / 100000).toFixed(2)} Lac`;
  }
  return formatPkr(amount);
}

export function formatPktDateTime(value: string | Timestamp | Date | undefined | null): string {
  if (!value) return 'Pending Schedule';
  let date: Date;
  if (typeof value === 'string') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof (value as Timestamp).toDate === 'function') {
    date = (value as Timestamp).toDate();
  } else {
    return 'Pending Schedule';
  }
  if (Number.isNaN(date.getTime())) return 'Pending Schedule';
  return new Intl.DateTimeFormat('en-PK', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  }).format(date) + ' PKT';
}

function resolveDateValue(value: string | Timestamp | Date | undefined | null): Date | null {
  if (!value) return null;
  let date: Date;
  if (typeof value === 'string') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof (value as Timestamp).toDate === 'function') {
    date = (value as Timestamp).toDate();
  } else {
    return null;
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatPktDate(value: string | Timestamp | Date | undefined | null): string {
  const date = resolveDateValue(value);
  if (!date) return 'Pending Date';
  return new Intl.DateTimeFormat('en-PK', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  }).format(date);
}

export function formatPktTime(value: string | Timestamp | Date | undefined | null): string {
  const date = resolveDateValue(value);
  if (!date) return 'Pending Time';
  return (
    new Intl.DateTimeFormat('en-PK', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Karachi',
    }).format(date) + ' PKT'
  );
}

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function isoToPktDateAndTime(iso: string | undefined | null): { date: string; time: string } {
  const base = resolveDateValue(iso) || new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pkt = new Date(base.getTime() + PKT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${pkt.getUTCFullYear()}-${pad(pkt.getUTCMonth() + 1)}-${pad(pkt.getUTCDate())}`;
  const time = `${pad(pkt.getUTCHours())}:${pad(pkt.getUTCMinutes())}`;
  return { date, time };
}

export function pktDateAndTimeToIso(dateStr: string, timeStr: string): string | null {
  const dateMatch = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = timeStr.trim().match(/^(\d{2}):(\d{2})$/);
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - PKT_OFFSET_MS;
  const result = new Date(utcMs);
  if (Number.isNaN(result.getTime())) return null;
  return result.toISOString();
}

/**
 * Automatically schedules a lucky draw for 1 week (7 calendar days) later at 8:00 PM PKT (15:00 UTC)
 * when all tickets for a prize are sold out.
 */
export function computeNextCalendarDayDrawIso(fromDate: Date = new Date()): string {
  const pktNow = new Date(fromDate.getTime() + PKT_OFFSET_MS);
  const nextWeekPktDay = new Date(
    Date.UTC(
      pktNow.getUTCFullYear(),
      pktNow.getUTCMonth(),
      pktNow.getUTCDate() + 7,
      20, // 8:00 PM PKT
      0,
      0,
      0
    )
  );
  const utcScheduled = new Date(nextWeekPktDay.getTime() - PKT_OFFSET_MS);
  return utcScheduled.toISOString();
}

export function maskDisplayName(name: string): string {
  const clean = name.trim();
  if (clean.length < 2) return 'Participant';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) {
    return parts[0].length > 2 ? `${parts[0].slice(0, 2)}***` : parts[0];
  }
  const masked = `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`;
  return masked.length >= 2 ? masked : 'Participant';
}

export function formatTicketNumber(code: string, seq: number): string {
  const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'DRAW';
  const padded = String(seq).padStart(4, '0');
  return `QD-${cleanCode}-${padded}`;
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function downloadCsvReport(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function normalizeCallingNumberDigits(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('03')) {
    digits = `92${digits.slice(1)}`;
  }
  return digits;
}

export function phoneToAuthEmail(rawPhone: string): string {
  const digits = normalizeCallingNumberDigits(rawPhone);
  return `phone.${digits}@phone.qismatdraw.app`;
}

export function isSyntheticPhoneAuthEmail(email: string | undefined | null): boolean {
  return Boolean(email && email.toLowerCase().endsWith('@phone.qismatdraw.app'));
}

export function isDevPreviewOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.startsWith('ais-dev-');
}

export function isAiStudioPreviewOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host.startsWith('ais-dev-') || host.startsWith('ais-pre-');
}

const PUBLIC_SHARE_ORIGIN_STORAGE_KEY = 'qismatdraw_public_share_origin';

export function normalizeCustomPublicOrigin(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function getSavedPublicShareOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeCustomPublicOrigin(
      window.localStorage.getItem(PUBLIC_SHARE_ORIGIN_STORAGE_KEY)
    );
  } catch {
    return '';
  }
}

export function setSavedPublicShareOrigin(origin: string): string {
  const normalized = normalizeCustomPublicOrigin(origin);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(PUBLIC_SHARE_ORIGIN_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(PUBLIC_SHARE_ORIGIN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return normalized;
}

export function sanitizeSharedPrizeId(raw: string | null | undefined): string {
  if (!raw) return '';
  let decoded = raw.trim();
  if (/%[0-9a-fA-F]{2}/.test(decoded)) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Keep raw string if malformed percent-encoding
    }
  }
  const firstToken = decoded.replace(/&amp;/gi, '&').split(/[\s/?#&=]/)[0] || '';
  const cleaned = firstToken.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned;
}

const DEFAULT_MOBILE_BACKEND_FALLBACK_ORIGIN =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_MOBILE_API_ORIGIN || '').trim() ||
  'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app';

export function getPublicAppOrigin(
  useSharedPreviewOrigin = false,
  customPublicOrigin?: string
): string {
  const cleanCustom = normalizeCustomPublicOrigin(customPublicOrigin);
  if (cleanCustom) {
    return cleanCustom;
  }
  const fallbackRemoteOrigin =
    normalizeCustomPublicOrigin(DEFAULT_MOBILE_BACKEND_FALLBACK_ORIGIN) ||
    'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app';
  if (typeof window === 'undefined') return fallbackRemoteOrigin;
  const rawOrigin = window.location.origin;
  const isValidHttpOrigin =
    typeof rawOrigin === 'string' &&
    rawOrigin !== 'null' &&
    (rawOrigin.startsWith('https://') || rawOrigin.startsWith('http://'));
  if (!isValidHttpOrigin) {
    return getSavedPublicShareOrigin() || fallbackRemoteOrigin;
  }
  const host = window.location.hostname.toLowerCase();
  const isCapacitorNative = (() => {
    try {
      const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
      if (cap?.isNativePlatform?.()) return true;
      const plat = (cap?.getPlatform?.() || '').toLowerCase();
      return plat === 'android' || plat === 'ios';
    } catch {
      return false;
    }
  })();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  const isVirtualNativeLocalhost = isLocalHost && (isCapacitorNative || window.location.port !== '3000');
  const isPreviewOrLocal =
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-') ||
    isLocalHost;
  if (isPreviewOrLocal) {
    const saved = getSavedPublicShareOrigin();
    if (saved) {
      try {
        const savedHost = new URL(saved).hostname.toLowerCase();
        if (!savedHost.startsWith('ais-dev-') && !savedHost.startsWith('ais-pre-') && savedHost !== 'localhost' && savedHost !== '127.0.0.1') {
          return saved;
        }
      } catch {
        // Ignore invalid saved URL
      }
    }
  }
  if (isVirtualNativeLocalhost || isCapacitorNative) {
    return getSavedPublicShareOrigin() || fallbackRemoteOrigin;
  }
  if (useSharedPreviewOrigin && host.startsWith('ais-dev-')) {
    return rawOrigin.replace('://ais-dev-', '://ais-pre-');
  }
  return rawOrigin;
}

export function buildCampaignShareUrl(
  prizeId: string,
  useSharedPreviewOrigin = false,
  customPublicOrigin?: string
): string {
  const base = getPublicAppOrigin(useSharedPreviewOrigin, customPublicOrigin);
  const cleanPrizeId = sanitizeSharedPrizeId(prizeId);
  try {
    const url = new URL(base);
    // Root-path ?prize=<id> always resolves cleanly on every host, proxy, and PWA without subpath rewrites or '&' mangling
    url.pathname = '/';
    url.search = '';
    url.hash = '';
    if (cleanPrizeId) {
      url.searchParams.set('prize', cleanPrizeId);
    }
    return url.toString();
  } catch {
    return cleanPrizeId
      ? `https://qismatdraw.app/?prize=${encodeURIComponent(cleanPrizeId)}`
      : 'https://qismatdraw.app/';
  }
}

export function buildWinnerShareUrl(
  drawId: string,
  useSharedPreviewOrigin = false,
  customPublicOrigin?: string
): string {
  const base = getPublicAppOrigin(useSharedPreviewOrigin, customPublicOrigin);
  const cleanDrawId = sanitizeSharedPrizeId(drawId);
  try {
    const url = new URL(base);
    url.pathname = '/';
    url.search = '';
    url.hash = '';
    url.searchParams.set('section', 'winners');
    if (cleanDrawId) {
      url.searchParams.set('draw', cleanDrawId);
    }
    return url.toString();
  } catch {
    return cleanDrawId
      ? `https://qismatdraw.app/?section=winners&draw=${encodeURIComponent(cleanDrawId)}`
      : 'https://qismatdraw.app/?section=winners';
  }
}

export function extractDeepLinkParams(
  search: string,
  hash: string,
  pathname = ''
): {
  prizeParam: string | null;
  drawParam: string | null;
  sectionParam: string | null;
  authModeParam: string | null;
  oobCodeParam: string | null;
  safepayStatusParam: string | null;
  safepayOrderIdParam: string | null;
  safepayTrackerParam: string | null;
  cleanedSearch: string;
} {
  const normalizeQuery = (raw: string) => {
    let cleaned = raw.replace(/^\?/, '').replace(/&amp;/gi, '&');
    // Handle fully or partially encoded '&' (%26) and '=' (%3D) produced by redirects / in-app browsers
    if (cleaned && /%(?:26|3[dD]|3[fF])/.test(cleaned)) {
      try {
        const decoded = decodeURIComponent(cleaned).replace(/&amp;/gi, '&');
        if (decoded.includes('=')) {
          cleaned = decoded;
        }
      } catch {
        cleaned = cleaned.replace(/%26/gi, '&').replace(/%3D/gi, '=');
      }
    }
    return cleaned;
  };

  const extractPathPrize = (rawPath: string): string | undefined => {
    const cleanPath = rawPath.split('?')[0].replace(/\/+$/, '');
    const prizePathMatch = cleanPath.match(/^\/(?:p|prize|campaign|share)\/([^/?#]+)$/i);
    if (prizePathMatch?.[1]) {
      try {
        return decodeURIComponent(prizePathMatch[1]);
      } catch {
        return prizePathMatch[1];
      }
    }
    return undefined;
  };

  const extractPathDraw = (rawPath: string): string | undefined => {
    const cleanPath = rawPath.split('?')[0].replace(/\/+$/, '');
    const drawPathMatch = cleanPath.match(/^\/(?:w|winner|draw)\/([^/?#]+)$/i);
    if (drawPathMatch?.[1]) {
      try {
        return decodeURIComponent(drawPathMatch[1]);
      } catch {
        return drawPathMatch[1];
      }
    }
    return undefined;
  };

  const searchParams = new URLSearchParams(normalizeQuery(search));
  let prizeParam = searchParams.get('prize') || searchParams.get('campaign');
  let drawParam = searchParams.get('draw') || searchParams.get('winner');
  let sectionParam = searchParams.get('section');
  const downloadParam = searchParams.get('download');
  if (!sectionParam && (downloadParam === 'app' || downloadParam === '1' || downloadParam === 'true' || downloadParam === 'android' || downloadParam === 'ios')) {
    sectionParam = 'download';
  }
  let authModeParam = searchParams.get('mode');
  let oobCodeParam = searchParams.get('oobCode');
  let safepayStatusParam = searchParams.get('safepay_status');
  let safepayOrderIdParam = searchParams.get('order_id');
  let safepayTrackerParam = searchParams.get('tracker') || searchParams.get('beacon');

  // Recognize dedicated mobile app download paths (/download, /download-app, /app)
  if (pathname && !sectionParam) {
    const cleanPath = pathname.split('?')[0].replace(/\/+$/, '').toLowerCase();
    if (cleanPath === '/download' || cleanPath === '/download-app' || cleanPath === '/app') {
      sectionParam = 'download';
    }
  }

  // If a redirect left a nested return_url parameter, recover prize/draw/section from inside it as fallback
  const nestedReturnUrl = searchParams.get('return_url');
  if (nestedReturnUrl && (!prizeParam || !drawParam || !sectionParam)) {
    try {
      const parsedReturn = new URL(nestedReturnUrl);
      if (!prizeParam) {
        prizeParam =
          parsedReturn.searchParams.get('prize') ||
          parsedReturn.searchParams.get('campaign') ||
          extractPathPrize(parsedReturn.pathname) ||
          null;
      }
      if (!drawParam) {
        drawParam =
          parsedReturn.searchParams.get('draw') ||
          parsedReturn.searchParams.get('winner') ||
          extractPathDraw(parsedReturn.pathname) ||
          null;
      }
      if (!sectionParam) {
        sectionParam = parsedReturn.searchParams.get('section');
      }
    } catch {
      // Ignore malformed return_url
    }
  }

  // Support clean path-based share links such as /p/<prizeId> or /w/<drawId>
  if (pathname && !prizeParam) {
    const pathPrize = extractPathPrize(pathname);
    if (pathPrize) prizeParam = pathPrize;
  }
  if (pathname && !drawParam) {
    const pathDraw = extractPathDraw(pathname);
    if (pathDraw) drawParam = pathDraw;
  }

  if (
    hash &&
    (!prizeParam ||
      !drawParam ||
      !sectionParam ||
      !authModeParam ||
      !oobCodeParam ||
      !safepayStatusParam ||
      !safepayOrderIdParam ||
      !safepayTrackerParam)
  ) {
    const rawHash = hash.startsWith('#') ? hash.slice(1) : hash;
    const queryIdx = rawHash.indexOf('?');
    const hashPathPart = queryIdx >= 0 ? rawHash.slice(0, queryIdx) : rawHash;
    if (hashPathPart.startsWith('/')) {
      const cleanHashPath = hashPathPart.replace(/\/+$/, '').toLowerCase();
      if (!sectionParam && (cleanHashPath === '/download' || cleanHashPath === '/download-app' || cleanHashPath === '/app')) {
        sectionParam = 'download';
      }
      if (!prizeParam) {
        const hashPrize = extractPathPrize(hashPathPart);
        if (hashPrize) prizeParam = hashPrize;
      }
      if (!drawParam) {
        const hashDraw = extractPathDraw(hashPathPart);
        if (hashDraw) drawParam = hashDraw;
      }
    }
    const rawHashQuery = queryIdx >= 0 ? rawHash.slice(queryIdx + 1) : rawHash;
    const hashQuery = normalizeQuery(rawHashQuery);
    if (hashQuery.includes('=')) {
      const hashParams = new URLSearchParams(hashQuery);
      if (!prizeParam) prizeParam = hashParams.get('prize') || hashParams.get('campaign');
      if (!drawParam) drawParam = hashParams.get('draw') || hashParams.get('winner');
      if (!sectionParam) sectionParam = hashParams.get('section');
      if (!sectionParam && hashParams.get('download')) sectionParam = 'download';
      if (!authModeParam) authModeParam = hashParams.get('mode');
      if (!oobCodeParam) oobCodeParam = hashParams.get('oobCode');
      if (!safepayStatusParam) safepayStatusParam = hashParams.get('safepay_status');
      if (!safepayOrderIdParam) safepayOrderIdParam = hashParams.get('order_id');
      if (!safepayTrackerParam) {
        safepayTrackerParam = hashParams.get('tracker') || hashParams.get('beacon');
      }
    }
  }

  searchParams.delete('ref');
  searchParams.delete('invite');
  if (prizeParam) {
    const cleanPrize = sanitizeSharedPrizeId(prizeParam);
    prizeParam = cleanPrize || null;
    searchParams.delete('prize');
    searchParams.delete('campaign');
  }
  if (drawParam) {
    const cleanDraw = sanitizeSharedPrizeId(drawParam);
    drawParam = cleanDraw || null;
    searchParams.delete('draw');
    searchParams.delete('winner');
  }
  if (sectionParam) {
    sectionParam = sectionParam.trim().toLowerCase() || null;
    searchParams.delete('section');
  }
  if (authModeParam) searchParams.delete('mode');
  if (oobCodeParam) searchParams.delete('oobCode');
  if (safepayStatusParam) {
    safepayStatusParam = safepayStatusParam.trim().toLowerCase();
    searchParams.delete('safepay_status');
  }
  if (safepayOrderIdParam) {
    safepayOrderIdParam = safepayOrderIdParam.trim();
    searchParams.delete('order_id');
  }
  if (safepayTrackerParam) {
    safepayTrackerParam = safepayTrackerParam.trim();
    searchParams.delete('tracker');
    searchParams.delete('beacon');
  }

  return {
    prizeParam,
    drawParam,
    sectionParam,
    authModeParam,
    oobCodeParam,
    safepayStatusParam,
    safepayOrderIdParam,
    safepayTrackerParam,
    cleanedSearch: searchParams.toString(),
  };
}

export function extractPasswordResetCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('oobCode=')) {
    try {
      const parsed = new URL(trimmed);
      const fromUrl = parsed.searchParams.get('oobCode');
      if (fromUrl) return fromUrl.trim();
    } catch {
      const match = trimmed.match(/[?&]oobCode=([^&#\s]+)/);
      if (match?.[1]) {
        return decodeURIComponent(match[1]).trim();
      }
    }
  }
  return trimmed;
}

function trySyncExecCommandCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const activeBefore = document.activeElement as HTMLElement | null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  // Keep inside viewport with tiny size + near-zero opacity so iOS Safari & in-app WebViews permit selection/copy
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '2px';
  textarea.style.height = '2px';
  textarea.style.padding = '0';
  textarea.style.border = '0';
  textarea.style.outline = 'none';
  textarea.style.boxShadow = 'none';
  textarea.style.background = 'transparent';
  textarea.style.opacity = '0.01';
  textarea.style.fontSize = '16px';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  let copied = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    copied = document.execCommand('copy');
    if (!copied && typeof window !== 'undefined' && window.getSelection) {
      const range = document.createRange();
      range.selectNodeContents(textarea);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
        textarea.setSelectionRange(0, text.length);
        copied = document.execCommand('copy');
        selection.removeAllRanges();
      }
    }
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
    if (activeBefore && typeof activeBefore.focus === 'function') {
      try {
        activeBefore.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration issues
      }
    }
  }
  return copied;
}

export async function copyTextToClipboard(
  text: string,
  fallbackInput?: HTMLInputElement | null
): Promise<boolean> {
  if (!text) return false;
  // 1. Try synchronous execCommand FIRST while user-activation gesture is active
  let syncCopied = trySyncExecCommandCopy(text);

  // 2. If a visible input element is provided and hidden textarea copy failed, copy directly from the visible input
  if (!syncCopied && fallbackInput && typeof document !== 'undefined') {
    try {
      fallbackInput.focus({ preventScroll: true });
      fallbackInput.select();
      fallbackInput.setSelectionRange(0, fallbackInput.value.length);
      syncCopied = document.execCommand('copy');
    } catch {
      syncCopied = false;
    }
  }

  // 3. Also attempt modern async Clipboard API when available
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return syncCopied;
    }
  }
  return syncCopied;
}




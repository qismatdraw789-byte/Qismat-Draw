import type {
  AppFontStylePreset,
  PaymentSettings,
  TicketPriceFontFamily,
  TicketPriceFontWeight,
  TicketPriceSize,
} from '../types/draw';

export const DEFAULT_TICKET_PRICE_COLOR = '#FF4D4D';
export const DEFAULT_BUY_BUTTON_COLOR = '#312ECB';
export const DEFAULT_TICKET_PRICE_FONT_FAMILY: TicketPriceFontFamily = 'mono';
export const DEFAULT_TICKET_PRICE_FONT_WEIGHT: TicketPriceFontWeight = 'black';
export const DEFAULT_TICKET_PRICE_ITALIC = false;
export const DEFAULT_TICKET_PRICE_SIZE: TicketPriceSize = 'normal';
export const DEFAULT_APP_FONT_STYLE: AppFontStylePreset = 'default';

export const TICKET_PRICE_COLOR_PRESETS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#FF4D4D', label: 'Bright Red (Default)' },
  { hex: '#FCD34D', label: 'Gold Amber' },
  { hex: '#FFFFFF', label: 'Crisp White' },
  { hex: '#34D399', label: 'Emerald Mint' },
  { hex: '#22D3EE', label: 'Electric Cyan' },
  { hex: '#FB7185', label: 'Coral Rose' },
  { hex: '#FB923C', label: 'Warm Orange' },
  { hex: '#A3E635', label: 'Vibrant Lime' },
];

export const BUY_BUTTON_COLOR_PRESETS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#312ECB', label: 'Royal Indigo (Default)' },
  { hex: '#065F46', label: 'Deep Emerald' },
  { hex: '#18181B', label: 'Obsidian Dark' },
  { hex: '#DC2626', label: 'Crimson Red' },
  { hex: '#0369A1', label: 'Ocean Cobalt' },
  { hex: '#6D28D9', label: 'Imperial Violet' },
];

export const TICKET_PRICE_FONT_FAMILY_OPTIONS: ReadonlyArray<{
  value: TicketPriceFontFamily;
  label: string;
  description: string;
}> = [
  { value: 'mono', label: 'Tabular Mono', description: 'JetBrains Mono (Default)' },
  { value: 'sans', label: 'Clean Sans', description: 'DM Sans' },
  { value: 'display', label: 'Geometric Display', description: 'Plus Jakarta Sans' },
  { value: 'serif', label: 'Luxury Serif', description: 'Playfair Display' },
  { value: 'condensed', label: 'Bold Condensed', description: 'Oswald Ticket Style' },
];

export const TICKET_PRICE_FONT_WEIGHT_OPTIONS: ReadonlyArray<{
  value: TicketPriceFontWeight;
  label: string;
}> = [
  { value: 'semibold', label: 'SemiBold (600)' },
  { value: 'bold', label: 'Bold (700)' },
  { value: 'extrabold', label: 'ExtraBold (800)' },
  { value: 'black', label: 'Black (900)' },
];

export const TICKET_PRICE_SIZE_OPTIONS: ReadonlyArray<{
  value: TicketPriceSize;
  label: string;
}> = [
  { value: 'normal', label: 'Standard' },
  { value: 'large', label: 'Large Highlight' },
];

export const APP_FONT_STYLE_OPTIONS: ReadonlyArray<{
  value: AppFontStylePreset;
  label: string;
  description: string;
}> = [
  {
    value: 'default',
    label: 'Classic Fintech',
    description: 'Plus Jakarta Sans headings · DM Sans body',
  },
  {
    value: 'outfit',
    label: 'Modern Geometric',
    description: 'Outfit headings · Plus Jakarta Sans body',
  },
  {
    value: 'editorial',
    label: 'Luxury Editorial',
    description: 'Playfair Display headings · DM Sans body',
  },
  {
    value: 'condensed',
    label: 'High-Impact Poster',
    description: 'Oswald headings · Plus Jakarta Sans body',
  },
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function normalizeHexColor(raw: unknown, fallback: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  return HEX_COLOR_RE.test(cleaned) ? cleaned.toUpperCase() : fallback;
}

export function normalizeTicketPriceFontFamily(raw: unknown): TicketPriceFontFamily {
  if (
    raw === 'mono' ||
    raw === 'sans' ||
    raw === 'display' ||
    raw === 'serif' ||
    raw === 'condensed'
  ) {
    return raw;
  }
  return DEFAULT_TICKET_PRICE_FONT_FAMILY;
}

export function normalizeTicketPriceFontWeight(raw: unknown): TicketPriceFontWeight {
  if (raw === 'semibold' || raw === 'bold' || raw === 'extrabold' || raw === 'black') {
    return raw;
  }
  return DEFAULT_TICKET_PRICE_FONT_WEIGHT;
}

export function normalizeTicketPriceSize(raw: unknown): TicketPriceSize {
  return raw === 'large' ? 'large' : DEFAULT_TICKET_PRICE_SIZE;
}

export function normalizeAppFontStyle(raw: unknown): AppFontStylePreset {
  if (raw === 'default' || raw === 'outfit' || raw === 'editorial' || raw === 'condensed') {
    return raw;
  }
  return DEFAULT_APP_FONT_STYLE;
}

export interface ResolvedAppearanceSettings {
  ticketPriceColor: string;
  buyButtonColor: string;
  ticketPriceFontFamily: TicketPriceFontFamily;
  ticketPriceFontWeight: TicketPriceFontWeight;
  ticketPriceItalic: boolean;
  ticketPriceSize: TicketPriceSize;
  appFontStyle: AppFontStylePreset;
}

export function resolveAppearanceSettings(
  settings?: Partial<PaymentSettings> | null
): ResolvedAppearanceSettings {
  return {
    ticketPriceColor: normalizeHexColor(settings?.ticketPriceColor, DEFAULT_TICKET_PRICE_COLOR),
    buyButtonColor: normalizeHexColor(settings?.buyButtonColor, DEFAULT_BUY_BUTTON_COLOR),
    ticketPriceFontFamily: normalizeTicketPriceFontFamily(settings?.ticketPriceFontFamily),
    ticketPriceFontWeight: normalizeTicketPriceFontWeight(settings?.ticketPriceFontWeight),
    ticketPriceItalic: settings?.ticketPriceItalic === true,
    ticketPriceSize: normalizeTicketPriceSize(settings?.ticketPriceSize),
    appFontStyle: normalizeAppFontStyle(settings?.appFontStyle),
  };
}

export function getTicketPriceClassName(appearance: ResolvedAppearanceSettings): string {
  const familyClass =
    appearance.ticketPriceFontFamily === 'mono'
      ? 'font-mono-tabular'
      : appearance.ticketPriceFontFamily === 'display'
        ? 'font-display tabular-nums'
        : appearance.ticketPriceFontFamily === 'serif'
          ? 'font-price-serif tabular-nums'
          : appearance.ticketPriceFontFamily === 'condensed'
            ? 'font-price-condensed uppercase tracking-wider tabular-nums'
            : 'font-price-sans tabular-nums';

  const weightClass =
    appearance.ticketPriceFontWeight === 'semibold'
      ? 'font-semibold'
      : appearance.ticketPriceFontWeight === 'bold'
        ? 'font-bold'
        : appearance.ticketPriceFontWeight === 'extrabold'
          ? 'font-extrabold'
          : 'font-black';

  const italicClass = appearance.ticketPriceItalic ? 'italic' : 'not-italic';
  const sizeClass = appearance.ticketPriceSize === 'large' ? 'text-sm sm:text-base' : '';

  return [familyClass, weightClass, italicClass, sizeClass].filter(Boolean).join(' ');
}

export function isLightHexColor(hex: string): boolean {
  const normalized = normalizeHexColor(hex, DEFAULT_BUY_BUTTON_COLOR);
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.68;
}

function parseHexRgb(hex: string, fallback = DEFAULT_BUY_BUTTON_COLOR): [number, number, number] {
  const normalized = normalizeHexColor(hex, fallback);
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
}

function toHexChannel(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

export function darkenHexColor(hex: string, amount = 0.16): string {
  const [r, g, b] = parseHexRgb(hex);
  const factor = Math.max(0, Math.min(1, 1 - amount));
  return `#${toHexChannel(r * factor)}${toHexChannel(g * factor)}${toHexChannel(b * factor)}`;
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped})`;
}

export interface DerivedThemeTokens {
  buyButtonBg: string;
  buyButtonHoverBg: string;
  buyButtonText: string;
  accentInk: string;
  accentSoft: string;
  accentSoftHover: string;
  accentBorder: string;
  accentShadow: string;
  brandDeepBg: string;
  brandDeepEndBg: string;
  statusBarColor: string;
  statusBarIsLight: boolean;
  surfaceBg: string;
  ticketPriceColor: string;
  ticketPriceOnLight: string;
  ticketPriceFontCss: string;
  ticketPriceWeight: string;
  ticketPriceStyle: 'italic' | 'normal';
}

export function resolveDerivedThemeTokens(
  appearance: ResolvedAppearanceSettings
): DerivedThemeTokens {
  const isDefaultButton =
    appearance.buyButtonColor.toUpperCase() === DEFAULT_BUY_BUTTON_COLOR;
  const buyButtonIsLight = isLightHexColor(appearance.buyButtonColor);
  const buyButtonHoverBg = isDefaultButton
    ? '#2522B4'
    : darkenHexColor(appearance.buyButtonColor, 0.16);
  const accentInk = buyButtonIsLight ? '#18181B' : appearance.buyButtonColor;
  const statusBarColor = isDefaultButton ? '#0B227A' : appearance.buyButtonColor;
  const brandDeepBg = isDefaultButton
    ? '#04145E'
    : darkenHexColor(appearance.buyButtonColor, 0.56);
  const brandDeepEndBg = isDefaultButton
    ? '#0B227A'
    : darkenHexColor(appearance.buyButtonColor, 0.34);

  const ticketPriceFontCss =
    appearance.ticketPriceFontFamily === 'mono'
      ? "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
      : appearance.ticketPriceFontFamily === 'display'
        ? 'var(--font-display)'
        : appearance.ticketPriceFontFamily === 'serif'
          ? "'Playfair Display', Georgia, serif"
          : appearance.ticketPriceFontFamily === 'condensed'
            ? "'Oswald', 'Plus Jakarta Sans', system-ui, sans-serif"
            : "'DM Sans', system-ui, -apple-system, sans-serif";

  const ticketPriceWeight =
    appearance.ticketPriceFontWeight === 'semibold'
      ? '600'
      : appearance.ticketPriceFontWeight === 'bold'
        ? '700'
        : appearance.ticketPriceFontWeight === 'extrabold'
          ? '800'
          : '900';

  const ticketPriceOnLight = isLightHexColor(appearance.ticketPriceColor)
    ? accentInk
    : appearance.ticketPriceColor;

  return {
    buyButtonBg: appearance.buyButtonColor,
    buyButtonHoverBg,
    buyButtonText: buyButtonIsLight ? '#18181B' : '#FFFFFF',
    accentInk,
    accentSoft: hexToRgba(appearance.buyButtonColor, 0.09),
    accentSoftHover: hexToRgba(appearance.buyButtonColor, 0.16),
    accentBorder: hexToRgba(appearance.buyButtonColor, 0.28),
    accentShadow: hexToRgba(appearance.buyButtonColor, 0.22),
    brandDeepBg,
    brandDeepEndBg,
    statusBarColor,
    statusBarIsLight: isLightHexColor(statusBarColor),
    surfaceBg: '#FAFAF9',
    ticketPriceColor: appearance.ticketPriceColor,
    ticketPriceOnLight,
    ticketPriceFontCss,
    ticketPriceWeight,
    ticketPriceStyle: appearance.ticketPriceItalic ? 'italic' : 'normal',
  };
}

const CACHED_APPEARANCE_STORAGE_KEY = 'qismatdraw_cached_appearance_v1';

export function loadCachedAppearanceSettings(): Partial<PaymentSettings> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHED_APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PaymentSettings>;
      if (parsed && typeof parsed === 'object') {
        return resolveAppearanceSettings(parsed);
      }
    }
  } catch {
    // Ignore localStorage read errors
  }
  try {
    const nativeRaw = (
      window as unknown as {
        QismatNativeUpdater?: { getCachedThemeConfig?: () => string };
      }
    ).QismatNativeUpdater?.getCachedThemeConfig?.();
    if (nativeRaw && typeof nativeRaw === 'string') {
      const parsedNative = JSON.parse(nativeRaw) as Partial<PaymentSettings>;
      if (parsedNative && typeof parsedNative === 'object') {
        return resolveAppearanceSettings(parsedNative);
      }
    }
  } catch {
    // Ignore native theme bridge errors
  }
  return null;
}

export function saveCachedAppearanceSettings(
  settings?: Partial<PaymentSettings> | null
): void {
  if (typeof window === 'undefined' || !settings) return;
  try {
    const resolved = resolveAppearanceSettings(settings);
    window.localStorage.setItem(CACHED_APPEARANCE_STORAGE_KEY, JSON.stringify(resolved));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function getDynamicStatusBarColor(): string {
  if (typeof window === 'undefined') return '';
  try {
    const cssVar =
      typeof document !== 'undefined'
        ? window
            .getComputedStyle(document.documentElement)
            .getPropertyValue('--qd-status-bar')
            .trim()
        : '';
    if (HEX_COLOR_RE.test(cssVar)) return cssVar.toUpperCase();
    const cached = loadCachedAppearanceSettings();
    if (cached) {
      return resolveDerivedThemeTokens(resolveAppearanceSettings(cached)).statusBarColor;
    }
  } catch {
    // Non-blocking theme lookup fallback
  }
  return '';
}

export interface ApplyAppearanceMeta {
  updatedAtMs?: number;
  firestoreRestUrl?: string;
  appearanceApiUrl?: string;
}

let lastNativeThemeSignature = '';

export function applyAppearanceToDocument(
  settings?: Partial<PaymentSettings> | null,
  meta?: ApplyAppearanceMeta
): ResolvedAppearanceSettings {
  const appearance = resolveAppearanceSettings(settings);
  const tokens = resolveDerivedThemeTokens(appearance);

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (appearance.appFontStyle === 'default') {
      delete root.dataset.appFont;
    } else {
      root.dataset.appFont = appearance.appFontStyle;
    }

    root.style.setProperty('--qd-buy-btn', tokens.buyButtonBg);
    root.style.setProperty('--qd-buy-btn-hover', tokens.buyButtonHoverBg);
    root.style.setProperty('--qd-buy-btn-text', tokens.buyButtonText);
    root.style.setProperty('--qd-accent', tokens.accentInk);
    root.style.setProperty('--qd-accent-soft', tokens.accentSoft);
    root.style.setProperty('--qd-accent-soft-hover', tokens.accentSoftHover);
    root.style.setProperty('--qd-accent-border', tokens.accentBorder);
    root.style.setProperty('--qd-accent-shadow', tokens.accentShadow);
    root.style.setProperty('--qd-brand-deep', tokens.brandDeepBg);
    root.style.setProperty('--qd-brand-deep-end', tokens.brandDeepEndBg);
    root.style.setProperty('--qd-status-bar', tokens.statusBarColor);
    root.style.setProperty('--qd-surface-bg', tokens.surfaceBg);
    root.style.setProperty('--qd-price-color', tokens.ticketPriceColor);
    root.style.setProperty('--qd-price-on-light', tokens.ticketPriceOnLight);
    root.style.setProperty('--qd-price-font', tokens.ticketPriceFontCss);
    root.style.setProperty('--qd-price-weight', tokens.ticketPriceWeight);
    root.style.setProperty('--qd-price-style', tokens.ticketPriceStyle);

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', tokens.statusBarColor);
    }
  }

  if (typeof window !== 'undefined') {
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          Plugins?: {
            StatusBar?: {
              setBackgroundColor?: (opts: { color: string }) => Promise<void>;
              setStyle?: (opts: { style: 'LIGHT' | 'DARK' }) => Promise<void>;
            };
          };
        };
        QismatNativeUpdater?: {
          syncThemeConfig?: (themeJson: string) => boolean;
        };
      }
    ).Capacitor;

    if (cap?.isNativePlatform?.() && cap.Plugins?.StatusBar) {
      try {
        void cap.Plugins.StatusBar.setBackgroundColor?.({
          color: tokens.statusBarColor,
        }).catch(() => {});
        void cap.Plugins.StatusBar.setStyle?.({
          style: tokens.statusBarIsLight ? 'LIGHT' : 'DARK',
        }).catch(() => {});
      } catch {
        // Non-blocking Capacitor StatusBar sync
      }
    }

    const nativePayload = {
      ...appearance,
      statusBarColor: tokens.statusBarColor,
      statusBarIsLight: tokens.statusBarIsLight,
      surfaceColor: tokens.surfaceBg,
      brandDeepBg: tokens.brandDeepBg,
      updatedAtMs: meta?.updatedAtMs || 0,
      ...(meta?.firestoreRestUrl ? { firestoreRestUrl: meta.firestoreRestUrl } : {}),
      ...(meta?.appearanceApiUrl ? { appearanceApiUrl: meta.appearanceApiUrl } : {}),
    };
    const sig = JSON.stringify(nativePayload);
    if (sig !== lastNativeThemeSignature) {
      try {
        const nativeSyncFn = (
          window as unknown as {
            QismatNativeUpdater?: { syncThemeConfig?: (themeJson: string) => boolean };
          }
        ).QismatNativeUpdater?.syncThemeConfig;
        if (typeof nativeSyncFn === 'function') {
          lastNativeThemeSignature = sig;
          nativeSyncFn(sig);
        }
      } catch {
        // Non-blocking native theme bridge sync
      }
    }
  }

  return appearance;
}

function readFirestoreFieldValue(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  const field = raw as Record<string, unknown>;
  if ('stringValue' in field) return String(field.stringValue ?? '');
  if ('booleanValue' in field) return Boolean(field.booleanValue);
  if ('integerValue' in field) return Number(field.integerValue);
  if ('doubleValue' in field) return Number(field.doubleValue);
  if ('timestampValue' in field) return String(field.timestampValue ?? '');
  return undefined;
}

export function parseFirestoreAppearanceDoc(
  docJson: unknown
): (Partial<PaymentSettings> & { updatedAtMs?: number }) | null {
  if (!docJson || typeof docJson !== 'object') return null;
  const record = docJson as {
    updateTime?: unknown;
    fields?: Record<string, unknown>;
  };
  const f = record.fields;
  if (!f || typeof f !== 'object') return null;

  const pickStr = (key: string): string | undefined => {
    const v = readFirestoreFieldValue(f[key]);
    return typeof v === 'string' ? v : undefined;
  };
  const pickBool = (key: string): boolean | undefined => {
    const v = readFirestoreFieldValue(f[key]);
    return typeof v === 'boolean' ? v : undefined;
  };
  const pickNum = (key: string): number | undefined => {
    const v = readFirestoreFieldValue(f[key]);
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };

  const rawUpdated = readFirestoreFieldValue(f.updatedAt);
  const updatedIso =
    typeof rawUpdated === 'string'
      ? rawUpdated
      : typeof record.updateTime === 'string'
        ? record.updateTime
        : '';
  const updatedAtMs = updatedIso ? Date.parse(updatedIso) : 0;

  return {
    ticketPriceColor: pickStr('ticketPriceColor'),
    buyButtonColor: pickStr('buyButtonColor'),
    ticketPriceFontFamily: pickStr('ticketPriceFontFamily') as TicketPriceFontFamily | undefined,
    ticketPriceFontWeight: pickStr('ticketPriceFontWeight') as TicketPriceFontWeight | undefined,
    ticketPriceItalic: pickBool('ticketPriceItalic'),
    ticketPriceSize: pickStr('ticketPriceSize') as TicketPriceSize | undefined,
    appFontStyle: pickStr('appFontStyle') as AppFontStylePreset | undefined,
    prizeCurrencyEnabled: pickBool('prizeCurrencyEnabled'),
    prizeCurrencyCode: pickStr('prizeCurrencyCode'),
    prizeCurrencyCustomRate: pickNum('prizeCurrencyCustomRate'),
    showAllCountryCurrencies: pickBool('showAllCountryCurrencies'),
    updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : 0,
  };
}


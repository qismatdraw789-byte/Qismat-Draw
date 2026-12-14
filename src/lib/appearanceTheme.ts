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

const CACHED_APPEARANCE_STORAGE_KEY = 'qismatdraw_cached_appearance_v1';

export function loadCachedAppearanceSettings(): Partial<PaymentSettings> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHED_APPEARANCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PaymentSettings>;
    if (!parsed || typeof parsed !== 'object') return null;
    return resolveAppearanceSettings(parsed);
  } catch {
    return null;
  }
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


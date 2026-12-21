import type {
  AppFontSizePreset,
  AppFontStylePreset,
  AppFontWeightPreset,
  PaymentSettings,
  TicketPriceFontFamily,
  TicketPriceFontWeight,
  TicketPriceSize,
} from '../types/draw';

export const DEFAULT_TICKET_PRICE_COLOR = '#FF4D4D';
export const DEFAULT_BUY_BUTTON_COLOR = '#312ECB';
export const DEFAULT_TEXT_COLOR = '#18181B';
export const DEFAULT_TICKET_PRICE_FONT_FAMILY: TicketPriceFontFamily = 'mono';
export const DEFAULT_TICKET_PRICE_FONT_WEIGHT: TicketPriceFontWeight = 'black';
export const DEFAULT_TICKET_PRICE_ITALIC = false;
export const DEFAULT_TICKET_PRICE_SIZE: TicketPriceSize = 'normal';
export const DEFAULT_APP_FONT_STYLE: AppFontStylePreset = 'default';
export const DEFAULT_APP_FONT_SCALE: AppFontSizePreset = 'md';
export const DEFAULT_APP_FONT_WEIGHT: AppFontWeightPreset = 'regular';
export const DEFAULT_HEADING_FONT_SIZE_PX = 24;
export const DEFAULT_SUBTITLE_FONT_SIZE_PX = 16;
export const DEFAULT_PARAGRAPH_FONT_SIZE_PX = 14;
export const DEFAULT_BUTTON_FONT_SIZE_PX = 14;
export const DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX = 15;
export const DEFAULT_LABEL_FONT_SIZE_PX = 12;
export const DEFAULT_NAV_FONT_SIZE_PX = 14;
export const DEFAULT_LINE_HEIGHT = 1.5;
export const DEFAULT_LETTER_SPACING_EM = 0;
export const DEFAULT_MOBILE_FONT_SCALE = 1;
export const DEFAULT_TABLET_FONT_SCALE = 1;

export const THEME_CACHE_SCHEMA_VERSION = 2;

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

export const TEXT_COLOR_PRESETS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#18181B', label: 'Charcoal Ink (Default)' },
  { hex: '#0F172A', label: 'Deep Slate' },
  { hex: '#04145E', label: 'Royal Navy' },
  { hex: '#064E3B', label: 'Forest Emerald' },
  { hex: '#4C1D95', label: 'Plum Indigo' },
  { hex: '#7F1D1D', label: 'Garnet Ink' },
  { hex: '#3F3F46', label: 'Warm Graphite' },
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
  headingFontCss: string;
  bodyFontCss: string;
}> = [
  {
    value: 'default',
    label: 'Classic Fintech',
    description: 'Plus Jakarta Sans headings · DM Sans body',
    headingFontCss: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'DM Sans', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'outfit',
    label: 'Modern Geometric',
    description: 'Outfit headings · Plus Jakarta Sans body',
    headingFontCss: "'Outfit', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'Plus Jakarta Sans', 'DM Sans', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'editorial',
    label: 'Luxury Editorial',
    description: 'Playfair Display headings · DM Sans body',
    headingFontCss: "'Playfair Display', Georgia, serif",
    bodyFontCss: "'DM Sans', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'condensed',
    label: 'High-Impact Poster',
    description: 'Oswald headings · Plus Jakarta Sans body',
    headingFontCss: "'Oswald', 'Plus Jakarta Sans', system-ui, sans-serif",
    bodyFontCss: "'Plus Jakarta Sans', 'DM Sans', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'inter',
    label: 'Inter Clean UI',
    description: 'Inter headings · Inter body',
    headingFontCss: "'Inter', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'Inter', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'poppins',
    label: 'Poppins Rounded',
    description: 'Poppins headings · Poppins body',
    headingFontCss: "'Poppins', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'Poppins', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'roboto',
    label: 'Roboto Native',
    description: 'Roboto headings · Roboto body (Android crisp)',
    headingFontCss: "'Roboto', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'Roboto', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'montserrat',
    label: 'Montserrat Showcase',
    description: 'Montserrat headings · DM Sans body',
    headingFontCss: "'Montserrat', 'Plus Jakarta Sans', system-ui, sans-serif",
    bodyFontCss: "'DM Sans', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'lato',
    label: 'Lato Readable',
    description: 'Lato headings · Lato body',
    headingFontCss: "'Lato', system-ui, -apple-system, sans-serif",
    bodyFontCss: "'Lato', system-ui, -apple-system, sans-serif",
  },
  {
    value: 'merriweather',
    label: 'Merriweather Classic',
    description: 'Merriweather serif headings · Inter body',
    headingFontCss: "'Merriweather', Georgia, serif",
    bodyFontCss: "'Inter', system-ui, -apple-system, sans-serif",
  },
];

export const APP_FONT_SIZE_PRESET_OPTIONS: ReadonlyArray<{
  value: AppFontSizePreset;
  label: string;
  multiplier: number;
  hint: string;
}> = [
  { value: 'xs', label: 'Very Small', multiplier: 0.86, hint: '86%' },
  { value: 'sm', label: 'Small', multiplier: 0.93, hint: '93%' },
  { value: 'md', label: 'Medium', multiplier: 1.0, hint: '100% (Default)' },
  { value: 'lg', label: 'Large', multiplier: 1.1, hint: '110%' },
  { value: 'xl', label: 'Extra Large', multiplier: 1.22, hint: '122%' },
];

export const APP_FONT_WEIGHT_OPTIONS: ReadonlyArray<{
  value: AppFontWeightPreset;
  label: string;
  bodyWeight: number;
  uiWeight: number;
  headingWeight: number;
}> = [
  { value: 'light', label: 'Light (300)', bodyWeight: 300, uiWeight: 400, headingWeight: 500 },
  { value: 'regular', label: 'Regular (400)', bodyWeight: 400, uiWeight: 600, headingWeight: 800 },
  { value: 'medium', label: 'Medium (500)', bodyWeight: 500, uiWeight: 600, headingWeight: 700 },
  { value: 'bold', label: 'Bold (700)', bodyWeight: 700, uiWeight: 700, headingWeight: 800 },
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function normalizeHexColor(raw: unknown, fallback: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  return HEX_COLOR_RE.test(cleaned) ? cleaned.toUpperCase() : fallback;
}

export function normalizeBoundedNumber(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  decimals = 2
): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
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
  if (
    raw === 'default' ||
    raw === 'outfit' ||
    raw === 'editorial' ||
    raw === 'condensed' ||
    raw === 'inter' ||
    raw === 'poppins' ||
    raw === 'roboto' ||
    raw === 'montserrat' ||
    raw === 'lato' ||
    raw === 'merriweather'
  ) {
    return raw;
  }
  return DEFAULT_APP_FONT_STYLE;
}

export function normalizeAppFontScale(raw: unknown): AppFontSizePreset {
  if (raw === 'xs' || raw === 'sm' || raw === 'md' || raw === 'lg' || raw === 'xl') {
    return raw;
  }
  return DEFAULT_APP_FONT_SCALE;
}

export function normalizeAppFontWeight(raw: unknown): AppFontWeightPreset {
  if (raw === 'light' || raw === 'regular' || raw === 'medium' || raw === 'bold') {
    return raw;
  }
  return DEFAULT_APP_FONT_WEIGHT;
}

export interface ResolvedAppearanceSettings {
  ticketPriceColor: string;
  buyButtonColor: string;
  textColor: string;
  ticketPriceFontFamily: TicketPriceFontFamily;
  ticketPriceFontWeight: TicketPriceFontWeight;
  ticketPriceItalic: boolean;
  ticketPriceSize: TicketPriceSize;
  appFontStyle: AppFontStylePreset;
  appFontScale: AppFontSizePreset;
  appFontWeight: AppFontWeightPreset;
  headingFontSizePx: number;
  subtitleFontSizePx: number;
  paragraphFontSizePx: number;
  buttonFontSizePx: number;
  buttonPriceTextSizePx: number;
  labelFontSizePx: number;
  navFontSizePx: number;
  lineHeight: number;
  letterSpacingEm: number;
  mobileFontScale: number;
  tabletFontScale: number;
  themeRevision: number;
}

export function resolveAppearanceSettings(
  settings?: Partial<PaymentSettings> | null
): ResolvedAppearanceSettings {
  const ticketPriceSize = normalizeTicketPriceSize(settings?.ticketPriceSize);
  const rawPriceTextPx = settings?.buttonPriceTextSizePx;
  const buttonPriceTextSizePx =
    typeof rawPriceTextPx === 'number' && Number.isFinite(rawPriceTextPx)
      ? normalizeBoundedNumber(rawPriceTextPx, DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX, 10, 30, 0)
      : ticketPriceSize === 'large'
        ? 18
        : DEFAULT_BUTTON_PRICE_TEXT_SIZE_PX;

  return {
    ticketPriceColor: normalizeHexColor(settings?.ticketPriceColor, DEFAULT_TICKET_PRICE_COLOR),
    buyButtonColor: normalizeHexColor(settings?.buyButtonColor, DEFAULT_BUY_BUTTON_COLOR),
    textColor: normalizeHexColor(settings?.textColor, DEFAULT_TEXT_COLOR),
    ticketPriceFontFamily: normalizeTicketPriceFontFamily(settings?.ticketPriceFontFamily),
    ticketPriceFontWeight: normalizeTicketPriceFontWeight(settings?.ticketPriceFontWeight),
    ticketPriceItalic: settings?.ticketPriceItalic === true,
    ticketPriceSize,
    appFontStyle: normalizeAppFontStyle(settings?.appFontStyle),
    appFontScale: normalizeAppFontScale(settings?.appFontScale),
    appFontWeight: normalizeAppFontWeight(settings?.appFontWeight),
    headingFontSizePx: normalizeBoundedNumber(
      settings?.headingFontSizePx,
      DEFAULT_HEADING_FONT_SIZE_PX,
      14,
      48,
      0
    ),
    subtitleFontSizePx: normalizeBoundedNumber(
      settings?.subtitleFontSizePx,
      DEFAULT_SUBTITLE_FONT_SIZE_PX,
      12,
      34,
      0
    ),
    paragraphFontSizePx: normalizeBoundedNumber(
      settings?.paragraphFontSizePx,
      DEFAULT_PARAGRAPH_FONT_SIZE_PX,
      10,
      26,
      0
    ),
    buttonFontSizePx: normalizeBoundedNumber(
      settings?.buttonFontSizePx,
      DEFAULT_BUTTON_FONT_SIZE_PX,
      10,
      26,
      0
    ),
    buttonPriceTextSizePx,
    labelFontSizePx: normalizeBoundedNumber(
      settings?.labelFontSizePx,
      DEFAULT_LABEL_FONT_SIZE_PX,
      9,
      22,
      0
    ),
    navFontSizePx: normalizeBoundedNumber(
      settings?.navFontSizePx,
      DEFAULT_NAV_FONT_SIZE_PX,
      10,
      24,
      0
    ),
    lineHeight: normalizeBoundedNumber(settings?.lineHeight, DEFAULT_LINE_HEIGHT, 1.0, 2.4, 2),
    letterSpacingEm: normalizeBoundedNumber(
      settings?.letterSpacingEm,
      DEFAULT_LETTER_SPACING_EM,
      -0.05,
      0.25,
      3
    ),
    mobileFontScale: normalizeBoundedNumber(
      settings?.mobileFontScale,
      DEFAULT_MOBILE_FONT_SCALE,
      0.7,
      1.4,
      2
    ),
    tabletFontScale: normalizeBoundedNumber(
      settings?.tabletFontScale,
      DEFAULT_TABLET_FONT_SCALE,
      0.75,
      1.4,
      2
    ),
    themeRevision: normalizeBoundedNumber(settings?.themeRevision, 0, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

export function getAppFontCssPair(preset: AppFontStylePreset): {
  headingFontCss: string;
  bodyFontCss: string;
} {
  const matched =
    APP_FONT_STYLE_OPTIONS.find((opt) => opt.value === preset) || APP_FONT_STYLE_OPTIONS[0];
  return {
    headingFontCss: matched.headingFontCss,
    bodyFontCss: matched.bodyFontCss,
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

  return [familyClass, weightClass, italicClass, 'qd-price-text'].filter(Boolean).join(' ');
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

export function hexToRgba(hex: string, alpha: number, fallback = DEFAULT_BUY_BUTTON_COLOR): string {
  const [r, g, b] = parseHexRgb(hex, fallback);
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
  textColor: string;
  textMutedColor: string;
  textSubtleColor: string;
  ticketPriceColor: string;
  ticketPriceOnLight: string;
  ticketPriceFontCss: string;
  ticketPriceWeight: string;
  ticketPriceStyle: 'italic' | 'normal';
  fontScaleMultiplier: number;
  bodyWeight: number;
  uiWeight: number;
  headingWeight: number;
  headingFontCss: string;
  bodyFontCss: string;
  headingSizePx: number;
  subtitleSizePx: number;
  paragraphSizePx: number;
  buttonSizePx: number;
  buttonPriceSizePx: number;
  labelSizePx: number;
  navSizePx: number;
  lineHeight: number;
  letterSpacingEm: number;
  mobileFontScale: number;
  tabletFontScale: number;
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

  const isDefaultText = appearance.textColor.toUpperCase() === DEFAULT_TEXT_COLOR;
  const textMutedColor = isDefaultText
    ? '#52525B'
    : hexToRgba(appearance.textColor, 0.76, DEFAULT_TEXT_COLOR);
  const textSubtleColor = isDefaultText
    ? '#71717A'
    : hexToRgba(appearance.textColor, 0.58, DEFAULT_TEXT_COLOR);

  const scalePreset =
    APP_FONT_SIZE_PRESET_OPTIONS.find((opt) => opt.value === appearance.appFontScale) ||
    APP_FONT_SIZE_PRESET_OPTIONS[2];
  const weightPreset =
    APP_FONT_WEIGHT_OPTIONS.find((opt) => opt.value === appearance.appFontWeight) ||
    APP_FONT_WEIGHT_OPTIONS[1];
  const fontPair = getAppFontCssPair(appearance.appFontStyle);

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
    textColor: appearance.textColor,
    textMutedColor,
    textSubtleColor,
    ticketPriceColor: appearance.ticketPriceColor,
    ticketPriceOnLight,
    ticketPriceFontCss,
    ticketPriceWeight,
    ticketPriceStyle: appearance.ticketPriceItalic ? 'italic' : 'normal',
    fontScaleMultiplier: scalePreset.multiplier,
    bodyWeight: weightPreset.bodyWeight,
    uiWeight: weightPreset.uiWeight,
    headingWeight: weightPreset.headingWeight,
    headingFontCss: fontPair.headingFontCss,
    bodyFontCss: fontPair.bodyFontCss,
    headingSizePx: appearance.headingFontSizePx,
    subtitleSizePx: appearance.subtitleFontSizePx,
    paragraphSizePx: appearance.paragraphFontSizePx,
    buttonSizePx: appearance.buttonFontSizePx,
    buttonPriceSizePx: appearance.buttonPriceTextSizePx,
    labelSizePx: appearance.labelFontSizePx,
    navSizePx: appearance.navFontSizePx,
    lineHeight: appearance.lineHeight,
    letterSpacingEm: appearance.letterSpacingEm,
    mobileFontScale: appearance.mobileFontScale,
    tabletFontScale: appearance.tabletFontScale,
  };
}

const CACHED_APPEARANCE_STORAGE_KEY = 'qismatdraw_cached_appearance_v1';

export type CachedAppearancePayload = Partial<PaymentSettings> & {
  updatedAtMs?: number;
  cacheSchemaVersion?: number;
};

export function loadCachedAppearanceSettings(): CachedAppearancePayload | null {
  if (typeof window === 'undefined') return null;
  let localCandidate: CachedAppearancePayload | null = null;
  let nativeCandidate: CachedAppearancePayload | null = null;

  try {
    const raw = window.localStorage.getItem(CACHED_APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedAppearancePayload;
      if (parsed && typeof parsed === 'object') {
        const resolved = resolveAppearanceSettings(parsed);
        const updatedAtMs =
          typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
            ? parsed.updatedAtMs
            : resolved.themeRevision;
        localCandidate = { ...resolved, updatedAtMs };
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
      const parsedNative = JSON.parse(nativeRaw) as CachedAppearancePayload;
      if (parsedNative && typeof parsedNative === 'object') {
        const resolved = resolveAppearanceSettings(parsedNative);
        const updatedAtMs =
          typeof parsedNative.updatedAtMs === 'number' && Number.isFinite(parsedNative.updatedAtMs)
            ? parsedNative.updatedAtMs
            : resolved.themeRevision;
        nativeCandidate = { ...resolved, updatedAtMs };
      }
    }
  } catch {
    // Ignore native theme bridge errors
  }

  if (localCandidate && nativeCandidate) {
    const localRev = Math.max(localCandidate.updatedAtMs || 0, localCandidate.themeRevision || 0);
    const nativeRev = Math.max(nativeCandidate.updatedAtMs || 0, nativeCandidate.themeRevision || 0);
    return nativeRev > localRev ? nativeCandidate : localCandidate;
  }

  return localCandidate || nativeCandidate;
}

export function saveCachedAppearanceSettings(
  settings?: (Partial<PaymentSettings> & { updatedAtMs?: number }) | null,
  updatedAtMsOverride?: number
): void {
  if (typeof window === 'undefined' || !settings) return;
  try {
    const resolved = resolveAppearanceSettings(settings);
    const tsFromObj =
      typeof updatedAtMsOverride === 'number' && Number.isFinite(updatedAtMsOverride)
        ? updatedAtMsOverride
        : typeof settings.updatedAtMs === 'number' && Number.isFinite(settings.updatedAtMs)
          ? settings.updatedAtMs
          : resolved.themeRevision;
    const payload = {
      ...resolved,
      updatedAtMs: tsFromObj || 0,
      cacheSchemaVersion: THEME_CACHE_SCHEMA_VERSION,
    };
    window.localStorage.setItem(CACHED_APPEARANCE_STORAGE_KEY, JSON.stringify(payload));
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

export function buildThemeCssVariableRecord(
  appearance: ResolvedAppearanceSettings
): Record<string, string> {
  const tokens = resolveDerivedThemeTokens(appearance);
  return {
    '--qd-buy-btn': tokens.buyButtonBg,
    '--qd-buy-btn-hover': tokens.buyButtonHoverBg,
    '--qd-buy-btn-text': tokens.buyButtonText,
    '--qd-accent': tokens.accentInk,
    '--qd-accent-soft': tokens.accentSoft,
    '--qd-accent-soft-hover': tokens.accentSoftHover,
    '--qd-accent-border': tokens.accentBorder,
    '--qd-accent-shadow': tokens.accentShadow,
    '--qd-brand-deep': tokens.brandDeepBg,
    '--qd-brand-deep-end': tokens.brandDeepEndBg,
    '--qd-status-bar': tokens.statusBarColor,
    '--qd-surface-bg': tokens.surfaceBg,
    '--qd-text-color': tokens.textColor,
    '--qd-text-muted': tokens.textMutedColor,
    '--qd-text-subtle': tokens.textSubtleColor,
    '--qd-price-color': tokens.ticketPriceColor,
    '--qd-price-on-light': tokens.ticketPriceOnLight,
    '--qd-price-font': tokens.ticketPriceFontCss,
    '--qd-price-weight': tokens.ticketPriceWeight,
    '--qd-price-style': tokens.ticketPriceStyle,
    '--qd-font-scale': String(tokens.fontScaleMultiplier),
    '--qd-mobile-scale': String(tokens.mobileFontScale),
    '--qd-tablet-scale': String(tokens.tabletFontScale),
    '--qd-body-weight': String(tokens.bodyWeight),
    '--qd-ui-weight': String(tokens.uiWeight),
    '--qd-heading-weight': String(tokens.headingWeight),
    '--qd-heading-size': `${tokens.headingSizePx}px`,
    '--qd-subtitle-size': `${tokens.subtitleSizePx}px`,
    '--qd-paragraph-size': `${tokens.paragraphSizePx}px`,
    '--qd-button-size': `${tokens.buttonSizePx}px`,
    '--qd-price-size': `${tokens.buttonPriceSizePx}px`,
    '--qd-label-size': `${tokens.labelSizePx}px`,
    '--qd-nav-size': `${tokens.navSizePx}px`,
    '--qd-line-height': String(tokens.lineHeight),
    '--qd-letter-spacing': `${tokens.letterSpacingEm}em`,
  };
}

export function applyAppearanceToDocument(
  settings?: Partial<PaymentSettings> | null,
  meta?: ApplyAppearanceMeta
): ResolvedAppearanceSettings {
  const appearance = resolveAppearanceSettings(settings);
  const tokens = resolveDerivedThemeTokens(appearance);
  const cssVars = buildThemeCssVariableRecord(appearance);

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (appearance.appFontStyle === 'default') {
      delete root.dataset.appFont;
    } else {
      root.dataset.appFont = appearance.appFontStyle;
    }

    for (const [k, v] of Object.entries(cssVars)) {
      root.style.setProperty(k, v);
    }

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

    const effectiveUpdatedAtMs = Math.max(meta?.updatedAtMs || 0, appearance.themeRevision || 0);
    const nativePayload = {
      ...appearance,
      statusBarColor: tokens.statusBarColor,
      statusBarIsLight: tokens.statusBarIsLight,
      surfaceColor: tokens.surfaceBg,
      brandDeepBg: tokens.brandDeepBg,
      updatedAtMs: effectiveUpdatedAtMs,
      cacheSchemaVersion: THEME_CACHE_SCHEMA_VERSION,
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
  const parsedMs = updatedIso ? Date.parse(updatedIso) : 0;
  const themeRevision = pickNum('themeRevision');
  const updatedAtMs = Math.max(
    Number.isFinite(parsedMs) ? parsedMs : 0,
    typeof themeRevision === 'number' && Number.isFinite(themeRevision) ? themeRevision : 0
  );

  return {
    ticketPriceColor: pickStr('ticketPriceColor'),
    buyButtonColor: pickStr('buyButtonColor'),
    textColor: pickStr('textColor'),
    ticketPriceFontFamily: pickStr('ticketPriceFontFamily') as TicketPriceFontFamily | undefined,
    ticketPriceFontWeight: pickStr('ticketPriceFontWeight') as TicketPriceFontWeight | undefined,
    ticketPriceItalic: pickBool('ticketPriceItalic'),
    ticketPriceSize: pickStr('ticketPriceSize') as TicketPriceSize | undefined,
    appFontStyle: pickStr('appFontStyle') as AppFontStylePreset | undefined,
    appFontScale: pickStr('appFontScale') as AppFontSizePreset | undefined,
    appFontWeight: pickStr('appFontWeight') as AppFontWeightPreset | undefined,
    headingFontSizePx: pickNum('headingFontSizePx'),
    subtitleFontSizePx: pickNum('subtitleFontSizePx'),
    paragraphFontSizePx: pickNum('paragraphFontSizePx'),
    buttonFontSizePx: pickNum('buttonFontSizePx'),
    buttonPriceTextSizePx: pickNum('buttonPriceTextSizePx'),
    labelFontSizePx: pickNum('labelFontSizePx'),
    navFontSizePx: pickNum('navFontSizePx'),
    lineHeight: pickNum('lineHeight'),
    letterSpacingEm: pickNum('letterSpacingEm'),
    mobileFontScale: pickNum('mobileFontScale'),
    tabletFontScale: pickNum('tabletFontScale'),
    themeRevision,
    prizeCurrencyEnabled: pickBool('prizeCurrencyEnabled'),
    prizeCurrencyCode: pickStr('prizeCurrencyCode'),
    prizeCurrencyCustomRate: pickNum('prizeCurrencyCustomRate'),
    showAllCountryCurrencies: pickBool('showAllCountryCurrencies'),
    updatedAtMs,
  };
}

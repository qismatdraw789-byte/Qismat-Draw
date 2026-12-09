import { getPublicAppOrigin } from './formatters';

export interface MobileAppConfig {
  appName: string;
  androidPackageId: string;
  iosBundleId: string;
  androidApkUrl: string;
  androidApkAvailable: boolean;
  androidApkSizeBytes: number;
  androidApkVersion: string;
  iosIpaUrl: string;
  iosIpaAvailable: boolean;
  iosIpaSizeBytes: number;
  downloadPath: string;
}

export const INSTALLED_MOBILE_APP_VERSION = '1.0.5';

export function normalizeAppVersion(raw?: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .slice(0, 24);
  return /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(cleaned) ? cleaned : '';
}

export function compareSemver(a?: string, b?: string): number {
  const normA = normalizeAppVersion(a);
  const normB = normalizeAppVersion(b);
  if (!normA && !normB) return 0;
  if (!normA) return -1;
  if (!normB) return 1;
  const partsA = normA.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = normB.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < len; i++) {
    const va = partsA[i] || 0;
    const vb = partsB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function resolveSafeUpdateUrl(
  customUrl?: string,
  publicOrigin?: string,
  fallbackPath = '/download?autodownload=1'
): string {
  const raw = String(customUrl || '').trim();
  if (raw) {
    if (raw.startsWith('/download') || raw.startsWith('/downloads/')) {
      const origin = getPublicAppOrigin(true, publicOrigin);
      try {
        return new URL(raw, origin).toString();
      } catch {
        return raw;
      }
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      // Fall through to safe fallback
    }
  }
  const origin = getPublicAppOrigin(true, publicOrigin);
  try {
    return new URL(fallbackPath, origin).toString();
  } catch {
    return 'https://qismatdraw.app/download?autodownload=1';
  }
}

export const DEFAULT_MOBILE_APP_CONFIG: MobileAppConfig = {
  appName: 'QismatDraw',
  androidPackageId: 'app.qismatdraw.mobile',
  iosBundleId: 'app.qismatdraw.mobile',
  androidApkUrl: '/downloads/qismatdraw.apk',
  androidApkAvailable: true,
  androidApkSizeBytes: 0,
  androidApkVersion: INSTALLED_MOBILE_APP_VERSION,
  iosIpaUrl: '',
  iosIpaAvailable: false,
  iosIpaSizeBytes: 0,
  downloadPath: '/download',
};

let cachedConfig: MobileAppConfig | null = null;
let inflightPromise: Promise<MobileAppConfig> | null = null;

export async function fetchMobileAppConfig(force = false): Promise<MobileAppConfig> {
  if (cachedConfig && !force) {
    return cachedConfig;
  }
  if (inflightPromise && !force) {
    return inflightPromise;
  }

  inflightPromise = fetch('/api/mobile-app/config', {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  })
    .then(async (resp) => {
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        throw new Error('Unexpected non-JSON config response');
      }
      const data = (await resp.json()) as { config?: Partial<MobileAppConfig> };
      const merged: MobileAppConfig = {
        ...DEFAULT_MOBILE_APP_CONFIG,
        ...(data?.config || {}),
      };
      cachedConfig = merged;
      return merged;
    })
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

export function buildAppDownloadShareUrl(customPublicOrigin?: string): string {
  const origin = getPublicAppOrigin(true, customPublicOrigin);
  try {
    const url = new URL(origin);
    url.pathname = '/download';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return 'https://qismatdraw.app/download';
  }
}

export function buildCurrentOriginDownloadUrl(autodownload = false): string {
  if (typeof window === 'undefined') {
    return buildAppDownloadShareUrl();
  }
  const rawOrigin = window.location.origin;
  if (!rawOrigin || !/^https?:\/\//i.test(rawOrigin)) {
    return buildAppDownloadShareUrl();
  }
  try {
    const url = new URL(rawOrigin);
    url.pathname = '/download';
    url.search = autodownload ? '?autodownload=1' : '';
    url.hash = '';
    return url.toString();
  } catch {
    return buildAppDownloadShareUrl();
  }
}

export function resolvePublicMobilePackageUrl(
  relativeOrAbsoluteUrl: string,
  customPublicOrigin?: string
): string {
  const raw = String(relativeOrAbsoluteUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const origin = getPublicAppOrigin(true, customPublicOrigin);
  try {
    return new URL(raw, origin).toString();
  } catch {
    return raw;
  }
}

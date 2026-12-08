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

export const DEFAULT_MOBILE_APP_CONFIG: MobileAppConfig = {
  appName: 'QismatDraw',
  androidPackageId: 'app.qismatdraw.mobile',
  iosBundleId: 'app.qismatdraw.mobile',
  androidApkUrl: '',
  androidApkAvailable: false,
  androidApkSizeBytes: 0,
  androidApkVersion: '1.0.0',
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

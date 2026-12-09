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
  iosProfileUrl?: string;
  iosProfileAvailable?: boolean;
  iosProfileSizeBytes?: number;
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

export interface AndroidUpdateState {
  hasUpdate: boolean;
  latestVersion: string;
  installedVersion: string;
  updateUrl: string;
  directApkUrl: string;
  hasCustomUpdateUrl: boolean;
  releaseNotes: string;
  isForced: boolean;
}

export function computeAndroidUpdateState(params: {
  androidLatestVersion?: string;
  androidUpdateUrl?: string;
  androidUpdateNotes?: string;
  forceAndroidUpdate?: boolean;
  paymentSettingsOrigin?: string;
  publicShareOrigin?: string;
  serverApkVersion?: string;
  serverApkUrl?: string;
}): AndroidUpdateState {
  const fsVersion = normalizeAppVersion(params.androidLatestVersion);
  const srvVersion = normalizeAppVersion(params.serverApkVersion);

  let latestVersion = '';
  if (fsVersion && srvVersion) {
    latestVersion = compareSemver(fsVersion, srvVersion) >= 0 ? fsVersion : srvVersion;
  } else {
    latestVersion = fsVersion || srvVersion;
  }

  const hasUpdate = Boolean(
    latestVersion && compareSemver(latestVersion, INSTALLED_MOBILE_APP_VERSION) > 0
  );

  const effectiveOrigin = params.publicShareOrigin || params.paymentSettingsOrigin || '';
  const customTrimmed = (params.androidUpdateUrl || '').trim();
  const hasCustomUpdateUrl = Boolean(customTrimmed);
  const updateUrl = resolveSafeUpdateUrl(
    customTrimmed || '/download?autodownload=1',
    effectiveOrigin,
    '/download?autodownload=1'
  );
  const directApkUrl = resolveSafeUpdateUrl(
    customTrimmed || params.serverApkUrl || '/downloads/qismatdraw.apk',
    effectiveOrigin,
    '/downloads/qismatdraw.apk'
  );

  const releaseNotes =
    (params.androidUpdateNotes || '').trim() ||
    'Includes the latest JazzCash & Easypaisa mobile payment improvements, performance upgrades, and security enhancements.';

  return {
    hasUpdate,
    latestVersion: latestVersion || INSTALLED_MOBILE_APP_VERSION,
    installedVersion: INSTALLED_MOBILE_APP_VERSION,
    updateUrl,
    directApkUrl,
    hasCustomUpdateUrl,
    releaseNotes,
    isForced: Boolean(params.forceAndroidUpdate),
  };
}

export interface ApkDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  percent: number | null;
}

export interface ApkDownloadResult {
  ok: boolean;
  blobUrl?: string;
  filename: string;
  sizeBytes?: number;
  mode?: 'blob_download' | 'external_open';
  reason?: 'cookie_blocked' | 'network_error';
}

function isSameOriginCandidate(url: string): boolean {
  if (typeof window === 'undefined') return true;
  if (!url) return false;
  if (url.startsWith('/')) return true;
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function triggerBlobApkSave(blobUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Downloads the APK binary through fetch() with credentials so embedded iframe
 * partitioned cookies are honored, verifies the PK ZIP/APK header + content type
 * so an AI Studio "Cookie check" HTML page can NEVER be saved as an .apk, and
 * triggers a local Blob download that requires zero extra network requests.
 */
export async function downloadVerifiedApkFile(params: {
  urls: string[];
  filename: string;
  fallbackTotalBytes?: number;
  keepBlobUrl?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<ApkDownloadResult> {
  const { urls, filename, fallbackTotalBytes = 0, keepBlobUrl = false, onProgress } = params;
  const uniqueUrls = Array.from(new Set(urls.map((u) => String(u || '').trim()).filter(Boolean)));
  // Always try same-origin URLs first so authenticated session cookies are attached without CORS issues
  uniqueUrls.sort((a, b) => Number(isSameOriginCandidate(b)) - Number(isSameOriginCandidate(a)));

  let sawCookieOrHtmlBlock = false;

  for (const candidate of uniqueUrls) {
    const sameOrigin = isSameOriginCandidate(candidate);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 120_000);

    try {
      const resp = await fetch(candidate, {
        method: 'GET',
        credentials: sameOrigin ? 'include' : 'omit',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!resp.ok) {
        if (resp.status === 401 || resp.status === 403) {
          sawCookieOrHtmlBlock = true;
        }
        continue;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (
        contentType.includes('text/html') ||
        contentType.includes('application/json') ||
        contentType.includes('text/plain')
      ) {
        sawCookieOrHtmlBlock = true;
        controller.abort();
        continue;
      }

      const headerLength = Number(resp.headers.get('content-length') || 0);
      const totalBytes =
        Number.isFinite(headerLength) && headerLength > 0
          ? headerLength
          : fallbackTotalBytes > 0
            ? fallbackTotalBytes
            : 0;

      const chunks: BlobPart[] = [];
      let receivedBytes = 0;
      const headerProbe: number[] = [];
      let magicVerified = false;
      let lastProgressEmit = 0;

      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          if (!magicVerified) {
            for (let i = 0; i < value.byteLength && headerProbe.length < 4; i++) {
              headerProbe.push(value[i]);
            }
            if (headerProbe.length >= 4) {
              const isZipApk =
                headerProbe[0] === 0x50 &&
                headerProbe[1] === 0x4b &&
                (headerProbe[2] === 0x03 || headerProbe[2] === 0x05 || headerProbe[2] === 0x07);
              if (!isZipApk) {
                sawCookieOrHtmlBlock = true;
                try {
                  await reader.cancel();
                } catch {
                  // Ignore cancel cleanup
                }
                controller.abort();
                chunks.length = 0;
                break;
              }
              magicVerified = true;
            }
          }

          chunks.push(value);
          receivedBytes += value.byteLength;

          const now = Date.now();
          if (onProgress && (now - lastProgressEmit >= 120 || (totalBytes > 0 && receivedBytes >= totalBytes))) {
            lastProgressEmit = now;
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : null;
            onProgress({ receivedBytes, totalBytes, percent });
          }
        }
      } else {
        const buf = new Uint8Array(await resp.arrayBuffer());
        const isZipApk =
          buf.byteLength >= 4 &&
          buf[0] === 0x50 &&
          buf[1] === 0x4b &&
          (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
        if (!isZipApk) {
          sawCookieOrHtmlBlock = true;
          continue;
        }
        magicVerified = true;
        chunks.push(buf);
        receivedBytes = buf.byteLength;
      }

      if (!magicVerified || chunks.length === 0 || receivedBytes < 50_000) {
        sawCookieOrHtmlBlock = true;
        continue;
      }
      if (headerLength > 0 && receivedBytes < headerLength) {
        continue;
      }

      onProgress?.({
        receivedBytes,
        totalBytes: totalBytes || receivedBytes,
        percent: 100,
      });

      const apkBlob = new Blob(chunks, {
        type: 'application/vnd.android.package-archive',
      });
      const blobUrl = URL.createObjectURL(apkBlob);
      triggerBlobApkSave(blobUrl, filename);

      if (!keepBlobUrl) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
            // Ignore revoke errors
          }
        }, 90_000);
      }

      return {
        ok: true,
        blobUrl,
        filename,
        sizeBytes: receivedBytes,
        mode: 'blob_download',
      };
    } catch {
      // Only allow external direct open for genuinely third-party custom APK URLs blocked by CORS
      if (!sameOrigin && /^https?:\/\//i.test(candidate)) {
        const opened = window.open(candidate, '_blank', 'noopener,noreferrer');
        if (opened) {
          return {
            ok: true,
            filename,
            mode: 'external_open',
          };
        }
      }
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  return {
    ok: false,
    filename,
    reason: sawCookieOrHtmlBlock ? 'cookie_blocked' : 'network_error',
  };
}

/**
 * Downloads the iOS Configuration Profile (.mobileconfig) through fetch() with
 * credentials, verifies the Apple XML plist header so a proxy HTML page can
 * never be saved as a corrupt profile, and triggers an immediate file download.
 */
export async function downloadVerifiedIosProfileFile(params: {
  urls: string[];
  filename?: string;
  keepBlobUrl?: boolean;
}): Promise<ApkDownloadResult> {
  const { urls, filename = 'QismatDraw-iOS.mobileconfig', keepBlobUrl = false } = params;
  const uniqueUrls = Array.from(new Set(urls.map((u) => String(u || '').trim()).filter(Boolean)));
  uniqueUrls.sort((a, b) => Number(isSameOriginCandidate(b)) - Number(isSameOriginCandidate(a)));

  let sawCookieOrHtmlBlock = false;

  for (const candidate of uniqueUrls) {
    const sameOrigin = isSameOriginCandidate(candidate);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30_000);

    try {
      const resp = await fetch(candidate, {
        method: 'GET',
        credentials: sameOrigin ? 'include' : 'omit',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!resp.ok) {
        if (resp.status === 401 || resp.status === 403) {
          sawCookieOrHtmlBlock = true;
        }
        continue;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        sawCookieOrHtmlBlock = true;
        controller.abort();
        continue;
      }

      const text = await resp.text();
      const trimmed = text.trimStart();
      if (!trimmed.startsWith('<?xml') || !text.includes('<plist') || !text.includes('com.apple.webClip.managed')) {
        sawCookieOrHtmlBlock = true;
        continue;
      }

      const profileBlob = new Blob([text], {
        type: 'application/x-apple-aspen-config',
      });
      const blobUrl = URL.createObjectURL(profileBlob);
      triggerBlobApkSave(blobUrl, filename);

      if (!keepBlobUrl) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
            // Ignore revoke errors
          }
        }, 90_000);
      }

      return {
        ok: true,
        blobUrl,
        filename,
        sizeBytes: profileBlob.size,
        mode: 'blob_download',
      };
    } catch {
      if (!sameOrigin && /^https?:\/\//i.test(candidate)) {
        const opened = window.open(candidate, '_blank', 'noopener,noreferrer');
        if (opened) {
          return {
            ok: true,
            filename,
            mode: 'external_open',
          };
        }
      }
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  return {
    ok: false,
    filename,
    reason: sawCookieOrHtmlBlock ? 'cookie_blocked' : 'network_error',
  };
}

export async function triggerAutomaticAppUpdate(params: {
  updateInfo: AndroidUpdateState;
  isNative: boolean;
  openExternalUrl: (url: string) => Promise<boolean>;
  fallbackTotalBytes?: number;
  keepBlobUrl?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<{
  started: boolean;
  mode: 'direct_download' | 'browser_autodownload' | 'cookie_blocked';
  blobUrl?: string;
  filename: string;
  sizeBytes?: number;
}> {
  const {
    updateInfo,
    isNative,
    openExternalUrl,
    fallbackTotalBytes,
    keepBlobUrl,
    onProgress,
  } = params;
  const targetVersion = updateInfo.latestVersion || INSTALLED_MOBILE_APP_VERSION;
  const filename = `QismatDraw-v${targetVersion}.apk`;

  if (isNative) {
    const targetUrl = updateInfo.hasCustomUpdateUrl
      ? updateInfo.updateUrl
      : updateInfo.updateUrl.includes('autodownload=1')
        ? updateInfo.updateUrl
        : `${updateInfo.updateUrl}${updateInfo.updateUrl.includes('?') ? '&' : '?'}autodownload=1`;
    await openExternalUrl(targetUrl);
    return { started: true, mode: 'browser_autodownload', filename };
  }

  const candidateUrls = updateInfo.hasCustomUpdateUrl
    ? [updateInfo.directApkUrl, '/downloads/qismatdraw.apk']
    : ['/downloads/qismatdraw.apk', updateInfo.directApkUrl];

  const dl = await downloadVerifiedApkFile({
    urls: candidateUrls,
    filename,
    fallbackTotalBytes,
    keepBlobUrl,
    onProgress,
  });

  if (dl.ok) {
    return {
      started: true,
      mode: dl.mode === 'external_open' ? 'browser_autodownload' : 'direct_download',
      blobUrl: dl.blobUrl,
      filename,
      sizeBytes: dl.sizeBytes,
    };
  }

  // Never navigate an iframe to a cookie-blocked URL; let the UI open a clean top-level tab
  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (inIframe) {
    const opened = window.open(updateInfo.updateUrl, '_blank', 'noopener,noreferrer');
    if (opened) {
      return { started: true, mode: 'browser_autodownload', filename };
    }
    return { started: false, mode: 'cookie_blocked', filename };
  }

  window.location.assign(updateInfo.updateUrl);
  return { started: true, mode: 'browser_autodownload', filename };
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
  iosProfileUrl: '/downloads/qismatdraw-ios.mobileconfig',
  iosProfileAvailable: true,
  iosProfileSizeBytes: 0,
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

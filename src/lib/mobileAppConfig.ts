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

export const INSTALLED_MOBILE_APP_VERSION = '1.0.6';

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
  const origin = getPublicAppOrigin(true, publicOrigin);
  const raw = String(customUrl || '').trim();
  if (raw) {
    if (raw.startsWith('/download') || raw.startsWith('/downloads/')) {
      try {
        return new URL(raw, origin).toString();
      } catch {
        return raw;
      }
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const h = parsed.hostname.toLowerCase();
        if ((h === 'localhost' || h === '127.0.0.1') && parsed.port !== '3000') {
          return new URL(`${parsed.pathname}${parsed.search}`, origin).toString();
        }
        return parsed.toString();
      }
    } catch {
      // Fall through to safe fallback
    }
  }
  try {
    return new URL(fallbackPath, origin).toString();
  } catch {
    return 'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app/download?autodownload=1';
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

export type NativeApkUpdatePhase =
  | 'downloading'
  | 'installing'
  | 'installer_launched'
  | 'permission_needed'
  | 'cookie_blocked'
  | 'error';

export interface NativeApkUpdateEvent {
  phase: NativeApkUpdatePhase;
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  message?: string;
}

interface QismatNativeUpdaterBridge {
  isSupported?: () => boolean;
  downloadAndInstall?: (apkUrl: string, version: string) => boolean;
  triggerPendingInstall?: () => boolean;
  cleanupUpdateFiles?: () => boolean;
}

declare global {
  interface Window {
    QismatNativeUpdater?: QismatNativeUpdaterBridge;
    __onQismatNativeUpdateEvent?: (event: NativeApkUpdateEvent) => void;
  }
}

export function isNativeApkUpdaterAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.QismatNativeUpdater &&
        typeof window.QismatNativeUpdater.downloadAndInstall === 'function' &&
        (typeof window.QismatNativeUpdater.isSupported !== 'function' ||
          window.QismatNativeUpdater.isSupported())
    );
  } catch {
    return false;
  }
}

export function triggerPendingNativeApkInstall(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.QismatNativeUpdater?.triggerPendingInstall?.());
  } catch {
    return false;
  }
}

const VERSION_MARKER_STORAGE_KEY = 'qismatdraw_installed_version_marker';

/**
 * Automatically purges old version temporary files, stale APK update dismissal keys,
 * and legacy runtime caches when a new app version starts or completes downloading.
 */
export async function cleanupOutdatedAppStorage(
  activeVersion = INSTALLED_MOBILE_APP_VERSION
): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    window.QismatNativeUpdater?.cleanupUpdateFiles?.();
  } catch {
    // Non-blocking native cleanup
  }

  try {
    const previousMarker = window.localStorage.getItem(VERSION_MARKER_STORAGE_KEY) || '';
    if (previousMarker && previousMarker !== activeVersion) {
      window.sessionStorage.removeItem('qismatdraw_dismissed_update_version');
      window.localStorage.removeItem('qismatdraw_notified_update_version');
    }
    window.localStorage.setItem(VERSION_MARKER_STORAGE_KEY, activeVersion);
  } catch {
    // Ignore restricted storage errors
  }

  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => {
            const lower = name.toLowerCase();
            if (lower.includes(activeVersion.toLowerCase())) return false;
            return (
              lower.includes('qismat') ||
              lower.includes('workbox') ||
              lower.includes('precache') ||
              lower.includes('apk')
            );
          })
          .map((name) => window.caches.delete(name))
      );
    }
  } catch {
    // Ignore CacheStorage errors
  }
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
  suppressExternalOpenFallback?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<ApkDownloadResult> {
  const {
    urls,
    filename,
    fallbackTotalBytes = 0,
    keepBlobUrl = false,
    suppressExternalOpenFallback = false,
    onProgress,
  } = params;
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
      // Only allow external direct open if caller permits escaping current window
      if (!suppressExternalOpenFallback && !sameOrigin && /^https?:\/\//i.test(candidate)) {
        try {
          const link = document.createElement('a');
          link.href = candidate;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          return {
            ok: true,
            filename,
            mode: 'external_open',
          };
        } catch {
          // Continue to next candidate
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
        try {
          const link = document.createElement('a');
          link.href = candidate;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          return {
            ok: true,
            filename,
            mode: 'external_open',
          };
        } catch {
          // Continue to next candidate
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

export type SameWindowUpdateMode =
  | 'native_installer_launched'
  | 'native_permission_needed'
  | 'direct_download'
  | 'cookie_blocked'
  | 'error';

export interface SameWindowUpdateResult {
  started: boolean;
  mode: SameWindowUpdateMode;
  blobUrl?: string;
  filename: string;
  sizeBytes?: number;
  fallbackUrl: string;
  message?: string;
}

function buildPublicDirectApkCandidates(
  updateInfo: AndroidUpdateState,
  isNative: boolean,
  explicitUrls?: string[]
): string[] {
  const candidates: string[] = [];
  if (explicitUrls && explicitUrls.length > 0) {
    for (const u of explicitUrls) {
      if (!u) continue;
      if (isNative && u.startsWith('/')) {
        candidates.push(resolveSafeUpdateUrl(u, '', '/downloads/qismatdraw.apk'));
      } else {
        candidates.push(u);
      }
    }
  }
  if (!isNative) {
    if (updateInfo.hasCustomUpdateUrl && updateInfo.directApkUrl) {
      candidates.push(updateInfo.directApkUrl);
    }
    candidates.push('/downloads/qismatdraw.apk');
    if (updateInfo.directApkUrl) {
      candidates.push(updateInfo.directApkUrl);
    }
  } else {
    if (updateInfo.directApkUrl) {
      candidates.push(updateInfo.directApkUrl);
    }
    candidates.push(resolveSafeUpdateUrl('/downloads/qismatdraw.apk', '', '/downloads/qismatdraw.apk'));
  }
  return Array.from(new Set(candidates.map((c) => String(c || '').trim()).filter(Boolean)));
}

/**
 * Starts the automatic update inside the SAME modal window:
 * 1. When native `QismatNativeUpdater` is present (Android APK build), streams the APK in the
 *    background with live progress events, verifies its PK header, launches Android's
 *    FileProvider PackageInstaller directly in-place (replacing the old version while keeping user data),
 *    and clears old downloaded APK files & outdated app caches automatically.
 * 2. In browser / PWA / prebuilt WebView fallback, downloads the verified APK right inside the
 *    same dialog with live progress, clears outdated app caches, triggers immediate APK save,
 *    and keeps all controls inside the same modal without opening external tabs automatically.
 */
export async function startSameWindowApkUpdate(params: {
  updateInfo: AndroidUpdateState;
  isNative: boolean;
  overrideUrls?: string[];
  targetVersionOverride?: string;
  fallbackTotalBytes?: number;
  keepBlobUrl?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
  onPhaseChange?: (phase: NativeApkUpdatePhase, message?: string) => void;
}): Promise<SameWindowUpdateResult> {
  const {
    updateInfo,
    isNative,
    overrideUrls,
    targetVersionOverride,
    fallbackTotalBytes,
    keepBlobUrl = true,
    onProgress,
    onPhaseChange,
  } = params;

  const targetVersion = targetVersionOverride || updateInfo.latestVersion || INSTALLED_MOBILE_APP_VERSION;
  const filename = `QismatDraw-v${targetVersion}.apk`;
  const candidateUrls = buildPublicDirectApkCandidates(updateInfo, isNative, overrideUrls);
  const fallbackUrl = updateInfo.updateUrl || resolveSafeUpdateUrl('/download?autodownload=1');

  onPhaseChange?.('downloading', 'Starting download...');
  onProgress?.({ receivedBytes: 0, totalBytes: fallbackTotalBytes || 0, percent: 0 });

  // 1. Native Android in-app OTA downloader -> FileProvider installer -> old APK cleanup
  if (isNative && isNativeApkUpdaterAvailable() && window.QismatNativeUpdater?.downloadAndInstall) {
    const primaryUrl = candidateUrls[0] || updateInfo.directApkUrl;
    const nativeResult = await new Promise<SameWindowUpdateResult>((resolve) => {
      let settled = false;
      const previousHandler = window.__onQismatNativeUpdateEvent;
      const timeoutId = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        window.__onQismatNativeUpdateEvent = previousHandler;
        resolve({
          started: false,
          mode: 'error',
          filename,
          fallbackUrl,
          message: 'Timed out while downloading APK update.',
        });
      }, 150_000);

      const finish = (res: SameWindowUpdateResult) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        window.__onQismatNativeUpdateEvent = previousHandler;
        resolve(res);
      };

      window.__onQismatNativeUpdateEvent = (ev: NativeApkUpdateEvent) => {
        if (!ev) return;
        onProgress?.({
          receivedBytes: ev.receivedBytes || 0,
          totalBytes: ev.totalBytes || fallbackTotalBytes || 0,
          percent: Number.isFinite(ev.percent) ? ev.percent : null,
        });
        onPhaseChange?.(ev.phase, ev.message);

        if (ev.phase === 'installer_launched') {
          void cleanupOutdatedAppStorage(targetVersion);
          finish({
            started: true,
            mode: 'native_installer_launched',
            filename,
            sizeBytes: ev.totalBytes || ev.receivedBytes,
            fallbackUrl,
            message: ev.message,
          });
        } else if (ev.phase === 'permission_needed') {
          finish({
            started: true,
            mode: 'native_permission_needed',
            filename,
            sizeBytes: ev.totalBytes || ev.receivedBytes,
            fallbackUrl,
            message: ev.message,
          });
        } else if (ev.phase === 'cookie_blocked') {
          finish({
            started: false,
            mode: 'cookie_blocked',
            filename,
            fallbackUrl,
            message: ev.message,
          });
        } else if (ev.phase === 'error') {
          finish({
            started: false,
            mode: 'error',
            filename,
            fallbackUrl,
            message: ev.message,
          });
        }
      };

      try {
        const kickedOff = window.QismatNativeUpdater?.downloadAndInstall?.(primaryUrl, targetVersion);
        if (!kickedOff) {
          finish({
            started: false,
            mode: 'error',
            filename,
            fallbackUrl,
            message: 'Native update downloader is already busy.',
          });
        }
      } catch {
        finish({
          started: false,
          mode: 'error',
          filename,
          fallbackUrl,
          message: 'Could not start native APK downloader.',
        });
      }
    });

    if (nativeResult.started || nativeResult.mode === 'native_permission_needed') {
      return nativeResult;
    }
    // If native download failed solely on error/cookie, fall through to same-window fetch check if applicable
  }

  // 2. Same-window verified APK stream + Blob install + outdated cache cleanup
  const dl = await downloadVerifiedApkFile({
    urls: candidateUrls,
    filename,
    fallbackTotalBytes,
    keepBlobUrl,
    suppressExternalOpenFallback: true,
    onProgress,
  });

  if (dl.ok) {
    onPhaseChange?.('installer_launched', 'Download complete! Opening installer...');
    void cleanupOutdatedAppStorage(targetVersion);
    return {
      started: true,
      mode: 'direct_download',
      blobUrl: dl.blobUrl,
      filename,
      sizeBytes: dl.sizeBytes,
      fallbackUrl,
    };
  }

  onPhaseChange?.(dl.reason === 'cookie_blocked' ? 'cookie_blocked' : 'error');
  return {
    started: false,
    mode: dl.reason === 'cookie_blocked' ? 'cookie_blocked' : 'error',
    filename,
    fallbackUrl,
    message:
      dl.reason === 'cookie_blocked'
        ? 'Direct file download needs a quick confirmation tap in your browser.'
        : 'Could not finish downloading the update package.',
  };
}

export async function triggerAutomaticAppUpdate(params: {
  updateInfo: AndroidUpdateState;
  isNative: boolean;
  openExternalUrl?: (url: string) => Promise<boolean>;
  fallbackTotalBytes?: number;
  keepBlobUrl?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
  onPhaseChange?: (phase: NativeApkUpdatePhase, message?: string) => void;
}): Promise<{
  started: boolean;
  mode: SameWindowUpdateMode;
  blobUrl?: string;
  filename: string;
  sizeBytes?: number;
  fallbackUrl: string;
  message?: string;
}> {
  return startSameWindowApkUpdate(params);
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

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 6000)
      : undefined;

  inflightPromise = fetch('/api/mobile-app/config', {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: controller.signal,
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
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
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
  const host = window.location.hostname.toLowerCase();
  const isVirtualLocalhost = (host === 'localhost' || host === '127.0.0.1') && window.location.port !== '3000';
  if (isVirtualLocalhost) {
    const safeOrigin = getPublicAppOrigin(true);
    try {
      const u = new URL(safeOrigin);
      u.pathname = '/download';
      u.search = autodownload ? '?autodownload=1' : '';
      u.hash = '';
      return u.toString();
    } catch {
      // Fall through
    }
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

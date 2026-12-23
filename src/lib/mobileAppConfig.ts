import type {
  AndroidUpdateChannel,
  AppPlatform,
  AppReleaseSettings,
} from '../types/draw';
import { getPublicAppOrigin } from './formatters';

export interface MobileAppConfig {
  appName: string;
  androidPackageId: string;
  iosBundleId: string;
  androidApkUrl: string;
  androidApkAvailable: boolean;
  androidApkSizeBytes: number;
  androidApkSha256?: string;
  androidApkSource?: 'github_release' | 'hosted_apk';
  androidReleaseTag?: string;
  androidVersionCode?: number;
  androidApkVersion: string;
  androidApkBundledVersion?: string;
  iosIpaUrl: string;
  iosIpaAvailable: boolean;
  iosIpaSizeBytes: number;
  iosProfileUrl?: string;
  iosProfileAvailable?: boolean;
  iosProfileSizeBytes?: number;
  iosAppVersion?: string;
  minAndroidVersion?: string;
  minIosVersion?: string;
  downloadPath: string;
}

export const INSTALLED_MOBILE_APP_VERSION =
  normalizeAppVersion(
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_MOBILE_APP_VERSION
      : undefined
  ) || '1.0.9';
export const APP_BUILD_ID = String(
  (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_APP_BUILD_ID
    : undefined) || INSTALLED_MOBILE_APP_VERSION
).trim();

export function getInstalledMobileAppVersion(): string {
  if (typeof window !== 'undefined') {
    try {
      const nativeVer = normalizeAppVersion(
        window.QismatNativeUpdater?.getInstalledVersionName?.()
      );
      if (nativeVer) {
        return nativeVer;
      }
    } catch {
      // Fall back to compiled JS version constant
    }
  }
  return INSTALLED_MOBILE_APP_VERSION;
}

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
    return 'https://qismatdraw.ai.studio/downloads/qismatdraw.apk';
  }
}

export function isSelfHostedDefaultUpdateUrl(rawUrl?: string): boolean {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw === '/') return true;
  if (raw.startsWith('/download') || raw.startsWith('/downloads/')) {
    return true;
  }
  try {
    const parsed = new URL(raw, 'https://qismatdraw.app');
    const p = parsed.pathname.toLowerCase();
    return p === '/' || p === '/download' || p === '/download/' || p.startsWith('/downloads/');
  } catch {
    return false;
  }
}

export interface AndroidUpdateState {
  hasUpdate: boolean;
  latestVersion: string;
  installedVersion: string;
  hostedApkVersion: string;
  updateUrl: string;
  directApkUrl: string;
  hasCustomUpdateUrl: boolean;
  hasExternalUpdateUrl: boolean;
  staleServerApkMismatch: boolean;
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
  serverApkSource?: 'github_release' | 'hosted_apk';
  serverConfigChecked?: boolean;
  installedVersion?: string;
}): AndroidUpdateState {
  const installedVersion =
    normalizeAppVersion(params.installedVersion) || getInstalledMobileAppVersion();
  const fsVersion = normalizeAppVersion(params.androidLatestVersion);
  const srvVersion = normalizeAppVersion(params.serverApkVersion);

  const customTrimmed = (params.androidUpdateUrl || '').trim();
  const hasCustomUpdateUrl = Boolean(customTrimmed);
  const pointsToSelfHostedDownload = isSelfHostedDefaultUpdateUrl(customTrimmed);
  const hasExternalUpdateUrl = hasCustomUpdateUrl && !pointsToSelfHostedDownload;
  const hasExternalServerApk = Boolean(
    params.serverApkUrl &&
      /^https?:\/\//i.test(params.serverApkUrl) &&
      !isSelfHostedDefaultUpdateUrl(params.serverApkUrl)
  );
  const usesExternalApkHost = hasExternalUpdateUrl || hasExternalServerApk;
  const isUnpublishedGithubRelease = Boolean(
    params.serverApkSource === 'github_release' &&
      srvVersion &&
      fsVersion &&
      compareSemver(srvVersion, fsVersion) > 0
  );

  let latestVersion = '';
  let hasUpdate = false;

  if (isUnpublishedGithubRelease) {
    // Keep customers on the manually published version until Admin clicks Publish New Update.
    latestVersion = fsVersion;
    hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, installedVersion) > 0);
  } else if (usesExternalApkHost) {
    if (fsVersion && srvVersion) {
      latestVersion = compareSemver(fsVersion, srvVersion) >= 0 ? fsVersion : srvVersion;
    } else {
      latestVersion = fsVersion || srvVersion;
    }
    hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, installedVersion) > 0);
  } else if (srvVersion) {
    // Self-hosted /downloads/qismatdraw.apk: only prompt an update when the real APK binary
    // hosted on the server is strictly newer than what is currently installed on this phone.
    if (compareSemver(srvVersion, installedVersion) > 0) {
      latestVersion = srvVersion;
      hasUpdate = true;
    } else {
      latestVersion =
        compareSemver(srvVersion, installedVersion) >= 0 ? srvVersion : installedVersion;
      hasUpdate = false;
    }
  } else if (params.serverConfigChecked === false) {
    // Still waiting for /api/mobile-app/config to confirm the real APK version on disk.
    latestVersion = installedVersion;
    hasUpdate = false;
  } else {
    latestVersion = fsVersion;
    hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, installedVersion) > 0);
  }

  const staleServerApkMismatch = Boolean(
    !usesExternalApkHost &&
      srvVersion &&
      fsVersion &&
      compareSemver(fsVersion, srvVersion) > 0
  );

  const effectiveOrigin = params.publicShareOrigin || params.paymentSettingsOrigin || '';
  const updateUrl = resolveSafeUpdateUrl(
    hasExternalUpdateUrl ? customTrimmed : '/download?autodownload=1',
    effectiveOrigin,
    '/download?autodownload=1'
  );
  const prefersVerifiedGithubServerApk = Boolean(
    params.serverApkSource === 'github_release' &&
      hasExternalServerApk &&
      srvVersion &&
      latestVersion &&
      compareSemver(srvVersion, latestVersion) === 0
  );
  const rawPreferredApkUrl = prefersVerifiedGithubServerApk
    ? String(params.serverApkUrl || '').trim()
    : hasExternalUpdateUrl
      ? customTrimmed
      : params.serverApkUrl || '/downloads/qismatdraw.apk';
  const resolvedPreferredApkUrl = resolveSafeUpdateUrl(
    rawPreferredApkUrl,
    effectiveOrigin,
    '/downloads/qismatdraw.apk'
  );
  const directApkUrl =
    !hasExternalUpdateUrl &&
    (!resolvedPreferredApkUrl ||
      isAiStudioProxyHostUrl(resolvedPreferredApkUrl) ||
      !isDirectApkBinaryUrl(resolvedPreferredApkUrl))
      ? PUBLIC_PROD_DIRECT_APK_URL
      : resolvedPreferredApkUrl;

  const releaseNotes =
    (params.androidUpdateNotes || '').trim() ||
    'Includes the 1-week draw announcement schedule, payment method visibility updates, connection reliability fixes, and full Android & iOS support.';

  return {
    hasUpdate,
    latestVersion: latestVersion || installedVersion,
    installedVersion,
    hostedApkVersion: srvVersion,
    updateUrl,
    directApkUrl,
    hasCustomUpdateUrl,
    hasExternalUpdateUrl,
    staleServerApkMismatch,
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
  directUrl?: string;
  filename: string;
  sizeBytes?: number;
  sha256?: string;
  mode?: 'blob_download' | 'direct_http' | 'external_open';
  reason?: 'cookie_blocked' | 'in_app_browser' | 'network_error' | 'checksum_mismatch';
  errorDetail?: string;
}

export type NativeApkUpdatePhase =
  | 'downloading'
  | 'installing'
  | 'installer_launched'
  | 'saved_to_downloads'
  | 'permission_needed'
  | 'cookie_blocked'
  | 'play_update_started'
  | 'play_update_unavailable'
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
  getInstalledVersionName?: () => string;
  getInstalledVersionCode?: () => number;
  downloadAndInstall?: (apkUrl: string, version: string) => boolean;
  downloadAndInstallVerified?: (apkUrl: string, version: string, expectedSha256: string) => boolean;
  downloadToDownloadsFolder?: (apkUrl: string, filename: string) => boolean;
  triggerPendingInstall?: () => boolean;
  cleanupUpdateFiles?: () => boolean;
  verifyApkSignature?: (apkUrlOrPath: string) => boolean;
  isPlayStoreInstalled?: () => boolean;
  isInstalledFromPlayStore?: () => boolean;
  openPlayStorePage?: (url: string) => boolean;
  startPlayInAppUpdate?: (immediate: boolean) => boolean;
}

declare global {
  interface Window {
    QismatNativeUpdater?: QismatNativeUpdaterBridge;
    __onQismatNativeUpdateEvent?: (event: NativeApkUpdateEvent) => void;
    __QISMAT_SW_REGISTRATION__?: ServiceWorkerRegistration | null;
    __QISMAT_SW_UPDATE_READY__?: boolean;
    __QISMAT_UPDATE_SW__?: (reloadPage?: boolean) => Promise<void>;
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

export function isNativeDownloadsFolderSaverAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.QismatNativeUpdater &&
        typeof window.QismatNativeUpdater.downloadToDownloadsFolder === 'function' &&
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
const BUILD_ID_MARKER_STORAGE_KEY = 'qismatdraw_build_id_marker';

/**
 * Synchronously purges stale cached theme/update markers when a new app build starts
 * so Android WebView and mobile browsers never paint stale theme CSS/JS/localStorage.
 * Preserves Firebase Auth persistence, language, and currency preferences.
 */
export function clearStaleCachesOnStartupSync(): boolean {
  if (typeof window === 'undefined') return false;
  let didUpgrade = false;
  const installedVersion = getInstalledMobileAppVersion();
  const effectiveBuildId =
    installedVersion !== INSTALLED_MOBILE_APP_VERSION ? installedVersion : APP_BUILD_ID;
  try {
    const previousVersion = window.localStorage.getItem(VERSION_MARKER_STORAGE_KEY) || '';
    const previousBuildId = window.localStorage.getItem(BUILD_ID_MARKER_STORAGE_KEY) || '';
    if (previousVersion !== installedVersion || previousBuildId !== effectiveBuildId) {
      didUpgrade = Boolean(previousVersion || previousBuildId);
      // Always purge cached theme/appearance & update banners on version or build change
      window.localStorage.removeItem('qismatdraw_cached_appearance_v1');
      window.localStorage.removeItem('qismatdraw_notified_update_version');
      window.sessionStorage.removeItem('qismatdraw_dismissed_update_version');
      window.localStorage.setItem(VERSION_MARKER_STORAGE_KEY, installedVersion);
      window.localStorage.setItem(BUILD_ID_MARKER_STORAGE_KEY, effectiveBuildId);
    }
  } catch {
    // Ignore restricted storage errors
  }
  return didUpgrade;
}

/**
 * Automatically purges old version temporary files, stale APK update dismissal keys,
 * and legacy runtime caches when a new app version/build starts or completes downloading.
 */
export async function cleanupOutdatedAppStorage(
  activeVersion = getInstalledMobileAppVersion(),
  forceClearAllCaches = false
): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    window.QismatNativeUpdater?.cleanupUpdateFiles?.();
  } catch {
    // Non-blocking native cleanup
  }

  let versionChanged = forceClearAllCaches;
  const effectiveBuildId =
    activeVersion !== INSTALLED_MOBILE_APP_VERSION ? activeVersion : APP_BUILD_ID;
  try {
    const previousMarker = window.localStorage.getItem(VERSION_MARKER_STORAGE_KEY) || '';
    const previousBuildId = window.localStorage.getItem(BUILD_ID_MARKER_STORAGE_KEY) || '';
    if (previousMarker !== activeVersion || previousBuildId !== effectiveBuildId) {
      versionChanged = true;
      window.localStorage.removeItem('qismatdraw_cached_appearance_v1');
      window.sessionStorage.removeItem('qismatdraw_dismissed_update_version');
      window.localStorage.removeItem('qismatdraw_notified_update_version');
    }
    window.localStorage.setItem(VERSION_MARKER_STORAGE_KEY, activeVersion);
    window.localStorage.setItem(BUILD_ID_MARKER_STORAGE_KEY, effectiveBuildId);
  } catch {
    // Ignore restricted storage errors
  }

  try {
    const isNativeCap = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => {
            if (isNativeCap || versionChanged) return true;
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

export function appendRequestedFilename(url: string, filename?: string): string {
  const cleanUrl = String(url || '').trim();
  const cleanFile = String(filename || '').trim();
  if (!cleanUrl || !cleanFile) return cleanUrl;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(cleanUrl, base);
    if (!parsed.pathname.startsWith('/downloads/')) {
      return cleanUrl;
    }
    parsed.searchParams.set('filename', cleanFile);
    if (cleanUrl.startsWith('/')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    return cleanUrl;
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

function isInsideEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isInAppRestrictedBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /fban|fbav|instagram|whatsapp|snapchat|tiktok|musical_ly|micromessenger|line\/|twitter|telegram|\bwv\b|wv\)/i.test(
    ua
  );
}

export function buildChromeIntentUrl(targetUrl: string): string {
  try {
    const parsed = new URL(targetUrl);
    const scheme = parsed.protocol.replace(/:$/, '') || 'https';
    return `intent://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  } catch {
    return targetUrl;
  }
}

function isAiStudioProxyHostUrl(url: string): boolean {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
    const host = parsed.hostname.toLowerCase();
    return host.startsWith('ais-dev-') || host.startsWith('ais-pre-');
  } catch {
    return false;
  }
}

function isAuthOrCookieInterstitialUrl(url: string): boolean {
  const lower = String(url || '').toLowerCase();
  return (
    lower.includes('__cookie_check') ||
    lower.includes('applet-auth-bridge') ||
    lower.includes('accounts.google.com') ||
    lower.includes('aistudio.google.com/') ||
    lower.includes('servicelogin')
  );
}

/**
 * Verifies with a tiny 4-byte Range request that a same-origin APK URL delivers real
 * PK/ZIP bytes (not a cookie-check HTML redirect), allowing top-level Chrome / Custom Tabs
 * to hand the download directly to Android's native DownloadManager without buffering 21 MB in RAM.
 */
async function tryVerifiedDirectBrowserApkDownload(params: {
  url: string;
  filename: string;
  fallbackTotalBytes?: number;
  preferDirectNavigation?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<ApkDownloadResult | null> {
  const { url, filename, fallbackTotalBytes = 0, preferDirectNavigation = false, onProgress } = params;
  if (typeof window === 'undefined' || !isSameOriginCandidate(url)) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Range: 'bytes=0-3' },
      signal: controller.signal,
    });

    if (!resp.ok || (resp.redirected && isAuthOrCookieInterstitialUrl(resp.url))) {
      return null;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.includes('text/html') ||
      contentType.includes('application/json') ||
      contentType.includes('text/plain')
    ) {
      return null;
    }

    let isZipApk = false;
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      const probe: number[] = [];
      try {
        while (probe.length < 4) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          for (let i = 0; i < value.byteLength && probe.length < 4; i++) {
            probe.push(value[i]);
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel cleanup
        }
      }
      isZipApk =
        probe.length >= 4 &&
        probe[0] === 0x50 &&
        probe[1] === 0x4b &&
        (probe[2] === 0x03 || probe[2] === 0x05 || probe[2] === 0x07);
    } else if (resp.status === 206) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      isZipApk =
        buf.byteLength >= 4 &&
        buf[0] === 0x50 &&
        buf[1] === 0x4b &&
        (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
    }
    if (!isZipApk) {
      return null;
    }

    const rangeHeader = resp.headers.get('content-range') || '';
    const totalMatch = rangeHeader.match(/\/(\d+)$/);
    const totalBytes = totalMatch
      ? Number(totalMatch[1])
      : Number(resp.headers.get('content-length') || 0) || fallbackTotalBytes;

    onProgress?.({
      receivedBytes: totalBytes || fallbackTotalBytes,
      totalBytes: totalBytes || fallbackTotalBytes,
      percent: 100,
    });

    const namedDownloadUrl = appendRequestedFilename(url, filename);
    if (preferDirectNavigation && namedDownloadUrl.includes('/downloads/')) {
      window.location.assign(namedDownloadUrl);
    } else {
      triggerBlobApkSave(namedDownloadUrl, filename);
    }

    return {
      ok: true,
      directUrl: namedDownloadUrl,
      filename,
      sizeBytes: totalBytes || undefined,
      mode: 'direct_http',
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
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
  expectedSha256?: string;
  keepBlobUrl?: boolean;
  suppressExternalOpenFallback?: boolean;
  preferDirectNavigation?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
}): Promise<ApkDownloadResult> {
  const {
    urls,
    filename,
    fallbackTotalBytes = 0,
    expectedSha256 = '',
    keepBlobUrl = false,
    suppressExternalOpenFallback = false,
    preferDirectNavigation = false,
    onProgress,
  } = params;
  const uniqueUrls = Array.from(new Set(urls.map((u) => String(u || '').trim()).filter(Boolean)));
  // Always try same-origin URLs first so authenticated session cookies are attached without CORS issues
  uniqueUrls.sort((a, b) => Number(isSameOriginCandidate(b)) - Number(isSameOriginCandidate(a)));

  let sawCookieOrHtmlBlock = false;
  let lastErrorDetail = '';
  let lastReason: ApkDownloadResult['reason'] = 'network_error';
  const normalizedExpectedSha = expectedSha256.trim().toLowerCase();
  const inAppBrowser = isInAppRestrictedBrowser();
  const canUseDirectHttpDownload = !isInsideEmbeddedIframe() && !inAppBrowser;

  // Android in-app WebViews (WhatsApp/Facebook/Instagram/TikTok) block blob: downloads silently;
  // fail fast so UI immediately offers "Open in Chrome" instead of falsely reporting success.
  if (inAppBrowser && typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '')) {
    return {
      ok: false,
      directUrl: uniqueUrls[0],
      filename,
      reason: 'in_app_browser',
    };
  }

  for (const candidate of uniqueUrls) {
    const sameOrigin = isSameOriginCandidate(candidate);

    if (sameOrigin && canUseDirectHttpDownload) {
      const directRes = await tryVerifiedDirectBrowserApkDownload({
        url: candidate,
        filename,
        fallbackTotalBytes,
        preferDirectNavigation,
        onProgress,
      });
      if (directRes) {
        return directRes;
      }
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 120_000);

    try {
      const resp = await fetch(candidate, {
        method: 'GET',
        credentials: sameOrigin ? 'include' : 'omit',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (resp.redirected && isAuthOrCookieInterstitialUrl(resp.url)) {
        sawCookieOrHtmlBlock = true;
        lastReason = 'cookie_blocked';
        lastErrorDetail = `Server redirected to authentication page (${resp.url}).`;
        controller.abort();
        continue;
      }

      if (!resp.ok) {
        if (resp.status === 401 || resp.status === 403) {
          sawCookieOrHtmlBlock = true;
          lastReason = 'cookie_blocked';
        }
        lastErrorDetail = `Download failed with HTTP ${resp.status} ${resp.statusText || ''} from ${candidate}.`.trim();
        continue;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (
        contentType.includes('text/html') ||
        contentType.includes('application/json') ||
        contentType.includes('text/plain')
      ) {
        sawCookieOrHtmlBlock = true;
        lastReason = 'cookie_blocked';
        lastErrorDetail = `Expected APK binary but server returned ${contentType || 'non-APK content'} from ${candidate}.`;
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
        lastReason = 'cookie_blocked';
        lastErrorDetail = `Downloaded file (${receivedBytes} bytes) is not a valid Android APK archive.`;
        continue;
      }
      if (headerLength > 0 && receivedBytes < headerLength) {
        lastErrorDetail = `Incomplete APK download: received ${receivedBytes} of ${headerLength} bytes.`;
        continue;
      }

      const apkBlob = new Blob(chunks, {
        type: 'application/vnd.android.package-archive',
      });

      let computedSha256 = '';
      if (
        normalizedExpectedSha &&
        typeof crypto !== 'undefined' &&
        crypto.subtle &&
        typeof crypto.subtle.digest === 'function'
      ) {
        try {
          const fullBuf = await apkBlob.arrayBuffer();
          const hashBuf = await crypto.subtle.digest('SHA-256', fullBuf);
          computedSha256 = Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          if (computedSha256 !== normalizedExpectedSha) {
            lastReason = 'checksum_mismatch';
            lastErrorDetail = `APK SHA-256 mismatch (expected ${normalizedExpectedSha.slice(0, 12)}…, got ${computedSha256.slice(0, 12)}…).`;
            continue;
          }
        } catch {
          // Proceed if WebCrypto digest unavailable
        }
      }

      onProgress?.({
        receivedBytes,
        totalBytes: totalBytes || receivedBytes,
        percent: 100,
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
        sha256: computedSha256 || undefined,
        mode: 'blob_download',
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err || 'Network error');
      lastErrorDetail = `Network error downloading ${candidate}: ${errMsg}`;
      const onProxyHost =
        isAiStudioProxyHostUrl(candidate) ||
        (typeof window !== 'undefined' && isAiStudioProxyHostUrl(window.location.origin));
      if (onProxyHost) {
        sawCookieOrHtmlBlock = true;
      }
      // For direct external APK URLs (GitHub Releases, Firebase Storage, CDN) where CORS blocks fetch(),
      // hand the URL to the top-level browser DownloadManager instead of failing with network_error.
      if (
        !sameOrigin &&
        !onProxyHost &&
        canUseDirectHttpDownload &&
        /^https?:\/\//i.test(candidate) &&
        (/\.apk(?:[?#]|$)/i.test(candidate) || !suppressExternalOpenFallback)
      ) {
        try {
          if (/\.apk(?:[?#]|$)/i.test(candidate)) {
            window.location.assign(candidate);
          } else {
            const link = document.createElement('a');
            link.href = candidate;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
          }
          return {
            ok: true,
            directUrl: candidate,
            filename,
            mode: 'external_open',
          };
        } catch {
          // Continue to next candidate
        }
      }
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
            directUrl: candidate,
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
    directUrl: uniqueUrls[0],
    filename,
    reason: sawCookieOrHtmlBlock ? 'cookie_blocked' : lastReason,
    errorDetail:
      lastErrorDetail ||
      (uniqueUrls.length === 0 ? 'No valid APK download URL is configured.' : 'Download failed before receiving APK bytes.'),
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
  const canUseDirectHttpProfile = !isInsideEmbeddedIframe() && !isInAppRestrictedBrowser();
  const isIosUa =
    typeof navigator !== 'undefined' &&
    (/iphone|ipad|ipod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1));

  for (const candidate of uniqueUrls) {
    const sameOrigin = isSameOriginCandidate(candidate);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30_000);

    try {
      if (sameOrigin && canUseDirectHttpProfile) {
        try {
          const headResp = await fetch(candidate, {
            method: 'HEAD',
            credentials: 'include',
            cache: 'no-store',
            signal: controller.signal,
          });
          const headCt = (headResp.headers.get('content-type') || '').toLowerCase();
          if (headResp.ok && !headCt.includes('text/html') && !headCt.includes('application/json')) {
            const namedProfileUrl = appendRequestedFilename(candidate, filename);
            if (isIosUa) {
              window.location.assign(namedProfileUrl);
            } else {
              triggerBlobApkSave(namedProfileUrl, filename);
            }
            const sizeBytes = Number(headResp.headers.get('content-length') || 0) || undefined;
            return {
              ok: true,
              directUrl: namedProfileUrl,
              filename,
              sizeBytes,
              mode: 'direct_http',
            };
          }
        } catch {
          // Fall through to full GET verification
        }
      }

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

      // On iOS Safari, Blob URLs cannot trigger the native Configuration Profile dialog;
      // prefer direct HTTP navigation whenever same-origin succeeded cleanly.
      if (isIosUa && sameOrigin && !isInsideEmbeddedIframe()) {
        const namedProfileUrl = appendRequestedFilename(candidate, filename);
        window.location.assign(namedProfileUrl);
        return {
          ok: true,
          directUrl: namedProfileUrl,
          filename,
          sizeBytes: text.length,
          mode: 'direct_http',
        };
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
        directUrl: sameOrigin ? candidate : undefined,
        filename,
        sizeBytes: profileBlob.size,
        mode: 'blob_download',
      };
    } catch {
      if (!sameOrigin && isAiStudioProxyHostUrl(candidate)) {
        sawCookieOrHtmlBlock = true;
      }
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
            directUrl: candidate,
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
  | 'saved_to_downloads'
  | 'direct_download'
  | 'cookie_blocked'
  | 'error';

export interface SameWindowUpdateResult {
  started: boolean;
  mode: SameWindowUpdateMode;
  blobUrl?: string;
  directUrl?: string;
  filename: string;
  sizeBytes?: number;
  fallbackUrl: string;
  message?: string;
}

const PUBLIC_PROD_DIRECT_APK_URL = 'https://qismatdraw.ai.studio/downloads/qismatdraw.apk';

function getPublicGithubReleaseApkUrl(version?: string): string {
  const clean = normalizeAppVersion(version);
  if (!clean) return '';
  return `https://github.com/qismatdraw789-byte/Qismat-Draw/releases/download/v${clean}/qismatdraw.apk`;
}

function isDirectApkBinaryUrl(rawUrl?: string): boolean {
  const raw = String(rawUrl || '').trim();
  if (!raw || raw === '/') return false;
  try {
    const parsed = new URL(raw, 'https://qismatdraw.ai.studio');
    const p = parsed.pathname.toLowerCase();
    return p.endsWith('.apk') || p.startsWith('/downloads/');
  } catch {
    return /\.apk(?:[?#]|$)/i.test(raw);
  }
}

function buildPublicDirectApkCandidates(
  updateInfo: AndroidUpdateState,
  isNative: boolean,
  explicitUrls?: string[],
  targetVersion?: string
): string[] {
  const primaryDirect: string[] = [];
  const fallbackProxy: string[] = [];

  const pushCandidate = (raw?: string) => {
    const val = String(raw || '').trim();
    if (!val || val === '/') return;
    if (isNative) {
      if (!isDirectApkBinaryUrl(val)) return;
      const resolved = val.startsWith('/')
        ? new URL(val, 'https://qismatdraw.ai.studio').toString()
        : val;
      if (isAiStudioProxyHostUrl(resolved)) {
        fallbackProxy.push(resolved);
      } else {
        primaryDirect.push(resolved);
      }
      return;
    }
    if (isDirectApkBinaryUrl(val)) {
      primaryDirect.push(val);
    } else if (!isAiStudioProxyHostUrl(val)) {
      fallbackProxy.push(val);
    }
  };

  if (explicitUrls && explicitUrls.length > 0) {
    for (const u of explicitUrls) pushCandidate(u);
  }
  if (!isNative) {
    const ghUrl = getPublicGithubReleaseApkUrl(targetVersion || updateInfo.latestVersion);
    const directIsGithubRelease = Boolean(
      updateInfo.directApkUrl &&
        /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(
          updateInfo.directApkUrl.trim()
        )
    );
    if (directIsGithubRelease && updateInfo.directApkUrl) {
      pushCandidate(updateInfo.directApkUrl);
      if (ghUrl) pushCandidate(ghUrl);
      pushCandidate('/downloads/qismatdraw.apk');
      pushCandidate(PUBLIC_PROD_DIRECT_APK_URL);
    } else {
      if (updateInfo.hasCustomUpdateUrl && updateInfo.directApkUrl) {
        pushCandidate(updateInfo.directApkUrl);
      }
      if (ghUrl) pushCandidate(ghUrl);
      pushCandidate('/downloads/qismatdraw.apk');
      pushCandidate(PUBLIC_PROD_DIRECT_APK_URL);
      if (updateInfo.directApkUrl) pushCandidate(updateInfo.directApkUrl);
    }
  } else {
    const ghUrl = getPublicGithubReleaseApkUrl(targetVersion || updateInfo.latestVersion);
    const directIsGithubRelease = Boolean(
      updateInfo.directApkUrl &&
        /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(
          updateInfo.directApkUrl.trim()
        )
    );
    if (directIsGithubRelease && updateInfo.directApkUrl) {
      pushCandidate(updateInfo.directApkUrl);
      if (ghUrl) pushCandidate(ghUrl);
    } else {
      if (updateInfo.directApkUrl) pushCandidate(updateInfo.directApkUrl);
      if (ghUrl) pushCandidate(ghUrl);
      pushCandidate(PUBLIC_PROD_DIRECT_APK_URL);
    }
  }

  return Array.from(new Set([...primaryDirect, ...fallbackProxy]));
}

/**
 * Starts the automatic update or direct mobile Downloads save inside the SAME modal window:
 * 1. When native `QismatNativeUpdater` is present (Android APK build), either streams straight
 *    into the mobile's public Downloads folder (`saveToDownloadsOnly`) or downloads & launches
 *    Android's FileProvider PackageInstaller in-place.
 * 2. In browser / PWA / embedded view, verifies the APK on the same page and starts the
 *    native browser DownloadManager save straight into the mobile Downloads folder.
 */
export async function startSameWindowApkUpdate(params: {
  updateInfo: AndroidUpdateState;
  isNative: boolean;
  overrideUrls?: string[];
  targetVersionOverride?: string;
  saveToDownloadsOnly?: boolean;
  fallbackTotalBytes?: number;
  expectedSha256?: string;
  keepBlobUrl?: boolean;
  onProgress?: (progress: ApkDownloadProgress) => void;
  onPhaseChange?: (phase: NativeApkUpdatePhase, message?: string) => void;
}): Promise<SameWindowUpdateResult> {
  const {
    updateInfo,
    isNative,
    overrideUrls,
    targetVersionOverride,
    saveToDownloadsOnly = false,
    fallbackTotalBytes,
    expectedSha256,
    keepBlobUrl = true,
    onProgress,
    onPhaseChange,
  } = params;

  const targetVersion =
    targetVersionOverride || updateInfo.latestVersion || getInstalledMobileAppVersion();
  const filename = `QismatDraw-v${targetVersion}.apk`;
  const candidateUrls = buildPublicDirectApkCandidates(
    updateInfo,
    isNative,
    overrideUrls,
    targetVersion
  );
  const fallbackUrl = candidateUrls[0] || PUBLIC_PROD_DIRECT_APK_URL;

  onPhaseChange?.('downloading', 'Starting verified APK download...');
  onProgress?.({ receivedBytes: 0, totalBytes: fallbackTotalBytes || 0, percent: 0 });

  // 1. Native Android downloader (save to public Downloads folder OR launch in-place installer)
  // Automatically tries every verified direct APK candidate in order without ever opening a browser.
  const useNativeDownloadsFolder = saveToDownloadsOnly && isNative && isNativeDownloadsFolderSaverAvailable();
  const useNativeInstaller = !saveToDownloadsOnly && isNative && isNativeApkUpdaterAvailable();

  if (useNativeDownloadsFolder || useNativeInstaller) {
    const stripQueryAndHash = (url: string): string => {
      try {
        const parsed = new URL(url, 'https://qismatdraw.ai.studio');
        return `${parsed.origin}${parsed.pathname}`.toLowerCase();
      } catch {
        return url.split(/[?#]/)[0].trim().toLowerCase();
      }
    };
    const isServerReportedApkCandidate = (candidateUrl: string): boolean => {
      const normalized = stripQueryAndHash(candidateUrl);
      const ghUrl = getPublicGithubReleaseApkUrl(targetVersion);
      return (
        normalized.includes('qismatdraw.ai.studio/downloads/') ||
        candidateUrl.trim().toLowerCase().startsWith('/downloads/') ||
        (Boolean(updateInfo.directApkUrl) &&
          normalized === stripQueryAndHash(updateInfo.directApkUrl)) ||
        (Boolean(ghUrl) && normalized === stripQueryAndHash(ghUrl))
      );
    };

    const runSingleNativeAttempt = (rawUrl: string) => {
      const attemptUrl = appendRequestedFilename(rawUrl, filename);
      const useAttemptSha = Boolean(expectedSha256 && isServerReportedApkCandidate(rawUrl));
      return new Promise<SameWindowUpdateResult>((resolve) => {
        let settled = false;
        const previousHandler = window.__onQismatNativeUpdateEvent;
        const timeoutId = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          window.__onQismatNativeUpdateEvent = previousHandler;
          resolve({
            started: false,
            mode: 'error',
            directUrl: attemptUrl,
            filename,
            fallbackUrl: attemptUrl,
            message: 'Timed out while downloading APK.',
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

          if (ev.phase === 'saved_to_downloads') {
            finish({
              started: true,
              mode: 'saved_to_downloads',
              directUrl: attemptUrl,
              filename,
              sizeBytes: ev.totalBytes || ev.receivedBytes,
              fallbackUrl: attemptUrl,
              message: ev.message,
            });
          } else if (ev.phase === 'installer_launched') {
            void cleanupOutdatedAppStorage(targetVersion);
            finish({
              started: true,
              mode: 'native_installer_launched',
              directUrl: attemptUrl,
              filename,
              sizeBytes: ev.totalBytes || ev.receivedBytes,
              fallbackUrl: attemptUrl,
              message: ev.message,
            });
          } else if (ev.phase === 'permission_needed') {
            finish({
              started: true,
              mode: 'native_permission_needed',
              directUrl: attemptUrl,
              filename,
              sizeBytes: ev.totalBytes || ev.receivedBytes,
              fallbackUrl: attemptUrl,
              message: ev.message,
            });
          } else if (ev.phase === 'cookie_blocked') {
            finish({
              started: false,
              mode: 'cookie_blocked',
              directUrl: attemptUrl,
              filename,
              fallbackUrl: attemptUrl,
              message: ev.message,
            });
          } else if (ev.phase === 'error') {
            finish({
              started: false,
              mode: 'error',
              directUrl: attemptUrl,
              filename,
              fallbackUrl: attemptUrl,
              message: ev.message,
            });
          }
        };

        try {
          const kickedOff = useNativeDownloadsFolder
            ? window.QismatNativeUpdater?.downloadToDownloadsFolder?.(attemptUrl, filename)
            : useAttemptSha && expectedSha256 && typeof window.QismatNativeUpdater?.downloadAndInstallVerified === 'function'
              ? window.QismatNativeUpdater.downloadAndInstallVerified(attemptUrl, targetVersion, expectedSha256)
              : window.QismatNativeUpdater?.downloadAndInstall?.(attemptUrl, targetVersion);
          if (!kickedOff) {
            finish({
              started: false,
              mode: 'error',
              directUrl: attemptUrl,
              filename,
              fallbackUrl: attemptUrl,
              message: 'Updater is already downloading.',
            });
          }
        } catch {
          finish({
            started: false,
            mode: 'error',
            directUrl: attemptUrl,
            filename,
            fallbackUrl: attemptUrl,
            message: 'Could not start native APK downloader.',
          });
        }
      });
    };

    const nativeCandidates = candidateUrls.length > 0 ? candidateUrls : [PUBLIC_PROD_DIRECT_APK_URL];
    let lastNativeResult: SameWindowUpdateResult | null = null;
    for (const candidateUrl of nativeCandidates) {
      const nativeResult = await runSingleNativeAttempt(candidateUrl);
      if (
        nativeResult.started ||
        nativeResult.mode === 'native_installer_launched' ||
        nativeResult.mode === 'native_permission_needed' ||
        nativeResult.mode === 'saved_to_downloads'
      ) {
        return nativeResult;
      }
      lastNativeResult = nativeResult;
      // Stop immediately if native downloader is busy or the signing certificate itself does not match
      if (/already downloading|signing certificate|legacy signing key|signature verification failed/i.test(nativeResult.message || '')) {
        return nativeResult;
      }
    }

    if (lastNativeResult) {
      return {
        ...lastNativeResult,
        mode: lastNativeResult.mode === 'cookie_blocked' ? 'error' : lastNativeResult.mode,
        message:
          lastNativeResult.message ||
          'Could not download the verified APK right now. Please check your internet connection and tap Try Again.',
      };
    }
  }

  // 2. Same-window verified APK download + outdated cache cleanup (Web / PWA)
  const dl = await downloadVerifiedApkFile({
    urls: candidateUrls,
    filename,
    fallbackTotalBytes,
    expectedSha256,
    keepBlobUrl,
    suppressExternalOpenFallback: true,
    preferDirectNavigation: !isNative,
    onProgress,
  });

  if (dl.ok) {
    onPhaseChange?.('installer_launched', 'Download started! Saving to your mobile Downloads folder...');
    if (!saveToDownloadsOnly) {
      void cleanupOutdatedAppStorage(targetVersion);
    }
    return {
      started: true,
      mode: 'direct_download',
      blobUrl: dl.blobUrl,
      directUrl: dl.directUrl,
      filename,
      sizeBytes: dl.sizeBytes,
      fallbackUrl,
    };
  }

  const resolvedMode: SameWindowUpdateMode =
    dl.reason === 'cookie_blocked' ? 'cookie_blocked' : 'error';
  const detailMessage =
    dl.errorDetail ||
    (dl.reason === 'in_app_browser'
      ? 'This in-app browser blocked the APK download. Please open Qismat Draw in Chrome to save the APK.'
      : dl.reason === 'cookie_blocked'
        ? 'Could not retrieve the verified APK file right now. Please try again.'
        : 'Download failed with an unexpected network error.');
  onPhaseChange?.(resolvedMode, detailMessage);
  return {
    started: false,
    mode: resolvedMode,
    directUrl: dl.directUrl || candidateUrls[0],
    filename,
    fallbackUrl: dl.directUrl || candidateUrls[0] || fallbackUrl,
    message: detailMessage,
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
  iosAppVersion: INSTALLED_MOBILE_APP_VERSION,
  minAndroidVersion: '6.0',
  minIosVersion: '12.0',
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

  inflightPromise = fetch(`/api/mobile-app/config${force ? '?force=1' : ''}`, {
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

export interface OpenInstalledAppResult {
  launched: boolean;
  reason?: 'already_in_app' | 'webclip_home_screen' | 'fallback_not_opened';
}

/**
 * Directly launches the installed QismatDraw application on Android or iOS
 * from a mobile browser using Android Intent / custom URI scheme (qismatdraw://).
 */
export async function openInstalledApplication(params: {
  platform: 'android' | 'ios' | 'desktop';
  browserHint?: string;
  androidPackageId?: string;
  preferNativeScheme?: boolean;
  isAlreadyInApp?: boolean;
}): Promise<OpenInstalledAppResult> {
  if (typeof window === 'undefined') {
    return { launched: false, reason: 'fallback_not_opened' };
  }

  if (params.isAlreadyInApp) {
    return { launched: true, reason: 'already_in_app' };
  }

  const schemeUrl = 'qismatdraw://open';
  const pkg = (params.androidPackageId || 'app.qismatdraw.mobile').trim() || 'app.qismatdraw.mobile';
  const currentHomeUrl = `${window.location.origin}/?open_app=1`;

  if (params.platform === 'ios' && params.preferNativeScheme === false) {
    // Installed via Safari Home Screen / .mobileconfig WebClip (no custom scheme registered in iOS).
    return { launched: false, reason: 'webclip_home_screen' };
  }

  const targetUri =
    params.platform === 'android' &&
    (params.browserHint === 'chrome' ||
      params.browserHint === 'samsung' ||
      params.browserHint === 'edge')
      ? `intent://open#Intent;scheme=qismatdraw;package=${encodeURIComponent(
          pkg
        )};S.browser_fallback_url=${encodeURIComponent(currentHomeUrl)};end`
      : params.platform === 'desktop'
        ? currentHomeUrl
        : schemeUrl;

  if (params.platform === 'desktop') {
    try {
      window.open(currentHomeUrl, '_blank', 'noopener,noreferrer');
      return { launched: true };
    } catch {
      window.location.assign(currentHomeUrl);
      return { launched: true };
    }
  }

  return await new Promise<OpenInstalledAppResult>((resolve) => {
    let settled = false;
    let leftPage = false;

    const cleanup = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('blur', onLeave);
    };

    const finish = (res: OpenInstalledAppResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const onLeave = () => {
      leftPage = true;
      finish({ launched: true });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        leftPage = true;
        finish({ launched: true });
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('blur', onLeave);

    try {
      const link = document.createElement('a');
      link.href = targetUri;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      try {
        window.location.assign(targetUri);
      } catch {
        // Handled by fallback timeout
      }
    }

    window.setTimeout(() => {
      if (!leftPage) {
        finish({
          launched: false,
          reason:
            params.platform === 'ios' ? 'webclip_home_screen' : 'fallback_not_opened',
        });
      }
    }, 1500);
  });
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

// ---------------------------------------------------------------------------
// Universal Cross-Platform App Update Engine (Android / iOS / Web)
// ---------------------------------------------------------------------------

export interface AppVersionApiResponse {
  version: string;
  webVersion: string;
  webBuildId: string;
  webBuiltAt?: string;
  androidVersion: string;
  iosVersion: string;
  minSupportedVersion: string;
  mandatory: boolean;
  releaseNotes: string;
  publishedReleaseId: string;
  androidChannel: AndroidUpdateChannel;
  androidPlayStoreUrl: string;
  androidApkUrl: string;
  androidApkBundledVersion?: string;
  androidVersionCode?: number;
  androidApkSizeBytes?: number;
  androidApkSha256?: string;
  androidApkSource?: 'github_release' | 'hosted_apk';
  androidReleaseTag?: string;
  iosAppStoreUrl: string;
  publishedAtMs?: number;
  checkedAt?: string;
}

export interface IosStoreLookupResult {
  ok: boolean;
  found: boolean;
  bundleId: string;
  country: string;
  version?: string;
  trackViewUrl?: string;
  releaseNotes?: string;
  trackName?: string;
  minimumOsVersion?: string;
  currentVersionReleaseDate?: string;
}

export type UniversalUpdateDestination =
  | 'play_in_app_or_store'
  | 'verified_apk'
  | 'app_store'
  | 'web_sw_refresh';

export interface UniversalUpdateState {
  platform: AppPlatform;
  isNativeShell: boolean;
  isIosDevice: boolean;
  hasUpdate: boolean;
  installedVersion: string;
  latestVersion: string;
  minSupportedVersion: string;
  belowMinSupported: boolean;
  isMandatory: boolean;
  canDismissLater: boolean;
  publishedReleaseId: string;
  releaseNotes: string;
  destination: UniversalUpdateDestination;
  androidChannel: AndroidUpdateChannel;
  playStoreUrl: string;
  playStoreAvailableOnDevice: boolean;
  directApkUrl: string;
  updatePageUrl: string;
  iosAppStoreUrl: string;
  iosAppStoreAvailable: boolean;
  webBuildChanged: boolean;
  swUpdateReady: boolean;
  staleServerApkMismatch: boolean;
  hostedApkVersion: string;
}

const PENDING_UPDATE_VERIFY_KEY = 'qismatdraw_pending_update_verify_v1';
const VERIFIED_CONFIRMATION_SHOWN_KEY = 'qismatdraw_verified_confirmation_shown_v1';
const RELOADED_BUILD_ID_KEY = 'qismatdraw_reloaded_web_build_v1';

export function detectIsIosUserAgent(userAgentOverride?: string): boolean {
  if (typeof navigator === 'undefined' && !userAgentOverride) return false;
  const ua = userAgentOverride ?? navigator.userAgent ?? '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  const maxTouch = typeof navigator !== 'undefined' ? Number(navigator.maxTouchPoints || 0) : 0;
  return /iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
}

export function detectCurrentAppPlatform(): AppPlatform {
  if (typeof window === 'undefined') return 'web';
  try {
    if (
      window.QismatNativeUpdater &&
      (typeof window.QismatNativeUpdater.isSupported !== 'function' ||
        window.QismatNativeUpdater.isSupported())
    ) {
      return 'android';
    }
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          getPlatform?: () => string;
        };
      }
    ).Capacitor;
    if (cap?.isNativePlatform?.()) {
      const plat = String(cap.getPlatform?.() || '').toLowerCase();
      if (plat === 'ios') return 'ios';
      if (plat === 'android') return 'android';
    }
  } catch {
    // Fall back to web
  }
  return 'web';
}

export async function getNativeCapacitorAppVersionAsync(): Promise<string> {
  const syncVer = getInstalledMobileAppVersion();
  if (typeof window === 'undefined') return syncVer;
  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            App?: {
              getInfo?: () => Promise<{ version?: string; build?: string }>;
            };
          };
        };
      }
    ).Capacitor;
    const info = await cap?.Plugins?.App?.getInfo?.();
    const capVer = normalizeAppVersion(info?.version);
    if (capVer) return capVer;
  } catch {
    // Ignore when @capacitor/app plugin is not registered
  }
  return syncVer;
}

export function isPlayStoreAvailableOnDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.QismatNativeUpdater?.isPlayStoreInstalled?.());
  } catch {
    return false;
  }
}

export function isAppInstalledFromPlayStore(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.QismatNativeUpdater?.isInstalledFromPlayStore?.());
  } catch {
    return false;
  }
}

export function openAndroidPlayStorePage(url: string): boolean {
  if (typeof window === 'undefined') return false;
  const cleanUrl = String(url || '').trim() || 'https://play.google.com/store/apps/details?id=app.qismatdraw.mobile';
  try {
    if (window.QismatNativeUpdater?.openPlayStorePage?.(cleanUrl)) {
      return true;
    }
  } catch {
    // Fall back to external navigation
  }
  try {
    const link = document.createElement('a');
    link.href = cleanUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

export async function startGooglePlayInAppUpdateFlow(
  immediate: boolean
): Promise<'started' | 'unavailable'> {
  if (typeof window === 'undefined') return 'unavailable';
  const starter = window.QismatNativeUpdater?.startPlayInAppUpdate;
  if (typeof starter !== 'function') return 'unavailable';

  return new Promise<'started' | 'unavailable'>((resolve) => {
    let settled = false;
    const prev = window.__onQismatNativeUpdateEvent;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.__onQismatNativeUpdateEvent = prev;
      resolve('unavailable');
    }, 6000);

    window.__onQismatNativeUpdateEvent = (ev) => {
      if (ev?.phase === 'play_update_started') {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          window.__onQismatNativeUpdateEvent = prev;
          resolve('started');
        }
      } else if (ev?.phase === 'play_update_unavailable' || ev?.phase === 'error') {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          window.__onQismatNativeUpdateEvent = prev;
          resolve('unavailable');
        }
      } else {
        prev?.(ev);
      }
    };

    try {
      const ok = starter(immediate);
      if (!ok && !settled) {
        settled = true;
        window.clearTimeout(timer);
        window.__onQismatNativeUpdateEvent = prev;
        resolve('unavailable');
      }
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        window.__onQismatNativeUpdateEvent = prev;
        resolve('unavailable');
      }
    }
  });
}

let cachedAppVersionInfo: { data: AppVersionApiResponse; fetchedAt: number } | null = null;

export async function fetchAppVersionInfo(force = false): Promise<AppVersionApiResponse | null> {
  if (!force && cachedAppVersionInfo && Date.now() - cachedAppVersionInfo.fetchedAt < 15_000) {
    return cachedAppVersionInfo.data;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 5000)
      : undefined;
  try {
    const resp = await fetch(`/api/app-version${force ? '?force=1' : ''}`, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    const data = (await resp.json()) as AppVersionApiResponse;
    if (data && typeof data.version === 'string') {
      cachedAppVersionInfo = { data, fetchedAt: Date.now() };
      return data;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

export async function fetchIosStoreLookup(
  bundleId = 'app.qismatdraw.mobile',
  country = 'pk'
): Promise<IosStoreLookupResult | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 4500)
      : undefined;
  try {
    const resp = await fetch(
      `/api/mobile-app/ios-store-lookup?bundleId=${encodeURIComponent(bundleId)}&country=${encodeURIComponent(country)}`,
      {
        credentials: 'omit',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller?.signal,
      }
    );
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return (await resp.json()) as IosStoreLookupResult;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

export function computeUniversalUpdateState(params: {
  platform?: AppPlatform;
  isNativeShell?: boolean;
  isIosDevice?: boolean;
  installedVersion?: string;
  currentBuildId?: string;
  appRelease?: Partial<AppReleaseSettings> | null;
  legacyPaymentSettings?: {
    androidLatestVersion?: string;
    androidUpdateUrl?: string;
    androidUpdateNotes?: string;
    forceAndroidUpdate?: boolean;
    publicShareOrigin?: string;
  };
  appVersionInfo?: Partial<AppVersionApiResponse> | null;
  mobileAppConfig?: Partial<MobileAppConfig> | null;
  iosStoreLookup?: IosStoreLookupResult | null;
  swUpdateAvailable?: boolean;
  serverConfigChecked?: boolean;
  playStoreAvailableOnDevice?: boolean;
  installedFromPlayStore?: boolean;
}): UniversalUpdateState {
  const platform = params.platform || detectCurrentAppPlatform();
  const isIosDevice = params.isIosDevice ?? (platform === 'ios' || detectIsIosUserAgent());
  const isNativeShell =
    params.isNativeShell ?? (platform === 'android' || platform === 'ios');

  const installedVersion =
    normalizeAppVersion(params.installedVersion) || getInstalledMobileAppVersion();
  const currentBuildId = String(params.currentBuildId ?? APP_BUILD_ID).trim();

  const rel = params.appRelease;
  const verInfo = params.appVersionInfo;
  const legacy = params.legacyPaymentSettings;
  const minSupportedVersion =
    normalizeAppVersion(rel?.minSupportedVersion) ||
    normalizeAppVersion(verInfo?.minSupportedVersion) ||
    '1.0.0';
  const belowMinSupported = compareSemver(installedVersion, minSupportedVersion) < 0;
  const isMandatory = Boolean(
    rel?.mandatory || verInfo?.mandatory || legacy?.forceAndroidUpdate || belowMinSupported
  );
  const canDismissLater = !isMandatory;

  const publishedReleaseId = String(
    rel?.publishedReleaseId || verInfo?.publishedReleaseId || ''
  ).trim();
  const releaseNotes =
    (rel?.releaseNotes || verInfo?.releaseNotes || legacy?.androidUpdateNotes || '').trim() ||
    'Performance improvements, real-time draw updates, and enhanced security verification.';

  const publicOrigin = legacy?.publicShareOrigin || '';
  const playStoreUrl = String(
    rel?.androidPlayStoreUrl || verInfo?.androidPlayStoreUrl || ''
  ).trim();
  const androidChannel: AndroidUpdateChannel =
    rel?.androidChannel || verInfo?.androidChannel || 'verified_apk';
  const playStoreAvailableOnDevice =
    params.playStoreAvailableOnDevice ?? isPlayStoreAvailableOnDevice();
  const installedFromPlayStore =
    params.installedFromPlayStore ?? isAppInstalledFromPlayStore();

  // 1. iOS Native / iOS Device branch: NEVER emit Android APK URLs!
  if (platform === 'ios') {
    const itunesVer =
      params.iosStoreLookup?.found ? normalizeAppVersion(params.iosStoreLookup.version) : '';
    const relIosVer =
      normalizeAppVersion(rel?.iosVersion) ||
      normalizeAppVersion(rel?.latestVersion) ||
      normalizeAppVersion(verInfo?.iosVersion) ||
      normalizeAppVersion(params.mobileAppConfig?.iosAppVersion);

    let latestVersion = installedVersion;
    if (itunesVer && relIosVer) {
      latestVersion = compareSemver(itunesVer, relIosVer) >= 0 ? itunesVer : relIosVer;
    } else if (itunesVer || relIosVer) {
      latestVersion = itunesVer || relIosVer;
    }

    const iosAppStoreUrl = String(
      (params.iosStoreLookup?.found && params.iosStoreLookup.trackViewUrl) ||
        rel?.iosAppStoreUrl ||
        verInfo?.iosAppStoreUrl ||
        ''
    ).trim();
    const hasUpdate = Boolean(
      latestVersion &&
        compareSemver(latestVersion, installedVersion) > 0 &&
        (iosAppStoreUrl || isMandatory)
    );

    return {
      platform,
      isNativeShell: true,
      isIosDevice: true,
      hasUpdate,
      installedVersion,
      latestVersion: latestVersion || installedVersion,
      minSupportedVersion,
      belowMinSupported,
      isMandatory,
      canDismissLater,
      publishedReleaseId:
        publishedReleaseId || `rel_${(latestVersion || installedVersion).replace(/\./g, '_')}`,
      releaseNotes:
        (params.iosStoreLookup?.found && params.iosStoreLookup.releaseNotes) || releaseNotes,
      destination: 'app_store',
      androidChannel,
      playStoreUrl: '',
      playStoreAvailableOnDevice: false,
      directApkUrl: '', // Strictly never expose APK to iOS users
      updatePageUrl: iosAppStoreUrl || resolveSafeUpdateUrl('/download', publicOrigin, '/download'),
      iosAppStoreUrl,
      iosAppStoreAvailable: Boolean(iosAppStoreUrl),
      webBuildChanged: false,
      swUpdateReady: false,
      staleServerApkMismatch: false,
      hostedApkVersion: '',
    };
  }

  // 2. Android Native Wrapper branch: Play Store / Play In-App Update or Verified Signed APK
  if (platform === 'android') {
    const targetAndroidVersion =
      normalizeAppVersion(rel?.androidVersion) ||
      normalizeAppVersion(rel?.latestVersion) ||
      normalizeAppVersion(verInfo?.androidVersion) ||
      normalizeAppVersion(legacy?.androidLatestVersion);

    const configuredApkUrl = String(rel?.androidApkUrl || legacy?.androidUpdateUrl || '').trim();
    const serverApkUrl = String(
      verInfo?.androidApkUrl || params.mobileAppConfig?.androidApkUrl || ''
    ).trim();
    const hostedApkVer =
      normalizeAppVersion(verInfo?.androidApkBundledVersion) ||
      normalizeAppVersion(params.mobileAppConfig?.androidApkBundledVersion) ||
      normalizeAppVersion(params.mobileAppConfig?.androidApkVersion);

    const serverApkSource =
      verInfo?.androidApkSource || params.mobileAppConfig?.androidApkSource;

    const androidState = computeAndroidUpdateState({
      androidLatestVersion: targetAndroidVersion,
      androidUpdateUrl: configuredApkUrl,
      androidUpdateNotes: releaseNotes,
      forceAndroidUpdate: isMandatory,
      publicShareOrigin: publicOrigin,
      serverApkVersion: hostedApkVer,
      serverApkUrl,
      serverApkSource,
      serverConfigChecked: params.serverConfigChecked,
      installedVersion,
    });

    const targetHigherThanInstalled = Boolean(
      targetAndroidVersion && compareSemver(targetAndroidVersion, installedVersion) > 0
    );
    const preferPlayStore =
      androidChannel === 'play_store' ||
      (androidChannel === 'play_store_or_apk' && installedFromPlayStore);

    if (preferPlayStore) {
      return {
        platform: 'android',
        isNativeShell: true,
        isIosDevice: false,
        hasUpdate: targetHigherThanInstalled,
        installedVersion,
        latestVersion: targetAndroidVersion || installedVersion,
        minSupportedVersion,
        belowMinSupported,
        isMandatory,
        canDismissLater,
        publishedReleaseId:
          publishedReleaseId ||
          `rel_${(targetAndroidVersion || installedVersion).replace(/\./g, '_')}`,
        releaseNotes,
        destination: 'play_in_app_or_store',
        androidChannel,
        playStoreUrl,
        playStoreAvailableOnDevice,
        directApkUrl: androidChannel === 'play_store' ? '' : androidState.directApkUrl,
        updatePageUrl: playStoreUrl,
        iosAppStoreUrl: '',
        iosAppStoreAvailable: false,
        webBuildChanged: false,
        swUpdateReady: false,
        staleServerApkMismatch: androidState.staleServerApkMismatch,
        hostedApkVersion: hostedApkVer,
      };
    }

    return {
      platform: 'android',
      isNativeShell: true,
      isIosDevice: false,
      hasUpdate: androidState.hasUpdate || belowMinSupported,
      installedVersion,
      latestVersion:
        belowMinSupported && targetAndroidVersion
          ? targetAndroidVersion
          : androidState.latestVersion,
      minSupportedVersion,
      belowMinSupported,
      isMandatory,
      canDismissLater,
      publishedReleaseId:
        publishedReleaseId || `rel_${androidState.latestVersion.replace(/\./g, '_')}`,
      releaseNotes: androidState.releaseNotes,
      destination: 'verified_apk',
      androidChannel,
      playStoreUrl,
      playStoreAvailableOnDevice,
      directApkUrl: androidState.directApkUrl,
      updatePageUrl: androidState.updateUrl,
      iosAppStoreUrl: '',
      iosAppStoreAvailable: false,
      webBuildChanged: false,
      swUpdateReady: false,
      staleServerApkMismatch: androidState.staleServerApkMismatch,
      hostedApkVersion: androidState.hostedApkVersion,
    };
  }

  // 3. Web / PWA branch (Desktop, Android Web, iOS Safari Web)
  const targetWebVersion =
    normalizeAppVersion(rel?.webVersion) ||
    normalizeAppVersion(rel?.latestVersion) ||
    normalizeAppVersion(verInfo?.webVersion) ||
    installedVersion;
  const swUpdateReady = Boolean(
    params.swUpdateAvailable ||
      (typeof window !== 'undefined' && window.__QISMAT_SW_UPDATE_READY__)
  );

  let alreadyReloadedThisBuild = false;
  if (typeof window !== 'undefined' && verInfo?.webBuildId) {
    try {
      const marker = window.sessionStorage.getItem(RELOADED_BUILD_ID_KEY) || '';
      alreadyReloadedThisBuild = marker === verInfo.webBuildId;
    } catch {
      // Ignore storage failures
    }
  }

  const webBuildChanged = Boolean(
    verInfo?.webBuildId &&
      currentBuildId &&
      verInfo.webBuildId !== currentBuildId &&
      !alreadyReloadedThisBuild
  );
  const newerWebSemver = Boolean(
    targetWebVersion && compareSemver(targetWebVersion, installedVersion) > 0
  );
  const hasUpdate = Boolean(newerWebSemver || swUpdateReady || webBuildChanged);

  const iosAppStoreUrl = String(
    (params.iosStoreLookup?.found && params.iosStoreLookup.trackViewUrl) ||
      rel?.iosAppStoreUrl ||
      verInfo?.iosAppStoreUrl ||
      ''
  ).trim();

  return {
    platform: 'web',
    isNativeShell,
    isIosDevice,
    hasUpdate,
    installedVersion,
    latestVersion: targetWebVersion || installedVersion,
    minSupportedVersion,
    belowMinSupported,
    isMandatory,
    canDismissLater,
    publishedReleaseId:
      publishedReleaseId || `rel_${(targetWebVersion || installedVersion).replace(/\./g, '_')}`,
    releaseNotes,
    destination: 'web_sw_refresh',
    androidChannel,
    playStoreUrl: isIosDevice ? '' : playStoreUrl,
    playStoreAvailableOnDevice: false,
    directApkUrl: '', // Web updates via safe SW/cache reload; /download page handles APK download only on non-iOS
    updatePageUrl: resolveSafeUpdateUrl('/', publicOrigin, '/'),
    iosAppStoreUrl,
    iosAppStoreAvailable: Boolean(iosAppStoreUrl),
    webBuildChanged,
    swUpdateReady,
    staleServerApkMismatch: false,
    hostedApkVersion: '',
  };
}

export interface PendingUpdateVerification {
  targetVersion: string;
  previousVersion: string;
  platform: AppPlatform;
  publishedReleaseId: string;
  targetBuildId?: string;
  startedAtMs: number;
}

export function markPendingUpdateVerification(params: {
  targetVersion: string;
  previousVersion: string;
  platform: AppPlatform;
  publishedReleaseId: string;
  targetBuildId?: string;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: PendingUpdateVerification = {
      targetVersion: normalizeAppVersion(params.targetVersion) || params.targetVersion,
      previousVersion: normalizeAppVersion(params.previousVersion) || params.previousVersion,
      platform: params.platform,
      publishedReleaseId: params.publishedReleaseId,
      targetBuildId: params.targetBuildId,
      startedAtMs: Date.now(),
    };
    window.localStorage.setItem(PENDING_UPDATE_VERIFY_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

export function evaluateAndVerifyPostUpdate(params: {
  runningVersion: string;
  platform: AppPlatform;
  currentBuildId?: string;
}): {
  justVerified: boolean;
  verifiedVersion: string;
  previousVersion: string;
  publishedReleaseId: string;
  pendingMismatchMessage?: string;
} {
  if (typeof window === 'undefined') {
    return {
      justVerified: false,
      verifiedVersion: params.runningVersion,
      previousVersion: '',
      publishedReleaseId: '',
    };
  }
  try {
    const raw = window.localStorage.getItem(PENDING_UPDATE_VERIFY_KEY);
    if (!raw) {
      return {
        justVerified: false,
        verifiedVersion: params.runningVersion,
        previousVersion: '',
        publishedReleaseId: '',
      };
    }
    const pending = JSON.parse(raw) as PendingUpdateVerification;
    if (!pending || pending.platform !== params.platform) {
      return {
        justVerified: false,
        verifiedVersion: params.runningVersion,
        previousVersion: '',
        publishedReleaseId: '',
      };
    }
    // Expire pending markers older than 24 hours
    if (Date.now() - Number(pending.startedAtMs || 0) > 24 * 60 * 60 * 1000) {
      window.localStorage.removeItem(PENDING_UPDATE_VERIFY_KEY);
      return {
        justVerified: false,
        verifiedVersion: params.runningVersion,
        previousVersion: '',
        publishedReleaseId: '',
      };
    }

    const versionReached =
      compareSemver(params.runningVersion, pending.targetVersion) >= 0 &&
      (compareSemver(params.runningVersion, pending.previousVersion) > 0 ||
        Boolean(pending.targetBuildId && params.currentBuildId === pending.targetBuildId));

    if (versionReached) {
      const confirmationTag = `${params.platform}:${params.runningVersion}:${pending.publishedReleaseId}`;
      const alreadyShown =
        window.localStorage.getItem(VERIFIED_CONFIRMATION_SHOWN_KEY) === confirmationTag;
      window.localStorage.removeItem(PENDING_UPDATE_VERIFY_KEY);
      window.sessionStorage.removeItem('qismatdraw_dismissed_update_version');
      try {
        window.localStorage.setItem(VERIFIED_CONFIRMATION_SHOWN_KEY, confirmationTag);
      } catch {
        // Ignore write issues
      }
      return {
        justVerified: !alreadyShown,
        verifiedVersion: params.runningVersion,
        previousVersion: pending.previousVersion,
        publishedReleaseId: pending.publishedReleaseId,
      };
    }
  } catch {
    // Ignore parse errors
  }
  return {
    justVerified: false,
    verifiedVersion: params.runningVersion,
    previousVersion: '',
    publishedReleaseId: '',
  };
}

/**
 * Safely updates the Service Worker, clears stale Workbox/runtime caches, marks
 * pending verification, and performs a single clean cache-busted reload on Web.
 */
export async function applyWebAppUpdateSafely(params: {
  targetVersion: string;
  targetBuildId?: string;
  publishedReleaseId: string;
  onProgress?: (percent: number, message: string) => void;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const report = (pct: number, msg: string) => {
    try {
      params.onProgress?.(pct, msg);
    } catch {
      // Non-blocking progress callback
    }
  };
  const currentVersion = getInstalledMobileAppVersion();
  report(15, 'Preparing update safely...');
  markPendingUpdateVerification({
    targetVersion: params.targetVersion || currentVersion,
    previousVersion: currentVersion,
    platform: 'web',
    publishedReleaseId: params.publishedReleaseId || `rel_${currentVersion.replace(/\./g, '_')}`,
    targetBuildId: params.targetBuildId,
  });

  if (params.targetBuildId) {
    try {
      window.sessionStorage.setItem(RELOADED_BUILD_ID_KEY, params.targetBuildId);
    } catch {
      // Ignore storage error
    }
  }

  try {
    window.localStorage.removeItem('qismatdraw_cached_appearance_v1');
    window.sessionStorage.removeItem('qismatdraw_dismissed_update_version');
  } catch {
    // Ignore storage error
  }

  // Clear outdated CacheStorage entries only (never clears auth/account/ticket/wallet data)
  report(45, 'Downloading latest application assets...');
  try {
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // Non-blocking
  }

  // Trigger SW skipWaiting & update
  report(75, 'Activating new version...');
  try {
    if (typeof window.__QISMAT_UPDATE_SW__ === 'function') {
      await Promise.race([
        window.__QISMAT_UPDATE_SW__(false),
        new Promise((res) => window.setTimeout(res, 2500)),
      ]);
    }
    const reg =
      window.__QISMAT_SW_REGISTRATION__ ||
      ('serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration().catch(() => null)
        : null);
    if (reg) {
      await reg.update().catch(() => undefined);
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        await new Promise((res) => window.setTimeout(res, 400));
      }
    }
  } catch {
    // Proceed to hard reload
  }

  report(100, 'Reloading Qismat Draw...');
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('_app_v', params.targetBuildId || params.targetVersion || String(Date.now()));
    window.location.replace(u.toString());
  } catch {
    window.location.reload();
  }
}


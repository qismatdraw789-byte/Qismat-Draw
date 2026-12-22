import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Loader2, MoreVertical, RefreshCw, Share, ShieldCheck, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { detectDeviceInfo } from '../lib/deviceDetection';
import {
  DEFAULT_MOBILE_APP_CONFIG,
  buildChromeIntentUrl,
  buildCurrentOriginDownloadUrl,
  downloadVerifiedApkFile,
  downloadVerifiedIosProfileFile,
  fetchMobileAppConfig,
  getInstalledMobileAppVersion,
  openInstalledApplication,
  resolvePublicMobilePackageUrl,
  startSameWindowApkUpdate,
  type ApkDownloadProgress,
  type MobileAppConfig,
} from '../lib/mobileAppConfig';
import { copyTextToClipboard } from '../lib/formatters';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
} from '../lib/mobileSessionBridge';

interface HomeAppDownloadBannerProps {
  publicShareOrigin?: string;
}

export function HomeAppDownloadBanner({ publicShareOrigin = '' }: HomeAppDownloadBannerProps) {
  const { t } = useLanguage();
  const [config, setConfig] = useState<MobileAppConfig>(DEFAULT_MOBILE_APP_CONFIG);
  const [downloadingPlatform, setDownloadingPlatform] = useState<'android' | 'ios' | null>(null);
  const [androidProgress, setAndroidProgress] = useState<ApkDownloadProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusKind, setStatusKind] = useState<'info' | 'success' | 'warning'>('info');
  const [readyBlobUrl, setReadyBlobUrl] = useState('');
  const [readyDirectUrl, setReadyDirectUrl] = useState('');
  const [readyFilename, setReadyFilename] = useState('');
  const [cookieBlocked, setCookieBlocked] = useState(false);
  const [androidDownloadFailed, setAndroidDownloadFailed] = useState(false);
  const [inAppBlockedPlatform, setInAppBlockedPlatform] = useState<'android' | 'ios' | null>(null);
  const [copiedSafariLink, setCopiedSafariLink] = useState(false);
  const {
    isInstallable: isPwaInstallable,
    isInstalled,
    installMethod,
    install: installPwa,
    markNativeAppInstalled,
    recheckInstalled,
  } = usePWAInstall();
  const [iosGuideVisible, setIosGuideVisible] = useState(false);
  const [iosReturnedFromPrompt, setIosReturnedFromPrompt] = useState(false);
  const [androidGuideVisible, setAndroidGuideVisible] = useState(false);
  const [installingPwa, setInstallingPwa] = useState(false);
  const [openingApp, setOpeningApp] = useState(false);

  const blobUrlRef = useRef('');
  const pendingInstallRef = useRef<{
    platform: 'android' | 'ios';
    source: 'native' | 'webclip';
    leftAt: number | null;
  } | null>(null);

  const isMobileAppShell = (() => {
    if (isRunningInsideNativeWrapper()) return true;
    if (typeof window === 'undefined') return false;
    try {
      const navStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone;
      if (navStandalone) return true;
      if (typeof window.matchMedia === 'function') {
        return window.matchMedia('(display-mode: standalone)').matches;
      }
    } catch {
      // Ignore matchMedia errors
    }
    return false;
  })();

  useEffect(() => {
    if (isMobileAppShell) return;
    let mounted = true;
    fetchMobileAppConfig()
      .then((cfg) => {
        if (mounted) setConfig(cfg);
      })
      .catch(() => {
        // Keep defaults so direct download still works
      });
    return () => {
      mounted = false;
      if (blobUrlRef.current) {
        try {
          URL.revokeObjectURL(blobUrlRef.current);
        } catch {
          // Ignore cleanup error
        }
      }
    };
  }, [isMobileAppShell]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('open_app') === '1') {
        params.delete('open_app');
        const nextSearch = params.toString();
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        );
        setStatusKind('info');
        setStatusMessage(t('download.openFallbackMsg'));
      }
    } catch {
      // Ignore URL cleanup errors
    }
  }, [t]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onVisibilityChange = () => {
      const pending = pendingInstallRef.current;
      if (!pending) return;
      if (document.visibilityState === 'hidden') {
        pending.leftAt = Date.now();
      } else if (document.visibilityState === 'visible' && pending.leftAt) {
        const awayMs = Date.now() - pending.leftAt;
        if (awayMs >= 1200) {
          markNativeAppInstalled(pending.platform, pending.source);
          pendingInstallRef.current = null;
          void recheckInstalled();
        }
      }
    };
    const onWindowBlur = () => {
      const pending = pendingInstallRef.current;
      if (pending && !pending.leftAt) {
        pending.leftAt = Date.now();
      }
    };
    const onWindowFocus = () => {
      const pending = pendingInstallRef.current;
      if (pending && pending.leftAt && Date.now() - pending.leftAt >= 1200) {
        markNativeAppInstalled(pending.platform, pending.source);
        pendingInstallRef.current = null;
        void recheckInstalled();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [markNativeAppInstalled, recheckInstalled]);

  const clearPreviousBlob = useCallback(() => {
    if (blobUrlRef.current) {
      try {
        URL.revokeObjectURL(blobUrlRef.current);
      } catch {
        // Ignore cleanup error
      }
      blobUrlRef.current = '';
    }
    setReadyBlobUrl('');
    setReadyDirectUrl('');
    setReadyFilename('');
    setInAppBlockedPlatform(null);
    setIosGuideVisible(false);
    setIosReturnedFromPrompt(false);
    setAndroidGuideVisible(false);
  }, []);

  useEffect(() => {
    if (!iosGuideVisible || typeof window === 'undefined') return;
    let activated = false;
    const markReturned = () => {
      if (activated) return;
      if (document.visibilityState === 'hidden') return;
      activated = true;
      setIosReturnedFromPrompt(true);
      setStatusKind('success');
      setStatusMessage(t('download.iosReturnedReady'));
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        markReturned();
      }
    };
    window.addEventListener('focus', markReturned);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', markReturned);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [iosGuideVisible, t]);

  const handleAndroidDirectDownload = useCallback(async (isRetry = false) => {
    if (downloadingPlatform) return;

    clearPreviousBlob();
    setCookieBlocked(false);
    setAndroidDownloadFailed(false);
    setAndroidProgress(null);

    const device = detectDeviceInfo();
    if (device.isInAppBrowser && !isRunningInsideNativeWrapper()) {
      setInAppBlockedPlatform('android');
      setStatusKind('warning');
      setStatusMessage(
        'In-app browsers (WhatsApp, Facebook, Instagram) block APK downloads. Tap "Open in Chrome" to download & install immediately.'
      );
      return;
    }

    setDownloadingPlatform('android');
    setStatusKind('info');
    setStatusMessage(t('download.downloadingAndroid'));

    const version = config.androidApkVersion || getInstalledMobileAppVersion();
    const filename = `QismatDraw-v${version}.apk`;

    if (isRunningInsideNativeWrapper()) {
      const targetUrl =
        config.androidApkUrl && config.androidApkUrl !== '/'
          ? config.androidApkUrl
          : '/downloads/qismatdraw.apk';
      const nativeRes = await startSameWindowApkUpdate({
        updateInfo: {
          hasUpdate: true,
          latestVersion: version,
          installedVersion: getInstalledMobileAppVersion(),
          hostedApkVersion: version,
          updateUrl: targetUrl,
          directApkUrl: resolvePublicMobilePackageUrl(targetUrl, publicShareOrigin),
          hasCustomUpdateUrl: false,
          hasExternalUpdateUrl: /^https?:\/\//i.test(targetUrl) && !targetUrl.includes('/downloads/'),
          staleServerApkMismatch: false,
          releaseNotes: '',
          isForced: false,
        },
        isNative: true,
        targetVersionOverride: version,
        fallbackTotalBytes: config.androidApkSizeBytes || undefined,
        expectedSha256: config.androidApkSha256 || undefined,
        onProgress: (p) => setAndroidProgress(p),
      });
      setDownloadingPlatform(null);
      if (nativeRes.started) {
        setStatusKind('success');
        setStatusMessage(nativeRes.message || t('download.androidReady'));
        pendingInstallRef.current = { platform: 'android', source: 'native', leftAt: null };
      } else {
        setAndroidDownloadFailed(true);
        setStatusKind('warning');
        setStatusMessage(
          nativeRes.message || 'Could not download the APK right now. Check your connection and tap Try Again.'
        );
      }
      return;
    }

    const relativeApk =
      config.androidApkUrl && config.androidApkUrl !== '/'
        ? config.androidApkUrl
        : '/downloads/qismatdraw.apk';
    const publicApk = resolvePublicMobilePackageUrl(relativeApk, publicShareOrigin);
    const rawCandidates = Array.from(
      new Set([relativeApk, '/downloads/qismatdraw.apk', publicApk].filter((u) => Boolean(u && u !== '/')))
    );
    const candidateUrls = isRetry
      ? rawCandidates.map((u) => `${u}${u.includes('?') ? '&' : '?'}_r=${Date.now()}`)
      : rawCandidates;

    const result = await downloadVerifiedApkFile({
      urls: candidateUrls,
      filename,
      fallbackTotalBytes: config.androidApkSizeBytes || 0,
      expectedSha256: config.androidApkSha256 || undefined,
      keepBlobUrl: true,
      preferDirectNavigation: true,
      onProgress: (p) => setAndroidProgress(p),
    });

    setDownloadingPlatform(null);

    if (result.ok) {
      if (result.blobUrl) {
        blobUrlRef.current = result.blobUrl;
        setReadyBlobUrl(result.blobUrl);
      }
      if (result.directUrl || relativeApk) {
        setReadyDirectUrl(result.directUrl || relativeApk);
      }
      setReadyFilename(result.filename);
      setAndroidGuideVisible(true);
      setStatusKind('success');
      setStatusMessage(t('download.androidReady'));
      pendingInstallRef.current = { platform: 'android', source: 'native', leftAt: null };
      return;
    }

    if (result.reason === 'in_app_browser') {
      setInAppBlockedPlatform('android');
      setStatusKind('warning');
      setStatusMessage(
        'In-app browsers block APK downloads. Tap "Open in Chrome" to download & install immediately.'
      );
      return;
    }

    setAndroidDownloadFailed(true);
    setCookieBlocked(result.reason === 'cookie_blocked');
    setStatusKind('warning');
    setStatusMessage(
      result.errorDetail ||
        (result.reason === 'checksum_mismatch'
          ? 'Downloaded APK failed integrity verification. Please retry.'
          : 'Could not download the APK right now. Check your connection and tap Try Again.')
    );
  }, [clearPreviousBlob, config, downloadingPlatform, publicShareOrigin, t]);

  const handleIosDirectDownload = useCallback(async () => {
    if (downloadingPlatform) return;

    clearPreviousBlob();
    setCookieBlocked(false);
    setAndroidProgress(null);

    const device = detectDeviceInfo();
    const isNative = isRunningInsideNativeWrapper();

    if (device.platform === 'ios' && !isNative && (device.isInAppBrowser || device.browserHint !== 'safari')) {
      setInAppBlockedPlatform('ios');
      setStatusKind('warning');
      setStatusMessage(
        'iPhone requires Safari to install the QismatDraw iOS app profile. Copy or open this link in Safari to install.'
      );
      return;
    }

    setDownloadingPlatform('ios');
    setStatusKind('info');
    setStatusMessage(t('download.downloadingIos'));

    // If an enterprise .ipa package is explicitly configured on server, download it directly
    if (config.iosIpaAvailable && config.iosIpaUrl) {
      const publicIpa = resolvePublicMobilePackageUrl(config.iosIpaUrl, publicShareOrigin);
      if (isNative) {
        await openExternalUrlInBrowser(publicIpa);
        setDownloadingPlatform(null);
        setStatusKind('success');
        setStatusMessage(t('download.iosReady'));
        return;
      }
      const ipaResult = await downloadVerifiedApkFile({
        urls: [config.iosIpaUrl, publicIpa].filter(Boolean),
        filename: 'QismatDraw-iOS.ipa',
        fallbackTotalBytes: config.iosIpaSizeBytes || 0,
        keepBlobUrl: true,
      });
      setDownloadingPlatform(null);
      if (ipaResult.ok) {
        if (ipaResult.blobUrl) {
          blobUrlRef.current = ipaResult.blobUrl;
          setReadyBlobUrl(ipaResult.blobUrl);
        }
        if (ipaResult.directUrl || config.iosIpaUrl) {
          setReadyDirectUrl(ipaResult.directUrl || config.iosIpaUrl);
        }
        setReadyFilename(ipaResult.filename);
        setStatusKind('success');
        setStatusMessage(t('download.iosReady'));
        pendingInstallRef.current = { platform: 'ios', source: 'native', leftAt: null };
        return;
      }
    }

    const relativeProfile = config.iosProfileUrl || '/downloads/qismatdraw-ios.mobileconfig';
    const publicProfile = resolvePublicMobilePackageUrl(relativeProfile, publicShareOrigin);

    if (isNative) {
      await openExternalUrlInBrowser(publicProfile);
      setDownloadingPlatform(null);
      setStatusKind('success');
      setStatusMessage(t('download.iosReady'));
      if (device.platform === 'ios') {
        setIosGuideVisible(true);
      }
      return;
    }

    const profileResult = await downloadVerifiedIosProfileFile({
      urls: [relativeProfile, '/downloads/qismatdraw-ios.mobileconfig', publicProfile].filter(Boolean),
      filename: 'QismatDraw-iOS.mobileconfig',
      keepBlobUrl: device.platform !== 'ios',
    });

    setDownloadingPlatform(null);

    if (profileResult.ok) {
      if (device.platform === 'ios') {
        // On iPhone Safari, Safari already presents the native "Allow" -> "Profile Downloaded"
        // sheet directly; avoid showing a redundant "Save File Now" button that loops the dialog.
        setIosGuideVisible(true);
        setStatusKind('success');
        setStatusMessage(t('download.iosReady'));
        pendingInstallRef.current = { platform: 'ios', source: 'webclip', leftAt: null };
        return;
      }
      if (profileResult.blobUrl) {
        blobUrlRef.current = profileResult.blobUrl;
        setReadyBlobUrl(profileResult.blobUrl);
      }
      if (profileResult.directUrl || relativeProfile) {
        setReadyDirectUrl(profileResult.directUrl || relativeProfile);
      }
      setReadyFilename(profileResult.filename);
      setStatusKind('success');
      setStatusMessage(t('download.iosReady'));
      return;
    }

    setCookieBlocked(true);
    setStatusKind('warning');
    setStatusMessage('Tap below to open the direct iOS download in a new browser tab.');
  }, [clearPreviousBlob, config, downloadingPlatform, publicShareOrigin, t]);

  const handleOpenInstalledApp = useCallback(async () => {
    if (openingApp || downloadingPlatform) return;
    const device = detectDeviceInfo();
    setOpeningApp(true);
    setCookieBlocked(false);
    try {
      const preferNativeScheme =
        device.platform === 'ios'
          ? Boolean(config.iosIpaAvailable || installMethod === 'native')
          : true;
      const result = await openInstalledApplication({
        platform: device.platform,
        browserHint: device.browserHint,
        androidPackageId: config.androidPackageId,
        preferNativeScheme,
        isAlreadyInApp: isMobileAppShell,
      });
      if (!result.launched) {
        setStatusKind('info');
        setStatusMessage(
          result.reason === 'webclip_home_screen' && device.platform === 'ios'
            ? t('download.iosWebclipOpenMsg')
            : t('download.openFallbackMsg')
        );
      }
    } finally {
      setOpeningApp(false);
    }
  }, [
    config.androidPackageId,
    config.iosIpaAvailable,
    downloadingPlatform,
    installMethod,
    isMobileAppShell,
    openingApp,
    t,
  ]);

  if (isMobileAppShell) {
    return null;
  }

  const device = detectDeviceInfo();
  const isAndroidVisitor = device.isAndroid;
  const isIosVisitor = device.isIOS;

  return (
    <section
      aria-label="Download QismatDraw App for Android and iOS"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-2"
    >
      <div className="bg-gradient-to-b from-[#F4F6FA] to-[#EEF1F7] border border-zinc-200/80 rounded-3xl px-5 py-6 sm:px-8 sm:py-7 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
        <div className="flex flex-wrap items-start justify-center gap-5 sm:gap-14 md:gap-20">
          {isInstalled ? (
            <>
              {/* Open Application Tile (same tile position & design) */}
              <button
                type="button"
                onClick={() => void handleOpenInstalledApp()}
                disabled={downloadingPlatform !== null || openingApp}
                className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
              >
                <div className="relative w-[116px] h-[116px] sm:w-[152px] sm:h-[152px] rounded-[26px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
                  <img
                    src={isIosVisitor ? '/assets/download-ios.png' : '/assets/download-android.png'}
                    alt={t('download.openApplication')}
                    className="w-full h-full object-cover select-none"
                    draggable={false}
                  />
                  {openingApp && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5">
                      <Loader2
                        className={`w-7 h-7 animate-spin ${
                          isIosVisitor ? 'text-[var(--qd-accent)]' : 'text-emerald-600'
                        }`}
                      />
                    </div>
                  )}
                </div>
                <span className="qd-label mt-3.5 tracking-[0.08em] uppercase text-[var(--qd-text-muted)]">
                  {isIosVisitor ? t('download.iosApp') : t('download.androidApp')}
                </span>
                <span className="qd-heading-sm mt-0.5 leading-tight tracking-tight text-[var(--qd-text-color)] group-hover:text-[var(--qd-buy-btn)] transition-colors text-center">
                  {t('download.openApplication')}
                </span>
              </button>

              {/* Download Again Tile (reinstall or update for detected OS) */}
              <button
                type="button"
                onClick={() =>
                  void (isIosVisitor ? handleIosDirectDownload() : handleAndroidDirectDownload())
                }
                disabled={downloadingPlatform !== null || openingApp}
                className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
              >
                <div className="relative w-[116px] h-[116px] sm:w-[152px] sm:h-[152px] rounded-[26px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
                  <img
                    src={isIosVisitor ? '/assets/download-ios.png' : '/assets/download-android.png'}
                    alt={t('download.downloadAgain')}
                    className="w-full h-full object-cover select-none"
                    draggable={false}
                  />
                  {downloadingPlatform !== null && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5">
                      <Loader2
                        className={`w-7 h-7 animate-spin ${
                          isIosVisitor ? 'text-[var(--qd-accent)]' : 'text-emerald-600'
                        }`}
                      />
                      {!isIosVisitor &&
                        androidProgress?.percent !== null &&
                        androidProgress?.percent !== undefined && (
                          <span className="text-xs font-extrabold text-[var(--qd-accent)] font-mono-tabular">
                            {androidProgress.percent}%
                          </span>
                        )}
                    </div>
                  )}
                </div>
                <span className="qd-label mt-3.5 tracking-[0.08em] uppercase text-[var(--qd-text-muted)]">
                  {isIosVisitor ? t('download.ios') : t('download.android')}
                </span>
                <span className="qd-heading-sm mt-0.5 leading-tight tracking-tight text-[var(--qd-text-color)] group-hover:text-[var(--qd-buy-btn)] transition-colors text-center">
                  {t('download.downloadAgain')}
                </span>
              </button>
            </>
          ) : (
            <>
              {/* Android Direct Download Tile (strictly shown on Android & Desktop, hidden on iOS) */}
              {!isIosVisitor && (
                <button
                  type="button"
                  onClick={() => void handleAndroidDirectDownload(false)}
                  disabled={downloadingPlatform !== null}
                  className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
                >
                  <div className="relative w-[116px] h-[116px] sm:w-[152px] sm:h-[152px] rounded-[26px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
                    <img
                      src="/assets/download-android.png"
                      alt="Download for Android"
                      className="w-full h-full object-cover select-none"
                      draggable={false}
                    />
                    {downloadingPlatform === 'android' && (
                      <div className="absolute inset-0 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5">
                        <Loader2 className="w-7 h-7 text-emerald-600 animate-spin" />
                        {androidProgress?.percent !== null && androidProgress?.percent !== undefined && (
                          <span className="text-xs font-extrabold text-[var(--qd-accent)] font-mono-tabular">
                            {androidProgress.percent}%
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <span className="qd-label mt-3.5 tracking-[0.08em] uppercase text-[var(--qd-text-muted)]">
                    {t('download.for')}
                  </span>
                  <span className="qd-heading-sm mt-0.5 leading-tight tracking-tight text-[var(--qd-text-color)] group-hover:text-[var(--qd-buy-btn)] transition-colors">
                    {t('download.android')}
                  </span>
                </button>
              )}

              {/* iOS Direct Download Tile (strictly shown on iOS & Desktop, hidden on Android) */}
              {!isAndroidVisitor && (
                <button
                  type="button"
                  onClick={handleIosDirectDownload}
                  disabled={downloadingPlatform !== null}
                  className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
                >
                  <div className="relative w-[116px] h-[116px] sm:w-[152px] sm:h-[152px] rounded-[26px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
                    <img
                      src="/assets/download-ios.png"
                      alt="Download for iOS"
                      className="w-full h-full object-cover select-none"
                      draggable={false}
                    />
                    {downloadingPlatform === 'ios' && (
                      <div className="absolute inset-0 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5">
                        <Loader2 className="w-7 h-7 text-[var(--qd-accent)] animate-spin" />
                      </div>
                    )}
                  </div>
                  <span className="qd-label mt-3.5 tracking-[0.08em] uppercase text-[var(--qd-text-muted)]">
                    {t('download.for')}
                  </span>
                  <span className="qd-heading-sm mt-0.5 leading-tight tracking-tight text-[var(--qd-text-color)] group-hover:text-[var(--qd-buy-btn)] transition-colors">
                    {t('download.ios')}
                  </span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Inline Download Progress / Verification Feedback */}
        {(downloadingPlatform === 'android' && androidProgress) || statusMessage ? (
          <div className="mt-5 max-w-xl mx-auto space-y-2.5">
            {downloadingPlatform === 'android' && androidProgress && (
              <div className="w-full bg-white/80 rounded-full h-2 overflow-hidden border border-zinc-200">
                <div
                  className="h-full bg-emerald-600 transition-all duration-150"
                  style={{ width: `${androidProgress.percent ?? 20}%` }}
                />
              </div>
            )}

            {statusMessage && (
              <div
                className={`qd-paragraph rounded-2xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border ${
                  statusKind === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : statusKind === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-white border-zinc-200 text-[var(--qd-text-color)]'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  {statusKind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : downloadingPlatform ? (
                    <Loader2 className="w-4 h-4 text-[var(--qd-accent)] animate-spin shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 text-amber-700 shrink-0" />
                  )}
                  <span className="break-words">{statusMessage}</span>
                </span>

                {(readyBlobUrl || readyDirectUrl) && readyFilename && (
                  <a
                    href={readyBlobUrl || readyDirectUrl}
                    download={readyFilename}
                    className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] shrink-0 text-center"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('download.saveNow')}</span>
                  </a>
                )}

                {inAppBlockedPlatform === 'android' && (
                  <a
                    href={buildChromeIntentUrl(buildCurrentOriginDownloadUrl(true))}
                    className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white shrink-0 text-center"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>Open in Chrome</span>
                  </a>
                )}

                {inAppBlockedPlatform === 'ios' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextToClipboard(buildCurrentOriginDownloadUrl(false));
                      if (ok) {
                        setCopiedSafariLink(true);
                        window.setTimeout(() => setCopiedSafariLink(false), 2200);
                      }
                    }}
                    className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white shrink-0 cursor-pointer text-center"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>{copiedSafariLink ? 'Link Copied for Safari' : 'Copy Link for Safari'}</span>
                  </button>
                )}

                {(cookieBlocked || androidDownloadFailed) && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {androidDownloadFailed && (
                      <button
                        type="button"
                        disabled={downloadingPlatform !== null}
                        onClick={() => void handleAndroidDirectDownload(true)}
                        className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 disabled:opacity-65 text-white shrink-0 cursor-pointer text-center"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${downloadingPlatform === 'android' ? 'animate-spin' : ''}`} />
                        <span>Retry Download</span>
                      </button>
                    )}
                    {!isRunningInsideNativeWrapper() && (
                      <a
                        href={buildCurrentOriginDownloadUrl(true)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="qd-btn-compact inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white shrink-0 text-center"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('download.openDownloadTab')}</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            {iosGuideVisible && (
              <div className="rounded-2xl bg-white border border-[var(--qd-accent-border)] shadow-xs p-3.5 sm:p-4 text-left space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="qd-heading-sm text-[var(--qd-accent)] leading-snug">
                    {iosReturnedFromPrompt ? '1 Step Left in iPhone Settings' : t('download.iosStepTitle')}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIosGuideVisible(false)}
                    aria-label="Close iOS install instructions"
                    className="w-6 h-6 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="qd-paragraph space-y-1.5 text-[var(--qd-text-color)] leading-relaxed">
                  <div className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-[var(--qd-accent)] text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <span className="min-w-0 break-words">{t('download.iosStep1')}</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-[var(--qd-accent)] text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <span className="min-w-0 break-words">{t('download.iosStep2')}</span>
                  </div>
                  <div className="flex items-start gap-2 pt-1 border-t border-zinc-100 text-[var(--qd-accent)] font-semibold">
                    <Share className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">{t('download.iosOrShare')}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                  <span className="qd-label inline-flex items-start gap-1.5 text-[var(--qd-text-muted)] leading-snug">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{t('download.iosSecurityNote')}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleIosDirectDownload()}
                    disabled={downloadingPlatform !== null}
                    className="qd-btn-compact inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-3 h-3 shrink-0" />
                    <span>{t('download.iosRetryProfile')}</span>
                  </button>
                </div>
              </div>
            )}

            {androidGuideVisible && (
              <div className="rounded-2xl bg-white border border-emerald-200 shadow-xs p-3.5 sm:p-4 text-left space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="qd-heading-sm text-emerald-900 leading-snug">
                    {t('download.androidStepTitle')}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAndroidGuideVisible(false)}
                    aria-label="Close Android install instructions"
                    className="w-6 h-6 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="qd-paragraph space-y-1.5 text-[var(--qd-text-color)] leading-relaxed">
                  <div className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <span className="min-w-0 break-words">{t('download.androidStep1')}</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-emerald-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <span className="min-w-0 break-words">{t('download.androidStep2')}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 text-[var(--qd-accent)] font-semibold">
                    <span className="inline-flex items-start gap-1.5 min-w-0">
                      <MoreVertical className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span className="break-words">{t('download.androidOrPwa')}</span>
                    </span>
                    {isPwaInstallable && (
                      <button
                        type="button"
                        disabled={installingPwa}
                        onClick={async () => {
                          setInstallingPwa(true);
                          try {
                            await installPwa();
                          } finally {
                            setInstallingPwa(false);
                          }
                        }}
                        className="qd-btn-compact inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] cursor-pointer disabled:opacity-60"
                      >
                        <Download className="w-3 h-3 shrink-0" />
                        <span>{t('download.androidInstantInstall')}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                  <span className="qd-label inline-flex items-start gap-1.5 text-[var(--qd-text-muted)] leading-snug">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{t('download.androidSecurityNote')}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleAndroidDirectDownload()}
                    disabled={downloadingPlatform !== null}
                    className="qd-btn-compact inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-3 h-3 shrink-0" />
                    <span>{t('download.androidRetryApk')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Loader2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { detectDeviceInfo } from '../lib/deviceDetection';
import {
  DEFAULT_MOBILE_APP_CONFIG,
  INSTALLED_MOBILE_APP_VERSION,
  buildChromeIntentUrl,
  buildCurrentOriginDownloadUrl,
  downloadVerifiedApkFile,
  downloadVerifiedIosProfileFile,
  fetchMobileAppConfig,
  resolvePublicMobilePackageUrl,
  type ApkDownloadProgress,
  type MobileAppConfig,
} from '../lib/mobileAppConfig';
import { copyTextToClipboard } from '../lib/formatters';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
  resolveMobileBackendOrigin,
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
  const [inAppBlockedPlatform, setInAppBlockedPlatform] = useState<'android' | 'ios' | null>(null);
  const [copiedSafariLink, setCopiedSafariLink] = useState(false);

  const blobUrlRef = useRef('');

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
  }, []);

  const isInIframe = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleAndroidDirectDownload = useCallback(async () => {
    if (downloadingPlatform) return;

    clearPreviousBlob();
    setCookieBlocked(false);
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

    const version = config.androidApkVersion || INSTALLED_MOBILE_APP_VERSION;
    const filename = `QismatDraw-v${version}.apk`;

    if (isRunningInsideNativeWrapper()) {
      const backendOrigin = resolveMobileBackendOrigin();
      const targetUrl = backendOrigin
        ? `${backendOrigin}/download?autodownload=1`
        : buildCurrentOriginDownloadUrl(true);
      await openExternalUrlInBrowser(targetUrl);
      setDownloadingPlatform(null);
      setStatusKind('success');
      setStatusMessage(t('download.androidReady'));
      return;
    }

    const relativeApk = config.androidApkUrl || '/downloads/qismatdraw.apk';
    const publicApk = resolvePublicMobilePackageUrl(relativeApk, publicShareOrigin);
    const candidateUrls = [relativeApk, '/downloads/qismatdraw.apk', publicApk].filter(Boolean);

    const result = await downloadVerifiedApkFile({
      urls: candidateUrls,
      filename,
      fallbackTotalBytes: config.androidApkSizeBytes || 0,
      keepBlobUrl: true,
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
      setStatusKind('success');
      setStatusMessage(t('download.androidReady'));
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

    setCookieBlocked(true);
    setStatusKind('warning');
    setStatusMessage('Tap below to open the direct download in a new browser tab.');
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
      return;
    }

    const profileResult = await downloadVerifiedIosProfileFile({
      urls: [relativeProfile, '/downloads/qismatdraw-ios.mobileconfig', publicProfile].filter(Boolean),
      filename: 'QismatDraw-iOS.mobileconfig',
      keepBlobUrl: true,
    });

    setDownloadingPlatform(null);

    if (profileResult.ok) {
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

  if (isMobileAppShell) {
    return null;
  }

  return (
    <section
      aria-label="Download QismatDraw App for Android and iOS"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-2"
    >
      <div className="bg-gradient-to-b from-[#F4F6FA] to-[#EEF1F7] border border-zinc-200/80 rounded-3xl px-5 py-6 sm:px-8 sm:py-7 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
        <div className="flex items-start justify-center gap-7 sm:gap-14 md:gap-20">
          {/* Android Direct Download Tile */}
          <button
            type="button"
            onClick={handleAndroidDirectDownload}
            disabled={downloadingPlatform !== null}
            className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
          >
            <div className="relative w-[124px] h-[124px] sm:w-[152px] sm:h-[152px] rounded-[28px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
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
                    <span className="text-xs font-extrabold text-[#0B1B7D] font-mono-tabular">
                      {androidProgress.percent}%
                    </span>
                  )}
                </div>
              )}
            </div>
            <span className="mt-3.5 text-[11px] sm:text-xs font-semibold tracking-[0.08em] uppercase text-[#64748B]">
              {t('download.for')}
            </span>
            <span className="mt-0.5 text-xl sm:text-[26px] leading-tight font-extrabold tracking-tight text-[#0B1B7D] group-hover:text-[#1D2FC4] transition-colors">
              {t('download.android')}
            </span>
          </button>

          {/* iOS Direct Download Tile */}
          <button
            type="button"
            onClick={handleIosDirectDownload}
            disabled={downloadingPlatform !== null}
            className="group flex flex-col items-center focus:outline-none disabled:opacity-75 cursor-pointer"
          >
            <div className="relative w-[124px] h-[124px] sm:w-[152px] sm:h-[152px] rounded-[28px] sm:rounded-[34px] bg-white shadow-[0_14px_28px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.06)] border border-white/90 overflow-hidden transition-transform duration-200 group-hover:-translate-y-1 group-hover:shadow-[0_18px_34px_rgba(15,23,42,0.16)] group-active:scale-95">
              <img
                src="/assets/download-ios.png"
                alt="Download for iOS"
                className="w-full h-full object-cover select-none"
                draggable={false}
              />
              {downloadingPlatform === 'ios' && (
                <div className="absolute inset-0 bg-white/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-1.5">
                  <Loader2 className="w-7 h-7 text-[#0B1B7D] animate-spin" />
                </div>
              )}
            </div>
            <span className="mt-3.5 text-[11px] sm:text-xs font-semibold tracking-[0.08em] uppercase text-[#64748B]">
              {t('download.for')}
            </span>
            <span className="mt-0.5 text-xl sm:text-[26px] leading-tight font-extrabold tracking-tight text-[#0B1B7D] group-hover:text-[#1D2FC4] transition-colors">
              {t('download.ios')}
            </span>
          </button>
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
                className={`rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-medium flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border ${
                  statusKind === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : statusKind === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-white border-zinc-200 text-zinc-700'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {statusKind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : downloadingPlatform ? (
                    <Loader2 className="w-4 h-4 text-[#0B1B7D] animate-spin shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 text-amber-700 shrink-0" />
                  )}
                  <span>{statusMessage}</span>
                </span>

                {(readyBlobUrl || readyDirectUrl) && readyFilename && (
                  <a
                    href={readyBlobUrl || readyDirectUrl}
                    download={readyFilename}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0B1B7D] hover:bg-[#1629A8] text-white text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t('download.saveNow')}
                  </a>
                )}

                {inAppBlockedPlatform === 'android' && (
                  <a
                    href={buildChromeIntentUrl(buildCurrentOriginDownloadUrl(true))}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Chrome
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
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {copiedSafariLink ? 'Link Copied for Safari' : 'Copy Link for Safari'}
                  </button>
                )}

                {cookieBlocked && (
                  <a
                    href={buildCurrentOriginDownloadUrl(true)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-900 hover:bg-amber-800 text-white text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {t('download.openDownloadTab')}
                  </a>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

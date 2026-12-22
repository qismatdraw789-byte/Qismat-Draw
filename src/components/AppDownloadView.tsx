import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Loader2,
  MoreVertical,
  PlusSquare,
  RefreshCw,
  Share,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { detectDeviceInfo, type DetectedDeviceInfo } from '../lib/deviceDetection';
import { copyTextToClipboard } from '../lib/formatters';
import {
  appendRequestedFilename,
  buildAppDownloadShareUrl,
  buildChromeIntentUrl,
  buildCurrentOriginDownloadUrl,
  DEFAULT_MOBILE_APP_CONFIG,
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
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
} from '../lib/mobileSessionBridge';
import {
  getPushPermissionState,
  openNativeAppNotificationSettings,
  requestAppPushPermission,
  sendTestPushNotification,
  subscribePushStateChanges,
  type PushPermissionState,
} from '../lib/pushNotificationService';
import type { AppReleaseSettings } from '../types/draw';
import { BrandLogo } from './BrandLogo';

interface AppDownloadOptionsProps {
  compact?: boolean;
  publicShareOrigin?: string;
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  onSuccessClose?: () => void;
}

function formatPackageSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

async function openUrlInNativeOrSystemBrowser(targetUrl: string): Promise<boolean> {
  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            Browser?: { open?: (opts: { url: string }) => Promise<void> };
          };
        };
      }
    ).Capacitor;
    if (cap?.Plugins?.Browser?.open) {
      await cap.Plugins.Browser.open({ url: targetUrl });
      return true;
    }
  } catch {
    // Fall back to standard browser open
  }
  try {
    const link = document.createElement('a');
    link.href = targetUrl;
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

export function AppDownloadOptions({
  compact = false,
  publicShareOrigin,
  appRelease = null,
  onSuccessClose,
}: AppDownloadOptionsProps) {
  const {
    isInstallable,
    isInstalled,
    installMethod,
    install,
    markInstalled,
    markNativeAppInstalled,
    recheckInstalled,
  } = usePWAInstall();
  const [device, setDevice] = useState<DetectedDeviceInfo>(() => detectDeviceInfo());
  const [config, setConfig] = useState<MobileAppConfig>(DEFAULT_MOBILE_APP_CONFIG);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState(false);
  const [installingPwa, setInstallingPwa] = useState(false);
  const [openingPlatform, setOpeningPlatform] = useState<'android' | 'ios' | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedDeviceLink, setCopiedDeviceLink] = useState(false);
  const [pushState, setPushState] = useState<PushPermissionState>(() => getPushPermissionState());
  const [pushFeedback, setPushFeedback] = useState<string>('');
  const [pushActionHint, setPushActionHint] = useState<{
    needsNewTab?: boolean;
    needsAppSettings?: boolean;
  }>({});
  const [pushBusy, setPushBusy] = useState(false);
  const [apkDownloading, setApkDownloading] = useState(false);
  const [iosDownloading, setIosDownloading] = useState(false);
  const [iosReadyBlobUrl, setIosReadyBlobUrl] = useState<string>('');
  const [iosReadyDirectUrl, setIosReadyDirectUrl] = useState<string>('');
  const [iosStatus, setIosStatus] = useState<{ kind: 'idle' | 'ok' | 'warn'; message: string }>({
    kind: 'idle',
    message: '',
  });
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [readyBlobUrl, setReadyBlobUrl] = useState<string>('');
  const [readyDirectUrl, setReadyDirectUrl] = useState<string>('');
  const [apkStatus, setApkStatus] = useState<{ kind: 'idle' | 'ok' | 'warn'; message: string }>({
    kind: 'idle',
    message: '',
  });
  const autoDownloadTriggeredRef = useRef(false);
  const readyBlobUrlRef = useRef<string>('');
  const iosReadyBlobUrlRef = useRef<string>('');
  const pendingInstallRef = useRef<{
    platform: 'android' | 'ios';
    source: 'native' | 'webclip';
    leftAt: number | null;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleVisibility = () => {
      const pending = pendingInstallRef.current;
      if (!pending) return;
      if (document.visibilityState === 'hidden') {
        pending.leftAt = Date.now();
      } else if (document.visibilityState === 'visible' && pending.leftAt) {
        if (Date.now() - pending.leftAt >= 1200) {
          markNativeAppInstalled(pending.platform, pending.source);
          pendingInstallRef.current = null;
          void recheckInstalled();
        }
      }
    };
    const handleBlur = () => {
      const pending = pendingInstallRef.current;
      if (pending && !pending.leftAt) {
        pending.leftAt = Date.now();
      }
    };
    const handleFocus = () => {
      const pending = pendingInstallRef.current;
      if (pending && pending.leftAt && Date.now() - pending.leftAt >= 1200) {
        markNativeAppInstalled(pending.platform, pending.source);
        pendingInstallRef.current = null;
        void recheckInstalled();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
    };
  }, [markNativeAppInstalled, recheckInstalled]);

  useEffect(() => {
    return () => {
      if (readyBlobUrlRef.current) {
        try {
          URL.revokeObjectURL(readyBlobUrlRef.current);
        } catch {
          // Ignore revoke errors
        }
        readyBlobUrlRef.current = '';
      }
      if (iosReadyBlobUrlRef.current) {
        try {
          URL.revokeObjectURL(iosReadyBlobUrlRef.current);
        } catch {
          // Ignore revoke errors
        }
        iosReadyBlobUrlRef.current = '';
      }
    };
  }, []);

  const loadConfig = useCallback(async (force = false) => {
    setConfigLoading(true);
    setConfigError(false);
    try {
      const cfg = await fetchMobileAppConfig(force);
      setConfig(cfg);
    } catch {
      setConfigError(true);
    } finally {
      setConfigLoading(false);
    }
  }, []);

  useEffect(() => {
    setDevice(detectDeviceInfo());
    setPushState(getPushPermissionState());
    void loadConfig(false);
    return subscribePushStateChanges((nextState) => {
      setPushState(nextState);
    });
  }, [loadConfig]);

  const isInsideNativeApp = device.isNativeWrapper || isRunningInsideNativeWrapper();
  const isAppInstalled = isInstalled || isInsideNativeApp || device.isStandalone;
  const downloadShareUrl = buildAppDownloadShareUrl(publicShareOrigin);
  const currentTabDownloadUrl = buildCurrentOriginDownloadUrl(true);
  const currentOriginViewUrl = buildCurrentOriginDownloadUrl(false);

  const isRunningInIframe = (() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleCopyDownloadLink = async () => {
    const ok = await copyTextToClipboard(downloadShareUrl);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    }
  };

  const handleCopyDeviceLink = async () => {
    const target = isRunningInIframe ? currentOriginViewUrl : downloadShareUrl;
    const ok = await copyTextToClipboard(target);
    if (ok) {
      setCopiedDeviceLink(true);
      window.setTimeout(() => setCopiedDeviceLink(false), 2200);
    }
  };

  const handleInstallAndroidPwa = async () => {
    setInstallingPwa(true);
    try {
      const accepted = await install();
      if (accepted) {
        onSuccessClose?.();
      }
    } finally {
      setInstallingPwa(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushFeedback('');
    setPushActionHint({});
    try {
      const res = await requestAppPushPermission();
      setPushState(res.state);
      setPushFeedback(res.message);
      setPushActionHint({
        needsNewTab: res.needsNewTab,
        needsAppSettings: res.needsAppSettings,
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushBusy(true);
    try {
      const ok = await sendTestPushNotification();
      setPushFeedback(
        ok
          ? 'Test notification sent! Check your browser or mobile notification bar.'
          : 'Could not display test notification right now.'
      );
    } finally {
      setPushBusy(false);
    }
  };

  const publicApkUrl = resolvePublicMobilePackageUrl(config.androidApkUrl, publicShareOrigin);
  const apkFilename = `QismatDraw-v${config.androidApkVersion}.apk`;

  const handleDownloadAndroidApk = useCallback(async (preferDirectNavigation = false, isRetry = false) => {
    if (!config.androidApkUrl || apkDownloading) return;

    if (isInsideNativeApp) {
      const targetVersion = config.androidApkVersion || getInstalledMobileAppVersion();
      const targetUrl =
        config.androidApkUrl && config.androidApkUrl !== '/'
          ? config.androidApkUrl
          : '/downloads/qismatdraw.apk';
      setApkDownloading(true);
      setDownloadProgress({
        receivedBytes: 0,
        totalBytes: config.androidApkSizeBytes || 0,
        percent: 0,
      });
      setApkStatus({
        kind: 'idle',
        message: 'Starting verified APK download...',
      });
      try {
        const nativeRes = await startSameWindowApkUpdate({
          updateInfo: {
            hasUpdate: true,
            latestVersion: targetVersion,
            installedVersion: getInstalledMobileAppVersion(),
            hostedApkVersion: targetVersion,
            updateUrl: targetUrl,
            directApkUrl: publicApkUrl || targetUrl,
            hasCustomUpdateUrl: false,
            hasExternalUpdateUrl: /^https?:\/\//i.test(targetUrl) && !targetUrl.includes('/downloads/'),
            staleServerApkMismatch: false,
            releaseNotes: '',
            isForced: false,
          },
          isNative: true,
          targetVersionOverride: targetVersion,
          fallbackTotalBytes: config.androidApkSizeBytes || undefined,
          expectedSha256: config.androidApkSha256 || undefined,
          onProgress: (p) => setDownloadProgress(p),
        });
        if (nativeRes.started) {
          setApkStatus({
            kind: 'ok',
            message:
              nativeRes.message ||
              `Verified QismatDraw v${targetVersion} package ready! Tap Install to complete the update.`,
          });
          pendingInstallRef.current = { platform: 'android', source: 'native', leftAt: null };
        } else {
          setApkStatus({
            kind: 'warn',
            message:
              nativeRes.message ||
              'Could not download the APK right now. Check your connection and tap Try Again.',
          });
        }
      } finally {
        setApkDownloading(false);
      }
      return;
    }

    if (device.isInAppBrowser) {
      setApkStatus({
        kind: 'warn',
        message:
          'Your in-app browser blocks direct APK downloads. Tap "Open in Chrome" below to download and install cleanly.',
      });
      return;
    }

    setApkDownloading(true);
    setDownloadProgress({
      receivedBytes: 0,
      totalBytes: config.androidApkSizeBytes || 0,
      percent: 0,
    });
    setApkStatus({ kind: 'idle', message: '' });

    try {
      const rawCandidates = Array.from(
        new Set([config.androidApkUrl, publicApkUrl].filter((u) => Boolean(u && u !== '/')))
      );
      const bustParam = isRetry ? `_r=${Date.now()}` : '';
      const candidates = bustParam
        ? rawCandidates.map((u) => `${u}${u.includes('?') ? '&' : '?'}${bustParam}`)
        : rawCandidates;

      const result = await downloadVerifiedApkFile({
        urls: candidates,
        filename: apkFilename,
        fallbackTotalBytes: config.androidApkSizeBytes,
        expectedSha256: config.androidApkSha256 || undefined,
        keepBlobUrl: true,
        preferDirectNavigation,
        onProgress: (progress) => setDownloadProgress(progress),
      });

      if (result.ok) {
        setReadyDirectUrl(
          result.directUrl || appendRequestedFilename(config.androidApkUrl || '', apkFilename)
        );
        if (result.blobUrl) {
          if (readyBlobUrlRef.current && readyBlobUrlRef.current !== result.blobUrl) {
            try {
              URL.revokeObjectURL(readyBlobUrlRef.current);
            } catch {
              // Ignore revoke errors
            }
          }
          readyBlobUrlRef.current = result.blobUrl;
          setReadyBlobUrl(result.blobUrl);
        }
        const verifiedSizeLabel = result.sizeBytes ? ` (${formatPackageSize(result.sizeBytes)})` : '';
        setApkStatus({
          kind: 'ok',
          message: `${apkFilename}${verifiedSizeLabel} download started! Check Chrome Downloads to install, or tap "Save ${apkFilename} Now" below if saving did not start automatically.`,
        });
        pendingInstallRef.current = { platform: 'android', source: 'native', leftAt: null };
        return;
      }

      const fallbackMessage = isRunningInIframe
        ? 'This embedded preview window blocked the security cookie needed for file downloads. Tap "Open Download Page in New Tab" below to download the APK directly.'
        : result.reason === 'in_app_browser' || device.isInAppBrowser
          ? 'Your in-app browser blocked direct APK saving. Tap "Open in Chrome" below to download and install cleanly.'
          : result.reason === 'checksum_mismatch'
            ? 'The downloaded APK failed integrity verification. Please retry the download.'
            : 'Could not download the APK right now. Check your connection and tap Try Again.';

      setApkStatus({
        kind: 'warn',
        message: result.errorDetail || fallbackMessage,
      });
    } finally {
      setApkDownloading(false);
    }
  }, [
    apkDownloading,
    apkFilename,
    config.androidApkSha256,
    config.androidApkSizeBytes,
    config.androidApkUrl,
    config.androidApkVersion,
    device.isInAppBrowser,
    isInsideNativeApp,
    isRunningInIframe,
    publicApkUrl,
  ]);

  const handleDownloadIosProfile = useCallback(async () => {
    if (iosDownloading) return;
    if (device.platform === 'ios' && !isInsideNativeApp && (device.isInAppBrowser || device.browserHint !== 'safari')) {
      setIosStatus({
        kind: 'warn',
        message:
          'iPhone requires Safari to install the QismatDraw iOS app profile. Tap "Copy Link for Safari" below and open it in Safari.',
      });
      return;
    }
    setIosDownloading(true);
    setIosReadyDirectUrl('');
    setIosStatus({ kind: 'idle', message: '' });
    try {
      const relProfile = config.iosProfileUrl || '/downloads/qismatdraw-ios.mobileconfig';
      const pubProfile = resolvePublicMobilePackageUrl(relProfile, publicShareOrigin);
      if (isInsideNativeApp) {
        await openUrlInNativeOrSystemBrowser(pubProfile);
        setIosStatus({
          kind: 'ok',
          message: 'Opened iOS install profile in Safari. Tap Allow, then Settings -> Profile Downloaded -> Install.',
        });
        return;
      }
      const res = await downloadVerifiedIosProfileFile({
        urls: [relProfile, '/downloads/qismatdraw-ios.mobileconfig', pubProfile].filter(Boolean),
        filename: 'QismatDraw-iOS.mobileconfig',
        keepBlobUrl: device.platform !== 'ios',
      });
      if (res.ok) {
        if (device.platform === 'ios') {
          setIosStatus({
            kind: 'ok',
            message:
              'iOS profile prompt opened — tap Allow, then Close, then open iPhone Settings → Profile Downloaded → Install.',
          });
          pendingInstallRef.current = {
            platform: 'ios',
            source: config.iosIpaAvailable || String(appRelease?.iosAppStoreUrl || '').trim() ? 'native' : 'webclip',
            leftAt: null,
          };
        } else {
          if (res.blobUrl) {
            if (iosReadyBlobUrlRef.current && iosReadyBlobUrlRef.current !== res.blobUrl) {
              try { URL.revokeObjectURL(iosReadyBlobUrlRef.current); } catch {}
            }
            iosReadyBlobUrlRef.current = res.blobUrl;
            setIosReadyBlobUrl(res.blobUrl);
          }
          setIosReadyDirectUrl(res.directUrl || relProfile);
          setIosStatus({
            kind: 'ok',
            message: 'Verified iOS app profile ready! Transfer to iPhone or open on iOS Safari to install.',
          });
        }
      } else {
        setIosStatus({
          kind: 'warn',
          message: 'Open this page in Safari (new tab) to install the QismatDraw iOS app profile cleanly.',
        });
      }
    } finally {
      setIosDownloading(false);
    }
  }, [
    config.iosProfileUrl,
    device.browserHint,
    device.isInAppBrowser,
    device.platform,
    iosDownloading,
    isInsideNativeApp,
    publicShareOrigin,
  ]);

  // Support /download?autodownload=1 when popping out of an iframe into a top-level browser tab
  useEffect(() => {
    if (
      autoDownloadTriggeredRef.current ||
      configLoading ||
      isInsideNativeApp ||
      isRunningInIframe ||
      device.isInAppBrowser ||
      typeof window === 'undefined'
    ) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('autodownload') === '1') {
      if (device.platform === 'ios') {
        if (config.iosProfileAvailable === false) return;
        autoDownloadTriggeredRef.current = true;
        params.delete('autodownload');
        const nextSearch = params.toString();
        try {
          window.history.replaceState(
            {},
            '',
            `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
          );
        } catch {
          // Ignore history restrictions
        }
        void handleDownloadIosProfile();
        return;
      }

      if (!config.androidApkAvailable || !config.androidApkUrl) return;
      autoDownloadTriggeredRef.current = true;
      params.delete('autodownload');
      const nextSearch = params.toString();
      try {
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        );
      } catch {
        // Ignore history restrictions
      }
      void handleDownloadAndroidApk(true);
    }
  }, [
    config.androidApkAvailable,
    config.androidApkUrl,
    config.iosProfileAvailable,
    configLoading,
    device.isInAppBrowser,
    device.platform,
    handleDownloadAndroidApk,
    handleDownloadIosProfile,
    isInsideNativeApp,
    isRunningInIframe,
  ]);

  const playStoreUrl =
    appRelease?.androidChannel === 'play_store'
      ? String(appRelease?.androidPlayStoreUrl || '').trim()
      : '';
  const iosAppStoreUrl = String(appRelease?.iosAppStoreUrl || '').trim();

  const handleOpenInstalledApp = useCallback(
    async (targetPlatform: 'android' | 'ios') => {
      if (openingPlatform) return;
      if (isInsideNativeApp || device.isStandalone) {
        if (onSuccessClose) {
          onSuccessClose();
          return;
        }
        window.location.assign('/');
        return;
      }
      setOpeningPlatform(targetPlatform);
      try {
        const preferNativeScheme =
          targetPlatform === 'ios'
            ? Boolean(config.iosIpaAvailable || iosAppStoreUrl || installMethod === 'native')
            : true;
        const res = await openInstalledApplication({
          platform: device.platform === 'desktop' ? targetPlatform : device.platform,
          browserHint: device.browserHint,
          androidPackageId: config.androidPackageId,
          preferNativeScheme,
          isAlreadyInApp: isInsideNativeApp || device.isStandalone,
        });
        if (!res.launched) {
          if (targetPlatform === 'ios') {
            setIosStatus({
              kind: 'ok',
              message:
                res.reason === 'webclip_home_screen'
                  ? 'QismatDraw is installed on your iPhone Home Screen — tap the QismatDraw icon on your Home Screen to open it, or tap Download Again to reinstall.'
                  : 'Tap QismatDraw on your Home Screen to open, or tap Download Again to reinstall.',
            });
          } else {
            setApkStatus({
              kind: 'ok',
              message:
                'Tap QismatDraw on your home screen or app drawer to open, or tap Download Again to reinstall.',
            });
          }
        }
      } finally {
        setOpeningPlatform(null);
      }
    },
    [
      config.androidPackageId,
      config.iosIpaAvailable,
      device.browserHint,
      device.isStandalone,
      device.platform,
      installMethod,
      iosAppStoreUrl,
      isInsideNativeApp,
      onSuccessClose,
      openingPlatform,
    ]
  );

  // Strictly show Android-only on Android, iOS-only on iOS, and both on Desktop
  const showAndroidPrimary =
    device.platform !== 'ios' &&
    !device.isIOS &&
    (device.platform === 'android' || device.platform === 'desktop');

  const showIosPrimary =
    device.platform === 'ios' ||
    device.isIOS ||
    device.platform === 'desktop';

  const apkSizeLabel = formatPackageSize(config.androidApkSizeBytes);
  const ipaSizeLabel = formatPackageSize(config.iosIpaSizeBytes);

  const renderAndroidCard = () => (
    <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between shadow-xs">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-extrabold text-zinc-900 font-display leading-tight">
                Android App (APK)
              </h3>
              <p className="text-[11px] text-zinc-500">
                Android {config.minAndroidVersion || '6.0'} to Latest · Full features, Safepay &amp; Auto-Login
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={apkDownloading}
              onClick={() => void handleDownloadAndroidApk(true)}
              title={`Tap to download QismatDraw v${config.androidApkVersion} APK`}
              className="text-[11px] font-mono-tabular font-extrabold px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-65"
            >
              <Download className="w-3 h-3" />
              <span>v{config.androidApkVersion}</span>
            </button>
            {device.platform === 'android' && (
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                Detected
              </span>
            )}
          </div>
        </div>

        {device.platform === 'android' && device.isInAppBrowser && !isInsideNativeApp && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-2">
            <div className="font-bold">Opened inside an In-App Browser</div>
            <p className="text-[11px] leading-relaxed">
              WhatsApp, Instagram, and Facebook browsers often block APK file downloads. Open this page in <strong>Google Chrome</strong> for instant download &amp; install.
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={buildChromeIntentUrl(currentTabDownloadUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white text-[11px] font-bold hover:bg-amber-950 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Chrome
              </a>
              <button
                type="button"
                onClick={handleCopyDeviceLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-bold hover:bg-amber-100 transition-colors cursor-pointer"
              >
                {copiedDeviceLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedDeviceLink ? 'Link Copied' : 'Copy Link'}
              </button>
            </div>
          </div>
        )}

        {configLoading ? (
          <div className="py-3 px-4 rounded-xl bg-zinc-50 border border-zinc-200 text-zinc-700 text-xs font-semibold inline-flex items-center justify-center gap-2 w-full">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--qd-accent)]" />
            <span>Checking Android APK package...</span>
          </div>
        ) : configError ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950 space-y-2">
            <p className="font-semibold">Unable to reach the download server right now.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadConfig(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white text-[11px] font-bold hover:bg-amber-950 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Check
              </button>
              <a
                href={currentTabDownloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-bold hover:bg-amber-100 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Download Page in New Tab
              </a>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {playStoreUrl && (
              <a
                href={playStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>Get on Google Play Store</span>
              </a>
            )}
            {config.androidApkAvailable && config.androidApkUrl && (
              <>
                {isAppInstalled ? (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={apkDownloading || openingPlatform !== null}
                      onClick={() => void handleOpenInstalledApp('android')}
                      className="w-full py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-75 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                    >
                      {openingPlatform === 'android' ? (
                        <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                      ) : (
                        <ExternalLink className="w-4 h-4 shrink-0" />
                      )}
                      <span>Open Application</span>
                    </button>
                    <button
                      type="button"
                      disabled={apkDownloading || openingPlatform !== null}
                      onClick={() => void handleDownloadAndroidApk(true)}
                      className="w-full py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-75 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                    >
                      {apkDownloading ? (
                        <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        {apkDownloading
                          ? downloadProgress && downloadProgress.percent !== null
                            ? `Downloading Verified APK... ${downloadProgress.percent}%`
                            : 'Downloading Verified APK...'
                          : 'Download Again'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={apkDownloading}
                    onClick={() => void handleDownloadAndroidApk(true)}
                    className="w-full py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-75 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                  >
                    {apkDownloading ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {apkDownloading
                        ? downloadProgress && downloadProgress.percent !== null
                          ? `Downloading Verified APK... ${downloadProgress.percent}%`
                          : 'Downloading Verified APK...'
                        : `Download Android APK (v${config.androidApkVersion}${
                            apkSizeLabel ? ` · ${apkSizeLabel}` : ''
                          })`}
                    </span>
                  </button>
                )}

                {apkDownloading && downloadProgress && (
                  <div className="space-y-1">
                    <div className="w-full h-2 rounded-full bg-emerald-100 overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-150"
                        style={{
                          width: `${Math.max(4, downloadProgress.percent ?? 15)}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-semibold text-emerald-900 font-mono-tabular">
                      <span>Verifying signed Android package...</span>
                      <span>
                        {formatPackageSize(downloadProgress.receivedBytes) || '0 MB'}
                        {downloadProgress.totalBytes > 0
                          ? ` / ${formatPackageSize(downloadProgress.totalBytes)}`
                          : ''}
                      </span>
                    </div>
                  </div>
                )}

                {apkStatus.kind !== 'idle' && apkStatus.message && (
                  <div
                    className={`text-[11px] leading-relaxed rounded-xl p-3 border space-y-2 ${
                      apkStatus.kind === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <p>{apkStatus.message}</p>
                    {apkStatus.kind === 'ok' && (readyBlobUrl || readyDirectUrl) && (
                      <a
                        href={readyBlobUrl || readyDirectUrl}
                        download={apkFilename}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save {apkFilename} Now
                      </a>
                    )}
                    {apkStatus.kind === 'warn' && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={apkDownloading}
                          onClick={() => void handleDownloadAndroidApk(true, true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-65 text-white font-bold transition-colors cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${apkDownloading ? 'animate-spin' : ''}`} />
                          Retry Download
                        </button>
                        <a
                          href={currentTabDownloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white font-bold hover:bg-amber-950 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open Download Page in New Tab
                        </a>
                        {device.platform === 'android' && (
                          <a
                            href={buildChromeIntentUrl(currentTabDownloadUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 font-bold hover:bg-amber-100 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Open in Chrome
                          </a>
                        )}
                        {downloadShareUrl !== currentOriginViewUrl && (
                          <a
                            href={downloadShareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 font-bold hover:bg-amber-100 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open Public Link
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="text-[11px] text-zinc-600 leading-relaxed bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-1.5">
                  <div>
                    <strong>1.</strong> Tap the downloaded <strong>{apkFilename}</strong> file in Chrome Downloads or your Files app.
                  </div>
                  <div>
                    <strong>2.</strong> Allow <strong>&ldquo;Install unknown apps&rdquo;</strong> if Android asks, then tap <strong>Install</strong>.
                  </div>
                  <div className="pt-1 border-t border-zinc-200/80 text-[var(--qd-accent)] font-semibold flex flex-wrap items-center justify-between gap-2">
                    <span>Zero-warning option: tap Chrome menu (⋮) → Install app.</span>
                    {isInstallable && (
                      <button
                        type="button"
                        disabled={installingPwa}
                        onClick={handleInstallAndroidPwa}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] font-bold cursor-pointer disabled:opacity-60"
                      >
                        <Download className="w-3 h-3" />
                        <span>{installingPwa ? 'Installing...' : 'Install Directly'}</span>
                      </button>
                    )}
                  </div>
                  <div className="pt-1 border-t border-zinc-200/80 flex flex-wrap items-center justify-between gap-2 text-zinc-500">
                    <span>Downloading on another phone?</span>
                    <div className="inline-flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleCopyDeviceLink}
                        className="font-semibold text-[var(--qd-accent)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedDeviceLink ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedDeviceLink ? 'Copied' : 'Copy Install Link'}
                      </button>
                      <a
                        href={currentTabDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[var(--qd-accent)] hover:underline inline-flex items-center gap-1"
                      >
                        Open in New Tab
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        {!(config.androidApkAvailable && config.androidApkUrl) && !configLoading && !configError && (
          <div className="space-y-2.5">
            {isAppInstalled ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={openingPlatform !== null || installingPwa}
                  onClick={() => void handleOpenInstalledApp('android')}
                  className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" />
                  <span>Open Application</span>
                </button>
                <button
                  type="button"
                  disabled={installingPwa || openingPlatform !== null}
                  onClick={() => {
                    if (isInstallable) {
                      void handleInstallAndroidPwa();
                    } else {
                      void handleDownloadAndroidApk(false, false);
                    }
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{installingPwa ? 'Opening Android Installer...' : 'Download Again'}</span>
                </button>
              </div>
            ) : isInstallable ? (
              <button
                type="button"
                disabled={installingPwa}
                onClick={handleInstallAndroidPwa}
                className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {installingPwa ? 'Opening Android Installer...' : 'Install Android App Now'}
                </span>
              </button>
            ) : (
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-2">
                <div className="text-xs font-bold text-zinc-900">
                  Direct Android Installation (Chrome / Samsung Internet / Edge)
                </div>
                <ol className="space-y-1.5 text-xs text-zinc-700">
                  <li className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <span>
                      Open <strong className="break-all">{downloadShareUrl}</strong> in{' '}
                      <strong>Google Chrome</strong> on your Android phone.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <span className="inline-flex flex-wrap items-center gap-1">
                      Tap menu <MoreVertical className="w-3.5 h-3.5 inline text-zinc-900" /> and select{' '}
                      <strong>Install app</strong> (or <strong>Add to Home screen</strong>).
                    </span>
                  </li>
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
        <span>Package: {config.androidPackageId}</span>
        <span>{config.androidApkAvailable ? 'Verified APK Install' : 'Direct Android Install'}</span>
      </div>
    </div>
  );

  const renderIosCard = () => (
    <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between shadow-xs">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span className="w-9 h-9 rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] text-[var(--qd-accent)] flex items-center justify-center shrink-0">
              <Share className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-extrabold text-zinc-900 font-display leading-tight">
                iPhone &amp; iPad App (iOS)
              </h3>
              <p className="text-[11px] text-zinc-500">
                iOS {config.minIosVersion || '12.0'} to Latest · Full-screen icon, splash screen &amp; Auto-Login
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={iosDownloading}
              onClick={() => void handleDownloadIosProfile()}
              title={`Tap to download QismatDraw iOS v${config.iosAppVersion || config.androidApkVersion}`}
              className="text-[11px] font-mono-tabular font-extrabold px-2.5 py-1 rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-65"
            >
              <Download className="w-3 h-3" />
              <span>v{config.iosAppVersion || config.androidApkVersion}</span>
            </button>
            {device.platform === 'ios' && (
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] border border-[var(--qd-accent-border)] shrink-0">
                Detected
              </span>
            )}
          </div>
        </div>

        {iosAppStoreUrl && (
          <a
            href={iosAppStoreUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>
              Download on Apple App Store
              {appRelease?.iosVersion ? ` (v${appRelease.iosVersion})` : ''}
            </span>
          </a>
        )}

        {config.iosIpaAvailable && config.iosIpaUrl && (
          <a
            href={config.iosIpaUrl}
            download={`QismatDraw-v${config.iosAppVersion || config.androidApkVersion}.ipa`}
            className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>
              Download iOS IPA (v{config.iosAppVersion || config.androidApkVersion}
              {ipaSizeLabel ? ` · ${ipaSizeLabel}` : ''})
            </span>
          </a>
        )}

        {(config.iosProfileAvailable !== false) && (
          <div className="space-y-2">
            {isAppInstalled ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={iosDownloading || openingPlatform !== null}
                  onClick={() => void handleOpenInstalledApp('ios')}
                  className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-75 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                >
                  {openingPlatform === 'ios' ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <ExternalLink className="w-4 h-4 shrink-0" />
                  )}
                  <span>Open Application</span>
                </button>
                <button
                  type="button"
                  disabled={iosDownloading || openingPlatform !== null}
                  onClick={() => void handleDownloadIosProfile()}
                  className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-75 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                >
                  {iosDownloading ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {iosDownloading ? 'Downloading iOS App Profile...' : 'Download Again'}
                  </span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={iosDownloading}
                onClick={() => void handleDownloadIosProfile()}
                className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-75 text-[var(--qd-buy-btn-text)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
              >
                {iosDownloading ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {iosDownloading
                    ? 'Downloading iOS App Profile...'
                    : `Download iOS App Profile (v${config.iosAppVersion || config.androidApkVersion})`}
                </span>
              </button>
            )}

            {iosStatus.kind !== 'idle' && iosStatus.message && (
              <div
                className={`text-[11px] leading-relaxed rounded-xl p-3 border space-y-2 ${
                  iosStatus.kind === 'ok'
                    ? 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-zinc-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <p className="font-semibold">{iosStatus.message}</p>
                {iosStatus.kind === 'ok' && device.platform === 'ios' && (
                  <div className="bg-white border border-[var(--qd-accent-border)] rounded-lg p-2.5 space-y-1.5 text-[11px] text-zinc-700">
                    <div>
                      <strong>1.</strong> Tap <strong>Allow</strong> on the popup, then tap <strong>Close</strong> when it says <em>Profile Downloaded</em>.
                    </div>
                    <div>
                      <strong>2.</strong> Open iPhone <strong>Settings</strong> → tap <strong>Profile Downloaded</strong> at the top → tap <strong>Install</strong>.
                    </div>
                    <div className="pt-1 border-t border-zinc-100 text-[var(--qd-accent)] font-semibold flex items-start gap-1">
                      <Share className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>No Settings needed? Tap Safari <strong>Share</strong> → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</span>
                    </div>
                    <div className="pt-1 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] text-zinc-500">
                        Apple iOS requires user tap confirmation to finish installing.
                      </span>
                      <button
                        type="button"
                        disabled={iosDownloading}
                        onClick={() => void handleDownloadIosProfile()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] font-bold cursor-pointer disabled:opacity-60"
                      >
                        <Download className="w-3 h-3" />
                        Download Profile Again
                      </button>
                    </div>
                  </div>
                )}
                {iosStatus.kind === 'ok' && device.platform !== 'ios' && (iosReadyBlobUrl || iosReadyDirectUrl) && (
                  <a
                    href={iosReadyBlobUrl || iosReadyDirectUrl}
                    download="QismatDraw-iOS.mobileconfig"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save QismatDraw-iOS.mobileconfig Now
                  </a>
                )}
                {iosStatus.kind === 'warn' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleCopyDeviceLink}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white font-bold hover:bg-amber-950 transition-colors cursor-pointer"
                    >
                      {copiedDeviceLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedDeviceLink ? 'Copied Link for Safari' : 'Copy Link for Safari'}
                    </button>
                    {!device.isInAppBrowser && (
                      <a
                        href={currentOriginViewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 font-bold hover:bg-amber-100 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open in Safari New Tab
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {device.platform === 'ios' && (device.isInAppBrowser || (device.browserHint !== 'safari' && !isInsideNativeApp)) && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-2">
            <div className="font-bold">
              {device.isInAppBrowser ? 'Opened inside an In-App Browser' : 'Open in Safari for iPhone Install'}
            </div>
            <p className="text-[11px] leading-relaxed">
              {device.isInAppBrowser
                ? 'Tap the bottom-right Safari icon (or "Open in Safari") to install QismatDraw directly onto your iPhone Home Screen.'
                : 'Apple iOS only installs Home Screen web apps and app profiles from Safari. Copy this link and open it in Safari.'}
            </p>
            <button
              type="button"
              onClick={handleCopyDeviceLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 text-white text-[11px] font-bold hover:bg-amber-950 transition-colors cursor-pointer"
            >
              {copiedDeviceLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedDeviceLink ? 'Copied Link for Safari' : 'Copy Link for Safari'}
            </button>
          </div>
        )}

        <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-2">
          <div className="text-xs font-bold text-zinc-900">
            Install QismatDraw on iPhone / iPad (Safari)
          </div>
          <ol className="space-y-2 text-xs text-zinc-700">
            <li className="flex items-start gap-2">
              <span className="w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                Open QismatDraw in <strong>Safari</strong> on your iPhone or iPad.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span className="inline-flex flex-wrap items-center gap-1">
                Tap the <strong>Share</strong> icon{' '}
                <Share className="w-3.5 h-3.5 inline text-[var(--qd-accent)]" /> at the bottom of Safari.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="w-4 h-4 rounded-full bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span className="inline-flex flex-wrap items-center gap-1">
                Scroll down, tap{' '}
                <PlusSquare className="w-3.5 h-3.5 inline text-zinc-900" />{' '}
                <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
              </span>
            </li>
          </ol>
        </div>
      </div>

      <div className="pt-3 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
        <span>Bundle ID: {config.iosBundleId}</span>
        <span>{config.iosIpaAvailable ? 'IPA / Safari App' : 'Direct Safari App'}</span>
      </div>
    </div>
  );

  return (
    <div className={compact ? 'space-y-4' : 'space-y-6'}>
      <div className="bg-[var(--qd-brand-deep)] text-white rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0">
            {device.platform === 'desktop' ? (
              <Laptop className="w-5 h-5 text-amber-300" />
            ) : (
              <Smartphone className="w-5 h-5 text-amber-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider font-bold text-white/75">
              Automatic Device Detection · {device.deviceLabel}
            </div>
            <div className="text-sm font-bold text-white truncate">
              {device.platform === 'android'
                ? 'Android APK Download Ready'
                : device.platform === 'ios'
                  ? 'iPhone / iPad iOS App Ready'
                  : 'Download for Android (APK) & iPhone (iOS)'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCopyDownloadLink}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-zinc-950 hover:bg-zinc-100 text-xs font-bold transition-colors shrink-0 cursor-pointer"
        >
          {copiedLink ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-700" />
              <span>Copied /download Link</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy App Download Link</span>
            </>
          )}
        </button>
      </div>

      <div
        className={`grid grid-cols-1 ${
          showAndroidPrimary && showIosPrimary ? 'md:grid-cols-2' : ''
        } gap-4`}
      >
        {showAndroidPrimary && renderAndroidCard()}
        {showIosPrimary && renderIosCard()}
      </div>

      <div className="bg-white border border-zinc-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs sm:text-sm font-bold text-zinc-900">
              Live Draw &amp; Winner Push Notifications
            </div>
            <p className="text-[11px] sm:text-xs text-zinc-600 mt-0.5">
              Get instant alerts when a draw goes live, tickets confirm, or your ticket wins.
            </p>
            {pushFeedback && (
              <p
                className={`text-[11px] font-semibold mt-1 ${
                  pushState === 'granted' ? 'text-emerald-800' : 'text-amber-800'
                }`}
              >
                {pushFeedback}
              </p>
            )}
            {(pushActionHint.needsNewTab || pushActionHint.needsAppSettings) && (
              <div className="flex flex-wrap gap-2 pt-1.5">
                {pushActionHint.needsNewTab && (
                  <button
                    type="button"
                    onClick={() => void openUrlInNativeOrSystemBrowser(currentOriginViewUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Open in New Tab to Enable
                  </button>
                )}
                {pushActionHint.needsAppSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      openNativeAppNotificationSettings();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                  >
                    Open Notification Settings
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {pushState === 'granted' ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              <CheckCircle2 className="w-4 h-4" />
              Alerts Enabled
            </span>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleSendTestPush()}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Test Alert
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={pushBusy}
            onClick={handleEnablePush}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold shrink-0 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            {pushBusy
              ? 'Enabling...'
              : pushState === 'denied'
                ? 'Retry Enable Alerts'
                : 'Enable Notifications'}
          </button>
        )}
      </div>

      {!isAppInstalled && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 px-1">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            Same QismatDraw account, automatic sign-in, wallet, Safepay payments &amp; verified draws.
          </span>
          {compact && (
            <button
              type="button"
              onClick={() => {
                if (device.platform === 'android' || device.platform === 'ios') {
                  markNativeAppInstalled(
                    device.platform,
                    device.platform === 'ios'
                      ? config.iosIpaAvailable || iosAppStoreUrl
                        ? 'native'
                        : 'webclip'
                      : 'native'
                  );
                } else {
                  markInstalled();
                }
                onSuccessClose?.();
              }}
              className="text-emerald-800 font-semibold hover:underline cursor-pointer shrink-0"
            >
              Already installed
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface AppDownloadViewProps {
  publicShareOrigin?: string;
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  onBackHome: () => void;
}

export function AppDownloadView({
  publicShareOrigin,
  appRelease = null,
  onBackHome,
}: AppDownloadViewProps) {
  const detected = detectDeviceInfo();
  const isIosVisitor = detected.isIOS;
  const isAndroidVisitor = detected.isAndroid;
  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-zinc-200 hover:bg-zinc-100 text-xs font-bold text-zinc-800 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Campaigns
        </button>
        <BrandLogo size="sm" showWordmark />
      </div>

      <div className="bg-white border border-zinc-200 rounded-3xl p-5 sm:p-7 space-y-6 shadow-xs">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-zinc-900 font-display">
            {isIosVisitor
              ? 'Download QismatDraw for iPhone & iPad'
              : isAndroidVisitor
                ? 'Download QismatDraw for Android'
                : 'Download the QismatDraw Mobile App'}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-600 max-w-2xl">
            {isIosVisitor
              ? 'Get the official QismatDraw iOS app or Safari Home Screen app with automatic sign-in, verified draws, PKR wallet, and worldwide card checkout.'
              : isAndroidVisitor
                ? 'Get the official QismatDraw Android app with automatic sign-in, verified draws, PKR wallet, and worldwide card checkout.'
                : 'Experience QismatDraw in full-screen mobile mode on Android and iPhone with automatic login, the same verified draws, PKR wallet, and worldwide card checkout.'}
          </p>
        </div>

        <AppDownloadOptions publicShareOrigin={publicShareOrigin} appRelease={appRelease} />
      </div>
    </section>
  );
}

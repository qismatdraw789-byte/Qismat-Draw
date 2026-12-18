import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppReleaseSettings, PaymentSettings } from '../types/draw';
import {
  APP_BUILD_ID,
  applyWebAppUpdateSafely,
  computeUniversalUpdateState,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getNativeCapacitorAppVersionAsync,
  markPendingUpdateVerification,
  openAndroidPlayStorePage,
  startGooglePlayInAppUpdateFlow,
  startSameWindowApkUpdate,
  triggerPendingNativeApkInstall,
  type ApkDownloadProgress,
  type AppVersionApiResponse,
  type IosStoreLookupResult,
  type MobileAppConfig,
  type NativeApkUpdatePhase,
  type SameWindowUpdateMode,
  type UniversalUpdateState,
} from '../lib/mobileAppConfig';
import {
  dispatchLocalAppNotification,
  getPushPermissionState,
  openNativeAppNotificationSettings,
  requestAppPushPermission,
  subscribePushStateChanges,
  type PushPermissionState,
} from '../lib/pushNotificationService';
import { upsertUserAppUpdateStatus } from '../lib/drawService';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
} from '../lib/mobileSessionBridge';
import { BrandLogo } from './BrandLogo';

interface AppUpdatePromptProps {
  paymentSettings: PaymentSettings;
  publicShareOrigin?: string;
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  appVersionInfo?: AppVersionApiResponse | null;
  iosStoreLookup?: IosStoreLookupResult | null;
  swUpdateAvailable?: boolean;
  universalUpdateState?: UniversalUpdateState;
  userUid?: string;
  userEmail?: string;
}

const DISMISS_STORAGE_KEY = 'qismatdraw_dismissed_update_version';
const NOTIFIED_VERSION_STORAGE_KEY = 'qismatdraw_notified_update_version';

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppUpdatePrompt({
  paymentSettings,
  publicShareOrigin = '',
  appRelease = null,
  appVersionInfo: externalVersionInfo = null,
  iosStoreLookup: externalIosLookup = null,
  swUpdateAvailable: externalSwReady = false,
  universalUpdateState: externalUpdateState,
  userUid = '',
  userEmail = '',
}: AppUpdatePromptProps) {
  const [mobileConfig, setMobileConfig] = useState<MobileAppConfig | null>(null);
  const [localVersionInfo, setLocalVersionInfo] = useState<AppVersionApiResponse | null>(null);
  const [localIosLookup, setLocalIosLookup] = useState<IosStoreLookupResult | null>(null);
  const [nativeInstalledVersion, setNativeInstalledVersion] = useState<string>('');
  const [localSwReady, setLocalSwReady] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__QISMAT_SW_UPDATE_READY__) : false
  );
  const [serverConfigChecked, setServerConfigChecked] = useState<boolean>(false);
  const [dismissedTag, setDismissedTag] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [updating, setUpdating] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<NativeApkUpdatePhase | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [resultMode, setResultMode] = useState<
    SameWindowUpdateMode | 'play_store_opened' | 'app_store_opened' | 'web_refreshing' | null
  >(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [readyBlobUrl, setReadyBlobUrl] = useState('');
  const [readyDirectUrl, setReadyDirectUrl] = useState('');
  const [readyFilename, setReadyFilename] = useState('');
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [pushState, setPushState] = useState<PushPermissionState>(() => getPushPermissionState());
  const [enablingPush, setEnablingPush] = useState(false);
  const [pushFeedback, setPushFeedback] = useState('');
  const [pushActionHint, setPushActionHint] = useState<{
    needsNewTab?: boolean;
    needsAppSettings?: boolean;
  }>({});

  const isNative = isRunningInsideNativeWrapper();

  useEffect(() => {
    return () => {
      if (readyBlobUrl) {
        try {
          URL.revokeObjectURL(readyBlobUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    };
  }, [readyBlobUrl]);

  useEffect(() => {
    let active = true;
    void getNativeCapacitorAppVersionAsync().then((ver) => {
      if (active && ver) setNativeInstalledVersion(ver);
    });
    const onSwReady = () => setLocalSwReady(true);
    window.addEventListener('qismat:sw-update-available', onSwReady);
    const unsubPush = subscribePushStateChanges((nextState) => {
      setPushState(nextState);
    });
    return () => {
      active = false;
      window.removeEventListener('qismat:sw-update-available', onSwReady);
      unsubPush();
    };
  }, []);

  // Refresh server endpoints when AppUpdatePrompt isn't receiving pre-resolved state from App
  useEffect(() => {
    if (externalUpdateState) {
      setServerConfigChecked(true);
      return;
    }
    let active = true;
    const checkServer = () => {
      void Promise.allSettled([
        fetchMobileAppConfig(true),
        fetchAppVersionInfo(true),
        fetchIosStoreLookup(),
      ]).then(([cfgRes, verRes, iosRes]) => {
        if (!active) return;
        if (cfgRes.status === 'fulfilled') setMobileConfig(cfgRes.value);
        if (verRes.status === 'fulfilled' && verRes.value) setLocalVersionInfo(verRes.value);
        if (iosRes.status === 'fulfilled' && iosRes.value) setLocalIosLookup(iosRes.value);
        setServerConfigChecked(true);
      });
    };

    checkServer();
    const onResume = () => {
      if (document.visibilityState === 'visible') checkServer();
    };
    document.addEventListener('visibilitychange', onResume);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [externalUpdateState]);

  const effectiveVersionInfo = externalVersionInfo || localVersionInfo;
  const effectiveIosLookup = externalIosLookup || localIosLookup;
  const effectiveSwReady = externalSwReady || localSwReady;

  const updateInfo = useMemo(() => {
    if (externalUpdateState) return externalUpdateState;
    return computeUniversalUpdateState({
      installedVersion: nativeInstalledVersion || undefined,
      currentBuildId: APP_BUILD_ID,
      appRelease,
      legacyPaymentSettings: {
        androidLatestVersion: paymentSettings.androidLatestVersion,
        androidUpdateUrl: paymentSettings.androidUpdateUrl,
        androidUpdateNotes: paymentSettings.androidUpdateNotes,
        forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
        publicShareOrigin: paymentSettings.publicShareOrigin || publicShareOrigin,
      },
      appVersionInfo: effectiveVersionInfo,
      mobileAppConfig: mobileConfig,
      iosStoreLookup: effectiveIosLookup,
      swUpdateAvailable: effectiveSwReady,
      serverConfigChecked,
    });
  }, [
    externalUpdateState,
    nativeInstalledVersion,
    appRelease,
    paymentSettings.androidLatestVersion,
    paymentSettings.androidUpdateUrl,
    paymentSettings.androidUpdateNotes,
    paymentSettings.forceAndroidUpdate,
    paymentSettings.publicShareOrigin,
    publicShareOrigin,
    effectiveVersionInfo,
    mobileConfig,
    effectiveIosLookup,
    effectiveSwReady,
    serverConfigChecked,
  ]);

  const releasePromptKey =
    updateInfo.publishedReleaseId ||
    `${updateInfo.platform}:${updateInfo.latestVersion}:${updateInfo.webBuildChanged ? 'build' : 'ver'}`;

  // Dispatch one device notification per newly published release when permission is granted
  useEffect(() => {
    if (!updateInfo.hasUpdate || !releasePromptKey) return;
    try {
      const lastNotified = window.localStorage.getItem(NOTIFIED_VERSION_STORAGE_KEY) || '';
      if (lastNotified === releasePromptKey) return;
      if (getPushPermissionState() === 'granted') {
        window.localStorage.setItem(NOTIFIED_VERSION_STORAGE_KEY, releasePromptKey);
        const safeNotifUrl = updateInfo.isIosDevice
          ? updateInfo.iosAppStoreUrl || '/'
          : updateInfo.updatePageUrl || '/';
        void dispatchLocalAppNotification({
          title: updateInfo.isMandatory
            ? `Important Qismat Draw Update (v${updateInfo.latestVersion})`
            : `A New Version of Qismat Draw Is Available! (v${updateInfo.latestVersion})`,
          body: `${updateInfo.releaseNotes} Open the app to update safely.`,
          tag: `qismatdraw-app-update-${releasePromptKey}`,
          url: safeNotifUrl,
        });
      }
    } catch {
      // Ignore storage/notification permission errors
    }
  }, [
    updateInfo.hasUpdate,
    updateInfo.latestVersion,
    updateInfo.isMandatory,
    updateInfo.releaseNotes,
    updateInfo.isIosDevice,
    updateInfo.iosAppStoreUrl,
    updateInfo.updatePageUrl,
    releasePromptKey,
  ]);

  if (!updateInfo.hasUpdate) {
    return null;
  }

  const isModalDismissed =
    updateInfo.canDismissLater &&
    (dismissedTag === releasePromptKey || dismissedTag === updateInfo.latestVersion);

  const reportStatus = (
    status: 'updating' | 'failed',
    errorMessage = ''
  ) => {
    if (!userUid) return;
    void upsertUserAppUpdateStatus({
      userId: userUid,
      userEmail,
      platform: updateInfo.platform,
      installedVersion: updateInfo.installedVersion,
      targetVersion: updateInfo.latestVersion,
      buildId: APP_BUILD_ID,
      publishedReleaseId: updateInfo.publishedReleaseId,
      status,
      errorMessage,
    });
  };

  const handleTriggerUpdate = async () => {
    if (updating) return;
    if (isModalDismissed) {
      setDismissedTag('');
    }
    setUpdating(true);
    setResultMode(null);
    setUpdatePhase('downloading');
    setStatusMessage('');
    setDownloadProgress(null);

    try {
      // 1. Web / PWA safe update (Service Worker + CacheStorage purge + reload)
      if (updateInfo.destination === 'web_sw_refresh') {
        setResultMode('web_refreshing');
        setStatusMessage('Updating application cache and loading the newest version...');
        reportStatus('updating');
        await applyWebAppUpdateSafely({
          targetVersion: updateInfo.latestVersion,
          targetBuildId: effectiveVersionInfo?.webBuildId,
          publishedReleaseId: updateInfo.publishedReleaseId,
        });
        return;
      }

      // 2. iOS official App Store update (never Android APK)
      if (updateInfo.destination === 'app_store') {
        markPendingUpdateVerification({
          targetVersion: updateInfo.latestVersion,
          previousVersion: updateInfo.installedVersion,
          platform: 'ios',
          publishedReleaseId: updateInfo.publishedReleaseId,
        });
        reportStatus('updating');

        const storeTarget = updateInfo.iosAppStoreUrl || updateInfo.updatePageUrl;
        if (storeTarget) {
          const opened = await openExternalUrlInBrowser(storeTarget);
          if (opened) {
            setResultMode('app_store_opened');
            setFallbackUrl(storeTarget);
            setStatusMessage(
              updateInfo.iosAppStoreUrl
                ? 'Opened Qismat Draw in the Apple App Store. Tap Update to install the latest iOS version.'
                : 'Opened the iOS update instructions page in Safari.'
            );
          } else {
            reportStatus('failed', 'Unable to open the Apple App Store automatically.');
            setResultMode('error');
            setFallbackUrl(storeTarget);
            setStatusMessage(
              'Tap the App Store button below to open the Qismat Draw update page on your iPhone.'
            );
          }
        } else {
          reportStatus('failed', 'App Store update URL is not configured.');
          setResultMode('error');
          setStatusMessage(
            'The Apple App Store URL is not configured yet. Please check back shortly or contact support.'
          );
        }
        return;
      }

      // 3. Android: Google Play In-App Updates where supported + official Play Store fallback
      if (updateInfo.destination === 'play_in_app_or_store') {
        markPendingUpdateVerification({
          targetVersion: updateInfo.latestVersion,
          previousVersion: updateInfo.installedVersion,
          platform: 'android',
          publishedReleaseId: updateInfo.publishedReleaseId,
        });
        reportStatus('updating');

        const playInAppResult = await startGooglePlayInAppUpdateFlow(updateInfo.isMandatory);
        if (playInAppResult === 'started') {
          setResultMode('play_store_opened');
          setStatusMessage(
            `Google Play In-App Update started for v${updateInfo.latestVersion}. Follow the prompt on screen to complete the update.`
          );
          return;
        }

        const openedPlay = openAndroidPlayStorePage(updateInfo.playStoreUrl);
        if (openedPlay) {
          setResultMode('play_store_opened');
          setFallbackUrl(updateInfo.playStoreUrl);
          setStatusMessage(
            `Opened Qismat Draw v${updateInfo.latestVersion} on Google Play Store. Tap Update to install the official verified release.`
          );
          return;
        }

        // If channel only permits Play Store, report error instead of falling back to APK
        if (updateInfo.androidChannel === 'play_store') {
          reportStatus('failed', 'Unable to open Google Play Store.');
          setResultMode('error');
          setFallbackUrl(updateInfo.playStoreUrl);
          setStatusMessage(
            'Could not open Google Play Store automatically. Tap Open Google Play Store below.'
          );
          return;
        }
      }

      // 4. Android verified signed APK update (signature & package verified in MainActivity.java)
      markPendingUpdateVerification({
        targetVersion: updateInfo.latestVersion,
        previousVersion: updateInfo.installedVersion,
        platform: 'android',
        publishedReleaseId: updateInfo.publishedReleaseId,
      });
      reportStatus('updating');

      const apkSize = mobileConfig?.androidApkSizeBytes || 0;
      setDownloadProgress({
        receivedBytes: 0,
        totalBytes: apkSize,
        percent: 0,
      });

      const res = await startSameWindowApkUpdate({
        updateInfo: {
          hasUpdate: updateInfo.hasUpdate,
          latestVersion: updateInfo.latestVersion,
          installedVersion: updateInfo.installedVersion,
          hostedApkVersion: updateInfo.hostedApkVersion,
          updateUrl: updateInfo.updatePageUrl,
          directApkUrl: updateInfo.directApkUrl,
          hasCustomUpdateUrl: Boolean(appRelease?.androidApkUrl || paymentSettings.androidUpdateUrl),
          hasExternalUpdateUrl: Boolean(
            updateInfo.directApkUrl && !updateInfo.directApkUrl.includes('/downloads/qismatdraw.apk')
          ),
          staleServerApkMismatch: updateInfo.staleServerApkMismatch,
          releaseNotes: updateInfo.releaseNotes,
          isForced: updateInfo.isMandatory,
        },
        isNative,
        fallbackTotalBytes: apkSize || undefined,
        keepBlobUrl: true,
        onProgress: (progress) => setDownloadProgress(progress),
        onPhaseChange: (phase, msg) => {
          setUpdatePhase(phase);
          if (msg) setStatusMessage(msg);
        },
      });

      setResultMode(res.mode);
      setFallbackUrl(res.fallbackUrl);
      setReadyDirectUrl(res.directUrl || '');

      if (res.blobUrl) {
        if (readyBlobUrl && readyBlobUrl !== res.blobUrl) {
          try {
            URL.revokeObjectURL(readyBlobUrl);
          } catch {
            // Ignore revoke error
          }
        }
        setReadyBlobUrl(res.blobUrl);
        setReadyFilename(res.filename);
      } else if (res.directUrl) {
        setReadyFilename(res.filename);
      }

      if (res.mode === 'native_installer_launched') {
        setStatusMessage(
          `Verified Qismat Draw v${updateInfo.latestVersion} package is ready! Tap Install to complete the upgrade cleanly.`
        );
      } else if (res.mode === 'native_permission_needed') {
        setStatusMessage(
          'Allow "Install unknown apps" for Qismat Draw on the settings screen, then tap Allow & Complete Install below.'
        );
      } else if (res.mode === 'direct_download') {
        setStatusMessage(
          `Qismat Draw v${updateInfo.latestVersion} download started! Open the downloaded APK or tap Install below.`
        );
      } else if (res.mode === 'cookie_blocked') {
        reportStatus('failed', 'Download requires opening directly in Chrome.');
        setStatusMessage(
          'Tap "Open Direct Download & Install" below to download and install the verified package in Chrome.'
        );
      } else {
        const errMsg =
          res.message ||
          'Download or signature verification failed. Please retry or open Google Play / direct download.';
        reportStatus('failed', errMsg);
        setStatusMessage(errMsg);
      }
    } finally {
      setUpdating(false);
    }
  };

  const handleDismiss = () => {
    if (!updateInfo.canDismissLater || updating) return;
    setDismissedTag(releasePromptKey);
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, releasePromptKey);
    } catch {
      // Ignore storage errors
    }
  };

  const handleEnableUpdateNotifications = async () => {
    setEnablingPush(true);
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
      if (res.ok) {
        try {
          window.localStorage.setItem(NOTIFIED_VERSION_STORAGE_KEY, releasePromptKey);
        } catch {
          // Ignore storage error
        }
      }
    } finally {
      setEnablingPush(false);
    }
  };

  if (isModalDismissed) {
    return (
      <div className="fixed bottom-20 md:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:max-w-sm z-50">
        <div className="bg-[var(--qd-brand-deep-end)] text-white rounded-2xl px-3.5 py-2.5 shadow-xl border border-white/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold leading-tight truncate">
                A New Version Is Available · v{updateInfo.latestVersion}
              </div>
              <div className="text-[11px] text-white/80 leading-tight truncate">
                Current: v{updateInfo.installedVersion}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={updating}
            onClick={() => void handleTriggerUpdate()}
            className="shrink-0 px-3.5 py-1.5 rounded-full bg-[#FF2A6D] hover:bg-[#e51f5f] text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-60"
          >
            {updating ? 'Updating...' : 'Update Now'}
          </button>
        </div>
      </div>
    );
  }

  const percentValue =
    downloadProgress && downloadProgress.percent !== null ? downloadProgress.percent : null;

  const isWeb = updateInfo.destination === 'web_sw_refresh';
  const isIosStore = updateInfo.destination === 'app_store';
  const isPlayStore = updateInfo.destination === 'play_in_app_or_store';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="A New Version of Qismat Draw Is Available"
      className="fixed inset-0 z-[70] bg-zinc-950/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-zinc-200">
        <div className="bg-gradient-to-br from-[var(--qd-brand-deep)] via-[var(--qd-brand-deep-end)] to-[var(--qd-buy-btn)] px-5 pt-5 pb-6 text-white relative">
          {updateInfo.canDismissLater && !updating && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Later"
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <div className="flex items-center gap-3 mb-3">
            <div className="bg-white rounded-2xl p-1.5 shadow-sm shrink-0">
              <BrandLogo size="sm" showWordmark={false} />
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/15 text-[11px] font-bold uppercase tracking-wider text-amber-200">
              <Sparkles className="w-3 h-3" />
              {updateInfo.isMandatory ? 'Mandatory Security Update' : 'App Update'}
            </span>
          </div>
          <h2 className="text-lg font-extrabold font-display tracking-tight leading-snug">
            A New Version of Qismat Draw Is Available!
          </h2>
          <div className="mt-2.5 inline-flex items-center gap-2 text-xs font-mono-tabular bg-white/15 px-3 py-1 rounded-full">
            <span className="opacity-85">Current: v{updateInfo.installedVersion}</span>
            <span>→</span>
            <span className="font-extrabold text-amber-300">
              Latest: v{updateInfo.latestVersion}
            </span>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wide text-zinc-500">
              What&apos;s New / Release Notes
            </div>
            <p className="text-sm text-zinc-700 leading-relaxed whitespace-pre-line">
              {updateInfo.releaseNotes}
            </p>
          </div>

          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex items-start gap-2 text-xs text-emerald-950 leading-snug">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              {isWeb
                ? 'Updates cached files safely and reloads with your account, tickets, and wallet intact.'
                : isIosStore
                  ? 'Updates directly through the official Apple App Store while preserving your account and tickets.'
                  : isPlayStore
                    ? 'Uses verified Google Play Store updates and keeps your account, tickets, and wallet safe.'
                    : 'Downloads the signature-verified Qismat Draw package, replaces the old version cleanly, and preserves your account and tickets.'}
            </span>
          </div>

          {updating && downloadProgress && (
            <div className="rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[var(--qd-accent)]">
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--qd-accent)]" />
                  {updatePhase === 'installing'
                    ? 'Verifying signature & opening installer...'
                    : `Downloading v${updateInfo.latestVersion}...`}
                </span>
                <span className="font-mono-tabular">
                  {percentValue !== null ? `${percentValue}%` : 'Working...'}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[var(--qd-accent-soft-hover)] overflow-hidden">
                <div
                  className="h-full bg-[var(--qd-buy-btn)] transition-all duration-150"
                  style={{ width: `${Math.max(5, percentValue ?? 20)}%` }}
                />
              </div>
              {downloadProgress.receivedBytes > 0 && (
                <div className="text-[11px] font-mono-tabular text-[var(--qd-accent)] text-right">
                  {formatMegabytes(downloadProgress.receivedBytes)}
                  {downloadProgress.totalBytes > 0
                    ? ` / ${formatMegabytes(downloadProgress.totalBytes)}`
                    : ''}
                </div>
              )}
            </div>
          )}

          {!updating && statusMessage && (
            <div
              className={`rounded-xl p-3 text-xs leading-relaxed space-y-2.5 border ${
                resultMode === 'cookie_blocked' || resultMode === 'error'
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="flex items-start gap-2 font-semibold">
                {resultMode === 'cookie_blocked' || resultMode === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                )}
                <span>{statusMessage}</span>
              </div>

              {resultMode === 'native_installer_launched' && (
                <button
                  type="button"
                  onClick={() => triggerPendingNativeApkInstall()}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Open Installer Again</span>
                </button>
              )}

              {resultMode === 'native_permission_needed' && (
                <button
                  type="button"
                  onClick={() => triggerPendingNativeApkInstall()}
                  className="w-full py-2 px-3 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Allow &amp; Complete Install</span>
                </button>
              )}

              {!updateInfo.isIosDevice &&
                (readyBlobUrl || readyDirectUrl) &&
                readyFilename &&
                resultMode !== 'cookie_blocked' &&
                resultMode !== 'error' && (
                  <a
                    href={readyBlobUrl || readyDirectUrl}
                    download={readyFilename}
                    className="w-full py-2 px-3 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Install {readyFilename}</span>
                  </a>
                )}

              {(resultMode === 'play_store_opened' ||
                resultMode === 'app_store_opened' ||
                resultMode === 'cookie_blocked' ||
                resultMode === 'error') &&
                fallbackUrl && (
                  <button
                    type="button"
                    onClick={() => void openExternalUrlInBrowser(fallbackUrl)}
                    className="w-full py-2 px-3 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>
                      {isIosStore
                        ? 'Open App Store Page'
                        : isPlayStore
                          ? 'Open Google Play Store'
                          : 'Open Direct Download & Install'}
                    </span>
                  </button>
                )}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleTriggerUpdate()}
              className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shadow-md"
            >
              {updating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>
                    {isWeb
                      ? 'Updating & Refreshing...'
                      : percentValue !== null
                        ? `Downloading Update (${percentValue}%)...`
                        : 'Preparing Update...'}
                  </span>
                </>
              ) : (
                <>
                  <ArrowDownToLine className="w-4 h-4" />
                  <span>
                    {resultMode === 'error' || resultMode === 'cookie_blocked'
                      ? `Retry Update Now (v${updateInfo.latestVersion})`
                      : 'Update Now'}
                  </span>
                </>
              )}
            </button>

            {isIosStore && !updateInfo.iosAppStoreUrl && (
              <p className="text-[11px] text-center text-zinc-500">
                Opens Qismat Draw in Safari / App Store — never installs third-party packages.
              </p>
            )}

            {updateInfo.canDismissLater && !updating && (
              <button
                type="button"
                onClick={handleDismiss}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold transition-colors cursor-pointer"
              >
                Later
              </button>
            )}

            {(pushState !== 'granted' || pushFeedback) && (
              <div className="space-y-1.5">
                {pushState !== 'granted' && (
                  <button
                    type="button"
                    disabled={enablingPush}
                    onClick={() => void handleEnableUpdateNotifications()}
                    className="w-full py-2 px-3 rounded-xl text-[11px] font-semibold text-[var(--qd-accent)] hover:bg-[var(--qd-accent-soft)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {enablingPush ? 'Enabling...' : 'Turn on push alerts for new releases'}
                  </button>
                )}
                {pushFeedback && (
                  <p className="text-[11px] text-center font-medium text-zinc-600 px-2">
                    {pushFeedback}
                  </p>
                )}
                {pushActionHint.needsNewTab && (
                  <button
                    type="button"
                    onClick={() => void openExternalUrlInBrowser(window.location.href)}
                    className="w-full py-1.5 px-3 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Open in New Tab to Enable Alerts
                  </button>
                )}
                {pushActionHint.needsAppSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      openNativeAppNotificationSettings();
                    }}
                    className="w-full py-1.5 px-3 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-[11px] font-bold cursor-pointer"
                  >
                    Open Notification Settings
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

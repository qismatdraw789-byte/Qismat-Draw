import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppReleaseSettings, PaymentSettings } from '../types/draw';
import {
  APP_BUILD_ID,
  appendRequestedFilename,
  compareSemver,
  computeUniversalUpdateState,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getNativeCapacitorAppVersionAsync,
  markPendingUpdateVerification,
  resolveSafeUpdateUrl,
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
} from '../lib/pushNotificationService';
import { upsertUserAppUpdateStatus } from '../lib/drawService';
import { isRunningInsideNativeWrapper } from '../lib/mobileSessionBridge';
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
    return () => {
      active = false;
      window.removeEventListener('qismat:sw-update-available', onSwReady);
    };
  }, []);

  // Check server endpoints once on open when AppUpdatePrompt isn't receiving pre-resolved state from App
  useEffect(() => {
    if (externalUpdateState) {
      setServerConfigChecked(true);
      return;
    }
    let active = true;
    void Promise.allSettled([
      fetchMobileAppConfig(false),
      fetchAppVersionInfo(false),
      fetchIosStoreLookup(),
    ]).then(([cfgRes, verRes, iosRes]) => {
      if (!active) return;
      if (cfgRes.status === 'fulfilled') setMobileConfig(cfgRes.value);
      if (verRes.status === 'fulfilled' && verRes.value) setLocalVersionInfo(verRes.value);
      if (iosRes.status === 'fulfilled' && iosRes.value) setLocalIosLookup(iosRes.value);
      setServerConfigChecked(true);
    });

    return () => {
      active = false;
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

  const isVerifiedApkUpgradeAvailable =
    updateInfo.platform === 'android' &&
    updateInfo.destination === 'verified_apk' &&
    updateInfo.hasUpdate &&
    (!updateInfo.hostedApkVersion ||
      compareSemver(updateInfo.hostedApkVersion, updateInfo.installedVersion) > 0);

  // Android APK updates only: dispatch at most one native Android notification per release.
  // Never emit Website, iOS, or Google Play update notifications.
  useEffect(() => {
    if (!isVerifiedApkUpgradeAvailable || !releasePromptKey) return;
    try {
      const lastNotified = window.localStorage.getItem(NOTIFIED_VERSION_STORAGE_KEY) || '';
      if (lastNotified === releasePromptKey) return;
      if (getPushPermissionState() === 'granted') {
        window.localStorage.setItem(NOTIFIED_VERSION_STORAGE_KEY, releasePromptKey);
        const safeNotifUrl =
          updateInfo.directApkUrl ||
          resolveSafeUpdateUrl('/downloads/qismatdraw.apk', paymentSettings.publicShareOrigin || publicShareOrigin, '/downloads/qismatdraw.apk');
        void dispatchLocalAppNotification({
          title: updateInfo.isMandatory
            ? `Important Android Update (v${updateInfo.latestVersion})`
            : `Qismat Draw Android Update Available (v${updateInfo.latestVersion})`,
          body: `${updateInfo.releaseNotes} Tap Update Now to install the verified APK.`,
          tag: `qismatdraw-app-update-${releasePromptKey}`,
          url: safeNotifUrl,
        });
      }
    } catch {
      // Ignore storage/notification permission errors
    }
  }, [
    isVerifiedApkUpgradeAvailable,
    updateInfo.latestVersion,
    updateInfo.isMandatory,
    updateInfo.releaseNotes,
    updateInfo.directApkUrl,
    paymentSettings.publicShareOrigin,
    publicShareOrigin,
    releasePromptKey,
  ]);

  // Strictly verified Android APK updates ONLY — no Website, iOS, or Play Store popups.
  if (!isVerifiedApkUpgradeAvailable) {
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

  const handleTriggerUpdate = async (isRetry = false) => {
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
      // Android verified signed APK update ONLY (no Google Play redirect, no Web popup)
      markPendingUpdateVerification({
        targetVersion: updateInfo.latestVersion,
        previousVersion: updateInfo.installedVersion,
        platform: 'android',
        publishedReleaseId: updateInfo.publishedReleaseId,
      });
      reportStatus('updating');

      const matchingConfig =
        mobileConfig && mobileConfig.androidApkBundledVersion === updateInfo.latestVersion
          ? mobileConfig
          : null;
      const matchingVerInfo =
        effectiveVersionInfo && effectiveVersionInfo.androidApkBundledVersion === updateInfo.latestVersion
          ? effectiveVersionInfo
          : null;
      const apkSize =
        matchingVerInfo?.androidApkSizeBytes ||
        matchingConfig?.androidApkSizeBytes ||
        (!mobileConfig?.androidApkBundledVersion ? mobileConfig?.androidApkSizeBytes : 0) ||
        (!effectiveVersionInfo?.androidApkBundledVersion
          ? effectiveVersionInfo?.androidApkSizeBytes
          : 0) ||
        0;
      const expectedSha256 =
        matchingVerInfo?.androidApkSha256 ||
        matchingConfig?.androidApkSha256 ||
        (!mobileConfig?.androidApkBundledVersion ? mobileConfig?.androidApkSha256 : '') ||
        (!effectiveVersionInfo?.androidApkBundledVersion
          ? effectiveVersionInfo?.androidApkSha256
          : '') ||
        '';
      const verifiedGithubUrl = [
        matchingVerInfo?.androidApkSource === 'github_release'
          ? matchingVerInfo.androidApkUrl
          : '',
        matchingConfig?.androidApkSource === 'github_release'
          ? matchingConfig.androidApkUrl
          : '',
      ].find(
        (u) =>
          typeof u === 'string' &&
          /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//i.test(u.trim())
      );
      const rawDirectApkUrl =
        verifiedGithubUrl ||
        (updateInfo.directApkUrl && !updateInfo.directApkUrl.endsWith('/')
          ? updateInfo.directApkUrl
          : resolveSafeUpdateUrl(
              '/downloads/qismatdraw.apk',
              paymentSettings.publicShareOrigin || publicShareOrigin,
              '/downloads/qismatdraw.apk'
            ));
      const effectiveApkUrl = isRetry
        ? (() => {
            try {
              const u = new URL(rawDirectApkUrl);
              u.searchParams.set('_r', String(Date.now()));
              return u.toString();
            } catch {
              return `${rawDirectApkUrl}${rawDirectApkUrl.includes('?') ? '&' : '?'}_r=${Date.now()}`;
            }
          })()
        : rawDirectApkUrl;
      const targetFilename = `QismatDraw-v${updateInfo.latestVersion}.apk`;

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
          updateUrl: rawDirectApkUrl,
          directApkUrl: effectiveApkUrl,
          hasCustomUpdateUrl: Boolean(
            appRelease?.androidApkUrl ||
              (paymentSettings.androidUpdateUrl &&
                paymentSettings.androidUpdateUrl.trim() !== '/')
          ),
          hasExternalUpdateUrl: Boolean(
            rawDirectApkUrl && !rawDirectApkUrl.includes('/downloads/qismatdraw.apk')
          ),
          staleServerApkMismatch: updateInfo.staleServerApkMismatch,
          releaseNotes: updateInfo.releaseNotes,
          isForced: updateInfo.isMandatory,
        },
        isNative,
        fallbackTotalBytes: apkSize || undefined,
        expectedSha256: expectedSha256 || undefined,
        keepBlobUrl: true,
        onProgress: (progress) => setDownloadProgress(progress),
        onPhaseChange: (phase, msg) => {
          setUpdatePhase(phase);
          if (msg) setStatusMessage(msg);
        },
      });

      setResultMode(res.mode);
      const safeDirectApk = appendRequestedFilename(
        res.directUrl || rawDirectApkUrl,
        res.filename || targetFilename
      );
      setReadyDirectUrl(safeDirectApk);
      setReadyFilename(res.filename || targetFilename);

      if (res.blobUrl) {
        if (readyBlobUrl && readyBlobUrl !== res.blobUrl) {
          try {
            URL.revokeObjectURL(readyBlobUrl);
          } catch {
            // Ignore revoke error
          }
        }
        setReadyBlobUrl(res.blobUrl);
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
          `Qismat Draw v${updateInfo.latestVersion} download started! Tap the APK file in Downloads to install.`
        );
      } else {
        const errMsg =
          res.message ||
          'Could not download the verified update APK right now. Check your internet connection and tap Try Again.';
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
                Update Available · v{updateInfo.latestVersion}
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
      aria-label="Update Available"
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
          <h2 className="text-lg font-extrabold font-display tracking-tight leading-snug text-white qd-exempt-type">
            Update Available
          </h2>
          <p className="text-xs text-white/85 mt-0.5 qd-exempt-type">
            Qismat Draw v{updateInfo.latestVersion} is ready to install.
          </p>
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
                  {isWeb
                    ? statusMessage || `Updating to v${updateInfo.latestVersion}...`
                    : updatePhase === 'installing'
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
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => triggerPendingNativeApkInstall()}
                    className="w-full py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Open Installer Again</span>
                  </button>
                  {isNative && readyDirectUrl && /^https:\/\//i.test(readyDirectUrl) && (
                    <a
                      href={readyDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-center text-[11px] font-semibold text-emerald-900 underline underline-offset-2 hover:text-emerald-700"
                    >
                      Installer issue? Download APK directly in browser
                    </a>
                  )}
                </div>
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
                !isNative &&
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
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={updating}
              onClick={() =>
                void handleTriggerUpdate(resultMode === 'error' || resultMode === 'cookie_blocked')
              }
              className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shadow-md"
            >
              {updating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>
                    {percentValue !== null
                      ? `Downloading Update (${percentValue}%)...`
                      : 'Preparing Update...'}
                  </span>
                </>
              ) : (
                <>
                  <ArrowDownToLine className="w-4 h-4" />
                  <span>
                    {resultMode === 'error' || resultMode === 'cookie_blocked'
                      ? 'Try Again'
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
          </div>
        </div>
      </div>
    </div>
  );
}

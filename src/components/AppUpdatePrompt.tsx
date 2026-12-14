import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { PaymentSettings } from '../types/draw';
import {
  computeAndroidUpdateState,
  fetchMobileAppConfig,
  normalizeAppVersion,
  startSameWindowApkUpdate,
  triggerPendingNativeApkInstall,
  type ApkDownloadProgress,
  type NativeApkUpdatePhase,
  type SameWindowUpdateMode,
} from '../lib/mobileAppConfig';
import {
  dispatchLocalAppNotification,
  getPushPermissionState,
  requestAppPushPermission,
  type PushPermissionState,
} from '../lib/pushNotificationService';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
} from '../lib/mobileSessionBridge';

interface AppUpdatePromptProps {
  paymentSettings: PaymentSettings;
  publicShareOrigin?: string;
}

const DISMISS_STORAGE_KEY = 'qismatdraw_dismissed_update_version';
const NOTIFIED_VERSION_STORAGE_KEY = 'qismatdraw_notified_update_version';

function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppUpdatePrompt({
  paymentSettings,
  publicShareOrigin = '',
}: AppUpdatePromptProps) {
  const [serverApkVersion, setServerApkVersion] = useState<string>('');
  const [serverApkUrl, setServerApkUrl] = useState<string>('');
  const [serverApkSizeBytes, setServerApkSizeBytes] = useState<number>(0);
  const [serverConfigChecked, setServerConfigChecked] = useState<boolean>(false);
  const [dismissedVersion, setDismissedVersion] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [updating, setUpdating] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<NativeApkUpdatePhase | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [resultMode, setResultMode] = useState<SameWindowUpdateMode | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [readyBlobUrl, setReadyBlobUrl] = useState('');
  const [readyDirectUrl, setReadyDirectUrl] = useState('');
  const [readyFilename, setReadyFilename] = useState('');
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [pushState, setPushState] = useState<PushPermissionState>(() => getPushPermissionState());
  const [enablingPush, setEnablingPush] = useState(false);

  const isNative = isRunningInsideNativeWrapper();
  const isMobileAndroid = isNative || isAndroidDevice();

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

  // Check backend /api/mobile-app/config in addition to live Firestore paymentSettings
  useEffect(() => {
    let active = true;
    const checkServerVersion = () => {
      void fetchMobileAppConfig(true)
        .then((cfg) => {
          if (!active) return;
          const v = normalizeAppVersion(cfg.androidApkVersion);
          if (v) setServerApkVersion(v);
          if (cfg.androidApkUrl) setServerApkUrl(cfg.androidApkUrl);
          if (cfg.androidApkSizeBytes > 0) setServerApkSizeBytes(cfg.androidApkSizeBytes);
          setServerConfigChecked(true);
        })
        .catch(() => {
          // Non-blocking: Firestore paymentSettings still delivers real-time updates to the APK
          if (active) setServerConfigChecked(true);
        });
    };

    checkServerVersion();
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        checkServerVersion();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onResume);
    };
  }, []);

  const updateInfo = useMemo(
    () =>
      computeAndroidUpdateState({
        androidLatestVersion: paymentSettings.androidLatestVersion,
        androidUpdateUrl: paymentSettings.androidUpdateUrl,
        androidUpdateNotes: paymentSettings.androidUpdateNotes,
        forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
        paymentSettingsOrigin: paymentSettings.publicShareOrigin,
        publicShareOrigin,
        serverApkVersion,
        serverApkUrl,
        serverConfigChecked,
      }),
    [
      paymentSettings.androidLatestVersion,
      paymentSettings.androidUpdateUrl,
      paymentSettings.androidUpdateNotes,
      paymentSettings.forceAndroidUpdate,
      paymentSettings.publicShareOrigin,
      publicShareOrigin,
      serverApkVersion,
      serverApkUrl,
      serverConfigChecked,
    ]
  );

  // Dispatch one device/browser notification per newly published app version when permission is granted
  useEffect(() => {
    if (!updateInfo.hasUpdate || !updateInfo.latestVersion) return;
    try {
      const lastNotified = window.localStorage.getItem(NOTIFIED_VERSION_STORAGE_KEY) || '';
      if (lastNotified === updateInfo.latestVersion) return;
      if (getPushPermissionState() === 'granted') {
        window.localStorage.setItem(NOTIFIED_VERSION_STORAGE_KEY, updateInfo.latestVersion);
        void dispatchLocalAppNotification({
          title: updateInfo.isForced
            ? `Important QismatDraw Update (v${updateInfo.latestVersion})`
            : `QismatDraw v${updateInfo.latestVersion} Update Available`,
          body: `${updateInfo.releaseNotes} Tap to download and install the latest version.`,
          tag: `qismatdraw-app-update-${updateInfo.latestVersion}`,
          url: updateInfo.updateUrl,
        });
      }
    } catch {
      // Ignore storage or notification errors
    }
  }, [
    updateInfo.hasUpdate,
    updateInfo.latestVersion,
    updateInfo.isForced,
    updateInfo.releaseNotes,
    updateInfo.updateUrl,
  ]);

  if (!updateInfo.hasUpdate || !isMobileAndroid) {
    return null;
  }

  const isModalDismissed = !updateInfo.isForced && dismissedVersion === updateInfo.latestVersion;

  const handleTriggerUpdate = async () => {
    if (updating) return;
    if (isModalDismissed) {
      setDismissedVersion('');
    }
    setUpdating(true);
    setResultMode(null);
    setUpdatePhase('downloading');
    setStatusMessage('');
    setDownloadProgress({
      receivedBytes: 0,
      totalBytes: serverApkSizeBytes || 0,
      percent: 0,
    });

    try {
      const res = await startSameWindowApkUpdate({
        updateInfo,
        isNative,
        fallbackTotalBytes: serverApkSizeBytes || undefined,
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
          `QismatDraw v${updateInfo.latestVersion} downloaded! Tap Install to replace the old version automatically — old installer files are cleaned automatically.`
        );
      } else if (res.mode === 'native_permission_needed') {
        setStatusMessage(
          'Allow "Install unknown apps" for QismatDraw on the screen that opened, then return or tap Complete Install below.'
        );
      } else if (res.mode === 'direct_download') {
        setStatusMessage(
          `QismatDraw v${updateInfo.latestVersion} download started! Open the downloaded APK notification or tap Install APK below to replace the old version.`
        );
      } else if (res.mode === 'cookie_blocked') {
        setStatusMessage(
          'Tap "Open Direct Download & Install" below to download and install the latest APK directly in Chrome.'
        );
      } else {
        setStatusMessage(
          res.message || 'Could not download automatically in this window. Tap Retry or Open Direct Download & Install.'
        );
      }
    } finally {
      setUpdating(false);
    }
  };

  const handleDismiss = () => {
    if (updateInfo.isForced || updating) return;
    setDismissedVersion(updateInfo.latestVersion);
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, updateInfo.latestVersion);
    } catch {
      // Ignore storage errors
    }
  };

  const handleEnableUpdateNotifications = async () => {
    setEnablingPush(true);
    try {
      const res = await requestAppPushPermission();
      setPushState(res.state);
      if (res.ok) {
        try {
          window.localStorage.setItem(NOTIFIED_VERSION_STORAGE_KEY, updateInfo.latestVersion);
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
        <div className="bg-[#0B227A] text-white rounded-2xl px-3.5 py-2.5 shadow-xl border border-white/15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold leading-tight truncate">
                Update Available · v{updateInfo.latestVersion}
              </div>
              <div className="text-[11px] text-indigo-100 leading-tight truncate">
                Installed: v{updateInfo.installedVersion}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={updating}
            onClick={() => void handleTriggerUpdate()}
            className="shrink-0 px-3 py-1.5 rounded-full bg-[#FF2A6D] hover:bg-[#e51f5f] text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-60"
          >
            {updating ? 'Downloading...' : 'Update App'}
          </button>
        </div>
      </div>
    );
  }

  const percentValue =
    downloadProgress && downloadProgress.percent !== null ? downloadProgress.percent : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Application Update Available"
      className="fixed inset-0 z-[70] bg-zinc-950/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-zinc-200">
        <div className="bg-gradient-to-br from-[#04145E] via-[#0B227A] to-[#312ECB] px-5 pt-5 pb-6 text-white relative">
          {!updateInfo.isForced && !updating && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Close update notice"
              className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center mb-3">
            <ArrowDownToLine className="w-6 h-6 text-white" />
          </div>
          <div className="text-lg font-extrabold font-display tracking-tight leading-snug">
            {updateInfo.isForced ? 'App Update Required' : 'New App Version Available'}
          </div>
          <div className="mt-2 inline-flex items-center gap-2 text-xs font-mono-tabular bg-white/15 px-3 py-1 rounded-full">
            <span className="opacity-80">v{updateInfo.installedVersion}</span>
            <span>→</span>
            <span className="font-extrabold text-amber-300">v{updateInfo.latestVersion}</span>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="text-xs font-bold uppercase tracking-wide text-zinc-500">
              What&apos;s New
            </div>
            <p className="text-sm text-zinc-700 leading-relaxed">{updateInfo.releaseNotes}</p>
          </div>

          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex items-start gap-2 text-xs text-emerald-950 leading-snug">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              Downloads &amp; installs right here, automatically replaces the old version, and keeps
              your account, tickets, and wallet safe.
            </span>
          </div>

          {updating && (
            <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-[#0B227A]">
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#312ECB]" />
                  {updatePhase === 'installing'
                    ? 'Opening Android Installer...'
                    : `Downloading v${updateInfo.latestVersion}...`}
                </span>
                <span className="font-mono-tabular">
                  {percentValue !== null ? `${percentValue}%` : 'Working...'}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-indigo-100 overflow-hidden">
                <div
                  className="h-full bg-[#312ECB] transition-all duration-150"
                  style={{ width: `${Math.max(5, percentValue ?? 20)}%` }}
                />
              </div>
              {downloadProgress && downloadProgress.receivedBytes > 0 && (
                <div className="text-[11px] font-mono-tabular text-indigo-800/80 text-right">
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
                  className="w-full py-2 px-3 rounded-lg bg-[#312ECB] hover:bg-[#2522B4] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Allow &amp; Complete Install</span>
                </button>
              )}

              {(readyBlobUrl || readyDirectUrl) && readyFilename && resultMode !== 'cookie_blocked' && resultMode !== 'error' && (
                <a
                  href={readyBlobUrl || readyDirectUrl}
                  download={readyFilename}
                  className="w-full py-2 px-3 rounded-lg bg-[#312ECB] hover:bg-[#2522B4] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Install {readyFilename}</span>
                </a>
              )}

              {(resultMode === 'cookie_blocked' || resultMode === 'error') && (
                <button
                  type="button"
                  onClick={() =>
                    void openExternalUrlInBrowser(
                      updateInfo.hasCustomUpdateUrl
                        ? updateInfo.updateUrl
                        : fallbackUrl || updateInfo.updateUrl || updateInfo.directApkUrl
                    )
                  }
                  className="w-full py-2 px-3 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Open Direct Download &amp; Install</span>
                </button>
              )}
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={updating}
              onClick={() => void handleTriggerUpdate()}
              className="w-full py-3 px-4 rounded-xl bg-[#312ECB] hover:bg-[#2522B4] text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shadow-md shadow-[#312ECB]/20"
            >
              {updating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>
                    {percentValue !== null
                      ? `Downloading Update (${percentValue}%)...`
                      : 'Downloading & Installing...'}
                  </span>
                </>
              ) : (
                <>
                  <ArrowDownToLine className="w-4 h-4" />
                  <span>
                    {resultMode === 'error' || resultMode === 'cookie_blocked'
                      ? `Retry Update (v${updateInfo.latestVersion})`
                      : `Update Application (v${updateInfo.latestVersion})`}
                  </span>
                </>
              )}
            </button>

            {!updateInfo.isForced && !updating && (
              <button
                type="button"
                onClick={handleDismiss}
                className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold transition-colors cursor-pointer"
              >
                Remind Me Later
              </button>
            )}

            {pushState === 'default' && (
              <button
                type="button"
                disabled={enablingPush}
                onClick={() => void handleEnableUpdateNotifications()}
                className="w-full py-2 px-3 rounded-xl text-[11px] font-semibold text-[#312ECB] hover:bg-indigo-50 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                <Bell className="w-3.5 h-3.5" />
                {enablingPush ? 'Enabling...' : 'Turn on push alerts for future updates'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, Bell, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { PaymentSettings } from '../types/draw';
import {
  INSTALLED_MOBILE_APP_VERSION,
  computeAndroidUpdateState,
  fetchMobileAppConfig,
  normalizeAppVersion,
  triggerAutomaticAppUpdate,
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

export function AppUpdatePrompt({
  paymentSettings,
  publicShareOrigin = '',
}: AppUpdatePromptProps) {
  const [serverApkVersion, setServerApkVersion] = useState<string>('');
  const [serverApkUrl, setServerApkUrl] = useState<string>('');
  const [dismissedVersion, setDismissedVersion] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [openingUpdate, setOpeningUpdate] = useState(false);
  const [pushState, setPushState] = useState<PushPermissionState>(() => getPushPermissionState());
  const [enablingPush, setEnablingPush] = useState(false);

  const isNative = isRunningInsideNativeWrapper();
  const isMobileAndroid = isNative || isAndroidDevice();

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
        })
        .catch(() => {
          // Non-blocking: Firestore paymentSettings still delivers real-time updates to the APK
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
    setOpeningUpdate(true);
    try {
      await triggerAutomaticAppUpdate({
        updateInfo,
        isNative,
        openExternalUrl: openExternalUrlInBrowser,
      });
    } finally {
      window.setTimeout(() => setOpeningUpdate(false), 1200);
    }
  };

  const handleDismiss = () => {
    if (updateInfo.isForced) return;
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
                Installed: v{INSTALLED_MOBILE_APP_VERSION}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={openingUpdate}
            onClick={() => void handleTriggerUpdate()}
            className="shrink-0 px-3 py-1.5 rounded-full bg-[#FF2A6D] hover:bg-[#e51f5f] text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-60"
          >
            {openingUpdate ? 'Opening...' : 'Update App'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Application Update Available"
      className="fixed inset-0 z-[70] bg-zinc-950/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-zinc-200">
        <div className="bg-gradient-to-br from-[#04145E] via-[#0B227A] to-[#312ECB] px-5 pt-5 pb-6 text-white relative">
          {!updateInfo.isForced && (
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
            <span className="opacity-80">v{INSTALLED_MOBILE_APP_VERSION}</span>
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
              Your account, tickets, and wallet balance stay completely safe when updating.
            </span>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={openingUpdate}
              onClick={() => void handleTriggerUpdate()}
              className="w-full py-3 px-4 rounded-xl bg-[#312ECB] hover:bg-[#2522B4] text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 shadow-md shadow-[#312ECB]/20"
            >
              {openingUpdate ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Starting Update Download...</span>
                </>
              ) : (
                <>
                  <ArrowDownToLine className="w-4 h-4" />
                  <span>Update Application (v{updateInfo.latestVersion})</span>
                </>
              )}
            </button>

            {!updateInfo.isForced && (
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

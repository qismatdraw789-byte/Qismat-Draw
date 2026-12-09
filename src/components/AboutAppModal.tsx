import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  CheckCircle2,
  Download,
  Info,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { PaymentSettings } from '../types/draw';
import {
  INSTALLED_MOBILE_APP_VERSION,
  buildCurrentOriginDownloadUrl,
  computeAndroidUpdateState,
  downloadVerifiedApkFile,
  fetchMobileAppConfig,
  normalizeAppVersion,
  triggerAutomaticAppUpdate,
  type ApkDownloadProgress,
} from '../lib/mobileAppConfig';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
  resolveMobileBackendOrigin,
} from '../lib/mobileSessionBridge';
import { useLanguage } from '../contexts/LanguageContext';
import { BrandLogo } from './BrandLogo';

interface AboutAppModalProps {
  open: boolean;
  onClose: () => void;
  paymentSettings: PaymentSettings;
  publicShareOrigin?: string;
  onOpenRules?: () => void;
  onOpenFaq?: () => void;
}

export function AboutAppModal({
  open,
  onClose,
  paymentSettings,
  publicShareOrigin = '',
  onOpenRules,
  onOpenFaq,
}: AboutAppModalProps) {
  const { t } = useLanguage();
  const [serverApkVersion, setServerApkVersion] = useState('');
  const [serverApkUrl, setServerApkUrl] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkedOnce, setCheckedOnce] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [downloadingCurrent, setDownloadingCurrent] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [readyBlobUrl, setReadyBlobUrl] = useState('');
  const [readyFilename, setReadyFilename] = useState('');
  const [cookieBlocked, setCookieBlocked] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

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

  const checkForUpdates = useCallback(async (showFeedback = false) => {
    setChecking(true);
    if (showFeedback) setStatusMessage('');
    try {
      const cfg = await fetchMobileAppConfig(true);
      const v = normalizeAppVersion(cfg.androidApkVersion);
      if (v) setServerApkVersion(v);
      if (cfg.androidApkUrl) setServerApkUrl(cfg.androidApkUrl);
      setCheckedOnce(true);
      if (showFeedback) {
        const nextState = computeAndroidUpdateState({
          androidLatestVersion: paymentSettings.androidLatestVersion,
          androidUpdateUrl: paymentSettings.androidUpdateUrl,
          androidUpdateNotes: paymentSettings.androidUpdateNotes,
          forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
          paymentSettingsOrigin: paymentSettings.publicShareOrigin,
          publicShareOrigin,
          serverApkVersion: v,
          serverApkUrl: cfg.androidApkUrl,
        });
        setStatusMessage(
          nextState.hasUpdate
            ? `New version v${nextState.latestVersion} found! Tap "Update App Now" below to download and install.`
            : `You are running the latest version (v${INSTALLED_MOBILE_APP_VERSION}).`
        );
      }
    } catch {
      setCheckedOnce(true);
      if (showFeedback) {
        const nextState = computeAndroidUpdateState({
          androidLatestVersion: paymentSettings.androidLatestVersion,
          androidUpdateUrl: paymentSettings.androidUpdateUrl,
          androidUpdateNotes: paymentSettings.androidUpdateNotes,
          forceAndroidUpdate: paymentSettings.forceAndroidUpdate,
          paymentSettingsOrigin: paymentSettings.publicShareOrigin,
          publicShareOrigin,
        });
        setStatusMessage(
          nextState.hasUpdate
            ? `New version v${nextState.latestVersion} is ready to install.`
            : `Checked live version — you are up to date (v${INSTALLED_MOBILE_APP_VERSION}).`
        );
      }
    } finally {
      setChecking(false);
    }
  }, [
    paymentSettings.androidLatestVersion,
    paymentSettings.androidUpdateUrl,
    paymentSettings.androidUpdateNotes,
    paymentSettings.forceAndroidUpdate,
    paymentSettings.publicShareOrigin,
    publicShareOrigin,
  ]);

  useEffect(() => {
    if (!open) return;
    setStatusMessage('');
    void checkForUpdates(false);
  }, [open, checkForUpdates]);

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

  if (!open) return null;

  const handleStartUpdateDownload = async () => {
    setUpdating(true);
    setCookieBlocked(false);
    setDownloadProgress({ receivedBytes: 0, totalBytes: 0, percent: 0 });
    setStatusMessage('');
    try {
      const res = await triggerAutomaticAppUpdate({
        updateInfo,
        isNative,
        openExternalUrl: openExternalUrlInBrowser,
        keepBlobUrl: true,
        onProgress: (progress) => setDownloadProgress(progress),
      });
      if (res.blobUrl) {
        if (readyBlobUrl && readyBlobUrl !== res.blobUrl) {
          try {
            URL.revokeObjectURL(readyBlobUrl);
          } catch {
            // Ignore revoke errors
          }
        }
        setReadyBlobUrl(res.blobUrl);
        setReadyFilename(res.filename);
      }
      if (res.mode === 'cookie_blocked') {
        setCookieBlocked(true);
        setStatusMessage(
          'This embedded preview blocked file downloads. Tap "Open Download Page in New Tab" below to download and install the APK cleanly.'
        );
      } else {
        setStatusMessage(
          res.mode === 'direct_download'
            ? `Verified QismatDraw v${updateInfo.latestVersion} APK ready! Tap the file in Chrome Downloads to install, or tap "Save ${res.filename}" below.`
            : `Opening automatic installer for QismatDraw v${updateInfo.latestVersion}... Once the APK finishes downloading, tap Install.`
        );
      }
    } finally {
      setUpdating(false);
    }
  };

  const handleDownloadCurrentVersion = async () => {
    if (updating || downloadingCurrent) return;
    const currentFilename = `QismatDraw-v${INSTALLED_MOBILE_APP_VERSION}.apk`;
    setDownloadingCurrent(true);
    setCookieBlocked(false);
    setDownloadProgress({ receivedBytes: 0, totalBytes: 0, percent: 0 });
    setStatusMessage('');
    try {
      if (isNative) {
        const origin = resolveMobileBackendOrigin();
        const targetUrl = `${origin}/download?autodownload=1`;
        await openExternalUrlInBrowser(targetUrl);
        setStatusMessage(
          `Opening Chrome to download current version (v${INSTALLED_MOBILE_APP_VERSION}) APK automatically. Tap the file once downloaded to install.`
        );
        return;
      }

      const res = await downloadVerifiedApkFile({
        urls: ['/downloads/qismatdraw.apk', serverApkUrl].filter(Boolean),
        filename: currentFilename,
        keepBlobUrl: true,
        onProgress: (progress) => setDownloadProgress(progress),
      });

      if (res.ok) {
        if (res.blobUrl) {
          if (readyBlobUrl && readyBlobUrl !== res.blobUrl) {
            try {
              URL.revokeObjectURL(readyBlobUrl);
            } catch {
              // Ignore revoke errors
            }
          }
          setReadyBlobUrl(res.blobUrl);
          setReadyFilename(res.filename);
        }
        setStatusMessage(
          `Current version QismatDraw v${INSTALLED_MOBILE_APP_VERSION} APK verified & ready! Tap the file in Chrome Downloads to install, or tap "Save ${currentFilename}" below.`
        );
      } else {
        setCookieBlocked(true);
        setStatusMessage(
          'This embedded preview blocked file downloads. Tap "Open Download Page in New Tab" below to download the current APK cleanly.'
        );
      }
    } finally {
      setDownloadingCurrent(false);
    }
  };

  const isBusyDownloading = updating || downloadingCurrent;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="About QismatDraw"
      className="fixed inset-0 z-[70] bg-zinc-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-zinc-200 max-h-[90vh] flex flex-col">
        {/* Top Header */}
        <div className="bg-gradient-to-br from-[#04145E] via-[#0B227A] to-[#312ECB] px-5 pt-5 pb-5 text-white relative shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close About dialog"
            className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3">
            <div className="bg-white rounded-2xl p-1.5 shadow-sm shrink-0">
              <BrandLogo size="sm" showWordmark={false} />
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-200">
                <Info className="w-3.5 h-3.5" />
                <span>{t('about.badge')}</span>
              </div>
              <h2 className="text-lg font-extrabold font-display tracking-tight leading-snug">
                {t('about.title')}
              </h2>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* App Version Summary */}
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
                <Smartphone className="w-4 h-4 text-[#312ECB]" />
                <span>{t('about.installedVersion')}</span>
              </div>
              <span className="font-mono-tabular text-sm font-extrabold text-zinc-900">
                v{INSTALLED_MOBILE_APP_VERSION}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80">
              <span className="text-xs font-semibold text-zinc-600">{t('about.latestRelease')}</span>
              <span className="font-mono-tabular text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5">
                {checking ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin text-[#312ECB]" />
                    <span>{t('about.checking')}</span>
                  </>
                ) : (
                  <>
                    <span>v{updateInfo.latestVersion}</span>
                    {updateInfo.hasUpdate ? (
                      <span className="px-2 py-0.5 rounded-full bg-[#FF2A6D] text-white text-[10px] font-extrabold">
                        {t('about.new')}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        {t('about.upToDate')}
                      </span>
                    )}
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 text-xs">
              <span className="font-semibold text-zinc-600">{t('about.platform')}</span>
              <span className="text-zinc-800 font-medium">
                {isNative ? t('about.androidNative') : t('about.mobileWebApk')}
              </span>
            </div>
          </div>

          {/* Update Card or Up-to-date State */}
          {updateInfo.hasUpdate ? (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#312ECB] text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-zinc-900 leading-tight">
                    {t('about.newVersionAvailable')} (v{updateInfo.latestVersion})
                  </div>
                  <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
                    {updateInfo.releaseNotes}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={isBusyDownloading}
                onClick={() => void handleStartUpdateDownload()}
                className="w-full py-3 px-4 rounded-xl bg-[#312ECB] hover:bg-[#2522B4] disabled:opacity-65 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors shadow-md shadow-[#312ECB]/20 cursor-pointer"
              >
                {updating ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>
                      {downloadProgress && downloadProgress.percent !== null
                        ? `${t('about.downloadingApk')} ${downloadProgress.percent}%`
                        : t('about.downloadingApk')}
                    </span>
                  </>
                ) : (
                  <>
                    <ArrowDownToLine className="w-4 h-4" />
                    <span>
                      {t('about.updateAppNow')} (v{updateInfo.latestVersion})
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isBusyDownloading}
                onClick={() => void handleDownloadCurrentVersion()}
                className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-50 border border-indigo-200 disabled:opacity-65 text-[#312ECB] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {downloadingCurrent ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {downloadProgress && downloadProgress.percent !== null
                        ? `${t('about.downloadingCurrent')} ${downloadProgress.percent}%`
                        : t('about.downloadingCurrent')}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {t('about.downloadCurrentVersion')} (v{INSTALLED_MOBILE_APP_VERSION})
                    </span>
                  </>
                )}
              </button>

              <div className="flex items-start gap-1.5 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>{t('about.updateSafeNote')}</span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <div className="text-xs font-extrabold text-emerald-950">
                    {t('about.appUpToDateTitle')}
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    {t('about.runningVersion')} v{INSTALLED_MOBILE_APP_VERSION}
                    {checkedOnce ? ` · ${t('about.verifiedJustNow')}` : ''}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isBusyDownloading}
                  onClick={() => void handleDownloadCurrentVersion()}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-[#312ECB] hover:bg-[#2522B4] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {downloadingCurrent ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>
                        {downloadProgress && downloadProgress.percent !== null
                          ? `${t('about.downloadingCurrent')} ${downloadProgress.percent}%`
                          : t('about.downloadingCurrent')}
                      </span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {t('about.downloadCurrentVersion')} (v{INSTALLED_MOBILE_APP_VERSION})
                      </span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={checking || isBusyDownloading}
                  onClick={() => void checkForUpdates(true)}
                  className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                  <span>{checking ? t('about.checking') : t('about.checkForUpdates')}</span>
                </button>
              </div>
            </div>
          )}

          {isBusyDownloading && downloadProgress && (
            <div className="space-y-1">
              <div className="w-full h-2 rounded-full bg-indigo-100 overflow-hidden">
                <div
                  className="h-full bg-[#312ECB] transition-all duration-150"
                  style={{ width: `${Math.max(4, downloadProgress.percent ?? 15)}%` }}
                />
              </div>
            </div>
          )}

          {statusMessage && (
            <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3.5 py-2.5 text-xs font-medium text-[#0B227A] leading-relaxed space-y-2">
              <p>{statusMessage}</p>
              {readyBlobUrl && readyFilename && (
                <a
                  href={readyBlobUrl}
                  download={readyFilename}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#312ECB] hover:bg-[#2522B4] text-white text-xs font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save {readyFilename} Now
                </a>
              )}
              {cookieBlocked && (
                <a
                  href={buildCurrentOriginDownloadUrl(true)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('about.openDownloadNewTab')}
                </a>
              )}
            </div>
          )}

          {/* Footer info & shortcuts */}
          <div className="pt-2 pb-[env(safe-area-inset-bottom)] border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
            <span className="font-mono-tabular">app.qismatdraw.mobile</span>
            <div className="flex items-center gap-3">
              {onOpenRules && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenRules();
                  }}
                  className="font-semibold text-zinc-700 hover:text-[#312ECB] cursor-pointer"
                >
                  {t('nav.rules')}
                </button>
              )}
              {onOpenFaq && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFaq();
                  }}
                  className="font-semibold text-zinc-700 hover:text-[#312ECB] cursor-pointer"
                >
                  {t('about.support')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

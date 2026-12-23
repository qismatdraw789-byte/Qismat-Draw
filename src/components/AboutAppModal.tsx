import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDocFromServer } from 'firebase/firestore';
import {
  ArrowDownToLine,
  CheckCircle2,
  Download,
  Info,
  RefreshCw,
  Share,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppReleaseSettings, PaymentSettings } from '../types/draw';
import { db } from '../lib/firebase';
import { detectDeviceInfo } from '../lib/deviceDetection';
import {
  APP_BUILD_ID,
  INSTALLED_MOBILE_APP_VERSION,
  appendRequestedFilename,
  applyWebAppUpdateSafely,
  buildCurrentOriginDownloadUrl,
  computeUniversalUpdateState,
  downloadVerifiedApkFile,
  downloadVerifiedIosProfileFile,
  fetchAppVersionInfo,
  fetchIosStoreLookup,
  fetchMobileAppConfig,
  getInstalledMobileAppVersion,
  getNativeCapacitorAppVersionAsync,
  isNativeDownloadsFolderSaverAvailable,
  markPendingUpdateVerification,
  normalizeAppVersion,
  openAndroidPlayStorePage,
  resolvePublicMobilePackageUrl,
  startGooglePlayInAppUpdateFlow,
  startSameWindowApkUpdate,
  triggerPendingNativeApkInstall,
  type ApkDownloadProgress,
  type AppVersionApiResponse,
  type IosStoreLookupResult,
  type MobileAppConfig,
  type SameWindowUpdateMode,
  type UniversalUpdateState,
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
  appRelease?: Omit<AppReleaseSettings, 'updatedAt'> | null;
  appVersionInfo?: AppVersionApiResponse | null;
  iosStoreLookup?: IosStoreLookupResult | null;
  swUpdateAvailable?: boolean;
  universalUpdateState?: UniversalUpdateState;
  onOpenRules?: () => void;
  onOpenFaq?: () => void;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AboutAppModal({
  open,
  onClose,
  paymentSettings,
  publicShareOrigin = '',
  appRelease: externalAppRelease = null,
  appVersionInfo: externalVersionInfo = null,
  iosStoreLookup: externalIosLookup = null,
  swUpdateAvailable = false,
  universalUpdateState: _externalUniversalState,
  onOpenRules,
  onOpenFaq,
}: AboutAppModalProps) {
  const { t } = useLanguage();
  const [serverApkVersion, setServerApkVersion] = useState('');
  const [serverApkUrl, setServerApkUrl] = useState('');
  const [serverApkSizeBytes, setServerApkSizeBytes] = useState(0);
  const [serverMobileConfig, setServerMobileConfig] = useState<MobileAppConfig | null>(null);
  const [liveAppRelease, setLiveAppRelease] = useState<Omit<AppReleaseSettings, 'updatedAt'> | null>(
    externalAppRelease
  );
  const [liveVersionInfo, setLiveVersionInfo] = useState<AppVersionApiResponse | null>(
    externalVersionInfo
  );
  const [liveIosLookup, setLiveIosLookup] = useState<IosStoreLookupResult | null>(externalIosLookup);
  const [nativeInstalledVersion, setNativeInstalledVersion] = useState('');
  const [serverIosIpaUrl, setServerIosIpaUrl] = useState('');
  const [serverIosIpaAvailable, setServerIosIpaAvailable] = useState(false);
  const [serverIosIpaSizeBytes, setServerIosIpaSizeBytes] = useState(0);
  const [serverIosProfileUrl, setServerIosProfileUrl] = useState('/downloads/qismatdraw-ios.mobileconfig');
  const [minAndroidVersion, setMinAndroidVersion] = useState('6.0');
  const [minIosVersion, setMinIosVersion] = useState('12.0');
  const [liveFirestoreSettings, setLiveFirestoreSettings] = useState<Partial<PaymentSettings> | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedOnce, setCheckedOnce] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [downloadingCurrent, setDownloadingCurrent] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [readyBlobUrl, setReadyBlobUrl] = useState('');
  const [readyDirectUrl, setReadyDirectUrl] = useState('');
  const [readyFilename, setReadyFilename] = useState('');
  const [iosProfilePromptOpened, setIosProfilePromptOpened] = useState(false);
  const [resultMode, setResultMode] = useState<SameWindowUpdateMode | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [cookieBlocked, setCookieBlocked] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [lastInstallAction, setLastInstallAction] = useState<{
    targetVersion: string;
    overrideUrls?: string[];
    saveToDownloadsOnly: boolean;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  const device = useMemo(() => detectDeviceInfo(), []);
  const isNative = isRunningInsideNativeWrapper();
  const isIOSDevice = device.isIOS;

  useEffect(() => {
    let active = true;
    void getNativeCapacitorAppVersionAsync().then((ver) => {
      if (active && ver) setNativeInstalledVersion(ver);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (externalAppRelease) setLiveAppRelease(externalAppRelease);
  }, [externalAppRelease]);

  useEffect(() => {
    if (externalVersionInfo) setLiveVersionInfo(externalVersionInfo);
  }, [externalVersionInfo]);

  useEffect(() => {
    if (externalIosLookup) setLiveIosLookup(externalIosLookup);
  }, [externalIosLookup]);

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

  const latestCheckContextRef = useRef({
    liveFirestoreSettings,
    paymentSettings,
    publicShareOrigin,
    serverApkUrl,
    serverApkVersion,
    liveAppRelease,
    liveVersionInfo,
    liveIosLookup,
    serverMobileConfig,
    nativeInstalledVersion,
    swUpdateAvailable,
  });
  latestCheckContextRef.current = {
    liveFirestoreSettings,
    paymentSettings,
    publicShareOrigin,
    serverApkUrl,
    serverApkVersion,
    liveAppRelease,
    liveVersionInfo,
    liveIosLookup,
    serverMobileConfig,
    nativeInstalledVersion,
    swUpdateAvailable,
  };
  const checkingInFlightRef = useRef(false);

  const checkForUpdates = useCallback(async (showFeedback = false) => {
    if (checkingInFlightRef.current) return;
    checkingInFlightRef.current = true;
    setChecking(true);
    setCheckFailed(false);
    if (showFeedback) {
      setStatusMessage('');
      setCookieBlocked(false);
      setResultMode(null);
    }

    try {
      const ctx = latestCheckContextRef.current;
      let firestoreOk = false;
      let serverHttpOk = false;
      let freshFsSettings: Partial<PaymentSettings> = {};
      let freshAppRelease = ctx.liveAppRelease;
      let freshVerInfo = ctx.liveVersionInfo;
      let freshIosLookup = ctx.liveIosLookup;
      let freshMobileCfg = ctx.serverMobileConfig;

      const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Update check timed out')), ms);
          promise.then(
            (val) => {
              window.clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              window.clearTimeout(timer);
              reject(err);
            }
          );
        });

      const [fsResult, releaseResult, httpResult, appVerResult, iosStoreResult] =
        await Promise.allSettled([
          withTimeout(getDocFromServer(doc(db, 'settings', 'paymentConfig')), 6000),
          withTimeout(getDocFromServer(doc(db, 'settings', 'appRelease')), 6000),
          fetchMobileAppConfig(true),
          fetchAppVersionInfo(true),
          fetchIosStoreLookup(),
        ]);

      if (fsResult.status === 'fulfilled') {
        firestoreOk = true;
        if (fsResult.value.exists()) {
          freshFsSettings = fsResult.value.data() as Partial<PaymentSettings>;
          setLiveFirestoreSettings(freshFsSettings);
        }
      }

      if (releaseResult.status === 'fulfilled') {
        firestoreOk = true;
        if (releaseResult.value.exists()) {
          freshAppRelease = releaseResult.value.data() as Omit<AppReleaseSettings, 'updatedAt'>;
          setLiveAppRelease(freshAppRelease);
        }
      }

      if (httpResult.status === 'fulfilled') {
        serverHttpOk = true;
        const cfg = httpResult.value;
        freshMobileCfg = cfg;
        setServerMobileConfig(cfg);
        const freshServerVer = normalizeAppVersion(cfg.androidApkVersion || cfg.iosAppVersion);
        if (freshServerVer) setServerApkVersion(freshServerVer);
        if (cfg.androidApkUrl) setServerApkUrl(cfg.androidApkUrl);
        if (cfg.androidApkSizeBytes > 0) setServerApkSizeBytes(cfg.androidApkSizeBytes);
        if (cfg.iosIpaUrl) setServerIosIpaUrl(cfg.iosIpaUrl);
        setServerIosIpaAvailable(Boolean(cfg.iosIpaAvailable && cfg.iosIpaUrl));
        if (cfg.iosIpaSizeBytes > 0) setServerIosIpaSizeBytes(cfg.iosIpaSizeBytes);
        if (cfg.iosProfileUrl) setServerIosProfileUrl(cfg.iosProfileUrl);
        if (cfg.minAndroidVersion) setMinAndroidVersion(cfg.minAndroidVersion);
        if (cfg.minIosVersion) setMinIosVersion(cfg.minIosVersion);
      }

      if (appVerResult.status === 'fulfilled' && appVerResult.value) {
        serverHttpOk = true;
        freshVerInfo = appVerResult.value;
        setLiveVersionInfo(appVerResult.value);
      }

      if (iosStoreResult.status === 'fulfilled' && iosStoreResult.value) {
        freshIosLookup = iosStoreResult.value;
        setLiveIosLookup(iosStoreResult.value);
      }

      const nextState = computeUniversalUpdateState({
        installedVersion: ctx.nativeInstalledVersion || undefined,
        currentBuildId: APP_BUILD_ID,
        appRelease: freshAppRelease,
        legacyPaymentSettings: {
          androidLatestVersion:
            normalizeAppVersion(freshFsSettings.androidLatestVersion) ||
            ctx.paymentSettings.androidLatestVersion,
          androidUpdateUrl:
            freshFsSettings.androidUpdateUrl ?? ctx.paymentSettings.androidUpdateUrl,
          androidUpdateNotes:
            freshFsSettings.androidUpdateNotes ?? ctx.paymentSettings.androidUpdateNotes,
          forceAndroidUpdate:
            freshFsSettings.forceAndroidUpdate ?? ctx.paymentSettings.forceAndroidUpdate,
          publicShareOrigin:
            freshFsSettings.publicShareOrigin ||
            ctx.paymentSettings.publicShareOrigin ||
            ctx.publicShareOrigin,
        },
        appVersionInfo: freshVerInfo,
        mobileAppConfig: freshMobileCfg,
        iosStoreLookup: freshIosLookup,
        swUpdateAvailable:
          ctx.swUpdateAvailable ||
          (typeof window !== 'undefined' && Boolean(window.__QISMAT_SW_UPDATE_READY__)),
        serverConfigChecked: true,
      });

      setCheckedOnce(true);

      if (!firestoreOk && !serverHttpOk) {
        setCheckFailed(true);
        if (showFeedback) {
          if (!isIOSDevice) setCookieBlocked(true);
          setStatusMessage(
            isIOSDevice
              ? 'Could not reach live update server right now. Please check your internet connection and try again.'
              : 'Could not reach live update server right now. Check your internet connection or tap "Open Download Page in New Tab" below.'
          );
        }
        return;
      }

      if (showFeedback) {
        setStatusMessage(
          nextState.hasUpdate
            ? `New version v${nextState.latestVersion} found! Tap "Update Now" below to apply the update safely.`
            : `Verified live release — you are running the latest version (v${nextState.installedVersion}).`
        );
      }
    } finally {
      checkingInFlightRef.current = false;
      setChecking(false);
    }
  }, [isIOSDevice]);

  useEffect(() => {
    if (!open) return;
    setStatusMessage('');
    setCheckFailed(false);
    void checkForUpdates(false);
  }, [open, checkForUpdates]);

  const updateInfo = useMemo(
    () =>
      computeUniversalUpdateState({
        installedVersion: nativeInstalledVersion || undefined,
        currentBuildId: APP_BUILD_ID,
        appRelease: liveAppRelease,
        legacyPaymentSettings: {
          androidLatestVersion:
            normalizeAppVersion(liveFirestoreSettings?.androidLatestVersion) ||
            paymentSettings.androidLatestVersion,
          androidUpdateUrl:
            liveFirestoreSettings?.androidUpdateUrl ?? paymentSettings.androidUpdateUrl,
          androidUpdateNotes:
            liveFirestoreSettings?.androidUpdateNotes ?? paymentSettings.androidUpdateNotes,
          forceAndroidUpdate:
            liveFirestoreSettings?.forceAndroidUpdate ?? paymentSettings.forceAndroidUpdate,
          publicShareOrigin:
            liveFirestoreSettings?.publicShareOrigin ||
            paymentSettings.publicShareOrigin ||
            publicShareOrigin,
        },
        appVersionInfo: liveVersionInfo,
        mobileAppConfig: serverMobileConfig,
        iosStoreLookup: liveIosLookup,
        swUpdateAvailable:
          swUpdateAvailable ||
          (typeof window !== 'undefined' && Boolean(window.__QISMAT_SW_UPDATE_READY__)),
        serverConfigChecked: checkedOnce,
      }),
    [
      nativeInstalledVersion,
      liveAppRelease,
      liveFirestoreSettings,
      paymentSettings.androidLatestVersion,
      paymentSettings.androidUpdateUrl,
      paymentSettings.androidUpdateNotes,
      paymentSettings.forceAndroidUpdate,
      paymentSettings.publicShareOrigin,
      publicShareOrigin,
      liveVersionInfo,
      serverMobileConfig,
      liveIosLookup,
      swUpdateAvailable,
      checkedOnce,
    ]
  );

  if (!open) return null;

  const runSameWindowInstall = async (
    targetVersion: string,
    overrideUrls?: string[],
    saveToDownloadsOnly = false,
    isRetry = false
  ) => {
    setCookieBlocked(false);
    setDownloadFailed(false);
    setLastInstallAction({ targetVersion, overrideUrls, saveToDownloadsOnly });
    setResultMode(null);
    setStatusMessage('');
    setReadyDirectUrl('');
    setReadyFilename('');
    setIosProfilePromptOpened(false);
    if (readyBlobUrl) {
      try {
        URL.revokeObjectURL(readyBlobUrl);
      } catch {
        // Ignore revoke errors
      }
      setReadyBlobUrl('');
    }

    if (isIOSDevice) {
      setDownloadProgress(null);
      if (updateInfo.iosAppStoreUrl) {
        markPendingUpdateVerification({
          targetVersion,
          previousVersion: updateInfo.installedVersion,
          platform: updateInfo.platform,
          publishedReleaseId: updateInfo.publishedReleaseId,
        });
        await openExternalUrlInBrowser(updateInfo.iosAppStoreUrl);
        setResultMode('direct_download');
        setStatusMessage(
          `Opened Apple App Store for QismatDraw iOS v${targetVersion}. Tap Update in App Store.`
        );
        return;
      }
      const effectiveOrigin =
        liveFirestoreSettings?.publicShareOrigin ||
        paymentSettings.publicShareOrigin ||
        publicShareOrigin;

      if (serverIosIpaAvailable && serverIosIpaUrl) {
        const publicIpa = resolvePublicMobilePackageUrl(serverIosIpaUrl, effectiveOrigin);
        if (isNative) {
          await openExternalUrlInBrowser(publicIpa);
          setResultMode('direct_download');
          setStatusMessage(
            `Opened QismatDraw iOS v${targetVersion} installer in Safari.`
          );
          return;
        }
        const ipaRes = await downloadVerifiedApkFile({
          urls: [serverIosIpaUrl, publicIpa].filter(Boolean),
          filename: `QismatDraw-v${targetVersion}.ipa`,
          fallbackTotalBytes: serverIosIpaSizeBytes || undefined,
          keepBlobUrl: true,
        });
        if (ipaRes.ok) {
          if (ipaRes.blobUrl) {
            if (readyBlobUrl && readyBlobUrl !== ipaRes.blobUrl) {
              try { URL.revokeObjectURL(readyBlobUrl); } catch {}
            }
            setReadyBlobUrl(ipaRes.blobUrl);
            setReadyFilename(ipaRes.filename);
          }
          setResultMode('direct_download');
          setStatusMessage(
            `QismatDraw iOS v${targetVersion} IPA package is ready.`
          );
          return;
        }
      }

      const relProfile = serverIosProfileUrl || '/downloads/qismatdraw-ios.mobileconfig';
      const pubProfile = resolvePublicMobilePackageUrl(relProfile, effectiveOrigin);
      let isInIframe = false;
      try {
        isInIframe = window.self !== window.top;
      } catch {
        isInIframe = true;
      }

      if (isNative) {
        await openExternalUrlInBrowser(pubProfile || buildCurrentOriginDownloadUrl(false));
        setResultMode('direct_download');
        setIosProfilePromptOpened(true);
        setStatusMessage(
          'Opened QismatDraw iOS install profile in Safari. Tap Allow, Close, then Settings → Profile Downloaded → Install.'
        );
        return;
      }

      if (!isInIframe) {
        try {
          const probe = await fetch(relProfile, {
            method: 'HEAD',
            credentials: 'include',
            cache: 'no-store',
          });
          const ct = (probe.headers.get('content-type') || '').toLowerCase();
          if (probe.ok && !ct.includes('text/html')) {
            window.location.assign(appendRequestedFilename(relProfile, 'QismatDraw-iOS.mobileconfig'));
            setResultMode('direct_download');
            setIosProfilePromptOpened(true);
            setStatusMessage(
              `QismatDraw iOS v${targetVersion} profile prompt opened — tap Allow, then Close, then iPhone Settings → Profile Downloaded → Install.`
            );
            return;
          }
        } catch {
          // Fall through to verified plist verification
        }
      }

      const profileRes = await downloadVerifiedIosProfileFile({
        urls: [relProfile, '/downloads/qismatdraw-ios.mobileconfig', pubProfile].filter(Boolean),
        filename: 'QismatDraw-iOS.mobileconfig',
        keepBlobUrl: false,
      });

      if (profileRes.ok) {
        setResultMode('direct_download');
        setIosProfilePromptOpened(true);
        setStatusMessage(
          `QismatDraw iOS v${targetVersion} profile ready — tap Allow, then Close, then open iPhone Settings → Profile Downloaded → Install.`
        );
      } else {
        setResultMode('cookie_blocked');
        setFallbackUrl(buildCurrentOriginDownloadUrl(false));
        setCookieBlocked(true);
        setStatusMessage(
          'This preview window needs one tap in Safari to download the iOS install profile cleanly.'
        );
      }
      return;
    }

    // On Web (non-native desktop/mobile browser), updates refresh caches & SW safely when updating
    if (!saveToDownloadsOnly && updateInfo.destination === 'web_sw_refresh') {
      setStatusMessage('Updating web application cache and reloading...');
      await applyWebAppUpdateSafely({
        targetVersion,
        targetBuildId: liveVersionInfo?.webBuildId,
        publishedReleaseId: updateInfo.publishedReleaseId,
      });
      return;
    }

    // On Android native when Play Store / In-App Update is active
    if (!saveToDownloadsOnly && updateInfo.destination === 'play_in_app_or_store') {
      markPendingUpdateVerification({
        targetVersion,
        previousVersion: updateInfo.installedVersion,
        platform: 'android',
        publishedReleaseId: updateInfo.publishedReleaseId,
      });
      const playRes = await startGooglePlayInAppUpdateFlow(updateInfo.isMandatory);
      if (playRes === 'started') {
        setResultMode('direct_download');
        setStatusMessage(`Google Play In-App Update started for v${targetVersion}.`);
        return;
      }
      if (openAndroidPlayStorePage(updateInfo.playStoreUrl)) {
        setResultMode('direct_download');
        setStatusMessage(`Opened Google Play Store for QismatDraw v${targetVersion}.`);
        return;
      }
    }

    const targetFilename = `QismatDraw-v${targetVersion}.apk`;

    if (saveToDownloadsOnly && isNative && !isNativeDownloadsFolderSaverAvailable()) {
      const directApkCandidate =
        updateInfo.directApkUrl && updateInfo.directApkUrl.toLowerCase().includes('.apk')
          ? updateInfo.directApkUrl
          : 'https://qismatdraw.ai.studio/downloads/qismatdraw.apk';
      await openExternalUrlInBrowser(directApkCandidate);
      setDownloadProgress(null);
      setResultMode('direct_download');
      setReadyFilename(targetFilename);
      setReadyDirectUrl(appendRequestedFilename(directApkCandidate, targetFilename));
      setStatusMessage(
        `Downloading ${targetFilename} directly into your mobile Downloads folder.`
      );
      return;
    }

    setDownloadProgress({
      receivedBytes: 0,
      totalBytes: serverApkSizeBytes || 0,
      percent: 0,
    });

    const expectedSha256 =
      (serverMobileConfig?.androidApkBundledVersion === targetVersion ||
      !serverMobileConfig?.androidApkBundledVersion
        ? serverMobileConfig?.androidApkSha256
        : undefined) ||
      (liveVersionInfo?.androidApkBundledVersion === targetVersion ||
      !liveVersionInfo?.androidApkBundledVersion
        ? liveVersionInfo?.androidApkSha256
        : undefined) ||
      undefined;
    const baseCandidates = overrideUrls?.filter((u) => Boolean(u && u !== '/'));
    const effectiveOverrideUrls =
      isRetry && baseCandidates && baseCandidates.length > 0
        ? baseCandidates.map((u) => `${u}${u.includes('?') ? '&' : '?'}_r=${Date.now()}`)
        : isRetry && updateInfo.directApkUrl && updateInfo.directApkUrl !== '/'
          ? [
              `${updateInfo.directApkUrl}${updateInfo.directApkUrl.includes('?') ? '&' : '?'}_r=${Date.now()}`,
            ]
          : baseCandidates;

    const res = await startSameWindowApkUpdate({
      updateInfo: {
        hasUpdate: updateInfo.hasUpdate,
        latestVersion: updateInfo.latestVersion,
        installedVersion: updateInfo.installedVersion,
        hostedApkVersion: updateInfo.hostedApkVersion,
        updateUrl:
          updateInfo.updatePageUrl && updateInfo.updatePageUrl !== '/'
            ? updateInfo.updatePageUrl
            : '/download?autodownload=1',
        directApkUrl:
          updateInfo.directApkUrl && updateInfo.directApkUrl !== '/'
            ? updateInfo.directApkUrl
            : '/downloads/qismatdraw.apk',
        hasCustomUpdateUrl: Boolean(
          liveAppRelease?.androidApkUrl ||
            (paymentSettings.androidUpdateUrl && paymentSettings.androidUpdateUrl !== '/')
        ),
        hasExternalUpdateUrl: Boolean(
          updateInfo.directApkUrl &&
            updateInfo.directApkUrl !== '/' &&
            !updateInfo.directApkUrl.includes('/downloads/qismatdraw.apk')
        ),
        staleServerApkMismatch: updateInfo.staleServerApkMismatch,
        releaseNotes: updateInfo.releaseNotes,
        isForced: updateInfo.isMandatory,
      },
      isNative,
      overrideUrls: effectiveOverrideUrls,
      targetVersionOverride: targetVersion,
      saveToDownloadsOnly,
      fallbackTotalBytes: serverApkSizeBytes || undefined,
      expectedSha256,
      keepBlobUrl: true,
      onProgress: (progress) => setDownloadProgress(progress),
      onPhaseChange: (_phase, msg) => {
        if (msg) setStatusMessage(msg);
      },
    });

    setResultMode(res.mode);
    setFallbackUrl(
      res.fallbackUrl && res.fallbackUrl !== '/' ? res.fallbackUrl : buildCurrentOriginDownloadUrl(true)
    );
    setReadyDirectUrl(res.directUrl || '');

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
    } else if (res.directUrl) {
      setReadyFilename(res.filename);
    }

    if (res.mode === 'saved_to_downloads') {
      setStatusMessage(
        res.message || `Saved ${res.filename} directly to your mobile Downloads folder!`
      );
    } else if (res.mode === 'native_installer_launched') {
      setStatusMessage(
        `QismatDraw v${targetVersion} downloaded! Tap Install to replace the old version automatically — old installer files are deleted automatically.`
      );
    } else if (res.mode === 'native_permission_needed') {
      setStatusMessage(
        'Allow "Install unknown apps" for QismatDraw on the screen that opened, then tap Allow & Complete Install below.'
      );
    } else if (res.mode === 'direct_download') {
      setStatusMessage(
        saveToDownloadsOnly
          ? `Downloading ${res.filename} — saving automatically to your mobile Downloads folder. Tap "Save ${res.filename} Now" below if Chrome asks.`
          : `QismatDraw v${targetVersion} APK download started! Tap the file in Chrome Downloads or tap "Save ${res.filename} Now" below to install.`
      );
    } else {
      setDownloadFailed(true);
      setCookieBlocked(res.mode === 'cookie_blocked');
      setStatusMessage(
        res.message ||
          'Could not download the APK right now. Check your connection and tap Try Again.'
      );
    }
  };

  const handleStartUpdateDownload = async () => {
    if (updating || downloadingCurrent) return;
    setUpdating(true);
    try {
      await runSameWindowInstall(updateInfo.latestVersion, undefined, false);
    } finally {
      setUpdating(false);
    }
  };

  const handleDownloadCurrentVersion = async () => {
    if (updating || downloadingCurrent) return;
    setDownloadingCurrent(true);
    try {
      const actualApkVersion =
        normalizeAppVersion(serverMobileConfig?.androidApkVersion) ||
        normalizeAppVersion(serverApkVersion) ||
        getInstalledMobileAppVersion();
      await runSameWindowInstall(
        actualApkVersion,
        [serverApkUrl, '/downloads/qismatdraw.apk'].filter((u) => Boolean(u && u !== '/')),
        true
      );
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
        if (e.target === e.currentTarget && !isBusyDownloading) onClose();
      }}
    >
      <div className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-zinc-200 max-h-[90vh] flex flex-col">
        {/* Top Header */}
        <div className="bg-gradient-to-br from-[var(--qd-brand-deep)] via-[var(--qd-brand-deep-end)] to-[var(--qd-buy-btn)] px-5 pt-5 pb-5 text-white relative shrink-0">
          <button
            type="button"
            disabled={isBusyDownloading}
            onClick={onClose}
            aria-label="Close About dialog"
            className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-3">
            <div className="bg-white rounded-2xl p-1.5 shadow-sm shrink-0">
              <BrandLogo size="sm" showWordmark={false} />
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/75">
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
            <button
              type="button"
              disabled={isBusyDownloading || checking}
              onClick={() =>
                void (!isIOSDevice && updateInfo.destination !== 'web_sw_refresh'
                  ? handleDownloadCurrentVersion()
                  : checkForUpdates(true))
              }
              title={
                !isIOSDevice && updateInfo.destination !== 'web_sw_refresh'
                  ? `Tap to download v${updateInfo.installedVersion} directly to mobile Downloads`
                  : `Check live release status for v${updateInfo.installedVersion}`
              }
              className="w-full flex items-center justify-between gap-2 text-left rounded-xl px-2 py-1.5 -mx-2 hover:bg-[var(--qd-accent-soft)] active:bg-[var(--qd-accent-soft-hover)] transition-colors cursor-pointer disabled:opacity-65 group"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700 group-hover:text-[var(--qd-accent)]">
                  <Smartphone className="w-4 h-4 text-[var(--qd-accent)] shrink-0" />
                  <span>{t('about.installedVersion')}</span>
                </div>
                <div className="text-[10px] text-[var(--qd-accent)] font-semibold pl-6">
                  {downloadingCurrent
                    ? t('about.downloadingCurrent')
                    : !isIOSDevice && updateInfo.destination !== 'web_sw_refresh'
                      ? 'Tap version to save to mobile Downloads'
                      : 'Verified active build · Tap to check updates'}
                </div>
              </div>
              <span className="font-mono-tabular text-xs font-extrabold text-[var(--qd-buy-btn-text)] bg-[var(--qd-buy-btn)] group-hover:bg-[var(--qd-buy-btn-hover)] px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 shrink-0 shadow-xs">
                {downloadingCurrent || checking ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : !isIOSDevice && updateInfo.destination !== 'web_sw_refresh' ? (
                  <Download className="w-3 h-3" />
                ) : (
                  <CheckCircle2 className="w-3 h-3" />
                )}
                <span>v{updateInfo.installedVersion}</span>
              </span>
            </button>

            {INSTALLED_MOBILE_APP_VERSION &&
              INSTALLED_MOBILE_APP_VERSION !== updateInfo.installedVersion && (
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-200/80 text-xs">
                  <span className="font-semibold text-zinc-600">Live Web Build</span>
                  <span className="font-mono-tabular text-xs font-bold text-emerald-700 inline-flex items-center gap-1.5">
                    <span>v{INSTALLED_MOBILE_APP_VERSION}</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                      Active
                    </span>
                  </span>
                </div>
              )}

            <button
              type="button"
              disabled={checking || isBusyDownloading}
              onClick={() =>
                void (updateInfo.hasUpdate
                  ? handleStartUpdateDownload()
                  : !isIOSDevice && updateInfo.destination !== 'web_sw_refresh'
                    ? handleDownloadCurrentVersion()
                    : checkForUpdates(true))
              }
              className="w-full flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-200/80 text-left hover:opacity-85 transition-opacity cursor-pointer disabled:opacity-65"
            >
              <span className="text-xs font-semibold text-zinc-600">{t('about.latestRelease')}</span>
              <span className="font-mono-tabular text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5">
                {checking ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin text-[var(--qd-accent)]" />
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
            </button>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 text-xs">
              <span className="font-semibold text-zinc-600">{t('about.platform')}</span>
              <span className="text-zinc-800 font-medium text-right">
                {isIOSDevice
                  ? isNative
                    ? t('about.iosNative')
                    : t('about.iosWebProfile')
                  : isNative
                    ? t('about.androidNative')
                    : t('about.mobileWebApk')}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 text-xs">
              <span className="font-semibold text-zinc-600">{t('about.supportedOs')}</span>
              <span className="text-zinc-800 font-medium text-right">
                {isIOSDevice
                  ? `iOS ${minIosVersion}+ – Latest`
                  : device.isAndroid
                    ? `Android ${minAndroidVersion}+ – Latest`
                    : `Android ${minAndroidVersion}+ & iOS ${minIosVersion}+`}
              </span>
            </div>
          </div>

          {/* Update Card or Up-to-date State */}
          {updateInfo.hasUpdate ? (
            <div className="rounded-2xl border border-[var(--qd-accent-border)] bg-[var(--qd-accent-soft)] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] flex items-center justify-center shrink-0">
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
                className="w-full py-3 px-4 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-65 text-[var(--qd-buy-btn-text)] text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors shadow-md cursor-pointer"
              >
                {updating ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>
                      {isIOSDevice
                        ? t('about.downloadingIos')
                        : downloadProgress && downloadProgress.percent !== null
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

              {!isIOSDevice && updateInfo.destination !== 'web_sw_refresh' && (
                <button
                  type="button"
                  disabled={isBusyDownloading}
                  onClick={() => void handleDownloadCurrentVersion()}
                  className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-50 border border-[var(--qd-accent-border)] disabled:opacity-65 text-[var(--qd-accent)] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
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
                        {t('about.downloadCurrentVersion')} (v{updateInfo.installedVersion})
                      </span>
                    </>
                  )}
                </button>
              )}

              <div className="flex items-start gap-1.5 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                <span>{isIOSDevice ? t('about.iosSafeNote') : t('about.updateSafeNote')}</span>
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
                    {t('about.runningVersion')} v{updateInfo.installedVersion}
                    {checkedOnce ? ` · ${t('about.verifiedJustNow')}` : ''}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                {!isIOSDevice && updateInfo.destination !== 'web_sw_refresh' && (
                  <button
                    type="button"
                    disabled={isBusyDownloading}
                    onClick={() => void handleDownloadCurrentVersion()}
                    className="w-full py-2.5 px-3.5 rounded-xl bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer disabled:opacity-60"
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
                          {t('about.downloadCurrentVersion')} (v{updateInfo.installedVersion})
                        </span>
                      </>
                    )}
                  </button>
                )}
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
            <div className="rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-[var(--qd-accent)]">
                <span>
                  {downloadProgress.percent === 100
                    ? downloadingCurrent
                      ? 'Saving to Downloads Folder...'
                      : 'Opening Installer...'
                    : 'Downloading Package...'}
                </span>
                <span className="font-mono-tabular">
                  {downloadProgress.percent !== null ? `${downloadProgress.percent}%` : '...'}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[var(--qd-accent-soft-hover)] overflow-hidden">
                <div
                  className="h-full bg-[var(--qd-buy-btn)] transition-all duration-150"
                  style={{ width: `${Math.max(5, downloadProgress.percent ?? 18)}%` }}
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

          {statusMessage && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium leading-relaxed space-y-2 border ${
                checkFailed || cookieBlocked || downloadFailed
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-zinc-900'
              }`}
            >
              <p>{statusMessage}</p>
              {iosProfilePromptOpened && (
                <div className="rounded-lg bg-white border border-[var(--qd-accent-border)] p-2.5 space-y-1.5 text-[11px] text-zinc-700">
                  <div>
                    <strong>1.</strong> Tap <strong>Allow</strong> on the iPhone popup, then tap <strong>Close</strong> when it says <em>Profile Downloaded</em>.
                  </div>
                  <div>
                    <strong>2.</strong> Open iPhone <strong>Settings</strong> → tap <strong>Profile Downloaded</strong> near the top → tap <strong>Install</strong>.
                  </div>
                  <div className="pt-1 border-t border-zinc-100 text-[var(--qd-accent)] font-semibold flex items-start gap-1">
                    <Share className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Or without Settings: tap Safari <strong>Share</strong> → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</span>
                  </div>
                </div>
              )}
              {resultMode === 'native_installer_launched' && (
                <button
                  type="button"
                  onClick={() => triggerPendingNativeApkInstall()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Open Installer Again
                </button>
              )}
              {resultMode === 'native_permission_needed' && (
                <button
                  type="button"
                  onClick={() => triggerPendingNativeApkInstall()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Allow &amp; Complete Install
                </button>
              )}
              {(readyBlobUrl || readyDirectUrl) && readyFilename && (
                <a
                  href={readyBlobUrl || readyDirectUrl}
                  download={readyFilename}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save {readyFilename} Now
                </a>
              )}
              {(cookieBlocked || downloadFailed) && (
                <div className="flex flex-wrap gap-2">
                  {lastInstallAction && !isIOSDevice && (
                    <button
                      type="button"
                      disabled={isBusyDownloading}
                      onClick={() => {
                        setUpdating(true);
                        void runSameWindowInstall(
                          lastInstallAction.targetVersion,
                          lastInstallAction.overrideUrls,
                          lastInstallAction.saveToDownloadsOnly,
                          true
                        ).finally(() => setUpdating(false));
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-65 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isBusyDownloading ? 'animate-spin' : ''}`} />
                      Retry Download
                    </button>
                  )}
                  {!isNative && (
                    <button
                      type="button"
                      onClick={() =>
                        void openExternalUrlInBrowser(fallbackUrl || buildCurrentOriginDownloadUrl(true))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t('about.openDownloadNewTab')}
                    </button>
                  )}
                </div>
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
                  className="font-semibold text-zinc-700 hover:text-[var(--qd-accent)] cursor-pointer"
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
                  className="font-semibold text-zinc-700 hover:text-[var(--qd-accent)] cursor-pointer"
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

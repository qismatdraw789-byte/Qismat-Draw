import { useCallback, useEffect, useState } from 'react';
import { detectDeviceInfo } from '../lib/deviceDetection';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type InstalledAppMethod = 'none' | 'pwa' | 'native' | 'webclip';

const INSTALLED_STORAGE_KEY = 'qismatdraw_pwa_installed';
const NATIVE_INSTALLED_STORAGE_KEY = 'qismatdraw_native_app_installed';
const INSTALLED_SOURCE_STORAGE_KEY = 'qismatdraw_installed_source';

let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedPwaInstalled = false;
let sharedNativeInstalled = false;
let sharedRelatedAppInstalled = false;
let sharedInstalledMethod: InstalledAppMethod = 'none';
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

function getCurrentMobileOs(): 'android' | 'ios' | 'desktop' {
  return detectDeviceInfo().platform;
}

function readPersistedPwaInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(INSTALLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writePersistedPwaInstalled(installed: boolean) {
  if (typeof window === 'undefined') return;
  try {
    if (installed) {
      window.localStorage.setItem(INSTALLED_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(INSTALLED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

function readPersistedNativeInstalled(): { installed: boolean; method: InstalledAppMethod } {
  if (typeof window === 'undefined') return { installed: false, method: 'none' };
  try {
    const val = (window.localStorage.getItem(NATIVE_INSTALLED_STORAGE_KEY) || '').trim().toLowerCase();
    if (!val) return { installed: false, method: 'none' };
    const currentOs = getCurrentMobileOs();
    if ((val === 'android' || val === 'ios') && currentOs !== 'desktop' && val !== currentOs) {
      return { installed: false, method: 'none' };
    }
    const source = (window.localStorage.getItem(INSTALLED_SOURCE_STORAGE_KEY) || '').trim().toLowerCase();
    const method: InstalledAppMethod =
      source === 'webclip' ? 'webclip' : source === 'pwa' ? 'pwa' : 'native';
    return { installed: true, method };
  } catch {
    return { installed: false, method: 'none' };
  }
}

function writePersistedNativeInstalled(
  installed: boolean,
  platform?: 'android' | 'ios' | 'desktop',
  source: 'native' | 'webclip' = 'native'
) {
  if (typeof window === 'undefined') return;
  try {
    if (installed) {
      const targetPlat = platform || getCurrentMobileOs();
      window.localStorage.setItem(
        NATIVE_INSTALLED_STORAGE_KEY,
        targetPlat === 'android' || targetPlat === 'ios' ? targetPlat : '1'
      );
      window.localStorage.setItem(INSTALLED_SOURCE_STORAGE_KEY, source);
    } else {
      window.localStorage.removeItem(NATIVE_INSTALLED_STORAGE_KEY);
      window.localStorage.removeItem(INSTALLED_SOURCE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    }).Capacitor;
    if (cap?.isNativePlatform?.()) return true;
    const plat = (cap?.getPlatform?.() || '').toLowerCase();
    if (plat === 'android' || plat === 'ios') return true;
    if (window.location.protocol === 'capacitor:' || window.location.protocol === 'ionic:') {
      return true;
    }
  } catch {
    // Ignore Capacitor detection error
  }
  const displayModes = [
    '(display-mode: standalone)',
    '(display-mode: fullscreen)',
    '(display-mode: minimal-ui)',
    '(display-mode: window-controls-overlay)',
  ];
  const matchesDisplayMode = displayModes.some((q) => {
    try {
      return window.matchMedia(q).matches;
    } catch {
      return false;
    }
  });
  const iosStandalone =
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const androidTwa =
    typeof document !== 'undefined' && document.referrer.startsWith('android-app://');

  return matchesDisplayMode || iosStandalone || androidTwa;
}

function computeSharedInstalledState(): {
  installed: boolean;
  method: InstalledAppMethod;
} {
  const standalone = detectStandalone();
  const persistedNative = readPersistedNativeInstalled();
  const persistedPwa = readPersistedPwaInstalled();
  if (standalone) {
    return {
      installed: true,
      method: sharedInstalledMethod !== 'none' ? sharedInstalledMethod : 'native',
    };
  }
  if (sharedNativeInstalled || persistedNative.installed) {
    return {
      installed: true,
      method: persistedNative.installed ? persistedNative.method : 'native',
    };
  }
  if (sharedRelatedAppInstalled) {
    return {
      installed: true,
      method: sharedInstalledMethod !== 'none' ? sharedInstalledMethod : 'pwa',
    };
  }
  if (sharedPwaInstalled || persistedPwa) {
    return {
      installed: true,
      method: 'pwa',
    };
  }
  return { installed: false, method: 'none' };
}

async function checkInstalledRelatedApps(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const navWithRelated = window.navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string; id?: string }>>;
  };
  if (typeof navWithRelated.getInstalledRelatedApps !== 'function') {
    return false;
  }
  try {
    const apps = await navWithRelated.getInstalledRelatedApps();
    if (Array.isArray(apps) && apps.length > 0) {
      const hasPlayApp = apps.some((a) => (a?.platform || '').toLowerCase() === 'play');
      sharedRelatedAppInstalled = true;
      sharedInstalledMethod = hasPlayApp ? 'native' : 'pwa';
      if (hasPlayApp) {
        sharedNativeInstalled = true;
        writePersistedNativeInstalled(true, getCurrentMobileOs(), 'native');
      } else {
        sharedPwaInstalled = true;
        writePersistedPwaInstalled(true);
      }
      notifySubscribers();
      return true;
    }
    if (sharedRelatedAppInstalled) {
      sharedRelatedAppInstalled = false;
      notifySubscribers();
    }
  } catch {
    // Ignore unsupported or restricted environments
  }
  return false;
}

function ensureGlobalPWAListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;

  sharedPwaInstalled = readPersistedPwaInstalled();
  const persistedNative = readPersistedNativeInstalled();
  sharedNativeInstalled = persistedNative.installed;
  if (persistedNative.installed) {
    sharedInstalledMethod = persistedNative.method;
  } else if (sharedPwaInstalled || detectStandalone()) {
    sharedInstalledMethod = 'pwa';
  }

  void checkInstalledRelatedApps();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    // Browser only fires beforeinstallprompt when the PWA itself is NOT installed;
    // preserve native APK/iOS install markers since APKs live outside the browser PWA registry.
    if (!detectStandalone()) {
      sharedPwaInstalled = false;
      writePersistedPwaInstalled(false);
    }
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedPwaInstalled = true;
    sharedInstalledMethod = sharedNativeInstalled ? 'native' : 'pwa';
    sharedDeferredPrompt = null;
    writePersistedPwaInstalled(true);
    notifySubscribers();
  });

  const handleResumeCheck = () => {
    if (document.visibilityState === 'visible') {
      void checkInstalledRelatedApps();
    }
  };
  document.addEventListener('visibilitychange', handleResumeCheck);
  window.addEventListener('focus', handleResumeCheck);

  try {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        sharedPwaInstalled = true;
        sharedDeferredPrompt = null;
        writePersistedPwaInstalled(true);
        notifySubscribers();
      }
    };
    if (typeof standaloneQuery.addEventListener === 'function') {
      standaloneQuery.addEventListener('change', handleDisplayModeChange);
    }
  } catch {
    // Ignore matchMedia listener issues on older browsers
  }
}

if (typeof window !== 'undefined') {
  ensureGlobalPWAListeners();
}

export function usePWAInstall() {
  const initialState = computeSharedInstalledState();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => sharedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => initialState.installed);
  const [installMethod, setInstallMethod] = useState<InstalledAppMethod>(() => initialState.method);
  const [isStandaloneApp, setIsStandaloneApp] = useState<boolean>(() => detectStandalone());
  const [isIOS, setIsIOS] = useState(() => detectDeviceInfo().isIOS);
  const [isAndroid, setIsAndroid] = useState(() => detectDeviceInfo().isAndroid);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    ensureGlobalPWAListeners();

    const sync = () => {
      setDeferredPrompt(sharedDeferredPrompt);
      const standalone = detectStandalone();
      const computed = computeSharedInstalledState();
      setIsStandaloneApp(standalone);
      setIsInstalled(computed.installed);
      setInstallMethod(computed.method);
    };

    sync();
    subscribers.add(sync);

    const detected = detectDeviceInfo();
    setIsIOS(detected.isIOS);
    setIsAndroid(detected.isAndroid);

    return () => {
      subscribers.delete(sync);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = sharedDeferredPrompt || deferredPrompt;
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      sharedPwaInstalled = true;
      sharedInstalledMethod = sharedNativeInstalled ? 'native' : 'pwa';
      sharedDeferredPrompt = null;
      writePersistedPwaInstalled(true);
      notifySubscribers();
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const markInstalled = useCallback(() => {
    sharedPwaInstalled = true;
    sharedInstalledMethod = sharedNativeInstalled ? 'native' : 'pwa';
    sharedDeferredPrompt = null;
    writePersistedPwaInstalled(true);
    notifySubscribers();
  }, []);

  const markNativeAppInstalled = useCallback(
    (platform: 'android' | 'ios' | 'desktop' = getCurrentMobileOs(), source: 'native' | 'webclip' = 'native') => {
      sharedNativeInstalled = true;
      sharedInstalledMethod = source;
      writePersistedNativeInstalled(true, platform, source);
      notifySubscribers();
    },
    []
  );

  const clearNativeAppInstalled = useCallback(() => {
    sharedNativeInstalled = false;
    writePersistedNativeInstalled(false);
    const computed = computeSharedInstalledState();
    sharedInstalledMethod = computed.method;
    notifySubscribers();
  }, []);

  const recheckInstalled = useCallback(() => {
    return checkInstalledRelatedApps();
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    installMethod,
    isStandaloneApp,
    isIOS,
    isAndroid,
    install,
    markInstalled,
    markNativeAppInstalled,
    clearNativeAppInstalled,
    recheckInstalled,
  };
}

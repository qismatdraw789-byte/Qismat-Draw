import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALLED_STORAGE_KEY = 'qismatdraw_pwa_installed';

let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedIsInstalled = false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

function readPersistedInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(INSTALLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writePersistedInstalled(installed: boolean) {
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

function ensureGlobalPWAListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;
  sharedIsInstalled = detectStandalone() || readPersistedInstalled();

  // Check getInstalledRelatedApps when supported on Chromium / Android
  const navWithRelated = window.navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string }>>;
  };
  if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
    void navWithRelated
      .getInstalledRelatedApps()
      .then((apps) => {
        if (Array.isArray(apps) && apps.length > 0) {
          sharedIsInstalled = true;
          writePersistedInstalled(true);
          notifySubscribers();
        }
      })
      .catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    // Browser only fires beforeinstallprompt when the app is NOT currently installed
    if (!detectStandalone()) {
      sharedIsInstalled = false;
      writePersistedInstalled(false);
    }
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedIsInstalled = true;
    sharedDeferredPrompt = null;
    writePersistedInstalled(true);
    notifySubscribers();
  });

  try {
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        sharedIsInstalled = true;
        sharedDeferredPrompt = null;
        writePersistedInstalled(true);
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
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => sharedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => sharedIsInstalled || detectStandalone() || readPersistedInstalled()
  );
  const [isStandaloneApp, setIsStandaloneApp] = useState<boolean>(() => detectStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    ensureGlobalPWAListeners();

    const sync = () => {
      setDeferredPrompt(sharedDeferredPrompt);
      const standalone = detectStandalone();
      setIsStandaloneApp(standalone);
      setIsInstalled(sharedIsInstalled || standalone || readPersistedInstalled());
    };

    sync();
    subscribers.add(sync);

    const ua = window.navigator.userAgent.toLowerCase();
    const iosDevice =
      /iphone|ipad|ipod/.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    const androidDevice = /android/.test(ua);
    setIsIOS(iosDevice);
    setIsAndroid(androidDevice);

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
      sharedIsInstalled = true;
      sharedDeferredPrompt = null;
      writePersistedInstalled(true);
      notifySubscribers();
      return true;
    }
    return false;
  }, [deferredPrompt]);

  const markInstalled = useCallback(() => {
    sharedIsInstalled = true;
    sharedDeferredPrompt = null;
    writePersistedInstalled(true);
    notifySubscribers();
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isStandaloneApp,
    isIOS,
    isAndroid,
    install,
    markInstalled,
  };
}

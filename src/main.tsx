import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LanguageProvider } from './contexts/LanguageContext.tsx';
import {
  initMobileSessionAndApiBridge,
  isRunningInsideNativeWrapper,
} from './lib/mobileSessionBridge.ts';
import {
  cleanupOutdatedAppStorage,
  clearStaleCachesOnStartupSync,
} from './lib/mobileAppConfig.ts';
import './index.css';

let appJustUpgraded = false;
try {
  initMobileSessionAndApiBridge();
  appJustUpgraded = clearStaleCachesOnStartupSync();
  void cleanupOutdatedAppStorage(undefined, appJustUpgraded);
} catch (err) {
  console.error('Mobile bridge init error:', err);
}

try {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    const isAiStudioPreviewHost =
      window.location.hostname.startsWith('ais-dev-') ||
      window.location.hostname.startsWith('ais-pre-');
    const isNativeWrapper = isRunningInsideNativeWrapper();
    // Native Capacitor shells bundle all assets locally and must never register a Workbox SW
    if (import.meta.env.PROD && !isAiStudioPreviewHost && !isNativeWrapper) {
      const win = window as unknown as {
        __QISMAT_SW_REGISTRATION__?: ServiceWorkerRegistration | null;
        __QISMAT_SW_UPDATE_READY__?: boolean;
      };
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          win.__QISMAT_SW_UPDATE_READY__ = true;
          window.dispatchEvent(new CustomEvent('qismat:sw-update-available'));
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            win.__QISMAT_SW_REGISTRATION__ = registration;
            if (registration.waiting) {
              win.__QISMAT_SW_UPDATE_READY__ = true;
              window.dispatchEvent(new CustomEvent('qismat:sw-update-available'));
            }
            registration.addEventListener('updatefound', () => {
              const newWorker = registration.installing;
              if (!newWorker) return;
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  win.__QISMAT_SW_UPDATE_READY__ = true;
                  window.dispatchEvent(new CustomEvent('qismat:sw-update-available'));
                }
              });
            });
            void registration.update().catch(() => {});
          }
        },
      });
      (window as unknown as { __QISMAT_UPDATE_SW__?: (reloadPage?: boolean) => Promise<void> }).__QISMAT_UPDATE_SW__ =
        updateSW;
    } else {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      if ('caches' in window && window.caches) {
        void window.caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
          .catch(() => {});
      }
    }
  }
} catch {
  // Ignore SecurityError in restricted third-party iframes or mobile in-app browsers
}

const rootElement = document.getElementById('root');
if (rootElement) {
  (window as unknown as { __QISMAT_MOUNTED__?: boolean }).__QISMAT_MOUNTED__ = true;
  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <LanguageProvider>
          <App />
        </LanguageProvider>
      </ErrorBoundary>
    </StrictMode>
  );
  try {
    const cap = (
      window as unknown as {
        Capacitor?: { Plugins?: { SplashScreen?: { hide?: () => Promise<void> } } };
      }
    ).Capacitor;
    if (cap?.Plugins?.SplashScreen?.hide) {
      window.setTimeout(() => {
        void cap.Plugins?.SplashScreen?.hide?.().catch(() => {});
      }, 250);
    }
  } catch {
    // Ignore SplashScreen hide errors on web
  }
}

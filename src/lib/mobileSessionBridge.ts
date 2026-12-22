import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  setPersistence,
} from 'firebase/auth';
import { auth } from './firebase';
import { getDynamicStatusBarColor } from './appearanceTheme';

interface CapacitorAppPluginLike {
  addListener?: (
    eventName: string,
    cb: (state: { isActive?: boolean; canGoBack?: boolean }) => void
  ) => Promise<{ remove: () => void }>;
  exitApp?: () => Promise<void>;
}

interface CapacitorBrowserPluginLike {
  open?: (opts: {
    url: string;
    presentationStyle?: 'fullscreen' | 'popover';
    toolbarColor?: string;
  }) => Promise<void>;
  addListener?: (
    eventName: string,
    cb: () => void
  ) => Promise<{ remove: () => void }>;
}

interface CapacitorWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      App?: CapacitorAppPluginLike;
      Browser?: CapacitorBrowserPluginLike;
      SplashScreen?: {
        hide?: () => Promise<void>;
      };
    };
  };
}

const PUBLIC_PROD_API_ORIGIN = 'https://qismatdraw.ai.studio';

function isPreviewProxyHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h.startsWith('ais-dev-') || h.startsWith('ais-pre-');
}

const DEFAULT_FALLBACK_API_ORIGIN = (() => {
  const envOrigin = (import.meta.env.VITE_MOBILE_API_ORIGIN as string | undefined)?.trim() || '';
  if (envOrigin) {
    try {
      const parsed = new URL(envOrigin);
      if (!isPreviewProxyHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch {
      // Fall back to public production origin
    }
  }
  return PUBLIC_PROD_API_ORIGIN;
})();

let bridgeInitialized = false;

export function isRunningInsideNativeWrapper(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as CapacitorWindowLike).Capacitor;
    if (cap?.isNativePlatform?.()) return true;
    const plat = (cap?.getPlatform?.() || '').toLowerCase();
    if (plat === 'android' || plat === 'ios') return true;
    const proto = window.location.protocol;
    if (proto === 'capacitor:' || proto === 'ionic:') return true;
    return false;
  } catch {
    return false;
  }
}

export function resolveMobileBackendOrigin(): string {
  if (typeof window === 'undefined') return DEFAULT_FALLBACK_API_ORIGIN.replace(/\/+$/, '');
  try {
    const saved = window.localStorage.getItem('qismatdraw_public_share_origin') || '';
    const trimmed = saved.trim().replace(/\/+$/, '');
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      const parsed = new URL(trimmed);
      const h = parsed.hostname.toLowerCase();
      if (h !== 'localhost' && h !== '127.0.0.1' && !isPreviewProxyHost(h)) {
        return parsed.origin;
      }
    }
  } catch {
    // Ignore storage or URL parse error
  }
  return DEFAULT_FALLBACK_API_ORIGIN.replace(/\/+$/, '');
}

export async function openExternalUrlInBrowser(targetUrl: string): Promise<boolean> {
  if (typeof window === 'undefined' || !targetUrl) return false;
  const dynamicToolbarColor = getDynamicStatusBarColor();
  try {
    const cap = (window as unknown as CapacitorWindowLike).Capacitor;
    if (cap?.Plugins?.Browser?.open) {
      await cap.Plugins.Browser.open({
        url: targetUrl,
        presentationStyle: 'popover',
        ...(dynamicToolbarColor ? { toolbarColor: dynamicToolbarColor } : {}),
      });
      return true;
    }
  } catch {
    // Fall back to standard external link navigation
  }
  try {
    if (typeof document !== 'undefined' && document.body) {
      const link = document.createElement('a');
      link.href = targetUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    }
  } catch {
    // Fall back to location assign
  }
  try {
    window.location.assign(targetUrl);
    return true;
  } catch {
    return false;
  }
}

export function subscribeNativeBrowserReturn(onReturn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  const cleanups: Array<() => void> = [];

  const safeNotify = () => {
    if (!disposed) onReturn();
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      safeNotify();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', safeNotify);
  cleanups.push(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', safeNotify);
  });

  const win = window as unknown as {
    __onQismatNativeAppResume?: () => void;
  };
  const prevNativeResume = win.__onQismatNativeAppResume;
  win.__onQismatNativeAppResume = () => {
    try {
      prevNativeResume?.();
    } catch {
      // Non-blocking
    }
    safeNotify();
  };
  cleanups.push(() => {
    if (win.__onQismatNativeAppResume) {
      win.__onQismatNativeAppResume = prevNativeResume;
    }
  });

  try {
    const cap = (window as unknown as CapacitorWindowLike).Capacitor;
    if (cap?.Plugins?.Browser?.addListener) {
      void cap.Plugins.Browser.addListener('browserFinished', safeNotify)
        .then((handle) => {
          if (disposed) {
            handle.remove();
          } else {
            cleanups.push(() => handle.remove());
          }
        })
        .catch(() => {});
    }
    if (cap?.Plugins?.App?.addListener) {
      void cap.Plugins.App.addListener('appStateChange', (state) => {
        if (state?.isActive) safeNotify();
      })
        .then((handle) => {
          if (disposed) {
            handle.remove();
          } else {
            cleanups.push(() => handle.remove());
          }
        })
        .catch(() => {});
    }
  } catch {
    // Non-blocking
  }

  return () => {
    disposed = true;
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // Ignore cleanup error
      }
    }
  };
}

function rewriteRelativeApiUrl(rawUrl: string): string {
  if (!rawUrl.startsWith('/api/') && !rawUrl.startsWith('/downloads/')) return rawUrl;
  const origin = resolveMobileBackendOrigin();
  return origin ? `${origin}${rawUrl}` : rawUrl;
}

export function initMobileSessionAndApiBridge(): void {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;

  // Persist Firebase Auth tokens across app restarts using IndexedDB + localStorage
  try {
    void setPersistence(auth, indexedDBLocalPersistence).catch(() =>
      setPersistence(auth, browserLocalPersistence).catch(() => {})
    );
  } catch {
    // Non-blocking persistence fallback
  }

  // Refresh active Firebase session silently when returning to foreground
  const refreshSessionOnResume = () => {
    try {
      if (document.visibilityState === 'hidden') return;
      if (auth.currentUser) {
        void auth.currentUser.getIdToken(false).catch(() => {});
      }
    } catch {
      // Non-blocking
    }
  };
  document.addEventListener('visibilitychange', refreshSessionOnResume);
  window.addEventListener('focus', refreshSessionOnResume);

  try {
    const cap = (window as unknown as CapacitorWindowLike).Capacitor;
    if (cap?.Plugins?.App?.addListener) {
      void cap.Plugins.App
        .addListener('appStateChange', (state) => {
          if (state?.isActive && auth.currentUser) {
            void auth.currentUser.getIdToken(false).catch(() => {});
          }
        })
        .catch(() => {});

      void cap.Plugins.App
        .addListener('backButton', (state) => {
          try {
            // Close top-most open modal dialog gracefully before navigating history
            const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
            const topDialog = dialogs[dialogs.length - 1];
            if (topDialog) {
              const closeBtn = topDialog.querySelector<HTMLButtonElement>(
                'button[aria-label*="Close" i], button[aria-label*="Back" i]'
              );
              if (closeBtn && !closeBtn.disabled) {
                closeBtn.click();
                return;
              }
            }
            if (state?.canGoBack || window.history.length > 1) {
              window.history.back();
              return;
            }
            void cap.Plugins?.App?.exitApp?.();
          } catch {
            // Fall back safely
          }
        })
        .catch(() => {});
    }
  } catch {
    // Ignore plugin listener errors
  }

  // Only rewrite relative /api/* and /downloads/* fetches when bundled inside the native Capacitor shell;
  // standard web browsers continue hitting same-origin paths untouched.
  if (!isRunningInsideNativeWrapper()) {
    return;
  }

  try {
    if (typeof window.fetch === 'function') {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        if (typeof input === 'string' && (input.startsWith('/api/') || input.startsWith('/downloads/'))) {
          return nativeFetch(rewriteRelativeApiUrl(input), init);
        }
        if (typeof Request !== 'undefined' && input instanceof Request) {
          try {
            const parsed = new URL(input.url);
            if (
              (parsed.origin === window.location.origin ||
                parsed.protocol === 'capacitor:' ||
                parsed.protocol === 'ionic:') &&
              (parsed.pathname.startsWith('/api/') || parsed.pathname.startsWith('/downloads/'))
            ) {
              const rewritten = `${resolveMobileBackendOrigin()}${parsed.pathname}${parsed.search}`;
              return nativeFetch(new Request(rewritten, input), init);
            }
          } catch {
            // Fall through to native fetch
          }
        }
        return nativeFetch(input, init);
      };
    }
  } catch {
    // Keep default fetch if wrapping fails
  }

  try {
    if (typeof window.EventSource === 'function') {
      const NativeEventSource = window.EventSource;
      const WrappedEventSource = function (
        this: EventSource,
        url: string | URL,
        eventSourceInitDict?: EventSourceInit
      ) {
        const strUrl = typeof url === 'string' ? rewriteRelativeApiUrl(url) : url;
        return new NativeEventSource(strUrl, eventSourceInitDict);
      } as unknown as typeof EventSource;
      WrappedEventSource.prototype = NativeEventSource.prototype;
      Object.assign(WrappedEventSource, {
        CONNECTING: NativeEventSource.CONNECTING,
        OPEN: NativeEventSource.OPEN,
        CLOSED: NativeEventSource.CLOSED,
      });
      window.EventSource = WrappedEventSource;
    }
  } catch {
    // Keep default EventSource if wrapping fails
  }
}

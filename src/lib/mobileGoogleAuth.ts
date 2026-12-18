import { GoogleAuthProvider, type AuthCredential } from 'firebase/auth';
import { getDynamicStatusBarColor } from './appearanceTheme';
import {
  isRunningInsideNativeWrapper,
  resolveMobileBackendOrigin,
} from './mobileSessionBridge';

interface PluginListenerHandle {
  remove: () => Promise<void> | void;
}

interface NativeCapacitorWindow {
  Capacitor?: {
    Plugins?: {
      App?: {
        addListener?: (
          eventName: string,
          cb: (data: { url?: string }) => void
        ) => Promise<PluginListenerHandle>;
      };
      Browser?: {
        open?: (opts: {
          url: string;
          presentationStyle?: 'fullscreen' | 'popover';
          toolbarColor?: string;
        }) => Promise<void>;
        close?: () => Promise<void>;
        addListener?: (
          eventName: string,
          cb: () => void
        ) => Promise<PluginListenerHandle>;
      };
    };
  };
}

function parseCallbackParams(rawUrl: string): {
  isAuthCallback: boolean;
  idToken: string;
  accessToken: string;
  error: string;
} {
  const empty = { isAuthCallback: false, idToken: '', accessToken: '', error: '' };
  if (!rawUrl || !rawUrl.toLowerCase().startsWith('qismatdraw://auth-callback')) {
    return empty;
  }

  try {
    const normalized = rawUrl.replace(/^qismatdraw:\/\//i, 'https://local.qismatdraw/');
    const parsed = new URL(normalized);
    const hashRaw = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
    const hashParams = new URLSearchParams(hashRaw);
    const searchParams = parsed.searchParams;

    const idToken = (hashParams.get('id_token') || searchParams.get('id_token') || '').trim();
    const accessToken = (
      hashParams.get('access_token') ||
      searchParams.get('access_token') ||
      ''
    ).trim();
    const error = (hashParams.get('error') || searchParams.get('error') || '').trim();

    return {
      isAuthCallback: true,
      idToken,
      accessToken,
      error,
    };
  } catch {
    return {
      isAuthCallback: true,
      idToken: '',
      accessToken: '',
      error: 'Unable to read Google sign-in response.',
    };
  }
}

async function resolveNativeGoogleAuthBridgeUrl(mode: 'signin' | 'reauth'): Promise<string> {
  const origin = resolveMobileBackendOrigin();
  if (!origin || !origin.startsWith('https://')) {
    throw new Error('Mobile server address is not configured. Please try again later.');
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${origin}/api/mobile-app/config`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    }).finally(() => window.clearTimeout(timer));

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new Error(
        'Live server could not verify Google Sign-In bridge right now. Please publish/share the updated web app first.'
      );
    }
    const payload = (await resp.json().catch(() => ({}))) as {
      config?: { authBridgeAvailable?: boolean; authBridgePath?: string };
    };
    if (payload.config?.authBridgeAvailable !== true) {
      throw new Error(
        'Please publish/re-share the live web app once to activate Google Sign-In for the mobile app.'
      );
    }
    const path = payload.config.authBridgePath || '/mobile-google-auth';
    const qs = mode === 'reauth' ? '?action=reauth' : '';
    return `${origin}${path}${qs}`;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('publish') || err.message.includes('bridge'))
    ) {
      throw err;
    }
    throw new Error(
      'Unable to reach QismatDraw authentication server. Please check your internet connection and try again.'
    );
  }
}

export async function authenticateGoogleViaNativeBrowser(
  mode: 'signin' | 'reauth' = 'signin'
): Promise<AuthCredential> {
  if (!isRunningInsideNativeWrapper()) {
    throw new Error('Native Google browser bridge called outside mobile wrapper.');
  }

  const cap = (window as unknown as NativeCapacitorWindow).Capacitor;
  const appPlugin = cap?.Plugins?.App;
  const browserPlugin = cap?.Plugins?.Browser;

  if (!appPlugin?.addListener || !browserPlugin?.open) {
    throw new Error(
      'Mobile browser sign-in plugin is unavailable in this app build. Please reinstall the latest APK.'
    );
  }

  const bridgeUrl = await resolveNativeGoogleAuthBridgeUrl(mode);

  return new Promise<AuthCredential>((resolve, reject) => {
    let settled = false;
    let urlHandle: PluginListenerHandle | null = null;
    let finishedHandle: PluginListenerHandle | null = null;
    let finishGraceTimer: number | null = null;
    let overallTimeout: number | null = null;

    const cleanup = () => {
      if (finishGraceTimer !== null) {
        window.clearTimeout(finishGraceTimer);
        finishGraceTimer = null;
      }
      if (overallTimeout !== null) {
        window.clearTimeout(overallTimeout);
        overallTimeout = null;
      }
      if (urlHandle) {
        try {
          void urlHandle.remove();
        } catch {
          // Ignore remove failures
        }
        urlHandle = null;
      }
      if (finishedHandle) {
        try {
          void finishedHandle.remove();
        } catch {
          // Ignore remove failures
        }
        finishedHandle = null;
      }
    };

    const finishWithError = (err: Error & { code?: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const finishWithCredential = (cred: AuthCredential) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(cred);
    };

    overallTimeout = window.setTimeout(() => {
      finishWithError(
        Object.assign(new Error('Google sign-in timed out. Please try again.'), {
          code: 'auth/popup-closed-by-user',
        })
      );
    }, 180_000);

    void (async () => {
      try {
        urlHandle = await appPlugin.addListener!('appUrlOpen', (event) => {
          const parsed = parseCallbackParams(String(event?.url || ''));
          if (!parsed.isAuthCallback) return;

          if (browserPlugin.close) {
            void browserPlugin.close().catch(() => {});
          }

          if (parsed.error) {
            if (parsed.error.toLowerCase() === 'cancelled') {
              finishWithError(
                Object.assign(new Error('Google sign-in was cancelled.'), {
                  code: 'auth/popup-closed-by-user',
                })
              );
              return;
            }
            finishWithError(new Error(parsed.error));
            return;
          }

          if (!parsed.idToken && !parsed.accessToken) {
            finishWithError(
              new Error('Google verification did not return a token. Please try again.')
            );
            return;
          }

          const credential = GoogleAuthProvider.credential(
            parsed.idToken || null,
            parsed.accessToken || null
          );
          finishWithCredential(credential);
        });

        if (browserPlugin.addListener) {
          finishedHandle = await browserPlugin.addListener('browserFinished', () => {
            if (settled) return;
            finishGraceTimer = window.setTimeout(() => {
              if (!settled) {
                finishWithError(
                  Object.assign(new Error('Google sign-in window was closed before completing.'), {
                    code: 'auth/popup-closed-by-user',
                  })
                );
              }
            }, 800);
          });
        }

        const dynamicToolbarColor = getDynamicStatusBarColor();
        await browserPlugin.open!({
          url: bridgeUrl,
          presentationStyle: 'popover',
          ...(dynamicToolbarColor ? { toolbarColor: dynamicToolbarColor } : {}),
        });
      } catch (openErr) {
        finishWithError(
          openErr instanceof Error
            ? openErr
            : new Error('Unable to launch Google Sign-In browser.')
        );
      }
    })();
  });
}

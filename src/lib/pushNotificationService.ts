const PUSH_OPT_IN_STORAGE_KEY = 'qismatdraw_push_enabled';
const PUSH_CLIENT_ID_STORAGE_KEY = 'qismatdraw_push_client_id';
const PUSH_NATIVE_FCM_TOKEN_KEY = 'qismatdraw_native_push_token';
const SEEN_PUSH_NOTIF_STORAGE_KEY = 'qismatdraw_seen_push_ids';
const PUSH_STATE_EVENT = 'qismat:push-state-changed';

export type PushPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

export interface RequestPushResult {
  ok: boolean;
  state: PushPermissionState;
  message: string;
  needsNewTab?: boolean;
  needsAppSettings?: boolean;
}

interface CapacitorPushPluginLike {
  checkPermissions?: () => Promise<{ receive: string }>;
  requestPermissions?: () => Promise<{ receive: string }>;
  register?: () => Promise<void>;
  addListener?: (
    eventName: string,
    cb: (payload: Record<string, unknown>) => void
  ) => Promise<{ remove: () => void }>;
}

interface NativePushUpdaterBridgeLike {
  getNotificationPermissionState?: () => string;
  requestNotificationPermission?: () => string;
  openNotificationSettings?: () => boolean;
  showNativeNotification?: (title: string, body: string, tag: string, url: string) => boolean;
}

interface CapacitorGlobalLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      PushNotifications?: CapacitorPushPluginLike;
    };
  };
}

function getNativePushBridge(): NativePushUpdaterBridgeLike | null {
  if (typeof window === 'undefined') return null;
  const bridge = (
    window as unknown as { QismatNativeUpdater?: NativePushUpdaterBridgeLike }
  ).QismatNativeUpdater;
  return bridge || null;
}

function getCapacitorPushPlugin(): {
  isNative: boolean;
  platform: 'android' | 'ios' | 'web';
  plugin: CapacitorPushPluginLike | null;
} {
  if (typeof window === 'undefined') {
    return { isNative: false, platform: 'web', plugin: null };
  }
  const cap = (window as unknown as CapacitorGlobalLike).Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const rawPlat = (cap?.getPlatform?.() || '').toLowerCase();
  const platform: 'android' | 'ios' | 'web' =
    rawPlat === 'android' ? 'android' : rawPlat === 'ios' ? 'ios' : 'web';
  const plugin = cap?.Plugins?.PushNotifications || null;
  return { isNative, platform, plugin };
}

function isRunningInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isIosSafariBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
  );
}

function getOrCreatePushClientId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(PUSH_CLIENT_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(PUSH_CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `${Date.now().toString(36)}`;
  }
}

export function isPushOptedIn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem(PUSH_OPT_IN_STORAGE_KEY);
    if (stored === '0') return false;
    if (stored === '1') return true;
    const bridge = getNativePushBridge();
    if (typeof bridge?.getNotificationPermissionState === 'function') {
      return bridge.getNotificationPermissionState() === 'granted';
    }
    if ('Notification' in window && window.Notification.permission === 'granted') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function setPushOptedIn(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PUSH_OPT_IN_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage failures in restricted WebViews
  }
}

function emitPushStateChanged(state: PushPermissionState): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(PUSH_STATE_EVENT, { detail: { state } }));
  } catch {
    // Ignore custom event errors
  }
}

export function subscribePushStateChanges(
  onChange: (state: PushPermissionState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => {
    onChange(getPushPermissionState());
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      onChange(getPushPermissionState());
    }
  };
  window.addEventListener(PUSH_STATE_EVENT, handler);
  window.addEventListener('focus', handler);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener(PUSH_STATE_EVENT, handler);
    window.removeEventListener('focus', handler);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export function openNativeAppNotificationSettings(): boolean {
  const bridge = getNativePushBridge();
  if (typeof bridge?.openNotificationSettings === 'function') {
    try {
      return Boolean(bridge.openNotificationSettings());
    } catch {
      return false;
    }
  }
  return false;
}

export function getPushPermissionState(): PushPermissionState {
  if (typeof window === 'undefined') return 'unsupported';

  // 1. Android native wrapper with OS POST_NOTIFICATIONS bridge
  const bridge = getNativePushBridge();
  if (typeof bridge?.getNotificationPermissionState === 'function') {
    try {
      const nativeState = bridge.getNotificationPermissionState();
      if (nativeState === 'granted') {
        setPushOptedIn(true);
        return 'granted';
      }
      if (nativeState === 'denied') return 'denied';
      if (nativeState === 'default') return 'default';
    } catch {
      // Fall through to Capacitor / Web Notification detection
    }
  }

  // 2. Capacitor native wrapper fallback (iOS or older Android builds)
  const { isNative, plugin } = getCapacitorPushPlugin();
  if (isNative && plugin) {
    return isPushOptedIn() ? 'granted' : 'default';
  }

  // 3. Standard Web / PWA Notification API
  if (!('Notification' in window)) {
    return 'unsupported';
  }
  const perm = window.Notification.permission;
  if (perm === 'granted') {
    setPushOptedIn(true);
    return 'granted';
  }
  if (perm === 'denied') return 'denied';
  return 'default';
}

export async function registerDevicePushTokenWithServer(payload: {
  token: string;
  platform: 'android' | 'ios' | 'web';
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof fetch !== 'function') {
    return false;
  }
  try {
    let idToken = '';
    let userId: string | null = null;
    try {
      const { auth } = await import('./firebase');
      if (auth.currentUser) {
        idToken = await auth.currentUser.getIdToken();
        userId = auth.currentUser.uid;
      }
    } catch {
      // Allow anonymous device token registration if auth is unavailable
    }
    const resp = await fetch('/api/push/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { 'X-Firebase-Auth': idToken } : {}),
      },
      body: JSON.stringify({
        token: payload.token,
        platform: payload.platform,
        userId,
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function syncPushRegistrationWithServer(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (getPushPermissionState() !== 'granted') return;
  const { isNative, platform } = getCapacitorPushPlugin();
  if (isNative) {
    let savedNativeToken = '';
    try {
      savedNativeToken = window.localStorage.getItem(PUSH_NATIVE_FCM_TOKEN_KEY) || '';
    } catch {
      savedNativeToken = '';
    }
    const clientToken = savedNativeToken || `${platform}-native-${getOrCreatePushClientId()}`;
    await registerDevicePushTokenWithServer({
      token: clientToken,
      platform: platform === 'ios' ? 'ios' : 'android',
    });
    return;
  }
  await registerDevicePushTokenWithServer({
    token: `web-browser-${getOrCreatePushClientId()}`,
    platform: 'web',
  });
}

let nativeListenersBound = false;

export async function bindNativePushListeners(
  onNavigateTarget?: (data: { prizeId?: string; drawId?: string; section?: string }) => void
): Promise<void> {
  if (nativeListenersBound || typeof window === 'undefined') return;
  const { isNative, platform, plugin } = getCapacitorPushPlugin();
  if (!isNative || !plugin || typeof plugin.addListener !== 'function') return;
  nativeListenersBound = true;

  try {
    await plugin.addListener('registration', (ev) => {
      const token = typeof ev?.value === 'string' ? ev.value : '';
      if (token) {
        try {
          window.localStorage.setItem(PUSH_NATIVE_FCM_TOKEN_KEY, token);
        } catch {
          // Ignore storage error
        }
        void registerDevicePushTokenWithServer({ token, platform });
      }
    });

    // Swallow FCM registrationError when google-services.json isn't bundled yet
    await plugin.addListener('registrationError', () => {
      // Native local notifications still work via MainActivity bridge
    });

    await plugin.addListener('pushNotificationActionPerformed', (ev) => {
      const notification = (ev?.notification || {}) as Record<string, unknown>;
      const data = (notification.data || {}) as Record<string, unknown>;
      if (onNavigateTarget) {
        onNavigateTarget({
          prizeId: typeof data.prizeId === 'string' ? data.prizeId : undefined,
          drawId: typeof data.drawId === 'string' ? data.drawId : undefined,
          section: typeof data.section === 'string' ? data.section : undefined,
        });
      }
    });
  } catch {
    // Ignore native bridge event errors outside Capacitor runtime
  }
}

async function requestNativeAndroidOsPermission(): Promise<'granted' | 'denied' | 'default' | null> {
  const bridge = getNativePushBridge();
  if (
    !bridge ||
    typeof bridge.requestNotificationPermission !== 'function' ||
    typeof window === 'undefined'
  ) {
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const win = window as unknown as {
      __onQismatNativePushPermissionResult?: (state: string) => void;
    };
    const finish = (rawState: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (win.__onQismatNativePushPermissionResult === onCallback) {
        delete win.__onQismatNativePushPermissionResult;
      }
      if (rawState === 'granted') resolve('granted');
      else if (rawState === 'denied') resolve('denied');
      else resolve('default');
    };

    const onCallback = (rawState: string) => {
      finish(rawState);
    };

    const timer = window.setTimeout(() => {
      const polled = bridge.getNotificationPermissionState?.() || 'default';
      finish(polled);
    }, 10_000);

    win.__onQismatNativePushPermissionResult = onCallback;
    try {
      const immediate = bridge.requestNotificationPermission?.() || '';
      if (immediate === 'granted' || immediate === 'denied') {
        finish(immediate);
      }
    } catch {
      finish('default');
    }
  });
}

async function safeRegisterCapacitorPushPlugin(plugin: CapacitorPushPluginLike | null): Promise<void> {
  if (!plugin || typeof plugin.register !== 'function') return;
  try {
    // Wait briefly so missing google-services.json or APNs entitlement cannot hang UI
    await Promise.race([
      plugin.register().catch(() => {}),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
    ]);
  } catch {
    // Non-blocking: local OS & in-app alerts still work cleanly
  }
}

async function requestBrowserNotificationPermissionCompat(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'denied';
  return new Promise<NotificationPermission>((resolve) => {
    try {
      const maybePromise = window.Notification.requestPermission((legacyResult) => {
        resolve(legacyResult);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve).catch(() => resolve(window.Notification.permission || 'denied'));
      }
    } catch {
      resolve(window.Notification.permission || 'denied');
    }
  });
}

export async function requestAppPushPermission(
  onNavigateTarget?: (data: { prizeId?: string; drawId?: string; section?: string }) => void
): Promise<RequestPushResult> {
  if (typeof window === 'undefined') {
    return { ok: false, state: 'unsupported', message: 'Notifications require a browser or mobile app.' };
  }

  const bridge = getNativePushBridge();
  const { isNative, platform, plugin } = getCapacitorPushPlugin();

  // 1. Native Android (or native APK with QismatNativeUpdater bridge)
  if (isNative || typeof bridge?.requestNotificationPermission === 'function') {
    if (plugin) {
      await bindNativePushListeners(onNavigateTarget);
    }

    if (platform === 'android' || typeof bridge?.requestNotificationPermission === 'function') {
      let granted = false;
      let denied = false;

      const nativeResult = await requestNativeAndroidOsPermission();
      if (nativeResult === 'granted') {
        granted = true;
      } else if (nativeResult === 'denied') {
        denied = true;
      } else if (plugin?.requestPermissions) {
        try {
          const capStatus = await plugin.requestPermissions();
          if (capStatus.receive === 'granted') {
            granted = true;
          } else if (capStatus.receive === 'denied') {
            denied = true;
          }
        } catch {
          // Check permission fallback below
        }
      }

      if (granted) {
        setPushOptedIn(true);
        emitPushStateChanged('granted');
        void safeRegisterCapacitorPushPlugin(plugin);
        void registerDevicePushTokenWithServer({
          token: `android-native-${getOrCreatePushClientId()}`,
          platform: 'android',
        });
        await dispatchLocalAppNotification({
          title: 'QismatDraw Alerts Enabled',
          body: 'You will now receive instant mobile notifications for draws, tickets, winners, and updates.',
          tag: 'qismatdraw-push-welcome',
        });
        return {
          ok: true,
          state: 'granted',
          message: 'Push alerts enabled on your Android phone.',
        };
      }

      if (denied) {
        setPushOptedIn(false);
        emitPushStateChanged('denied');
        return {
          ok: false,
          state: 'denied',
          needsAppSettings: typeof bridge?.openNotificationSettings === 'function',
          message:
            'Notifications are turned off in your phone settings. Tap "Open Notification Settings" to allow QismatDraw alerts.',
        };
      }

      emitPushStateChanged('default');
      return {
        ok: false,
        state: 'default',
        message: 'Notification prompt was dismissed. Tap "Enable Push Alerts" to try again.',
      };
    }

    // Native iOS
    if (plugin) {
      try {
        const status = plugin.requestPermissions
          ? await plugin.requestPermissions()
          : { receive: 'granted' };
        if (status.receive === 'granted') {
          setPushOptedIn(true);
          emitPushStateChanged('granted');
          void safeRegisterCapacitorPushPlugin(plugin);
          void registerDevicePushTokenWithServer({
            token: `ios-native-${getOrCreatePushClientId()}`,
            platform: 'ios',
          });
          return {
            ok: true,
            state: 'granted',
            message: 'Push notifications enabled on your iPhone/iPad.',
          };
        }
        setPushOptedIn(false);
        emitPushStateChanged('denied');
        return {
          ok: false,
          state: 'denied',
          message: 'Notification permission was denied in iOS Settings → QismatDraw → Notifications.',
        };
      } catch {
        return {
          ok: false,
          state: 'unsupported',
          message: 'Could not request iOS notification permission right now.',
        };
      }
    }
  }

  // 2. Web Browser / PWA Notification API
  if (!('Notification' in window)) {
    const inIframe = isRunningInsideIframe();
    const isIosWeb = isIosSafariBrowser();
    return {
      ok: false,
      state: 'unsupported',
      needsNewTab: inIframe,
      message: isIosWeb
        ? 'On iPhone/iPad Safari, tap Share → Add to Home Screen first, then open QismatDraw from your Home Screen and tap Enable Push Alerts.'
        : inIframe
          ? 'This embedded window does not support notifications. Open QismatDraw in a regular browser tab to enable push alerts.'
          : 'Browser push alerts require Chrome, Edge, Firefox, or Safari 16.4+ Home Screen mode.',
    };
  }

  const inIframe = isRunningInsideIframe();
  try {
    const currentPerm = window.Notification.permission;
    const result =
      currentPerm === 'granted' ? 'granted' : await requestBrowserNotificationPermissionCompat();

    if (result === 'granted') {
      setPushOptedIn(true);
      emitPushStateChanged('granted');
      void registerDevicePushTokenWithServer({
        token: `web-browser-${getOrCreatePushClientId()}`,
        platform: 'web',
      });
      await dispatchLocalAppNotification({
        title: 'QismatDraw Alerts Enabled',
        body: 'You will now receive live draw, ticket confirmation, and winner announcements.',
        tag: 'qismatdraw-push-welcome',
      });
      return {
        ok: true,
        state: 'granted',
        message: 'Push alerts enabled for live draws, winner announcements, and new versions.',
      };
    }

    if (inIframe) {
      emitPushStateChanged(result === 'denied' ? 'denied' : 'default');
      return {
        ok: false,
        state: result === 'denied' ? 'denied' : 'default',
        needsNewTab: true,
        message:
          'Browsers block notification permission popups inside embedded preview windows. Tap "Open in New Tab" below to enable push alerts.',
      };
    }

    if (result === 'denied') {
      setPushOptedIn(false);
      emitPushStateChanged('denied');
      return {
        ok: false,
        state: 'denied',
        message:
          'Notifications are blocked in your browser site settings. Click the lock/settings icon next to the website address, set Notifications to Allow, then reload.',
      };
    }

    emitPushStateChanged('default');
    return {
      ok: false,
      state: 'default',
      message: 'Notification prompt was dismissed. Tap Enable Push Alerts again and choose Allow.',
    };
  } catch {
    emitPushStateChanged('unsupported');
    return {
      ok: false,
      state: 'unsupported',
      needsNewTab: inIframe,
      message: inIframe
        ? 'Open QismatDraw in a new browser tab to enable push alerts.'
        : 'Unable to request notification permission in this browser.',
    };
  }
}

export async function dispatchLocalAppNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  // 1. Native Android OS NotificationManager tray notification
  const bridge = getNativePushBridge();
  if (typeof bridge?.showNativeNotification === 'function') {
    if (getPushPermissionState() === 'granted') {
      try {
        const posted = bridge.showNativeNotification(
          params.title,
          params.body,
          params.tag || `qismatdraw-${Date.now()}`,
          params.url || '/'
        );
        if (posted) return true;
      } catch {
        // Fall through to Web fallback if available
      }
    }
  }

  // 2. Standard Web / PWA Notification
  if (!('Notification' in window)) return false;
  if (window.Notification.permission !== 'granted') return false;

  const options: NotificationOptions = {
    body: params.body,
    icon: '/pwa-192x192.png?v=2',
    badge: '/favicon-48x48.png?v=2',
    tag: params.tag || `qismatdraw-${Date.now()}`,
    data: { url: params.url || '/' },
  };

  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.active && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fallback to window Notification below
  }

  try {
    new window.Notification(params.title, options);
    return true;
  } catch {
    return false;
  }
}

export async function sendTestPushNotification(): Promise<boolean> {
  return dispatchLocalAppNotification({
    title: 'QismatDraw Test Alert',
    body: 'Push alerts are active! You will receive live draw, ticket, and update alerts.',
    tag: `qismatdraw-test-${Date.now()}`,
    url: '/',
  });
}

export function getSeenPushIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(SEEN_PUSH_NOTIF_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function rememberSeenPushIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = ids.slice(-150);
    window.localStorage.setItem(SEEN_PUSH_NOTIF_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage issues
  }
}

import { auth } from './firebase';

const PUSH_OPT_IN_STORAGE_KEY = 'qismatdraw_push_enabled';
const SEEN_PUSH_NOTIF_STORAGE_KEY = 'qismatdraw_seen_push_ids';

export type PushPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

interface CapacitorPushPluginLike {
  checkPermissions?: () => Promise<{ receive: string }>;
  requestPermissions?: () => Promise<{ receive: string }>;
  register?: () => Promise<void>;
  addListener?: (
    eventName: string,
    cb: (payload: Record<string, unknown>) => void
  ) => Promise<{ remove: () => void }>;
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

export function isPushOptedIn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PUSH_OPT_IN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPushOptedIn(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(PUSH_OPT_IN_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(PUSH_OPT_IN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures in restricted WebViews
  }
}

export function getPushPermissionState(): PushPermissionState {
  if (typeof window === 'undefined') return 'unsupported';
  const { isNative, plugin } = getCapacitorPushPlugin();
  if (isNative && plugin) {
    return isPushOptedIn() ? 'granted' : 'default';
  }
  if (!('Notification' in window)) {
    return 'unsupported';
  }
  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'default';
}

export async function registerDevicePushTokenWithServer(payload: {
  token: string;
  platform: 'android' | 'ios' | 'web';
}): Promise<void> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    await fetch('/api/push/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { 'X-Firebase-Auth': idToken } : {}),
      },
      body: JSON.stringify({
        token: payload.token,
        platform: payload.platform,
        userId: auth.currentUser?.uid || null,
      }),
    });
  } catch {
    // Non-blocking registration
  }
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
        void registerDevicePushTokenWithServer({ token, platform });
      }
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

export async function requestAppPushPermission(
  onNavigateTarget?: (data: { prizeId?: string; drawId?: string; section?: string }) => void
): Promise<{
  ok: boolean;
  state: PushPermissionState;
  message: string;
}> {
  if (typeof window === 'undefined') {
    return { ok: false, state: 'unsupported', message: 'Notifications require a browser or mobile app.' };
  }

  const { isNative, plugin } = getCapacitorPushPlugin();
  if (isNative && plugin) {
    try {
      await bindNativePushListeners(onNavigateTarget);
      const status = plugin.requestPermissions
        ? await plugin.requestPermissions()
        : { receive: 'granted' };
      if (status.receive === 'granted') {
        await plugin.register?.();
        setPushOptedIn(true);
        return {
          ok: true,
          state: 'granted',
          message: 'Push notifications enabled on your mobile device.',
        };
      }
      setPushOptedIn(false);
      return {
        ok: false,
        state: 'denied',
        message: 'Notification permission was denied in device settings.',
      };
    } catch {
      return {
        ok: false,
        state: 'unsupported',
        message: 'Could not initialize native push notifications.',
      };
    }
  }

  if (!('Notification' in window)) {
    return {
      ok: false,
      state: 'unsupported',
      message:
        'Browser push alerts require Chrome/Edge on Android or iOS 16.4+ Safari after adding QismatDraw to your Home Screen.',
    };
  }

  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted') {
      setPushOptedIn(true);
      await dispatchLocalAppNotification({
        title: 'QismatDraw Alerts Enabled',
        body: 'You will now receive live draw, ticket confirmation, and winner announcements.',
        tag: 'qismatdraw-push-welcome',
      });
      return {
        ok: true,
        state: 'granted',
        message: 'Push notifications enabled for live draws and winner alerts.',
      };
    }
    setPushOptedIn(false);
    return {
      ok: false,
      state: result === 'denied' ? 'denied' : 'default',
      message:
        result === 'denied'
          ? 'Notifications are blocked in your browser site settings.'
          : 'Notification permission request was dismissed.',
    };
  } catch {
    return {
      ok: false,
      state: 'unsupported',
      message: 'Unable to request notification permission in this browser.',
    };
  }
}

export async function dispatchLocalAppNotification(params: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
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
      if (reg && typeof reg.showNotification === 'function') {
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

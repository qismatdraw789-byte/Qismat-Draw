export type DevicePlatform = 'android' | 'ios' | 'desktop';

export type BrowserHint =
  | 'safari'
  | 'chrome'
  | 'samsung'
  | 'edge'
  | 'in_app'
  | 'other';

export interface DetectedDeviceInfo {
  platform: DevicePlatform;
  deviceLabel: string;
  isAndroid: boolean;
  isIOS: boolean;
  isDesktop: boolean;
  isMobile: boolean;
  browserHint: BrowserHint;
  isInAppBrowser: boolean;
  isNativeWrapper: boolean;
  isStandalone: boolean;
}

interface CapacitorWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
}

export function detectDeviceInfo(): DetectedDeviceInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      platform: 'desktop',
      deviceLabel: 'Desktop Computer',
      isAndroid: false,
      isIOS: false,
      isDesktop: true,
      isMobile: false,
      browserHint: 'other',
      isInAppBrowser: false,
      isNativeWrapper: false,
      isStandalone: false,
    };
  }

  const ua = (navigator.userAgent || '').toLowerCase();
  const platformStr = (navigator.platform || '').toLowerCase();
  const maxTouchPoints = Number(navigator.maxTouchPoints || 0);

  const capWindow = window as unknown as CapacitorWindowLike;
  const capNative = Boolean(capWindow.Capacitor?.isNativePlatform?.());
  const capPlatform = (capWindow.Capacitor?.getPlatform?.() || '').toLowerCase();

  const isIOS =
    capPlatform === 'ios' ||
    /iphone|ipad|ipod/.test(ua) ||
    (platformStr === 'macintel' && maxTouchPoints > 1);

  const isAndroid =
    !isIOS &&
    (capPlatform === 'android' || /android/.test(ua));

  const platform: DevicePlatform = isAndroid
    ? 'android'
    : isIOS
      ? 'ios'
      : 'desktop';

  const isMobile = isAndroid || isIOS;
  const isDesktop = !isMobile;

  const isInAppBrowser =
    /fban|fbav|instagram|whatsapp|snapchat|tiktok|musical_ly|micromessenger|line\/|twitter|wv\)/.test(
      ua
    );

  let browserHint: BrowserHint = 'other';
  if (isInAppBrowser) {
    browserHint = 'in_app';
  } else if (/samsungbrowser/.test(ua)) {
    browserHint = 'samsung';
  } else if (/edg|edga|edgios/.test(ua)) {
    browserHint = 'edge';
  } else if (isIOS && /safari/.test(ua) && !/crios|fxios|edgios|opios/.test(ua)) {
    browserHint = 'safari';
  } else if (/chrome|crios/.test(ua)) {
    browserHint = 'chrome';
  }

  const standaloneModes = [
    '(display-mode: standalone)',
    '(display-mode: fullscreen)',
    '(display-mode: minimal-ui)',
  ];
  const matchesDisplayMode = standaloneModes.some((mq) => {
    try {
      return window.matchMedia(mq).matches;
    } catch {
      return false;
    }
  });
  const iosStandalone =
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  const androidTwa =
    typeof document !== 'undefined' && document.referrer.startsWith('android-app://');

  const isStandalone = capNative || matchesDisplayMode || iosStandalone || androidTwa;

  let deviceLabel = 'Desktop / Laptop';
  if (isAndroid) {
    deviceLabel = /tablet|sm-t|pad/.test(ua) ? 'Android Tablet' : 'Android Phone';
  } else if (isIOS) {
    deviceLabel = /ipad/.test(ua) || (platformStr === 'macintel' && maxTouchPoints > 1)
      ? 'iPad (iPadOS)'
      : 'iPhone (iOS)';
  } else if (/mac/.test(platformStr)) {
    deviceLabel = 'Mac Desktop';
  } else if (/win/.test(platformStr)) {
    deviceLabel = 'Windows PC';
  }

  return {
    platform,
    deviceLabel,
    isAndroid,
    isIOS,
    isDesktop,
    isMobile,
    browserHint,
    isInAppBrowser,
    isNativeWrapper: capNative,
    isStandalone,
  };
}

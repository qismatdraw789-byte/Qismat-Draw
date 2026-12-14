// Bundles local web build from ../dist into android/app/src/main/assets/public by default.
// Set QISMATDRAW_APP_URL only when building a live-hosted remote WebView shell.
const liveAppUrl = (process.env.QISMATDRAW_APP_URL || '').trim().replace(/\/+$/, '');
let appHostname = 'localhost';
if (liveAppUrl) {
  try {
    appHostname = new URL(liveAppUrl).hostname;
  } catch {
    appHostname = 'localhost';
  }
}

/** @type {import('@capacitor/cli').CapacitorConfig} */
const config = {
  appId: process.env.ANDROID_PACKAGE_ID || 'app.qismatdraw.mobile',
  appName: 'QismatDraw',
  webDir: '../dist',
  server: {
    ...(liveAppUrl ? { url: liveAppUrl } : {}),
    hostname: appHostname,
    cleartext: false,
    androidScheme: 'https',
    iosScheme: 'capacitor',
    allowNavigation: Array.from(new Set([
      appHostname,
      'localhost',
      '*.qismatdraw.app',
      '*.run.app',
      '*.firebaseapp.com',
      '*.web.app',
      'accounts.google.com',
      '*.googleapis.com',
      '*.getsafepay.com',
      'sandbox.api.getsafepay.com',
      'api.getsafepay.com',
    ])),
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#04145E',
  },
  ios: {
    contentInset: 'automatic',
    allowsLinkPreview: false,
    scrollEnabled: true,
    backgroundColor: '#04145E',
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 900,
      launchAutoHide: true,
      launchFadeOutDuration: 300,
      backgroundColor: '#04145E',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#0B227A',
      overlaysWebView: false,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

module.exports = config;

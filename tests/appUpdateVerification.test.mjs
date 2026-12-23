import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyWebAppUpdateSafely,
  clearStaleCachesOnStartupSync,
  computeUniversalUpdateState,
  evaluateAndVerifyPostUpdate,
  markPendingUpdateVerification,
} from '../src/lib/mobileAppConfig.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _map: map,
  };
}

test('AdminDashboard has single Update App action and AppUpdatePrompt only exposes Update Now / Later', () => {
  const adminSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AdminDashboard.tsx'),
    'utf8'
  );
  const promptSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AppUpdatePrompt.tsx'),
    'utf8'
  );

  // Single primary Update App action (no manual version inputs left in the manager section)
  const publishMatches = adminSrc.match(/: 'Update App'/g) || [];
  assert.equal(publishMatches.length, 1, 'Expected exactly one Update App button label');
  assert.ok(adminSrc.includes('Save Payment Settings'), 'Save Payment Settings button must remain intact');

  // Filter out users already on >= latestVersion before sending in-app notifications
  assert.ok(
    adminSrc.includes('compareSemver(s.installedVersion, published.latestVersion) < 0'),
    'AdminDashboard must skip already-updated users before notifying'
  );

  // AppUpdatePrompt must show only Update Now and Later (no push-alert setup controls)
  assert.ok(promptSrc.includes('Update Now'));
  assert.ok(promptSrc.includes('Later'));
  assert.ok(!promptSrc.includes('handleEnableUpdateNotifications'));
  assert.ok(!promptSrc.includes('requestAppPushPermission'));
});

test('Web/PWA update activates SW with staged progress, reloads safely, and preserves session/tickets/wallet/draws', async () => {
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();

  // Seed simulated user session, tickets, wallet, transactions, and draw history keys
  localStorage.setItem('firebase:authUser:test', '{"uid":"u1"}');
  localStorage.setItem('qismatdraw_tickets_cache', '["QD-1001"]');
  localStorage.setItem('qismatdraw_wallet_state', '{"balance":1500}');
  localStorage.setItem('qismatdraw_transactions', '[{"id":"tx1"}]');
  localStorage.setItem('qismatdraw_draw_history', '[{"id":"draw1"}]');
  localStorage.setItem('qismatdraw_cached_appearance_v1', '{"theme":"old"}');
  sessionStorage.setItem('qismatdraw_dismissed_update_version', 'rel_1_0_8');

  const deletedCaches = [];
  let swUpdateCalled = false;
  let replacedUrl = '';

  const prevWindow = globalThis.window;
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = {
    localStorage,
    sessionStorage,
    location: {
      href: 'https://qismatdraw.ai.studio/',
      replace: (url) => {
        replacedUrl = url;
      },
      reload: () => {
        replacedUrl = 'RELOAD';
      },
    },
    caches: {
      keys: async () => ['workbox-precache-v1', 'qismat-runtime-v1'],
      delete: async (k) => {
        deletedCaches.push(k);
        return true;
      },
    },
    setTimeout,
    __QISMAT_UPDATE_SW__: async () => {
      swUpdateCalled = true;
    },
    __QISMAT_SW_REGISTRATION__: {
      update: async () => undefined,
      waiting: null,
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { serviceWorker: { getRegistration: async () => null } },
  });

  try {
    const progressEvents = [];
    await applyWebAppUpdateSafely({
      targetVersion: '1.0.9',
      targetBuildId: '1.0.9-build2',
      publishedReleaseId: 'rel_1_0_9_test',
      onProgress: (pct, msg) => progressEvents.push({ pct, msg }),
    });

    assert.equal(swUpdateCalled, true, 'Service Worker updateSW hook must be called');
    assert.deepEqual(deletedCaches.sort(), ['qismat-runtime-v1', 'workbox-precache-v1']);
    assert.ok(replacedUrl.includes('_app_v=1.0.9-build2'), 'Reload must bust cache with targetBuildId');
    assert.deepEqual(
      progressEvents.map((e) => e.pct),
      [15, 45, 75, 100]
    );

    // Critical data protection assertions
    assert.equal(localStorage.getItem('firebase:authUser:test'), '{"uid":"u1"}');
    assert.equal(localStorage.getItem('qismatdraw_tickets_cache'), '["QD-1001"]');
    assert.equal(localStorage.getItem('qismatdraw_wallet_state'), '{"balance":1500}');
    assert.equal(localStorage.getItem('qismatdraw_transactions'), '[{"id":"tx1"}]');
    assert.equal(localStorage.getItem('qismatdraw_draw_history'), '[{"id":"draw1"}]');
    assert.equal(localStorage.getItem('qismatdraw_cached_appearance_v1'), null);
    assert.equal(sessionStorage.getItem('qismatdraw_dismissed_update_version'), null);

    // Startup cache cleanup also preserves all user data
    clearStaleCachesOnStartupSync();
    assert.equal(localStorage.getItem('firebase:authUser:test'), '{"uid":"u1"}');
    assert.equal(localStorage.getItem('qismatdraw_tickets_cache'), '["QD-1001"]');
    assert.equal(localStorage.getItem('qismatdraw_wallet_state'), '{"balance":1500}');

    // Post-update verification fires once and suppresses repeats
    markPendingUpdateVerification({
      targetVersion: '1.0.9',
      previousVersion: '1.0.8',
      platform: 'web',
      publishedReleaseId: 'rel_1_0_9_test',
      targetBuildId: '1.0.9-build2',
    });
    const firstVerify = evaluateAndVerifyPostUpdate({
      runningVersion: '1.0.9',
      platform: 'web',
      currentBuildId: '1.0.9-build2',
    });
    const secondVerify = evaluateAndVerifyPostUpdate({
      runningVersion: '1.0.9',
      platform: 'web',
      currentBuildId: '1.0.9-build2',
    });
    assert.equal(firstVerify.justVerified, true);
    assert.equal(secondVerify.justVerified, false);
  } finally {
    globalThis.window = prevWindow;
    if (prevNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
    }
  }
});

test('Android (Play Store & signed APK), iOS (App Store only), and Web/PWA suppress repeat prompts once updated', () => {
  const baseRelease = {
    id: 'appRelease',
    latestVersion: '1.0.9',
    androidVersion: '1.0.9',
    iosVersion: '1.0.9',
    webVersion: '1.0.9',
    minSupportedVersion: '1.0.0',
    mandatory: false,
    releaseNotes: 'Verification release',
    publishedReleaseId: 'rel_1_0_9_verify',
    androidChannel: 'play_store_or_apk',
    androidPlayStoreUrl: 'https://play.google.com/store/apps/details?id=app.qismatdraw.mobile',
    androidApkUrl: '/downloads/qismatdraw.apk',
    iosAppStoreUrl: 'https://apps.apple.com/pk/app/qismatdraw/id1234567890',
    publishedByUid: 'admin',
    publishedByEmail: 'qismatdraw789@gmail.com',
    publishedAt: '2026-12-20T00:00:00.000Z',
  };

  // Android Play Store path
  const androidPlayPending = computeUniversalUpdateState({
    platform: 'android',
    isNativeShell: true,
    isIosDevice: false,
    installedVersion: '1.0.7',
    appRelease: { ...baseRelease, androidChannel: 'play_store' },
    serverConfigChecked: true,
    playStoreAvailableOnDevice: true,
    installedFromPlayStore: true,
  });
  assert.equal(androidPlayPending.destination, 'play_in_app_or_store');
  assert.equal(androidPlayPending.hasUpdate, true);
  assert.equal(androidPlayPending.directApkUrl, '');

  // Android Verified Signed APK path
  const androidApkPending = computeUniversalUpdateState({
    platform: 'android',
    isNativeShell: true,
    isIosDevice: false,
    installedVersion: '1.0.7',
    appRelease: { ...baseRelease, androidChannel: 'verified_apk' },
    mobileAppConfig: {
      appName: 'QismatDraw',
      androidPackageId: 'app.qismatdraw.mobile',
      iosBundleId: 'app.qismatdraw.mobile',
      androidApkUrl: '/downloads/qismatdraw.apk',
      androidApkAvailable: true,
      androidApkSizeBytes: 21042521,
      androidApkVersion: '1.0.9',
      androidApkBundledVersion: '1.0.9',
      minAndroidVersion: '6.0',
      minIosVersion: '12.0',
      iosIpaUrl: '',
      iosIpaAvailable: false,
      iosIpaSizeBytes: 0,
      iosProfileUrl: '',
      iosProfileAvailable: false,
      iosProfileSizeBytes: 0,
      downloadPath: '/download',
      authBridgeAvailable: true,
      authBridgePath: '/mobile-google-auth',
    },
    serverConfigChecked: true,
    playStoreAvailableOnDevice: false,
    installedFromPlayStore: false,
  });
  assert.equal(androidApkPending.destination, 'verified_apk');
  assert.equal(androidApkPending.hasUpdate, true);
  assert.ok(androidApkPending.directApkUrl.includes('/downloads/qismatdraw.apk'));

  // Android already updated -> no prompt
  const androidCurrent = computeUniversalUpdateState({
    platform: 'android',
    isNativeShell: true,
    isIosDevice: false,
    installedVersion: '1.0.9',
    appRelease: baseRelease,
    serverConfigChecked: true,
  });
  assert.equal(androidCurrent.hasUpdate, false);

  // iOS pending -> strictly official App Store, never APK
  const iosPending = computeUniversalUpdateState({
    platform: 'ios',
    isNativeShell: true,
    isIosDevice: true,
    installedVersion: '1.0.7',
    appRelease: baseRelease,
    iosStoreLookup: {
      ok: true,
      found: true,
      bundleId: 'app.qismatdraw.mobile',
      country: 'pk',
      version: '1.0.9',
      trackViewUrl: 'https://apps.apple.com/pk/app/qismatdraw/id1234567890',
    },
    serverConfigChecked: true,
  });
  assert.equal(iosPending.destination, 'app_store');
  assert.equal(iosPending.hasUpdate, true);
  assert.equal(iosPending.directApkUrl, '');
  assert.equal(iosPending.playStoreUrl, '');
  assert.equal(iosPending.iosAppStoreUrl, 'https://apps.apple.com/pk/app/qismatdraw/id1234567890');

  // iOS already updated -> no prompt
  const iosCurrent = computeUniversalUpdateState({
    platform: 'ios',
    isNativeShell: true,
    isIosDevice: true,
    installedVersion: '1.0.9',
    appRelease: baseRelease,
    iosStoreLookup: {
      ok: true,
      found: true,
      bundleId: 'app.qismatdraw.mobile',
      country: 'pk',
      version: '1.0.9',
      trackViewUrl: 'https://apps.apple.com/pk/app/qismatdraw/id1234567890',
    },
    serverConfigChecked: true,
  });
  assert.equal(iosCurrent.hasUpdate, false);

  // Web/PWA pending and already updated
  const webPending = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: false,
    installedVersion: '1.0.8',
    currentBuildId: '1.0.8-b1',
    appRelease: baseRelease,
    swUpdateAvailable: true,
    serverConfigChecked: true,
  });
  assert.equal(webPending.destination, 'web_sw_refresh');
  assert.equal(webPending.hasUpdate, true);

  const webCurrent = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: false,
    installedVersion: '1.0.9',
    currentBuildId: '1.0.9-b1',
    appRelease: baseRelease,
    appVersionInfo: {
      version: '1.0.9',
      webVersion: '1.0.9',
      webBuildId: '1.0.9-b1',
      webBuiltAt: '',
      androidVersion: '1.0.9',
      iosVersion: '1.0.9',
      minSupportedVersion: '1.0.0',
      mandatory: false,
      releaseNotes: '',
      publishedReleaseId: 'rel_1_0_9_verify',
      androidChannel: 'play_store_or_apk',
      androidPlayStoreUrl: baseRelease.androidPlayStoreUrl,
      androidApkUrl: baseRelease.androidApkUrl,
      androidApkBundledVersion: '1.0.9',
      iosAppStoreUrl: baseRelease.iosAppStoreUrl,
      publishedAtMs: 0,
      checkedAt: '',
    },
    swUpdateAvailable: false,
    serverConfigChecked: true,
  });
  assert.equal(webCurrent.hasUpdate, false);
});

test('server.ts /api/push/broadcast-update accepts AdminDashboard contract and deduplicates tokens per releaseId', () => {
  const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('normalizeServerSemver(body.latestVersion)'));
  assert.ok(serverSrc.includes('body.releaseNotes'));
  assert.ok(serverSrc.includes('push-broadcast-log.json'));
  assert.ok(serverSrc.includes('skippedDuplicateTokens'));
  assert.ok(serverSrc.includes('sentCount: fcmDispatched'));
  assert.ok(serverSrc.includes('pushConfigured: Boolean(fcmServerKey)'));
});

test('drawService sendAppUpdateNotificationToUsers enforces deterministic single notification per user and release', () => {
  const drawSrc = fs.readFileSync(path.join(rootDir, 'src', 'lib', 'drawService.ts'), 'utf8');
  assert.ok(drawSrc.includes('new Set(params.userIds.filter(Boolean))'));
  assert.ok(drawSrc.includes("const deterministicId = `ntf_${safeReleaseTag}_${uid}`"));
  assert.ok(drawSrc.includes("where('prizeId', '==', safeReleaseTag)"));
});

test('APK download UIs, admin publish gate, and CI signing enforce integrity, retry, and original cert', () => {
  const downloadViewSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AppDownloadView.tsx'),
    'utf8'
  );
  const aboutModalSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AboutAppModal.tsx'),
    'utf8'
  );
  const bannerSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'HomeAppDownloadBanner.tsx'),
    'utf8'
  );
  const adminSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AdminDashboard.tsx'),
    'utf8'
  );
  const primaryWf = fs.readFileSync(
    path.join(rootDir, '.github', 'workflows', 'build-android-apk.yml'),
    'utf8'
  );
  const mirrorWf = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'github-actions-build-mobile.yml'),
    'utf8'
  );
  const gradleSrc = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'build.gradle'),
    'utf8'
  );

  for (const [name, src] of [
    ['AppDownloadView', downloadViewSrc],
    ['AboutAppModal', aboutModalSrc],
    ['HomeAppDownloadBanner', bannerSrc],
  ]) {
    assert.ok(src.includes('expectedSha256'), `${name} must pass expectedSha256`);
    assert.ok(src.includes('Retry Download'), `${name} must render Retry Download button`);
  }
  assert.ok(downloadViewSrc.includes('result.errorDetail'));
  assert.ok(bannerSrc.includes('result.errorDetail'));
  assert.ok(aboutModalSrc.includes('res.message'));

  assert.ok(adminSrc.includes("liveCfg.androidApkSource !== 'github_release'"));
  assert.ok(adminSrc.includes('isValidGithubReleaseUrl'));
  assert.ok(adminSrc.includes('isValidSha256'));
  assert.ok(adminSrc.includes('sizeBytes < 1_000_000'));
  assert.ok(adminSrc.includes('latestVersion: hostedVer'));
  assert.ok(adminSrc.includes('androidVersion: hostedVer'));

  const expectedCert = 'b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3';
  for (const [name, wf] of [
    ['primary workflow', primaryWf],
    ['mirror workflow', mirrorWf],
  ]) {
    assert.ok(wf.includes(expectedCert), `${name} must verify original cert SHA-256`);
    assert.ok(!wf.includes('build_variant=debug'), `${name} must not fall back to debug signing`);
    assert.ok(wf.includes('ANDROID_VERSION_CODE=$((10100 + ${GITHUB_RUN_NUMBER:-1}))'));
  }
  assert.ok(!gradleSrc.includes('signingConfigs.debug'));
  assert.ok(gradleSrc.includes('GradleException'));
});


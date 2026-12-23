import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  INSTALLED_MOBILE_APP_VERSION,
  compareSemver,
  computeAndroidUpdateState,
  computeUniversalUpdateState,
  evaluateAndVerifyPostUpdate,
  getInstalledMobileAppVersion,
  isSelfHostedDefaultUpdateUrl,
  markPendingUpdateVerification,
  normalizeAppVersion,
} from '../src/lib/mobileAppConfig.ts';
import {
  dispatchLocalAppNotification,
  getPushPermissionState,
  requestAppPushPermission,
} from '../src/lib/pushNotificationService.ts';
import {
  applyAppearanceToDocument,
  loadCachedAppearanceSettings,
  resolveAppearanceSettings,
  resolveDerivedThemeTokens,
} from '../src/lib/appearanceTheme.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, '..');

function withMockWindow(mockWin, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = mockWin;
  let result;
  try {
    result = fn();
  } catch (err) {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
    throw err;
  }
  if (result && typeof result.then === 'function') {
    return result.finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    });
  }
  if (prevWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = prevWindow;
  }
  return result;
}

function readApkManifestVersionName(apkPath) {
  const buf = fs.readFileSync(apkPath);
  const target = Buffer.from('AndroidManifest.xml', 'utf8');
  let manifestXmlBuf = null;

  for (let offset = 0; offset <= buf.length - 30; ) {
    const idx = buf.indexOf(0x50, offset);
    if (idx === -1 || idx + 30 > buf.length) break;
    if (buf.readUInt32LE(idx) !== 0x04034b50) {
      offset = idx + 1;
      continue;
    }
    const method = buf.readUInt16LE(idx + 8);
    const compSize = buf.readUInt32LE(idx + 18);
    const nameLen = buf.readUInt16LE(idx + 26);
    const extraLen = buf.readUInt16LE(idx + 28);
    const nameStart = idx + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (nameLen === target.length && buf.subarray(nameStart, nameStart + nameLen).equals(target)) {
      const payload = buf.subarray(dataStart, dataStart + compSize);
      manifestXmlBuf = method === 8 ? zlib.inflateRawSync(payload) : payload;
      break;
    }
    offset = Math.max(idx + 4, dataStart);
  }

  assert.ok(manifestXmlBuf, 'AndroidManifest.xml should exist inside APK');
  const stringCount = manifestXmlBuf.readUInt32LE(16);
  const flags = manifestXmlBuf.readUInt32LE(24);
  const stringsStart = 8 + manifestXmlBuf.readUInt32LE(28);
  const isUtf8 = (flags & 0x100) !== 0;
  const strings = [];

  for (let i = 0; i < stringCount; i++) {
    let pos = stringsStart + manifestXmlBuf.readUInt32LE(36 + i * 4);
    if (isUtf8) {
      let charLen = manifestXmlBuf[pos++];
      if (charLen & 0x80) charLen = ((charLen & 0x7f) << 8) | manifestXmlBuf[pos++];
      let byteLen = manifestXmlBuf[pos++];
      if (byteLen & 0x80) byteLen = ((byteLen & 0x7f) << 8) | manifestXmlBuf[pos++];
      strings.push(manifestXmlBuf.subarray(pos, pos + byteLen).toString('utf8'));
    } else {
      let charLen = manifestXmlBuf.readUInt16LE(pos);
      pos += 2;
      if (charLen & 0x8000) {
        charLen = ((charLen & 0x7fff) << 16) | manifestXmlBuf.readUInt16LE(pos);
        pos += 2;
      }
      strings.push(manifestXmlBuf.subarray(pos, pos + charLen * 2).toString('utf16le'));
    }
  }

  let chunkOffset = 8 + manifestXmlBuf.readUInt32LE(12);
  while (chunkOffset + 8 <= manifestXmlBuf.length) {
    const chunkType = manifestXmlBuf.readUInt16LE(chunkOffset);
    const chunkSize = manifestXmlBuf.readUInt32LE(chunkOffset + 4);
    if (chunkSize < 8) break;
    if (chunkType === 0x0102) {
      const elName = strings[manifestXmlBuf.readUInt32LE(chunkOffset + 20)] || '';
      if (elName === 'manifest') {
        const attrStart = chunkOffset + 16 + manifestXmlBuf.readUInt16LE(chunkOffset + 24);
        const attrSize = manifestXmlBuf.readUInt16LE(chunkOffset + 26);
        const attrCount = manifestXmlBuf.readUInt16LE(chunkOffset + 28);
        for (let a = 0; a < attrCount; a++) {
          const off = attrStart + a * attrSize;
          const attrName = strings[manifestXmlBuf.readUInt32LE(off + 4)] || '';
          if (attrName === 'versionName') {
            const rawVal = manifestXmlBuf.readInt32LE(off + 8);
            const valIdx = manifestXmlBuf.readUInt32LE(off + 16);
            return (rawVal >= 0 ? strings[rawVal] : strings[valIdx]) || '';
          }
        }
      }
    }
    chunkOffset += chunkSize;
  }
  return '';
}

test('semver normalization and comparison handle v-prefixes and multi-segment versions', () => {
  assert.equal(normalizeAppVersion('v1.0.8'), '1.0.8');
  assert.equal(normalizeAppVersion(' 1.1.12 '), '1.1.12');
  assert.equal(normalizeAppVersion('invalid'), '');
  assert.equal(compareSemver('1.0.8', '1.0.7'), 1);
  assert.equal(compareSemver('1.0.7', '1.0.8'), -1);
  assert.equal(compareSemver('1.0.7', 'v1.0.7'), 0);
  assert.equal(compareSemver('1.1.0', '1.0.9'), 1);
});

test('isSelfHostedDefaultUpdateUrl distinguishes relative/default download routes from external URLs', () => {
  assert.equal(isSelfHostedDefaultUpdateUrl(''), true);
  assert.equal(isSelfHostedDefaultUpdateUrl('/download?autodownload=1'), true);
  assert.equal(isSelfHostedDefaultUpdateUrl('/downloads/qismatdraw.apk'), true);
  assert.equal(
    isSelfHostedDefaultUpdateUrl(
      'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app/download?autodownload=1'
    ),
    true
  );
  assert.equal(
    isSelfHostedDefaultUpdateUrl('https://github.com/example/qismatdraw/releases/download/v1.0.9/app.apk'),
    false
  );
});

test('getInstalledMobileAppVersion prioritizes native Android PackageInfo versionName', () => {
  assert.equal(getInstalledMobileAppVersion(), INSTALLED_MOBILE_APP_VERSION);

  const fromNative = withMockWindow(
    {
      QismatNativeUpdater: {
        getInstalledVersionName: () => 'v1.0.7',
      },
    },
    () => getInstalledMobileAppVersion()
  );
  assert.equal(fromNative, '1.0.7');
});

test('computeAndroidUpdateState suppresses phantom update loop when self-hosted APK is older than Firestore', () => {
  const state = withMockWindow(
    {
      location: { origin: 'https://localhost', hostname: 'localhost', protocol: 'https:', port: '' },
      QismatNativeUpdater: { getInstalledVersionName: () => '1.0.7' },
    },
    () =>
      computeAndroidUpdateState({
        androidLatestVersion: '1.0.8',
        androidUpdateUrl:
          'https://ais-pre-bzkt5hn5bllnv6w2g5hnkt-174750283133.europe-west2.run.app/download?autodownload=1',
        serverApkVersion: '1.0.7',
        serverApkUrl: '/downloads/qismatdraw.apk',
        serverConfigChecked: true,
      })
  );

  assert.equal(state.installedVersion, '1.0.7');
  assert.equal(state.hostedApkVersion, '1.0.7');
  assert.equal(state.hasUpdate, false);
  assert.equal(state.staleServerApkMismatch, true);
  assert.equal(state.hasExternalUpdateUrl, false);
});

test('computeAndroidUpdateState suppresses update prompt while serverConfigChecked is false', () => {
  const state = withMockWindow(
    {
      location: { origin: 'https://localhost', hostname: 'localhost', protocol: 'https:', port: '' },
      QismatNativeUpdater: { getInstalledVersionName: () => '1.0.7' },
    },
    () =>
      computeAndroidUpdateState({
        androidLatestVersion: '1.0.8',
        androidUpdateUrl: '/download?autodownload=1',
        serverApkVersion: '',
        serverConfigChecked: false,
      })
  );

  assert.equal(state.hasUpdate, false);
  assert.equal(state.installedVersion, '1.0.7');
});

test('computeAndroidUpdateState enables update when real self-hosted APK or external APK is newer', () => {
  const selfHostedNewer = withMockWindow(
    {
      location: { origin: 'https://localhost', hostname: 'localhost', protocol: 'https:', port: '' },
      QismatNativeUpdater: { getInstalledVersionName: () => '1.0.7' },
    },
    () =>
      computeAndroidUpdateState({
        androidLatestVersion: '1.0.8',
        androidUpdateUrl: '/download?autodownload=1',
        serverApkVersion: '1.0.8',
        serverApkUrl: '/downloads/qismatdraw.apk',
        serverConfigChecked: true,
      })
  );
  assert.equal(selfHostedNewer.hasUpdate, true);
  assert.equal(selfHostedNewer.latestVersion, '1.0.8');
  assert.equal(selfHostedNewer.staleServerApkMismatch, false);

  const externalNewer = withMockWindow(
    {
      location: { origin: 'https://localhost', hostname: 'localhost', protocol: 'https:', port: '' },
      QismatNativeUpdater: { getInstalledVersionName: () => '1.0.8' },
    },
    () =>
      computeAndroidUpdateState({
        androidLatestVersion: '1.0.9',
        androidUpdateUrl: 'https://cdn.example.com/releases/qismatdraw-v1.0.9.apk',
        serverApkVersion: '1.0.7',
        serverApkUrl: '/downloads/qismatdraw.apk',
        serverConfigChecked: true,
      })
  );
  assert.equal(externalNewer.hasUpdate, true);
  assert.equal(externalNewer.latestVersion, '1.0.9');
  assert.equal(externalNewer.hasExternalUpdateUrl, true);
  assert.equal(externalNewer.directApkUrl, 'https://cdn.example.com/releases/qismatdraw-v1.0.9.apk');
});

test('Android wrapper assets, Capacitor config, Gradle, and CI workflows are synchronized', () => {
  const distIndexPath = path.join(rootDir, 'dist', 'index.html');
  const androidPublicDir = path.join(
    rootDir,
    'mobile-wrapper',
    'android',
    'app',
    'src',
    'main',
    'assets',
    'public'
  );
  const androidIndexPath = path.join(androidPublicDir, 'index.html');

  assert.ok(fs.existsSync(distIndexPath), 'dist/index.html must exist');
  assert.ok(fs.existsSync(androidIndexPath), 'Android assets/public/index.html must exist');
  assert.equal(
    fs.readFileSync(androidIndexPath, 'utf8'),
    fs.readFileSync(distIndexPath, 'utf8'),
    'Android assets/public/index.html must match dist/index.html'
  );

  const entries = fs.readdirSync(androidPublicDir);
  for (const forbidden of ['sw.js', 'registerSW.js', 'downloads']) {
    assert.ok(!entries.includes(forbidden), `Android assets/public must not contain ${forbidden}`);
  }
  assert.ok(
    !entries.some((e) => /^workbox-.*\.js$/i.test(e)),
    'Android assets/public must not contain workbox runtime scripts'
  );

  const capConfigJson = JSON.parse(
    fs.readFileSync(
      path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'assets', 'capacitor.config.json'),
      'utf8'
    )
  );
  assert.equal(capConfigJson.appId, 'app.qismatdraw.mobile');
  assert.equal(capConfigJson.server?.androidScheme, 'https');
  assert.equal(capConfigJson.server?.url, undefined);

  const mainActivity = fs.readFileSync(
    path.join(
      rootDir,
      'mobile-wrapper',
      'android',
      'app',
      'src',
      'main',
      'java',
      'app',
      'qismatdraw',
      'mobile',
      'MainActivity.java'
    ),
    'utf8'
  );
  assert.ok(mainActivity.includes('public String getInstalledVersionName()'));
  assert.ok(mainActivity.includes('public long getInstalledVersionCode()'));
  assert.ok(mainActivity.includes('webView.reload()'));
  assert.ok(
    mainActivity.indexOf('webView.addJavascriptInterface(updaterBridge, "QismatNativeUpdater")') <
      mainActivity.indexOf('clearStaleWebViewCacheIfApkUpdated(webView)'),
    'QismatNativeUpdater bridge must be registered before cache-upgrade check'
  );

  const gradleContent = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'build.gradle'),
    'utf8'
  );
  assert.ok(gradleContent.includes('replaceFirst(/^[vV]/, "")'));

  const primaryWorkflow = fs.readFileSync(
    path.join(rootDir, '.github', 'workflows', 'build-android-apk.yml'),
    'utf8'
  );
  const mirrorWorkflow = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'github-actions-build-mobile.yml'),
    'utf8'
  );
  assert.ok(primaryWorkflow.includes('VITE_MOBILE_APP_VERSION:'));
  assert.ok(mirrorWorkflow.includes('VITE_MOBILE_APP_VERSION:'));
});

test('Hosted public/downloads/qismatdraw.apk manifest version matches /api/mobile-app/config', async () => {
  const apkPath = path.join(rootDir, 'public', 'downloads', 'qismatdraw.apk');
  assert.ok(fs.existsSync(apkPath), 'public/downloads/qismatdraw.apk must exist');
  const manifestVersion = readApkManifestVersionName(apkPath);
  assert.ok(normalizeAppVersion(manifestVersion), `Expected valid APK versionName, got ${manifestVersion}`);

  const baseUrl = 'http://127.0.0.1:3000';
  const cfgResp = await fetch(`${baseUrl}/api/mobile-app/config`, {
    headers: { Accept: 'application/json' },
  });
  assert.equal(cfgResp.status, 200);
  const cfgPayload = await cfgResp.json();
  assert.ok(cfgPayload && typeof cfgPayload.config === 'object');
  assert.equal(cfgPayload.config.androidApkAvailable, true);
  if (cfgPayload.config.androidApkSource === 'github_release') {
    assert.ok(
      compareSemver(cfgPayload.config.androidApkVersion, manifestVersion) >= 0,
      `Expected github_release ${cfgPayload.config.androidApkVersion} >= local ${manifestVersion}`
    );
    assert.match(cfgPayload.config.androidApkUrl, /^https:\/\/.+\.apk$/i);
    assert.match(cfgPayload.config.androidApkSha256 || '', /^[a-f0-9]{64}$/i);
  } else {
    assert.equal(cfgPayload.config.androidApkVersion, manifestVersion);
  }
  assert.ok(cfgPayload.config.androidApkSizeBytes > 1_000_000);

  const rangeResp = await fetch(`${baseUrl}/downloads/qismatdraw.apk`, {
    headers: { Range: 'bytes=0-3' },
  });
  assert.ok(rangeResp.status === 200 || rangeResp.status === 206);
  const magic = new Uint8Array(await rangeResp.arrayBuffer());
  assert.equal(magic[0], 0x50);
  assert.equal(magic[1], 0x4b);

  const iosResp = await fetch(`${baseUrl}/downloads/qismatdraw-ios.mobileconfig`);
  assert.equal(iosResp.status, 200);
  const plistText = await iosResp.text();
  assert.ok(plistText.includes('<!DOCTYPE plist'));

  const appearanceResp = await fetch(`${baseUrl}/api/public/appearance`);
  assert.equal(appearanceResp.status, 200);
  const appearancePayload = await appearanceResp.json();
  assert.ok(appearancePayload && typeof appearancePayload === 'object');

  const healthResp = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthResp.status, 200);

  const verResp = await fetch(`${baseUrl}/api/app-version?force=1`, {
    headers: { Accept: 'application/json' },
  });
  assert.equal(verResp.status, 200);
  const verPayload = await verResp.json();
  assert.ok(normalizeAppVersion(verPayload.version), 'Expected valid /api/app-version version');
  assert.ok(normalizeAppVersion(verPayload.androidVersion), 'Expected androidVersion');
  assert.ok(normalizeAppVersion(verPayload.iosVersion), 'Expected iosVersion');
  assert.ok(normalizeAppVersion(verPayload.webVersion), 'Expected webVersion');
  assert.ok(typeof verPayload.webBuildId === 'string' && verPayload.webBuildId.length > 0);
  assert.ok(verPayload.iosAppStoreUrl !== undefined);

  const iosLookupResp = await fetch(
    `${baseUrl}/api/mobile-app/ios-store-lookup?bundleId=app.qismatdraw.mobile`,
    { headers: { Accept: 'application/json' } }
  );
  assert.equal(iosLookupResp.status, 200);
  const iosLookupPayload = await iosLookupResp.json();
  assert.equal(typeof iosLookupPayload.found, 'boolean');
  assert.equal(iosLookupPayload.bundleId, 'app.qismatdraw.mobile');
});

test('computeUniversalUpdateState routes Android via Play Store or verified APK and respects minSupportedVersion', () => {
  const playAvailableState = computeUniversalUpdateState({
    platform: 'android',
    isNativeShell: true,
    isIosDevice: false,
    installedVersion: '1.0.7',
    appRelease: {
      latestVersion: '1.1.0',
      androidVersion: '1.1.0',
      minSupportedVersion: '1.0.8',
      mandatory: false,
      androidChannel: 'play_store_or_apk',
      androidPlayStoreUrl: 'https://play.google.com/store/apps/details?id=app.qismatdraw.mobile',
      releaseNotes: 'Security & performance upgrade',
    },
    playStoreAvailableOnDevice: true,
    installedFromPlayStore: true,
    serverConfigChecked: true,
  });

  assert.equal(playAvailableState.platform, 'android');
  assert.equal(playAvailableState.hasUpdate, true);
  assert.equal(playAvailableState.latestVersion, '1.1.0');
  assert.equal(playAvailableState.isMandatory, true, 'Below minSupportedVersion must force mandatory');
  assert.equal(playAvailableState.canDismissLater, false);
  assert.equal(playAvailableState.destination, 'play_in_app_or_store');

  const verifiedApkState = computeUniversalUpdateState({
    platform: 'android',
    isNativeShell: true,
    isIosDevice: false,
    installedVersion: '1.0.7',
    appRelease: {
      latestVersion: '1.1.0',
      androidVersion: '1.1.0',
      minSupportedVersion: '1.0.0',
      mandatory: false,
      androidChannel: 'verified_apk',
      androidApkUrl: 'https://cdn.example.com/releases/qismatdraw-v1.1.0.apk',
    },
    serverConfigChecked: true,
  });
  assert.equal(verifiedApkState.hasUpdate, true);
  assert.equal(verifiedApkState.destination, 'verified_apk');
  assert.equal(verifiedApkState.canDismissLater, true);
  assert.equal(verifiedApkState.directApkUrl, 'https://cdn.example.com/releases/qismatdraw-v1.1.0.apk');
});

test('computeUniversalUpdateState detects iOS App Store updates and NEVER exposes Android APK URLs to iPhone', () => {
  const iosState = computeUniversalUpdateState({
    platform: 'ios',
    isNativeShell: true,
    isIosDevice: true,
    installedVersion: '1.0.8',
    appRelease: {
      latestVersion: '1.2.0',
      androidVersion: '1.2.0',
      iosVersion: '1.1.5',
      androidApkUrl: 'https://cdn.example.com/qismatdraw-v1.2.0.apk',
      iosAppStoreUrl: 'https://apps.apple.com/app/qismat-draw/id1234567890',
      mandatory: false,
    },
    iosStoreLookup: {
      found: true,
      bundleId: 'app.qismatdraw.mobile',
      version: '1.1.9',
      trackViewUrl: 'https://apps.apple.com/us/app/qismat-draw/id1234567890',
      releaseNotes: 'App Store release',
    },
    serverConfigChecked: true,
  });

  assert.equal(iosState.platform, 'ios');
  assert.equal(iosState.isIosDevice, true);
  assert.equal(iosState.hasUpdate, true);
  assert.equal(iosState.latestVersion, '1.1.9');
  assert.equal(iosState.destination, 'app_store');
  assert.equal(iosState.directApkUrl, '', 'iOS must NEVER receive an Android APK download URL');
  assert.ok(!iosState.updatePageUrl.includes('.apk'));
  assert.ok(iosState.iosAppStoreUrl.startsWith('https://apps.apple.com/'));

  const iosSafariVisitor = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: true,
    installedVersion: '1.0.8',
    appRelease: {
      iosVersion: '1.2.0',
      androidApkUrl: '/downloads/qismatdraw.apk',
      iosAppStoreUrl: 'https://apps.apple.com/app/qismat-draw/id1234567890',
    },
    serverConfigChecked: true,
  });
  assert.equal(iosSafariVisitor.directApkUrl, '', 'iOS Safari visitor must never see APK URL');
});

test('computeUniversalUpdateState detects Web updates via webVersion, webBuildId, or waiting SW without false loops', () => {
  const sameBuild = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: false,
    installedVersion: '1.0.8',
    currentBuildId: 'build_abc_123',
    appRelease: {
      webVersion: '1.0.8',
    },
    appVersionInfo: {
      webVersion: '1.0.8',
      webBuildId: 'build_abc_123',
    },
    swUpdateAvailable: false,
    serverConfigChecked: true,
  });
  assert.equal(sameBuild.hasUpdate, false);

  const newBuild = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: false,
    installedVersion: '1.0.8',
    currentBuildId: 'build_abc_123',
    appRelease: {
      webVersion: '1.0.9',
    },
    appVersionInfo: {
      webVersion: '1.0.9',
      webBuildId: 'build_xyz_999',
    },
    swUpdateAvailable: false,
    serverConfigChecked: true,
  });
  assert.equal(newBuild.hasUpdate, true);
  assert.equal(newBuild.destination, 'web_sw_refresh');
  assert.equal(newBuild.latestVersion, '1.0.9');
  assert.equal(newBuild.webBuildChanged, true);

  const swOnly = computeUniversalUpdateState({
    platform: 'web',
    isNativeShell: false,
    isIosDevice: false,
    installedVersion: '1.0.8',
    currentBuildId: 'build_abc_123',
    appRelease: {
      webVersion: '1.0.8',
    },
    appVersionInfo: {
      webVersion: '1.0.8',
      webBuildId: 'build_abc_123',
    },
    swUpdateAvailable: true,
    serverConfigChecked: true,
  });
  assert.equal(swOnly.hasUpdate, true);
  assert.equal(swOnly.destination, 'web_sw_refresh');
});

test('markPendingUpdateVerification and evaluateAndVerifyPostUpdate confirm upgrades once and suppress repeats', () => {
  const store = new Map();
  const sessStore = new Map();
  const mockStorage = (backing) => ({
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
  });

  withMockWindow(
    {
      localStorage: mockStorage(store),
      sessionStorage: mockStorage(sessStore),
    },
    () => {
      markPendingUpdateVerification({
        targetVersion: '1.1.0',
        previousVersion: '1.0.8',
        platform: 'android',
        publishedReleaseId: 'rel_1_1_0',
      });

      const notYet = evaluateAndVerifyPostUpdate({
        runningVersion: '1.0.8',
        platform: 'android',
      });
      assert.equal(notYet.justVerified, false);
      assert.equal(notYet.verifiedVersion, '1.0.8');

      const upgraded = evaluateAndVerifyPostUpdate({
        runningVersion: '1.1.0',
        platform: 'android',
      });
      assert.equal(upgraded.justVerified, true);
      assert.equal(upgraded.verifiedVersion, '1.1.0');
      assert.equal(upgraded.previousVersion, '1.0.8');

      // Second launch with same version must not re-fire
      const repeatCheck = evaluateAndVerifyPostUpdate({
        runningVersion: '1.1.0',
        platform: 'android',
      });
      assert.equal(repeatCheck.justVerified, false);
    }
  );
});

test('MainActivity enforces APK signing verification, dist/app-version.json exists, and firestore.rules secures appRelease', () => {
  const mainActivity = fs.readFileSync(
    path.join(
      rootDir,
      'mobile-wrapper',
      'android',
      'app',
      'src',
      'main',
      'java',
      'app',
      'qismatdraw',
      'mobile',
      'MainActivity.java'
    ),
    'utf8'
  );
  assert.ok(mainActivity.includes('isVerifiedApkPackage('));
  assert.ok(mainActivity.includes('extractCertSha256Digests('));
  assert.ok(mainActivity.includes('public boolean isPlayStoreInstalled()'));
  assert.ok(mainActivity.includes('public boolean openPlayStorePage('));
  assert.ok(mainActivity.includes('public boolean startPlayInAppUpdate('));

  const manifestXml = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.ok(manifestXml.includes('com.android.vending'), 'AndroidManifest must declare Play Store query visibility');
  assert.ok(manifestXml.includes('android:scheme="market"'), 'AndroidManifest must declare market:// intent query');

  const versionJsonPath = path.join(rootDir, 'dist', 'app-version.json');
  assert.ok(fs.existsSync(versionJsonPath), 'dist/app-version.json must be generated during Vite build');
  const versionMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  assert.ok(normalizeAppVersion(versionMeta.version), 'dist/app-version.json must contain valid version');
  assert.ok(typeof versionMeta.buildId === 'string' && versionMeta.buildId.length > 0);

  const rules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes("settingId == 'appRelease'"));
  assert.ok(rules.includes('match /appUpdateStatuses/{statusId}'));

  assert.ok(mainActivity.includes('public String getNotificationPermissionState()'));
  assert.ok(mainActivity.includes('public String requestNotificationPermission()'));
  assert.ok(mainActivity.includes('public boolean openNotificationSettings()'));
  assert.ok(mainActivity.includes('public boolean showNativeNotification('));
  assert.ok(mainActivity.includes('onRequestPermissionsResult('));
});

test('Push alerts work across Native Android, Web browsers, and embedded iframes', async () => {
  const store = new Map();
  const dispatched = [];
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  // 1. Android Native APK via QismatNativeUpdater (works even without google-services.json)
  const androidRes = await withMockWindow(
    {
      localStorage: mockStorage,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      dispatchEvent: () => true,
      CustomEvent: class CustomEvent {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {},
      },
      QismatNativeUpdater: {
        getNotificationPermissionState: () => 'granted',
        requestNotificationPermission: () => 'granted',
        openNotificationSettings: () => true,
        showNativeNotification: (title, body, tag, url) => {
          dispatched.push({ title, body, tag, url });
          return true;
        },
      },
    },
    async () => {
      const res = await requestAppPushPermission();
      const state = getPushPermissionState();
      const sent = await dispatchLocalAppNotification({
        title: 'Live Draw Starting',
        body: 'Prize draw opens in 5 minutes',
        tag: 'test-native-tag',
        url: '/',
      });
      return { res, state, sent };
    }
  );
  assert.equal(androidRes.res.ok, true);
  assert.equal(androidRes.res.state, 'granted');
  assert.equal(androidRes.state, 'granted');
  assert.equal(androidRes.sent, true);
  assert.ok(dispatched.some((n) => n.title === 'Live Draw Starting'));

  // 2. Web browser inside iframe where permission prompt is blocked
  store.clear();
  const iframeBlockedRes = await withMockWindow(
    {
      localStorage: mockStorage,
      self: { id: 'child' },
      top: { id: 'parent' },
      dispatchEvent: () => true,
      CustomEvent: class CustomEvent {},
      Notification: Object.assign(
        function FakeNotification() {},
        {
          permission: 'denied',
          requestPermission: async () => 'denied',
        }
      ),
    },
    () => requestAppPushPermission()
  );
  assert.equal(iframeBlockedRes.ok, false);
  assert.equal(iframeBlockedRes.needsNewTab, true);

  // 3. Top-level Web browser granting notification permission
  store.clear();
  let webNotifTitle = '';
  const webGrantRes = await withMockWindow(
    {
      localStorage: mockStorage,
      self: null,
      top: null,
      dispatchEvent: () => true,
      CustomEvent: class CustomEvent {},
      Notification: Object.assign(
        function FakeNotification(title) {
          webNotifTitle = title;
        },
        {
          permission: 'default',
          requestPermission: async function () {
            this.permission = 'granted';
            return 'granted';
          },
        }
      ),
    },
    () => requestAppPushPermission()
  );
  assert.equal(webGrantRes.ok, true);
  assert.equal(webGrantRes.state, 'granted');
  assert.equal(webNotifTitle, 'QismatDraw Alerts Enabled');

  // 3b. Returning from Android OS Notification Settings after prior denial reflects granted immediately
  store.set('qismatdraw_push_enabled', '0');
  const recoveredState = withMockWindow(
    {
      localStorage: mockStorage,
      QismatNativeUpdater: {
        getNotificationPermissionState: () => 'granted',
      },
    },
    () => getPushPermissionState()
  );
  assert.equal(recoveredState, 'granted');

  // 4. Live backend /api/push/register accepts both web & android tokens
  const baseUrl = 'http://127.0.0.1:3000';
  const webRegResp = await fetch(`${baseUrl}/api/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: 'web-browser-test-verification-001',
      platform: 'web',
    }),
  });
  assert.equal(webRegResp.status, 200);
  const webRegJson = await webRegResp.json();
  assert.equal(webRegJson.ok, true);
  assert.equal(webRegJson.platform, 'web');

  const androidRegResp = await fetch(`${baseUrl}/api/push/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: 'android-native-test-verification-001',
      platform: 'android',
    }),
  });
  assert.equal(androidRegResp.status, 200);
  const androidRegJson = await androidRegResp.json();
  assert.equal(androidRegJson.ok, true);
  assert.equal(androidRegJson.platform, 'android');
});

test('Dynamic Admin theme applies CSS variables, PKR price tokens, fonts, and Android native SharedPreferences sync', () => {
  const customAppearance = resolveAppearanceSettings({
    ticketPriceColor: '#FCD34D',
    buyButtonColor: '#065F46',
    ticketPriceFontFamily: 'serif',
    ticketPriceFontWeight: 'extrabold',
    ticketPriceItalic: true,
    ticketPriceSize: 'large',
    appFontStyle: 'outfit',
  });
  const tokens = resolveDerivedThemeTokens(customAppearance);
  assert.equal(tokens.buyButtonBg, '#065F46');
  assert.equal(tokens.statusBarColor, '#065F46');
  assert.equal(tokens.ticketPriceColor, '#FCD34D');
  assert.equal(tokens.ticketPriceStyle, 'italic');
  assert.equal(tokens.ticketPriceWeight, '800');

  const cssProps = new Map();
  const rootDataset = {};
  let metaThemeColor = '';
  const nativePayloads = [];
  const statusBarCalls = [];

  const prevDoc = globalThis.document;
  globalThis.document = {
    documentElement: {
      dataset: rootDataset,
      style: {
        setProperty: (k, v) => cssProps.set(k, v),
      },
    },
    querySelector: (sel) =>
      sel === 'meta[name="theme-color"]'
        ? { setAttribute: (_attr, val) => { metaThemeColor = val; } }
        : null,
  };

  try {
    withMockWindow(
      {
        Capacitor: {
          isNativePlatform: () => true,
          Plugins: {
            StatusBar: {
              setBackgroundColor: async (opts) => { statusBarCalls.push(opts); },
              setStyle: async (opts) => { statusBarCalls.push(opts); },
            },
          },
        },
        QismatNativeUpdater: {
          syncThemeConfig: (jsonStr) => {
            nativePayloads.push(JSON.parse(jsonStr));
            return true;
          },
          getCachedThemeConfig: () =>
            JSON.stringify({
              ticketPriceColor: '#34D399',
              buyButtonColor: '#DC2626',
              appFontStyle: 'editorial',
            }),
        },
      },
      () => {
        applyAppearanceToDocument(customAppearance, {
          updatedAtMs: 1734500000000,
          firestoreRestUrl: 'https://firestore.googleapis.com/v1/projects/demo/databases/(default)/documents/settings/paymentConfig',
          appearanceApiUrl: 'https://qismatdraw.ai.studio/api/public/appearance',
        });

        const nativeCached = loadCachedAppearanceSettings();
        assert.equal(nativeCached?.buyButtonColor, '#DC2626');
        assert.equal(nativeCached?.ticketPriceColor, '#34D399');
        assert.equal(nativeCached?.appFontStyle, 'editorial');
      }
    );
  } finally {
    if (prevDoc === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDoc;
    }
  }

  assert.equal(rootDataset.appFont, 'outfit');
  assert.equal(cssProps.get('--qd-buy-btn'), '#065F46');
  assert.equal(cssProps.get('--qd-price-color'), '#FCD34D');
  assert.equal(cssProps.get('--qd-price-weight'), '800');
  assert.equal(cssProps.get('--qd-price-style'), 'italic');
  assert.equal(metaThemeColor, '#065F46');
  assert.ok(statusBarCalls.some((c) => c.color === '#065F46'));
  assert.equal(nativePayloads.length, 1);
  assert.equal(nativePayloads[0].statusBarColor, '#065F46');
  assert.equal(nativePayloads[0].ticketPriceColor, '#FCD34D');
  assert.equal(nativePayloads[0].appearanceApiUrl, 'https://qismatdraw.ai.studio/api/public/appearance');
});

test('Android native shell contains zero hardcoded theme hexes and wires resume/theme sync hooks', () => {
  const mainActivity = fs.readFileSync(
    path.join(
      rootDir,
      'mobile-wrapper',
      'android',
      'app',
      'src',
      'main',
      'java',
      'app',
      'qismatdraw',
      'mobile',
      'MainActivity.java'
    ),
    'utf8'
  );
  const stylesXml = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'res', 'values', 'styles.xml'),
    'utf8'
  );
  const capJson = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'assets', 'capacitor.config.json'),
    'utf8'
  );
  const capJs = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'capacitor.config.js'),
    'utf8'
  );

  for (const hex of ['#04145E', '#0B227A', '#312ECB', '#2522B4']) {
    assert.ok(!mainActivity.includes(hex), `MainActivity.java must not hardcode ${hex}`);
    assert.ok(!stylesXml.includes(hex), `styles.xml must not hardcode ${hex}`);
    assert.ok(!capJson.includes(hex), `capacitor.config.json must not hardcode ${hex}`);
    assert.ok(!capJs.includes(hex), `capacitor.config.js must not hardcode ${hex}`);
  }

  assert.ok(mainActivity.includes('public boolean syncThemeConfig(String themeJson)'));
  assert.ok(mainActivity.includes('public String getCachedThemeConfig()'));
  assert.ok(mainActivity.includes('fetchLatestThemeFromServerAsync()'));
  assert.ok(mainActivity.includes('__onQismatNativeAppResume'));
  assert.ok(mainActivity.includes('__onQismatNativeThemeSynced'));
});




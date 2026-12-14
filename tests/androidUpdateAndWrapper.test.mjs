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
  getInstalledMobileAppVersion,
  isSelfHostedDefaultUpdateUrl,
  normalizeAppVersion,
} from '../src/lib/mobileAppConfig.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, '..');

function withMockWindow(mockWin, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = mockWin;
  try {
    return fn();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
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
  assert.equal(cfgPayload.config.androidApkVersion, manifestVersion);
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
});

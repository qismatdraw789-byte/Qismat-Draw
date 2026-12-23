import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLATFORM_BUILD_PREREQUISITES,
  bumpPatchSemver,
  compareBuildSemver,
  createReleaseBatchId,
  isSafeReleaseBatchId,
  isSafeSemver,
  normalizeBuildSemver,
  normalizePlatformManifestSummary,
  normalizeReleaseBatchId,
  resolveNextAndroidVersion,
} from '../src/lib/releaseBatch.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('releaseBatch validates semver and rejects unsafe release batch IDs', () => {
  assert.equal(normalizeBuildSemver('v1.0.9'), '1.0.9');
  assert.equal(normalizeBuildSemver(' 1.2.3 '), '1.2.3');
  assert.equal(isSafeSemver('1.0.9'), true);
  assert.equal(isSafeSemver('1.0.9-beta'), false);
  assert.equal(isSafeSemver('1.0;rm -rf /'), false);

  assert.equal(normalizeReleaseBatchId('batch-1.0.9-1797954000-ab12cd34'), 'batch-1.0.9-1797954000-ab12cd34');
  assert.equal(isSafeReleaseBatchId('auto-android-1.0.9-26-aa3626d1a52b'), true);
  assert.equal(isSafeReleaseBatchId('ab'), false, 'Batch ID shorter than 3 chars must be rejected');
  assert.equal(isSafeReleaseBatchId('../escape'), false, 'Path traversal must be rejected');
  assert.equal(isSafeReleaseBatchId('bad;id'), false, 'Shell metacharacters must be rejected');
  assert.equal(isSafeReleaseBatchId('has space'), false, 'Whitespace must be rejected');
  assert.equal(isSafeReleaseBatchId('-leading-dash'), false, 'Leading punctuation must be rejected');
  assert.equal(isSafeReleaseBatchId('a'.repeat(65)), false, 'Overlong batch ID must be rejected');

  const generated = createReleaseBatchId('v1.0.9', 1797954000000, 'AB-12!cd');
  assert.equal(generated, 'batch-1.0.9-1797954000-ab12cd');
  assert.equal(isSafeReleaseBatchId(generated), true);
});

test('normalizePlatformManifestSummary never reports native iOS as published without real artifact or upload', () => {
  const blocked = normalizePlatformManifestSummary({
    platform: 'ios',
    releaseBatchId: 'batch-1.0.9-1-abc',
    version: '1.0.9',
    status: 'succeeded',
    nativeArtifactPublished: true,
    missingPrerequisites: ['APPLE_TEAM_ID', 'IOS_CERTIFICATE_P12_BASE64'],
  });
  assert.equal(blocked.status, 'blocked_missing_credentials');
  assert.equal(blocked.nativeArtifactPublished, false);
  assert.ok(blocked.note?.includes('APPLE_TEAM_ID'));

  const fakeSuccess = normalizePlatformManifestSummary({
    platform: 'ios',
    releaseBatchId: 'batch-1.0.9-1-abc',
    version: '1.0.9',
    status: 'succeeded',
    nativeArtifactPublished: false,
  });
  assert.equal(fakeSuccess.status, 'blocked_missing_credentials');
  assert.equal(fakeSuccess.nativeArtifactPublished, false);

  const realArtifact = normalizePlatformManifestSummary({
    platform: 'ios',
    releaseBatchId: 'batch-1.0.9-1-abc',
    version: '1.0.9',
    buildNumber: 10127,
    status: 'succeeded',
    nativeArtifactPublished: true,
    artifactFilename: 'qismatdraw.ipa',
    artifactSha256: 'deadbeef',
  });
  assert.equal(realArtifact.status, 'succeeded');
  assert.equal(realArtifact.nativeArtifactPublished, true);
  assert.equal(realArtifact.artifactFilename, 'qismatdraw.ipa');
});

test('PLATFORM_BUILD_PREREQUISITES lists variable names only and covers Android, iOS, and orchestration', () => {
  const ids = PLATFORM_BUILD_PREREQUISITES.map((g) => g.id);
  assert.deepEqual(ids, [
    'github_orchestration',
    'android_signing',
    'ios_signing',
    'ios_testflight',
    'google_play',
  ]);
  for (const group of PLATFORM_BUILD_PREREQUISITES) {
    assert.ok(group.variableNames.length > 0);
    for (const name of group.variableNames) {
      assert.match(name, /^[A-Z0-9_]+$/);
    }
  }
});

test('Android workflow preserves signing/release pipeline and adds safe release_batch_id support', () => {
  const wf = fs.readFileSync(
    path.join(rootDir, '.github', 'workflows', 'build-android-apk.yml'),
    'utf8'
  );
  assert.ok(wf.includes('b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3'));
  assert.ok(wf.includes(':app:assembleRelease :app:bundleRelease'));
  assert.ok(wf.includes('apksigner'));
  assert.ok(wf.includes('aapt2'));
  assert.ok(wf.includes('Publish verified GitHub Release'));
  assert.ok(!wf.includes('build_variant=debug'));

  assert.ok(wf.includes('release_batch_id:'));
  assert.ok(wf.includes('^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$'));
  assert.ok(wf.includes('releaseBatchId: process.env.RESOLVED_RELEASE_BATCH_ID'));
});

test('iOS macOS workflow fails fast when Apple secrets are missing and cleans up signing material', () => {
  const wf = fs.readFileSync(
    path.join(rootDir, '.github', 'workflows', 'build-ios-ipa.yml'),
    'utf8'
  );
  assert.ok(wf.includes('runs-on: macos-latest'));
  assert.ok(wf.includes('workflow_dispatch:'));
  assert.ok(!wf.includes('\n  push:\n'), 'iOS workflow must not auto-run on push while secrets are missing');
  assert.ok(wf.includes('blocked_missing_credentials'));
  assert.ok(wf.includes('nativeIosPublished: false'));
  assert.ok(wf.includes('APPLE_TEAM_ID'));
  assert.ok(wf.includes('IOS_CERTIFICATE_P12_BASE64'));
  assert.ok(wf.includes('IOS_CERTIFICATE_PASSWORD'));
  assert.ok(wf.includes('IOS_PROVISIONING_PROFILE_BASE64'));
  assert.ok(wf.includes('APP_STORE_CONNECT_API_KEY_ID'));
  assert.ok(wf.includes('APP_STORE_CONNECT_ISSUER_ID'));
  assert.ok(wf.includes('APP_STORE_CONNECT_API_PRIVATE_KEY'));
  assert.ok(wf.includes('release_batch_id:'));
  assert.ok(wf.includes('^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$'));
  assert.ok(wf.includes('BUILD_NUMBER=$((10100 + RUN_NUM))'));
  assert.ok(wf.includes('codesign --verify --deep --strict'));
  assert.ok(wf.includes('app.qismatdraw.mobile'));
  assert.ok(wf.includes('if: always()'));
  assert.ok(wf.includes('security delete-keychain'));
  assert.ok(!wf.includes('ANDROID_KEYSTORE_BASE64'), 'iOS workflow must not reference Android keystore');
});

test('AdminDashboard clarifies Web/PWA live settings while preserving Update App and Save Payment Settings', () => {
  const adminSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AdminDashboard.tsx'),
    'utf8'
  );
  assert.ok(adminSrc.includes('Settings live automatically'));
  assert.ok(adminSrc.includes("'Update App'"));
  assert.ok(adminSrc.includes('Save Payment Settings'));
  assert.ok(adminSrc.includes('Native iOS IPA not published'));
});

test('automatic Android versioning bumps patch strictly above package.json, hosted APK, and GitHub tags', () => {
  assert.equal(compareBuildSemver('1.0.10', '1.0.9'), 1);
  assert.equal(compareBuildSemver('1.0.9', '1.0.9'), 0);
  assert.equal(compareBuildSemver('1.0.9', '1.0.10'), -1);

  assert.equal(bumpPatchSemver('1.0.9'), '1.0.10');
  assert.equal(bumpPatchSemver('1.0.99'), '1.0.100');
  assert.throws(() => bumpPatchSemver('invalid'));

  assert.equal(resolveNextAndroidVersion({ baseVersion: '1.0.9', knownVersions: [] }), '1.0.10');
  assert.equal(
    resolveNextAndroidVersion({ baseVersion: '1.0.9', knownVersions: ['1.0.9'] }),
    '1.0.10'
  );
  assert.equal(
    resolveNextAndroidVersion({ baseVersion: '1.0.9', knownVersions: ['1.0.9', '1.0.10'] }),
    '1.0.11'
  );
  assert.equal(
    resolveNextAndroidVersion({ baseVersion: '1.1.0', knownVersions: ['1.0.9', '1.0.12'] }),
    '1.1.0'
  );
  assert.equal(
    resolveNextAndroidVersion({ baseVersion: '1.1.0', knownVersions: ['1.0.9', '1.1.0'] }),
    '1.1.1'
  );

  const androidWf = fs.readFileSync(
    path.join(rootDir, '.github', 'workflows', 'build-android-apk.yml'),
    'utf8'
  );
  assert.ok(androidWf.includes('releases?per_page=30'));
  assert.ok(androidWf.includes('select(.draft == false) | .tag_name'));
  assert.ok(androidWf.includes('tag[2] + 1'), 'Workflow must auto-increment patch version strictly above latest non-draft GitHub release');
  assert.ok(androidWf.includes("versionName='${RESOLVED_VERSION}'"));
  assert.ok(androidWf.includes("versionCode='${VERSION_CODE}'"));
  assert.ok(androidWf.includes("name='app.qismatdraw.mobile'"));
  assert.ok(androidWf.includes('b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3'));
  assert.ok(androidWf.includes('ANDROID_VERSION_CODE=$((10100 + ${GITHUB_RUN_NUMBER:-1}))'));

  const mainActivity = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'java', 'app', 'qismatdraw', 'mobile', 'MainActivity.java'),
    'utf8'
  );
  assert.ok(mainActivity.includes('conn.setRequestProperty("Accept-Encoding", "identity")'));
  assert.ok(mainActivity.includes('ClipData.newRawUri'));
  assert.ok(mainActivity.includes('grantUriPermission('));
  assert.ok(mainActivity.includes('runOnUiThread(() -> launchApkInstaller(apk))'));
  assert.ok(mainActivity.includes('isGithubOrCdnUrl'));
  assert.ok(mainActivity.includes('ZipFile zipFile = new java.util.zip.ZipFile(apkFile)'));
  assert.ok(mainActivity.includes('receivedBytes != totalBytes'));
  assert.ok(mainActivity.includes('.githubusercontent.com'));
  assert.ok(mainActivity.includes('PackageInstaller.Session'));
  assert.ok(mainActivity.includes('protected void onNewIntent(Intent intent)'));
  assert.ok(mainActivity.includes('ACTION_INSTALL_STATUS'));
  assert.ok(mainActivity.includes('session.fsync(out)'));
  assert.ok(mainActivity.includes('launchApkInstallerViaFileProvider'));

  const filePathsXml = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml'),
    'utf8'
  );
  assert.ok(
    filePathsXml.indexOf('apk_updates') < filePathsXml.indexOf('my_cache_images'),
    'file_paths.xml must declare apk_updates before wildcard cache-path'
  );

  const manifestXml = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.ok(
    manifestXml.includes('application/vnd.android.package-archive'),
    'AndroidManifest.xml must declare package-archive installer queries for Android 11+'
  );

  const promptSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AppUpdatePrompt.tsx'),
    'utf8'
  );
  assert.ok(promptSrc.includes('Update Available'));
  assert.ok(promptSrc.includes('Update Now'));
});

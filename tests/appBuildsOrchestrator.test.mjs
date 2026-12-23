import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AppBuildsOrchestrator,
  resolveGithubBuildConfig,
  toPublicConfigSummary,
} from '../server/appBuildsOrchestrator.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function makeTempStorePath(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, filePath: path.join(dir, 'app-build-batches.json') };
}

function makeJsonResponse(status, body) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('resolveGithubBuildConfig rejects MY_ placeholders and never leaks token in public summary', () => {
  const unconfigured = resolveGithubBuildConfig({
    GITHUB_TOKEN: 'MY_GITHUB_TOKEN',
    GITHUB_REPO_OWNER: 'qismatdraw789-byte',
    GITHUB_REPO_NAME: 'Qismat-Draw',
  });
  assert.equal(unconfigured.configured, false);
  assert.deepEqual(unconfigured.missingPrerequisites, ['GITHUB_TOKEN']);

  const configured = resolveGithubBuildConfig({
    GITHUB_TOKEN: 'test-token-value-12345',
    GITHUB_REPO_OWNER: 'qismatdraw789-byte',
    GITHUB_REPO_NAME: 'Qismat-Draw',
    GITHUB_BUILD_REF: 'main',
  });
  assert.equal(configured.configured, true);
  const summary = toPublicConfigSummary(configured);
  assert.equal(summary.hasGithubToken, true);
  assert.ok(!JSON.stringify(summary).includes('test-token-value-12345'));

  const badRef = resolveGithubBuildConfig({
    GITHUB_TOKEN: 'test-token-value-12345',
    GITHUB_BUILD_REF: '../evil',
  });
  assert.equal(badRef.ref, 'main');
});

test('orchestrator fails closed with 503 when GITHUB_TOKEN is missing', async () => {
  const { dir, filePath } = makeTempStorePath('qd-builds-unconf-');
  try {
    let fetchCalls = 0;
    const orch = new AppBuildsOrchestrator({
      storeFilePath: filePath,
      readDefaultVersion: () => '1.0.9',
      env: { GITHUB_TOKEN: '' },
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse(204, null);
      },
    });

    const status = await orch.getStatus(true);
    assert.equal(status.ok, true);
    assert.equal(status.configured, false);
    assert.deepEqual(status.missingPrerequisites, ['GITHUB_TOKEN']);
    assert.equal(status.activeBatch, null);

    const trigger = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(trigger.ok, false);
    assert.equal(trigger.status, 503);
    assert.equal(fetchCalls, 0, 'Must never call GitHub when unconfigured');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('triggerAll dispatches Android and iOS with matching batch ID and prevents duplicate concurrent builds', async () => {
  const { dir, filePath } = makeTempStorePath('qd-builds-trigger-');
  try {
    const dispatched = [];
    const fixedNow = Date.parse('2026-12-22T16:00:00.000Z');
    const orch = new AppBuildsOrchestrator({
      storeFilePath: filePath,
      readDefaultVersion: () => '1.0.9',
      now: () => fixedNow,
      env: {
        GITHUB_TOKEN: 'gh-test-secret-do-not-leak',
        GITHUB_REPO_OWNER: 'qismatdraw789-byte',
        GITHUB_REPO_NAME: 'Qismat-Draw',
        GITHUB_BUILD_REF: 'main',
      },
      fetchImpl: async (url, init) => {
        const u = String(url);
        assert.ok(u.startsWith('https://api.github.com/'), `Unexpected host: ${u}`);
        if (init?.method === 'POST' && u.includes('/dispatches')) {
          dispatched.push({ url: u, body: JSON.parse(String(init.body)) });
          return makeJsonResponse(204, null);
        }
        return makeJsonResponse(200, { workflow_runs: [] });
      },
    });

    // Reject invalid semver
    const badVer = await orch.triggerAll({
      version: '1.0.9;whoami',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(badVer.ok, false);
    assert.equal(badVer.status, 400);

    // Trigger valid batch
    const first = await orch.triggerAll({
      version: 'v1.0.9',
      exportMethod: 'app-store',
      uploadToTestflight: false,
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(first.ok, true);
    assert.equal(first.status, 202);
    assert.equal(dispatched.length, 2);

    const androidCall = dispatched.find((d) => d.url.includes('build-android-apk.yml'));
    const iosCall = dispatched.find((d) => d.url.includes('build-ios-ipa.yml'));
    assert.ok(androidCall && iosCall);
    assert.equal(androidCall.body.inputs.release_batch_id, first.batch.batchId);
    assert.equal(iosCall.body.inputs.release_batch_id, first.batch.batchId);
    assert.equal(androidCall.body.inputs.version_name, '1.0.9');
    assert.equal(iosCall.body.inputs.version_name, '1.0.9');
    assert.equal(iosCall.body.inputs.export_method, 'app-store');

    // Duplicate click blocked with 409 Conflict
    const second = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(second.ok, false);
    assert.equal(second.status, 409);
    assert.equal(dispatched.length, 2, 'Must not dispatch duplicate workflows');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('polling downgrades fake iOS success without signed IPA artifact and detects blocked Apple credentials', async () => {
  const { dir, filePath } = makeTempStorePath('qd-builds-ios-');
  try {
    let nowMs = Date.parse('2026-12-22T16:00:00.000Z');
    let iosMode = 'missing_artifact'; // then 'blocked_creds', then 'genuine_ipa'
    let androidRunId = 1001;
    let iosRunId = 2001;

    const orch = new AppBuildsOrchestrator({
      storeFilePath: filePath,
      readDefaultVersion: () => '1.0.9',
      now: () => nowMs,
      pollCooldownMs: 0,
      env: {
        GITHUB_TOKEN: 'gh-test-token',
        GITHUB_REPO_OWNER: 'qismatdraw789-byte',
        GITHUB_REPO_NAME: 'Qismat-Draw',
      },
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST' && u.includes('/dispatches')) {
          return makeJsonResponse(204, null);
        }
        if (u.includes('build-android-apk.yml/runs')) {
          return makeJsonResponse(200, {
            workflow_runs: [
              {
                id: androidRunId,
                run_number: 27,
                status: 'completed',
                conclusion: 'success',
                html_url: `https://github.com/qismatdraw789-byte/Qismat-Draw/actions/runs/${androidRunId}`,
                created_at: new Date(nowMs).toISOString(),
                updated_at: new Date(nowMs + 1000).toISOString(),
                event: 'workflow_dispatch',
              },
            ],
          });
        }
        if (u.includes('build-ios-ipa.yml/runs')) {
          return makeJsonResponse(200, {
            workflow_runs: [
              {
                id: iosRunId,
                run_number: 5,
                status: 'completed',
                conclusion: iosMode === 'blocked_creds' ? 'failure' : 'success',
                html_url: `https://github.com/qismatdraw789-byte/Qismat-Draw/actions/runs/${iosRunId}`,
                created_at: new Date(nowMs).toISOString(),
                updated_at: new Date(nowMs + 1000).toISOString(),
                event: 'workflow_dispatch',
              },
            ],
          });
        }
        if (u.includes(`/runs/${androidRunId}/jobs`)) {
          return makeJsonResponse(200, {
            jobs: [{ id: 1, name: 'Build Android', status: 'completed', conclusion: 'success', started_at: new Date(nowMs).toISOString(), completed_at: new Date(nowMs + 1000).toISOString(), steps: [] }],
          });
        }
        if (u.includes(`/runs/${androidRunId}/artifacts`)) {
          return makeJsonResponse(200, {
            artifacts: [{ id: 11, name: 'qismatdraw-android-apk', size_in_bytes: 22493255, expired: false }],
          });
        }
        if (u.includes(`/runs/${iosRunId}/jobs`)) {
          return makeJsonResponse(200, {
            jobs: [
              {
                id: 2,
                name: 'Build iOS',
                status: 'completed',
                conclusion: iosMode === 'blocked_creds' ? 'failure' : 'success',
                started_at: new Date(nowMs).toISOString(),
                completed_at: new Date(nowMs + 1000).toISOString(),
                steps:
                  iosMode === 'blocked_creds'
                    ? [
                        {
                          name: 'Verify Apple signing credentials (refuse unsigned or fabricated builds)',
                          status: 'completed',
                          conclusion: 'failure',
                          number: 3,
                        },
                      ]
                    : [],
              },
            ],
          });
        }
        if (u.includes(`/runs/${iosRunId}/artifacts`)) {
          return makeJsonResponse(200, {
            artifacts:
              iosMode === 'genuine_ipa'
                ? [{ id: 22, name: 'qismatdraw-ios-ipa', size_in_bytes: 18500000, expired: false }]
                : [],
          });
        }
        return makeJsonResponse(404, {});
      },
    });

    // Case 1: iOS concludes success WITHOUT signed IPA -> downgraded to failed
    const t1 = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(t1.ok, true);
    const s1 = await orch.getBatchById(t1.batch.batchId, true);
    assert.equal(s1.ok, true);
    assert.equal(s1.batch.platforms.android.status, 'succeeded');
    assert.equal(s1.batch.platforms.ios.status, 'failed');
    assert.equal(s1.batch.platforms.ios.nativeArtifactPublished, false);
    assert.equal(s1.batch.platforms.ios.artifactVerified, false);
    assert.equal(s1.batch.overallStatus, 'partial');

    // Case 2: Invalid batch ID rejected cleanly
    const badId = await orch.getBatchById('../secret', true);
    assert.equal(badId.ok, false);
    assert.equal(badId.status, 400);

    // Case 3: iOS blocked by missing Apple signing secrets
    iosMode = 'blocked_creds';
    androidRunId += 1;
    iosRunId += 1;
    nowMs += 60_000;
    const t2 = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(t2.ok, true);
    const s2 = await orch.getBatchById(t2.batch.batchId, true);
    assert.equal(s2.ok, true);
    assert.equal(s2.batch.platforms.ios.status, 'blocked_missing_credentials');
    assert.equal(s2.batch.platforms.ios.nativeArtifactPublished, false);
    assert.ok(s2.batch.platforms.ios.missingPrerequisites?.includes('APPLE_TEAM_ID'));

    // Case 4: Genuine signed IPA verified -> succeeded
    iosMode = 'genuine_ipa';
    androidRunId += 1;
    iosRunId += 1;
    nowMs += 60_000;
    const t3 = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(t3.ok, true);
    const s3 = await orch.getBatchById(t3.batch.batchId, true);
    assert.equal(s3.ok, true);
    assert.equal(s3.batch.platforms.ios.status, 'succeeded');
    assert.equal(s3.batch.platforms.ios.artifactVerified, true);
    assert.equal(s3.batch.platforms.ios.nativeArtifactPublished, true);
    assert.equal(s3.batch.overallStatus, 'succeeded');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('separate Android and iPhone triggers dispatch independently with per-platform duplicate locks', async () => {
  const { dir, filePath } = makeTempStorePath('qd-builds-separate-');
  try {
    const dispatched = [];
    let nowMs = Date.parse('2026-12-23T09:00:00.000Z');
    const orch = new AppBuildsOrchestrator({
      storeFilePath: filePath,
      readDefaultVersion: () => '1.0.9',
      now: () => nowMs,
      pollCooldownMs: 0,
      env: {
        GITHUB_TOKEN: 'gh-test-token-sep',
        GITHUB_REPO_OWNER: 'qismatdraw789-byte',
        GITHUB_REPO_NAME: 'Qismat-Draw',
      },
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST' && u.includes('/dispatches')) {
          dispatched.push({ url: u, body: JSON.parse(String(init.body)) });
          return makeJsonResponse(204, null);
        }
        return makeJsonResponse(200, { workflow_runs: [] });
      },
    });

    // Reject invalid platform input
    const badPlat = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['windows'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(badPlat.ok, false);
    assert.equal(badPlat.status, 400);

    // 1. Trigger Android ONLY
    const androidRes = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['android'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(androidRes.ok, true);
    assert.equal(dispatched.length, 1);
    assert.ok(dispatched[0].url.includes('build-android-apk.yml'));
    assert.deepEqual(androidRes.batch.requestedPlatforms, ['android']);
    assert.equal(androidRes.batch.platforms.android.status, 'queued');
    assert.equal(androidRes.batch.platforms.ios.status, 'idle');

    // Duplicate Android trigger blocked with 409
    const dupAndroid = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['android'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(dupAndroid.ok, false);
    assert.equal(dupAndroid.status, 409);

    // Separate iPhone trigger IS allowed while Android is running!
    nowMs += 1000;
    const iosRes = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['iphone'],
      exportMethod: 'app-store',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(iosRes.ok, true);
    assert.equal(dispatched.length, 2);
    assert.ok(dispatched[1].url.includes('build-ios-ipa.yml'));
    assert.deepEqual(iosRes.batch.requestedPlatforms, ['ios']);
    assert.equal(iosRes.batch.platforms.android.status, 'idle');
    assert.equal(iosRes.batch.platforms.ios.status, 'queued');

    // Duplicate iPhone trigger blocked with 409
    const dupIos = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['ios'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(dupIos.ok, false);
    assert.equal(dupIos.status, 409);

    // Combined trigger blocked with 409 while either platform is active
    const blockedAll = await orch.triggerAll({
      version: '1.0.9',
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(blockedAll.ok, false);
    assert.equal(blockedAll.status, 409);

    // Status exposes both independent active batches & per-platform states
    const status = await orch.getStatus(false);
    assert.equal(status.activeAndroidBatch?.batchId, androidRes.batch.batchId);
    assert.equal(status.activeIosBatch?.batchId, iosRes.batch.batchId);
    assert.equal(status.latestAndroidState?.status, 'queued');
    assert.equal(status.latestIosState?.status, 'queued');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server.ts registers all admin-only build routes in safe order and UI preserves existing controls', () => {
  const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  const helperIdx = serverSrc.indexOf('const handleAdminBuildTrigger');
  const triggerIdx = serverSrc.indexOf("app.post('/api/builds/trigger-all'");
  const androidIdx = serverSrc.indexOf("app.post('/api/builds/trigger-android'");
  const iosIdx = serverSrc.indexOf("app.post('/api/builds/trigger-ios'");
  const statusIdx = serverSrc.indexOf("app.get('/api/builds/status'");
  const detailIdx = serverSrc.indexOf("app.get('/api/builds/:batchId'");
  assert.ok(helperIdx > 0, 'Shared admin build trigger helper must exist');
  assert.ok(triggerIdx > 0, 'POST /api/builds/trigger-all must exist');
  assert.ok(androidIdx > 0, 'POST /api/builds/trigger-android must exist');
  assert.ok(iosIdx > 0, 'POST /api/builds/trigger-ios must exist');
  assert.ok(statusIdx > 0, 'GET /api/builds/status must exist');
  assert.ok(detailIdx > 0, 'GET /api/builds/:batchId must exist');
  assert.ok(statusIdx < detailIdx, '/api/builds/status must be registered before /api/builds/:batchId');

  // Ensure helper + status + detail routes check verifyBootstrappedAdminRequest and no wildcard CORS
  const buildsBlock = serverSrc.slice(helperIdx, detailIdx + 600);
  const authChecks = buildsBlock.match(/verifyBootstrappedAdminRequest\(req\)/g) || [];
  assert.equal(authChecks.length, 3, 'All build routes must enforce admin authentication');
  assert.ok(!buildsBlock.includes('Access-Control-Allow-Origin'), 'No wildcard CORS on admin build endpoints');

  const panelSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'BuildAllAppsPanel.tsx'),
    'utf8'
  );
  assert.ok(panelSrc.includes("'Build App'"));
  assert.ok(panelSrc.includes('Build & Update iPhone'));
  assert.ok(panelSrc.includes('Build & Update All Apps'));
  assert.ok(panelSrc.includes('/api/builds/trigger-android'));
  assert.ok(panelSrc.includes('/api/builds/trigger-ios'));
  assert.ok(!panelSrc.includes('import.meta.env.VITE_GITHUB'), 'Frontend must never read GitHub token env');
  assert.ok(panelSrc.includes('No verified signed .ipa produced'));

  const adminSrc = fs.readFileSync(
    path.join(rootDir, 'src', 'components', 'AdminDashboard.tsx'),
    'utf8'
  );
  assert.ok(!adminSrc.includes('<BuildAllAppsPanel'), 'Separate Build App panel must be removed from AdminDashboard');
  assert.ok(adminSrc.includes("'Update App'"));
  assert.ok(adminSrc.includes('Save Payment Settings'));
});

test('Android Build App auto-increments strictly above latest non-draft GitHub release while keeping iOS pinned', async () => {
  const { dir, filePath } = makeTempStorePath('qd-builds-ghver-');
  try {
    const dispatched = [];
    let nowMs = Date.parse('2026-12-23T11:00:00.000Z');
    const orch = new AppBuildsOrchestrator({
      storeFilePath: filePath,
      readDefaultVersion: () => '1.0.9',
      readHostedApkVersion: () => '1.0.9',
      now: () => nowMs,
      pollCooldownMs: 0,
      env: {
        GITHUB_TOKEN: 'gh-test-token-ghver',
        GITHUB_REPO_OWNER: 'qismatdraw789-byte',
        GITHUB_REPO_NAME: 'Qismat-Draw',
      },
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST' && u.includes('/dispatches')) {
          dispatched.push({ url: u, body: JSON.parse(String(init.body)) });
          return makeJsonResponse(204, null);
        }
        if (u.includes('/releases?per_page=30')) {
          return makeJsonResponse(200, [
            { tag_name: 'v1.0.9', draft: false },
            { tag_name: 'v1.0.10', draft: false },
            { tag_name: 'v1.0.99', draft: true },
          ]);
        }
        return makeJsonResponse(200, { workflow_runs: [] });
      },
    });

    const initialStatus = await orch.getStatus(false);
    assert.equal(initialStatus.latestGithubAndroidVersion, '1.0.10');
    assert.equal(initialStatus.nextAndroidVersion, '1.0.11');

    // Android-only Build App auto-increments above latest non-draft GitHub Release (1.0.10 -> 1.0.11), ignores drafts
    const r1 = await orch.triggerAll({
      autoIncrement: true,
      platforms: ['android'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.batch.version, '1.0.11');
    assert.equal(dispatched[0].body.inputs.version_name, '1.0.11');

    // Status exposes latest GitHub release (1.0.10) and next auto-incremented version strictly above active history (1.0.12)
    const afterTrigger = await orch.getStatus(false);
    assert.equal(afterTrigger.latestGithubAndroidVersion, '1.0.10');
    assert.equal(afterTrigger.nextAndroidVersion, '1.0.12');

    // iOS build stays pinned to explicit version
    nowMs += 1000;
    const rIos = await orch.triggerAll({
      version: '1.0.9',
      platforms: ['ios'],
      requestedByEmail: 'qismatdraw789@gmail.com',
      requestedByUid: 'admin-uid',
    });
    assert.equal(rIos.ok, true);
    assert.equal(rIos.batch.version, '1.0.9');
    assert.equal(dispatched[1].body.inputs.version_name, '1.0.9');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('computeAndroidUpdateState holds unpublished github_release APK until admin publishes', async () => {
  const { computeAndroidUpdateState } = await import('../src/lib/mobileAppConfig.ts');

  const unpublished = computeAndroidUpdateState({
    installedVersion: '1.0.9',
    androidLatestVersion: '1.0.9',
    serverApkVersion: '1.0.10',
    serverApkUrl: 'https://github.com/qismatdraw789-byte/Qismat-Draw/releases/download/v1.0.10/qismatdraw.apk',
    serverApkSource: 'github_release',
    serverConfigChecked: true,
  });
  assert.equal(unpublished.hasUpdate, false, 'Must not prompt customers before manual Publish');

  const published = computeAndroidUpdateState({
    installedVersion: '1.0.9',
    androidLatestVersion: '1.0.10',
    androidUpdateUrl: 'https://github.com/qismatdraw789-byte/Qismat-Draw/releases/download/v1.0.10/qismatdraw.apk',
    serverApkVersion: '1.0.10',
    serverApkUrl: 'https://github.com/qismatdraw789-byte/Qismat-Draw/releases/download/v1.0.10/qismatdraw.apk',
    serverApkSource: 'github_release',
    serverConfigChecked: true,
  });
  assert.equal(published.hasUpdate, true);
  assert.equal(published.latestVersion, '1.0.10');
  assert.equal(
    published.directApkUrl,
    'https://github.com/qismatdraw789-byte/Qismat-Draw/releases/download/v1.0.10/qismatdraw.apk'
  );
});

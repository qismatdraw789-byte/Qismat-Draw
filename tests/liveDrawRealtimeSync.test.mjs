import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeSyncedCountdownValue,
  isLiveBroadcastFresh,
  resetServerClockOffsetForTest,
  syncServerClockFromTimestamp,
  getSyncedNowMs,
} from '../src/lib/liveBroadcastTiming.ts';
import { evaluateCountdownZeroAutoOpen } from '../src/lib/liveDrawAnnouncement.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, '..');

test('computeSyncedCountdownValue steps identically 10 -> 1 and never flashes 0 during countdown', () => {
  const startMs = 1_800_000_000_000;
  const broadcast = {
    phase: 'countdown',
    countdownValue: 10,
    countdownStartValue: 10,
    countdownStepMs: 1000,
    countdownStartedAtMs: startMs,
  };

  for (let i = 0; i < 10; i++) {
    const expected = 10 - i;
    assert.equal(computeSyncedCountdownValue(broadcast, startMs + i * 1000), expected);
    assert.equal(computeSyncedCountdownValue(broadcast, startMs + i * 1000 + 850), expected);
  }

  // While waiting briefly for the host's spinning frame right after 10s, hold cleanly on 1
  assert.equal(computeSyncedCountdownValue(broadcast, startMs + 10_200), 1);
});

test('clock-skewed viewers sync to server timestamp and stay aligned on countdown and freshness', () => {
  const serverNow = Date.now();
  const countdownStartedAtMs = serverNow - 3_200; // 3.2s into countdown => digit 7
  const countdownEndsAtMs = countdownStartedAtMs + 10_000;
  const broadcast = {
    active: true,
    sessionId: 'live_skew_1',
    prizeId: 'prize_skew_1',
    phase: 'countdown',
    updatedAtMs: countdownStartedAtMs,
    countdownValue: 10,
    countdownStartValue: 10,
    countdownStepMs: 1000,
    countdownStartedAtMs,
    countdownEndsAtMs,
  };

  // Viewer A: local clock 45s ahead (simulated via negative offset)
  resetServerClockOffsetForTest(0);
  syncServerClockFromTimestamp(serverNow);
  const syncedNowA = getSyncedNowMs();
  assert.equal(isLiveBroadcastFresh(broadcast, syncedNowA), true);
  assert.equal(computeSyncedCountdownValue(broadcast, syncedNowA), 7);

  // Viewer B: simulated skew of +45s passed directly as raw device clock vs synced server clock
  assert.equal(isLiveBroadcastFresh(broadcast, serverNow + 45_000), false);
  assert.equal(
    evaluateCountdownZeroAutoOpen({
      eligibleDraws: [],
      liveBroadcast: broadcast,
      openedOrDismissedKeys: new Set(),
      isAdmin: false,
      isHostingLiveDraw: false,
      hasPendingAutoLaunch: false,
      nowMs: syncedNowA,
    }).shouldOpen,
    true
  );

  // Reset after test
  resetServerClockOffsetForTest(0);
});

test('server.ts, App.tsx, liveBroadcastClient.ts, and LiveDrawStage.tsx enforce realtime sync contracts', () => {
  const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  assert.match(serverSrc, /verifyBootstrappedAdminRequest\(req\)/);
  assert.match(serverSrc, /computeServerCountdownValue/);
  assert.match(serverSrc, /ensureCountdownSyncTimer/);
  assert.match(serverSrc, /countdownStartedAtMs/);
  assert.match(serverSrc, /countdownEndsAtMs/);
  assert.match(serverSrc, /LIVE_MOTION_BROADCAST_TTL_MS\s*=\s*45\s*\*\s*1000/);
  assert.match(serverSrc, /LIVE_REVEALED_BROADCAST_TTL_MS\s*=\s*25\s*\*\s*1000/);

  const timingSrc = fs.readFileSync(path.join(rootDir, 'src/lib/liveBroadcastTiming.ts'), 'utf8');
  assert.match(timingSrc, /export function computeSyncedCountdownValue/);
  assert.match(timingSrc, /export function isLiveBroadcastFresh/);

  const clientSrc = fs.readFileSync(path.join(rootDir, 'src/lib/liveBroadcastClient.ts'), 'utf8');
  assert.match(clientSrc, /computeSyncedCountdownValue/);
  assert.match(clientSrc, /isLiveBroadcastFresh/);
  assert.match(clientSrc, /visibilitychange/);
  assert.match(clientSrc, /addEventListener\('focus'/);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  assert.doesNotMatch(appSrc, /Date\.now\(\)\s*-\s*liveBroadcast\.updatedAtMs/);
  assert.match(appSrc, /isLiveBroadcastFresh\(liveBroadcast,\s*getSyncedNowMs\(\)\)/);
  assert.match(appSrc, /liveBroadcast\.phase\s*===\s*'standby'\s*&&\s*draws\.some/);
  assert.doesNotMatch(appSrc, /YOUR DRAW COUNTDOWN/);

  const stageSrc = fs.readFileSync(path.join(rootDir, 'src/components/LiveDrawStage.tsx'), 'utf8');
  assert.doesNotMatch(stageSrc, /Date\.now\(\)\s*-\s*liveBroadcast\.updatedAtMs/);
  assert.doesNotMatch(stageSrc, /const isStaleCompletedBroadcast/);
  assert.match(stageSrc, /const COUNTDOWN_STEP_MS = 1000;/);
  assert.match(stageSrc, /computeSyncedCountdownValue\(liveBroadcast!,\s*getSyncedNowMs\(\)\)/);
  assert.match(stageSrc, /snap\?\.broadcast\?\.countdownStartedAtMs/);
  assert.match(stageSrc, /isStaleStandbyCompleted/);
});

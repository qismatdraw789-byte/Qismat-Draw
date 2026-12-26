import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  STALE_CLEANUP_LOCK_MS,
  TESTING_TICKETS_COLLECTION,
  TICKET_CLEANUP_DAYS,
  TICKET_CLEANUP_DELAY_MS,
  buildPermanentWinningSummary,
  computeCleanupScheduleFromAnnouncement,
  evaluateDrawCleanupEligibility,
  formatCleanupCountdown,
  isTicketProtectedFromCleanup,
  validateTestingCollectionAllowlist,
  verifyCleanupCronSecret,
} from '../server/ticketCleanupService.ts';

const baseDraw = {
  id: 'drw_test_001',
  prizeId: 'prz_iphone_16',
  prizeTitle: 'iPhone 16 Pro Max',
  prizeValuePkr: 450000,
  winningTicketId: 'tkt_win_999',
  winningTicketNumber: 'QD-IPH16-0042',
  winnerUserId: 'usr_winner_01',
  winnerDisplayName: 'Ayesha Khan',
  executedAt: '2026-01-01T12:00:00.000Z',
  winnerAnnouncedAt: '2026-01-01T12:00:00.000Z',
  ticketCleanupAt: '2026-01-08T12:00:00.000Z',
  ticketCleanupStatus: 'pending',
  status: 'completed',
};

const completedPrize = {
  id: 'prz_iphone_16',
  status: 'completed',
  drawStatus: 'completed',
};

test('7-day cleanup schedule starts accurately from winning announcement timestamp', () => {
  assert.equal(TICKET_CLEANUP_DAYS, 7);
  const announced = '2026-05-10T08:30:00.000Z';
  const schedule = computeCleanupScheduleFromAnnouncement(announced);
  assert.equal(schedule.winnerAnnouncedAt, announced);
  assert.equal(schedule.ticketCleanupAt, '2026-05-17T08:30:00.000Z');
  assert.equal(schedule.ticketCleanupStatus, 'pending');
  assert.equal(schedule.cleanedTicketCount, 0);
  assert.equal(schedule.winningTicketPreserved, true);
});

test('evaluateDrawCleanupEligibility skips before 7 days and allows at exact 7-day mark', () => {
  const beforeMs = Date.parse('2026-01-08T11:59:59.000Z');
  const exactMs = Date.parse('2026-01-08T12:00:00.000Z');

  const tooEarly = evaluateDrawCleanupEligibility(baseDraw, completedPrize, beforeMs);
  assert.equal(tooEarly.eligible, false);
  assert.equal(tooEarly.reason, 'countdown_active');

  const exactDue = evaluateDrawCleanupEligibility(baseDraw, completedPrize, exactMs);
  assert.equal(exactDue.eligible, true);
  assert.equal(exactDue.reason, 'eligible');
  assert.equal(exactDue.countdownLabel, 'Due now');
});

test('evaluateDrawCleanupEligibility protects active, future, completed, and in-progress draws', () => {
  const afterMs = Date.parse('2026-01-09T00:00:00.000Z');

  for (const activeState of [
    { id: 'prz_iphone_16', status: 'active', drawStatus: 'pending' },
    { id: 'prz_iphone_16', status: 'sold_out', drawStatus: 'scheduled' },
    { id: 'prz_iphone_16', status: 'draw_scheduled', drawStatus: 'live' },
  ]) {
    const res = evaluateDrawCleanupEligibility(baseDraw, activeState, afterMs);
    assert.equal(res.eligible, false);
    assert.equal(res.reason, 'prize_still_active');
  }

  const alreadyDone = evaluateDrawCleanupEligibility(
    { ...baseDraw, ticketCleanupStatus: 'completed' },
    completedPrize,
    afterMs
  );
  assert.equal(alreadyDone.eligible, false);
  assert.equal(alreadyDone.reason, 'already_completed');

  const freshLock = evaluateDrawCleanupEligibility(
    { ...baseDraw, ticketCleanupStatus: 'processing', updatedAtMs: afterMs - 60_000 },
    completedPrize,
    afterMs
  );
  assert.equal(freshLock.eligible, false);
  assert.equal(freshLock.reason, 'currently_processing');

  const staleLock = evaluateDrawCleanupEligibility(
    {
      ...baseDraw,
      ticketCleanupStatus: 'processing',
      updatedAtMs: afterMs - STALE_CLEANUP_LOCK_MS - 1000,
    },
    completedPrize,
    afterMs
  );
  assert.equal(staleLock.eligible, true);
});

test('isTicketProtectedFromCleanup permanently protects winning ticket and other draws', () => {
  assert.equal(
    isTicketProtectedFromCleanup(
      { id: 'tkt_win_999', ticketNumber: 'QD-IPH16-0042', prizeId: 'prz_iphone_16', userId: 'u1', status: 'won' },
      baseDraw
    ),
    true
  );
  // Even if status were mistakenly non-'won', matching ID or serial still protects it
  assert.equal(
    isTicketProtectedFromCleanup(
      { id: 'tkt_win_999', ticketNumber: 'QD-IPH16-0001', prizeId: 'prz_iphone_16', userId: 'u1', status: 'confirmed' },
      baseDraw
    ),
    true
  );
  assert.equal(
    isTicketProtectedFromCleanup(
      { id: 'tkt_other_id', ticketNumber: 'qd-iph16-0042', prizeId: 'prz_iphone_16', userId: 'u1', status: 'confirmed' },
      baseDraw
    ),
    true
  );
  // Other prize tickets are never touched
  assert.equal(
    isTicketProtectedFromCleanup(
      { id: 'tkt_diff_prz', ticketNumber: 'QD-BIKE-0005', prizeId: 'prz_bike_01', userId: 'u2', status: 'confirmed' },
      baseDraw
    ),
    true
  );
  // Non-winning ticket from the completed draw is eligible for cleanup
  assert.equal(
    isTicketProtectedFromCleanup(
      { id: 'tkt_lose_123', ticketNumber: 'QD-IPH16-0010', prizeId: 'prz_iphone_16', userId: 'u3', status: 'confirmed' },
      baseDraw
    ),
    false
  );
});

test('buildPermanentWinningSummary retains all required permanent winner fields', () => {
  const summary = buildPermanentWinningSummary(baseDraw);
  assert.deepEqual(summary, {
    drawId: 'drw_test_001',
    prizeId: 'prz_iphone_16',
    prizeDetails: 'iPhone 16 Pro Max',
    prizeValuePkr: 450000,
    winningTicketId: 'tkt_win_999',
    winningTicketSerial: 'QD-IPH16-0042',
    winnerCustomerId: 'usr_winner_01',
    winnerName: 'Ayesha Khan',
    announcementDate: '2026-01-01T12:00:00.000Z',
  });
});

test('formatCleanupCountdown formats remaining duration accurately', () => {
  const now = Date.parse('2026-01-01T12:00:00.000Z');
  assert.equal(
    formatCleanupCountdown(new Date(now + TICKET_CLEANUP_DELAY_MS).toISOString(), now),
    '7d 0h left'
  );
  assert.equal(formatCleanupCountdown(new Date(now + 2 * 3600_000 + 30 * 60_000).toISOString(), now), '2h 30m left');
  assert.equal(formatCleanupCountdown(new Date(now - 1000).toISOString(), now), 'Due now');
});

test('verifyCleanupCronSecret enforces minimum length and timing-safe match', () => {
  assert.equal(verifyCleanupCronSecret('', 'a-very-long-secret-token-12345'), false);
  assert.equal(verifyCleanupCronSecret('short', 'short'), false);
  assert.equal(verifyCleanupCronSecret('wrong-secret-token-12345', 'a-very-long-secret-token-12345'), false);
  assert.equal(
    verifyCleanupCronSecret('a-very-long-secret-token-12345', 'a-very-long-secret-token-12345'),
    true
  );
});

test('validateTestingCollectionAllowlist blocks all production collections', () => {
  assert.doesNotThrow(() => validateTestingCollectionAllowlist(TESTING_TICKETS_COLLECTION));
  for (const prodCollection of [
    'tickets',
    'draws',
    'payments',
    'users',
    'prizes',
    'walletTopups',
    'walletTransactions',
    'auditLogs',
  ]) {
    assert.throws(() => validateTestingCollectionAllowlist(prodCollection));
  }
});

test('firestore.rules and firebase-blueprint.json enforce admin-only testing metadata & production won-ticket protection', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

  assert.ok(blueprint.entities.TestingConfig, 'Blueprint missing TestingConfig');
  assert.ok(blueprint.entities.TestingConfig.properties.activeTestRunId, 'TestingConfig missing activeTestRunId');
  assert.ok(blueprint.entities.TestingTicket, 'Blueprint missing legacy TestingTicket');
  assert.ok(blueprint.firestore['/settings/testingConfig'], 'Blueprint missing /settings/testingConfig');
  assert.ok(blueprint.firestore['/testingTickets/{ticketId}'], 'Blueprint missing /testingTickets/{ticketId}');
  assert.ok(blueprint.entities.DrawResult.properties.ticketCleanupAt, 'DrawResult missing ticketCleanupAt');

  for (const entityName of [
    'TicketLock',
    'Ticket',
    'Payment',
    'DrawResult',
    'Notification',
    'AuditLog',
    'EmailOutbox',
    'WinnerMedia',
    'WalletTransaction',
  ]) {
    assert.ok(blueprint.entities[entityName].properties.isTesting, `${entityName} missing isTesting`);
    assert.ok(blueprint.entities[entityName].properties.environment, `${entityName} missing environment`);
    assert.ok(blueprint.entities[entityName].properties.testRunId, `${entityName} missing testRunId`);
  }

  assert.match(rules, /function isValidOptionalTestingShape\(data\)/);
  assert.match(rules, /function isAuthorizedTestingCreate\(data\)/);
  assert.match(rules, /match \/testingTickets\/\{ticketId\}/);
  assert.match(rules, /allow get: if isValidId\(settingId\) && \(settingId != 'testingConfig' \|\| isAdmin\(\)\);/);
  assert.match(rules, /existing\(\)\.status != 'won'/);
  assert.match(rules, /\|\| \('isTesting' in existing\(\) && existing\(\)\.isTesting == true\)/);
  assert.match(rules, /!existsAfter\(\/databases\/\$\(database\)\/documents\/prizes\/\$\(existing\(\)\.prizeId\)\)/);
  assert.match(rules, /'ticketCleanupStatus', 'cleanedTicketCount', 'cleanedAt', 'winningTicketPreserved'/);
});

test('drawService routes admin Testing Mode through existing Production engine and safely clears only verified testing records', () => {
  const drawService = fs.readFileSync('src/lib/drawService.ts', 'utf8');
  const adminPanel = fs.readFileSync('src/components/AdminCleanupAndTestingPanel.tsx', 'utf8');

  // Existing 7-day automatic cleanup invariants remain untouched
  assert.match(drawService, /ticketCleanupAt: ticketCleanupAtIso/);
  assert.match(drawService, /ticketCleanupStatus: 'pending'/);
  assert.match(drawService, /winningTicketPreserved: true/);
  assert.match(drawService, /export async function runAutomaticTicketHistoryCleanup/);

  // Unified Testing Mode engine & cleanup invariants
  assert.match(drawService, /export async function resolveActiveAdminTestingRun/);
  assert.match(drawService, /export async function getTestingHistoryCountsByAdmin/);
  assert.match(drawService, /export async function clearAllTestingHistoryByAdmin/);
  assert.match(drawService, /export async function saveTestingModeSettings/);
  assert.match(drawService, /where\('isTesting', '==', true\)/);
  assert.match(drawService, /d\.data\(\)\?\.isTesting === true/);
  assert.match(drawService, /confirmedTickets\.every\(\(t\) => t\.isTesting === true\)/);

  // Admin panel removes separate fake generator & uses in-app confirmation modal
  assert.doesNotMatch(adminPanel, /generateTestingTickets/);
  assert.doesNotMatch(adminPanel, /QA Test Buyer/);
  assert.doesNotMatch(adminPanel, /window\.(confirm|alert|open)/);
  assert.match(adminPanel, /Yes, Delete Testing History/);
  assert.match(adminPanel, /getTestingHistoryCountsByAdmin/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateCountdownZeroAutoOpen,
  getEligibleScheduledDraws,
  getUserConfirmedTicketCountByPrize,
  isEligibleTicketStatus,
} from '../src/lib/liveDrawAnnouncement.ts';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, '..');

function makePrize(overrides = {}) {
  return {
    id: 'prize_1',
    code: 'QD-001',
    title: 'iPhone 16 Pro Max',
    description: 'Flagship Prize',
    category: 'Electronics',
    imageUrl: 'https://example.com/prize.png',
    prizeValuePkr: 450000,
    ticketPricePkr: 500,
    totalTickets: 100,
    soldTickets: 45,
    maxTicketsPerUser: 10,
    status: 'active',
    drawStatus: 'scheduled',
    drawScheduledAt: new Date(Date.now() + 60_000).toISOString(),
    createdBy: 'admin_1',
    ...overrides,
  };
}

function makeTicket(overrides = {}) {
  return {
    id: 'tkt_1',
    prizeId: 'prize_1',
    prizeTitle: 'iPhone 16 Pro Max',
    ticketNumber: 'QD-0001',
    userId: 'user_buyer_1',
    buyerDisplayName: 'Ayesha',
    buyerEmail: 'ayesha@example.com',
    paymentId: 'pay_1',
    status: 'confirmed',
    ...overrides,
  };
}

test('isEligibleTicketStatus & getUserConfirmedTicketCountByPrize only include confirmed and won tickets', () => {
  assert.equal(isEligibleTicketStatus('confirmed'), true);
  assert.equal(isEligibleTicketStatus('won'), true);
  assert.equal(isEligibleTicketStatus('pending'), false);
  assert.equal(isEligibleTicketStatus('cancelled'), false);

  const counts = getUserConfirmedTicketCountByPrize(
    [
      makeTicket({ id: 't1', prizeId: 'p1', status: 'confirmed', userId: 'u1' }),
      makeTicket({ id: 't2', prizeId: 'p1', status: 'won', userId: 'u1' }),
      makeTicket({ id: 't3', prizeId: 'p1', status: 'pending', userId: 'u1' }),
      makeTicket({ id: 't4', prizeId: 'p1', status: 'cancelled', userId: 'u1' }),
      makeTicket({ id: 't5', prizeId: 'p2', status: 'confirmed', userId: 'u2' }),
    ],
    'u1'
  );

  assert.equal(counts.get('p1'), 2);
  assert.equal(counts.has('p2'), false);
});

test('getEligibleScheduledDraws shows countdown to ticket buyers regardless of sold-out percentage', () => {
  const nowMs = 1_750_000_000_000;
  const futureIso = new Date(nowMs + 45_000).toISOString();
  const prizeHalfSold = makePrize({
    id: 'prize_half',
    soldTickets: 20,
    totalTickets: 100,
    drawScheduledAt: futureIso,
  });
  const prizeOther = makePrize({
    id: 'prize_other',
    soldTickets: 50,
    totalTickets: 100,
    drawScheduledAt: futureIso,
  });
  const prizeCompleted = makePrize({
    id: 'prize_done',
    status: 'completed',
    drawStatus: 'completed',
    drawScheduledAt: futureIso,
  });

  const buyerTickets = [
    makeTicket({ id: 'tb1', prizeId: 'prize_half', userId: 'buyer_1', status: 'confirmed' }),
    makeTicket({ id: 'tb2', prizeId: 'prize_done', userId: 'buyer_1', status: 'won' }),
  ];

  const buyerEligible = getEligibleScheduledDraws({
    prizes: [prizeHalfSold, prizeOther, prizeCompleted],
    userTickets: buyerTickets,
    draws: [],
    nowMs,
    userId: 'buyer_1',
    includeAllSoldForAdmin: false,
  });

  assert.equal(buyerEligible.length, 1);
  assert.equal(buyerEligible[0].prize.id, 'prize_half');
  assert.equal(buyerEligible[0].remainingMs, 45_000);
  assert.equal(buyerEligible[0].isDueNow, false);
  assert.equal(buyerEligible[0].isLiveNow, false);
  assert.equal(buyerEligible[0].userTicketCount, 1);

  const nonBuyerEligible = getEligibleScheduledDraws({
    prizes: [prizeHalfSold, prizeOther, prizeCompleted],
    userTickets: [],
    draws: [],
    nowMs,
    userId: 'guest_2',
    includeAllSoldForAdmin: false,
  });
  assert.equal(nonBuyerEligible.length, 0);

  const adminEligible = getEligibleScheduledDraws({
    prizes: [prizeHalfSold, prizeOther, prizeCompleted],
    userTickets: [],
    draws: [],
    nowMs,
    userId: 'admin_1',
    includeAllSoldForAdmin: true,
  });
  assert.equal(adminEligible.length, 2);
});

test('evaluateCountdownZeroAutoOpen opens at zero for eligible buyers, prevents reopen loops, and re-arms on new schedule', () => {
  const schedT0 = '2026-12-18T15:00:00.000Z';
  const t0Ms = Date.parse(schedT0);
  const prize = makePrize({
    id: 'prize_auto',
    soldTickets: 12,
    drawScheduledAt: schedT0,
  });
  const tickets = [makeTicket({ prizeId: 'prize_auto', userId: 'buyer_9', status: 'confirmed' })];

  // Before countdown hits zero: do not auto-open
  const beforeZero = getEligibleScheduledDraws({
    prizes: [prize],
    userTickets: tickets,
    draws: [],
    nowMs: t0Ms - 5000,
    userId: 'buyer_9',
  });
  const beforeDecision = evaluateCountdownZeroAutoOpen({
    eligibleDraws: beforeZero,
    liveBroadcast: null,
    openedOrDismissedKeys: new Set(),
    isAdmin: false,
    isHostingLiveDraw: false,
    hasPendingAutoLaunch: false,
  });
  assert.equal(beforeDecision.shouldOpen, false);

  // At countdown zero: auto-open for ticket holder
  const atZero = getEligibleScheduledDraws({
    prizes: [prize],
    userTickets: tickets,
    draws: [],
    nowMs: t0Ms,
    userId: 'buyer_9',
  });
  assert.equal(atZero[0].isDueNow, true);
  assert.equal(atZero[0].isLiveNow, true);

  const handledKeys = new Set();
  const atZeroDecision = evaluateCountdownZeroAutoOpen({
    eligibleDraws: atZero,
    liveBroadcast: null,
    openedOrDismissedKeys: handledKeys,
    isAdmin: false,
    isHostingLiveDraw: false,
    hasPendingAutoLaunch: false,
  });
  assert.equal(atZeroDecision.shouldOpen, true);
  assert.equal(atZeroDecision.prizeId, 'prize_auto');
  assert.equal(atZeroDecision.reason, 'countdown_zero');

  // Marking key handled prevents infinite reopen loops if user closes modal
  handledKeys.add(atZeroDecision.key);
  const afterDismissDecision = evaluateCountdownZeroAutoOpen({
    eligibleDraws: atZero,
    liveBroadcast: null,
    openedOrDismissedKeys: handledKeys,
    isAdmin: false,
    isHostingLiveDraw: false,
    hasPendingAutoLaunch: false,
  });
  assert.equal(afterDismissDecision.shouldOpen, false);

  // When Admin launches live broadcast spin, viewer opens the active broadcast phase
  const broadcastDecision = evaluateCountdownZeroAutoOpen({
    eligibleDraws: atZero,
    liveBroadcast: {
      active: true,
      sessionId: 'sess_100',
      prizeId: 'prize_auto',
      phase: 'spinning',
      updatedAtMs: Date.now(),
    },
    openedOrDismissedKeys: handledKeys,
    isAdmin: false,
    isHostingLiveDraw: false,
    hasPendingAutoLaunch: false,
  });
  assert.equal(broadcastDecision.shouldOpen, true);
  assert.equal(broadcastDecision.reason, 'broadcast_live');
  assert.equal(broadcastDecision.key, 'broadcast:sess_100:spinning');

  // Rescheduling prize to a brand new timestamp re-arms countdown-zero auto-open
  const newSched = '2026-12-18T16:00:00.000Z';
  const rescheduledPrize = makePrize({
    id: 'prize_auto',
    soldTickets: 12,
    drawScheduledAt: newSched,
  });
  const atNewZero = getEligibleScheduledDraws({
    prizes: [rescheduledPrize],
    userTickets: tickets,
    draws: [],
    nowMs: Date.parse(newSched),
    userId: 'buyer_9',
  });
  const newSchedDecision = evaluateCountdownZeroAutoOpen({
    eligibleDraws: atNewZero,
    liveBroadcast: null,
    openedOrDismissedKeys: handledKeys,
    isAdmin: false,
    isHostingLiveDraw: false,
    hasPendingAutoLaunch: false,
  });
  assert.equal(newSchedDecision.shouldOpen, true);
  assert.equal(newSchedDecision.reason, 'countdown_zero');
});

test('Server & client realtime sync contracts are wired across web, Android, and iOS', () => {
  const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
  assert.match(serverSrc, /\/api\/live-draw\/schedule-sync/);
  assert.match(serverSrc, /scheduleRevision:\s*liveScheduleRevision/);
  assert.match(serverSrc, /serverNowMs:\s*Date\.now\(\)/);
  assert.match(serverSrc, /event: ping/);

  const clientSrc = fs.readFileSync(path.join(rootDir, 'src/lib/liveBroadcastClient.ts'), 'utf8');
  assert.match(clientSrc, /getSyncedNowMs/);
  assert.match(clientSrc, /onScheduleRevisionChange/);
  assert.match(clientSrc, /notifyLiveDrawScheduleSync/);

  const drawServiceSrc = fs.readFileSync(path.join(rootDir, 'src/lib/drawService.ts'), 'utf8');
  assert.match(drawServiceSrc, /notifyTicketHoldersOfDrawSchedule/);
  assert.match(drawServiceSrc, /notifyLiveDrawScheduleSync/);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /eligibleScheduledDraws/);
  assert.match(appSrc, /evaluateCountdownZeroAutoOpen/);
  assert.match(appSrc, /liveNowAlert/);
  assert.doesNotMatch(appSrc, /YOUR DRAW COUNTDOWN/);
  assert.match(appSrc, /hasPurchasedTicket=\{userConfirmedPrizeIds\.has\(prize\.id\)\}/);

  const syncScriptSrc = fs.readFileSync(
    path.join(rootDir, 'mobile-wrapper/scripts/sync-android-web.mjs'),
    'utf8'
  );
  assert.match(syncScriptSrc, /android/);
  assert.match(syncScriptSrc, /ios/);
});

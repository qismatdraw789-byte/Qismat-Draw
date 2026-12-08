/**
 * Payload-First Security Rule Invariant Verification Matrix
 * Documents the 12 "Dirty Dozen" adversarial payloads and expected PERMISSION_DENIED outcomes
 * against firestore.rules.
 */
export interface SecurityTestCase {
  id: string;
  collection: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  payload: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
  enforcedByRule: string;
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    collection: 'users',
    operation: 'create',
    payload: { uid: 'attacker1', role: 'admin', displayName: 'Attacker', email: 'a@test.com' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "users.create requires incoming().role == 'user'"
  },
  {
    id: 'DD-02',
    collection: 'payments',
    operation: 'create',
    payload: { id: 'pay1', userId: 'attacker1', status: 'verified', amountPkr: 1000 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "payments.create requires incoming().status == 'pending' and verifiedBy == ''"
  },
  {
    id: 'DD-03',
    collection: 'tickets',
    operation: 'create',
    payload: { id: 'tkt1', userId: 'attacker1', status: 'confirmed', ticketNumber: 'QD-SUV01-0001' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: "tickets.create requires incoming().status == 'pending'"
  },
  {
    id: 'DD-04',
    collection: 'payments',
    operation: 'create',
    payload: { id: 'pay2', userId: 'attacker1', status: 'pending', isBypassed: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidPayment enforces data.keys().hasOnly(...)'
  },
  {
    id: 'DD-05',
    collection: 'tickets',
    operation: 'create',
    payload: { id: 'tkt2', userId: 'victim_uid', status: 'pending' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'tickets.create enforces incoming().userId == request.auth.uid'
  },
  {
    id: 'DD-06',
    collection: 'prizes',
    operation: 'update',
    payload: { soldTickets: 999999, pendingTickets: 1 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidPrize enforces (soldTickets + pendingTickets) <= totalTickets'
  },
  {
    id: 'DD-07',
    collection: 'userPrizeLimits',
    operation: 'create',
    payload: { id: 'attacker1_prize1', userId: 'attacker1', prizeId: 'prize1', ticketCount: 999 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'userPrizeLimits enforces ticketCount <= prize.maxTicketsPerUser'
  },
  {
    id: 'DD-08',
    collection: 'draws',
    operation: 'update',
    payload: { winningTicketNumber: 'QD-SUV01-0099', winnerUserId: 'accomplice_uid' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'draws.update locks winning fields and limits affectedKeys to claimStatus, claimNotes, updatedAt'
  },
  {
    id: 'DD-09',
    collection: 'draws',
    operation: 'delete',
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'draws.delete is unconditionally false'
  },
  {
    id: 'DD-10',
    collection: 'users',
    operation: 'list',
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'users.list restricted strictly to isAdmin()'
  },
  {
    id: 'DD-11',
    collection: 'tickets',
    operation: 'create',
    payload: { id: 'tkt3', userId: 'unverified_uid', emailVerified: false },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isVerified() requires request.auth.token.email_verified == true'
  },
  {
    id: 'DD-12',
    collection: 'prizes',
    operation: 'create',
    payload: { id: '../evil_traversal_id_' + 'a'.repeat(150) },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidId enforces length <= 128 and ^[a-zA-Z0-9_\\-]+$'
  }
];

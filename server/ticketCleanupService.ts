import crypto from 'node:crypto';
import { parseFirestoreDocFieldValue } from './gharKaDastarkhwanWebhook.ts';

export const TICKET_CLEANUP_DAYS = 7;
export const TICKET_CLEANUP_DELAY_MS = TICKET_CLEANUP_DAYS * 24 * 60 * 60 * 1000;
export const STALE_CLEANUP_LOCK_MS = 15 * 60 * 1000;

export const TESTING_TICKETS_COLLECTION = 'testingTickets';
export const TESTING_CONFIG_DOC_ID = 'testingConfig';

const ALLOWED_TESTING_COLLECTIONS = new Set<string>([TESTING_TICKETS_COLLECTION]);
const MAX_BATCH_WRITES = 400;
const FIRESTORE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export type TicketCleanupStatus = 'pending' | 'processing' | 'completed';

export interface CleanupScheduleFields {
  winnerAnnouncedAt: string;
  ticketCleanupAt: string;
  ticketCleanupStatus: TicketCleanupStatus;
  cleanedTicketCount: number;
  cleanedAt: string;
  winningTicketPreserved: boolean;
}

export interface DrawCleanupCandidate {
  id: string;
  prizeId: string;
  prizeTitle: string;
  prizeValuePkr?: number;
  winningTicketId: string;
  winningTicketNumber: string;
  winnerUserId: string;
  winnerDisplayName: string;
  executedAt: string;
  status: string;
  winnerAnnouncedAt?: string;
  ticketCleanupAt?: string;
  ticketCleanupStatus?: string;
  cleanedTicketCount?: number;
  cleanedAt?: string;
  winningTicketPreserved?: boolean;
  createdAtMs?: number | null;
  updatedAtMs?: number | null;
}

export interface PrizeCleanupState {
  id: string;
  status: string;
  drawStatus: string;
}

export interface TicketCleanupRecord {
  id: string;
  ticketNumber: string;
  prizeId: string;
  userId: string;
  status: string;
}

export interface PermanentWinningSummary {
  drawId: string;
  prizeId: string;
  prizeDetails: string;
  prizeValuePkr: number;
  winningTicketId: string;
  winningTicketSerial: string;
  winnerCustomerId: string;
  winnerName: string;
  announcementDate: string;
}

export interface DrawCleanupEligibilityResult {
  eligible: boolean;
  reason:
    | 'eligible'
    | 'incomplete_announcement'
    | 'already_completed'
    | 'currently_processing'
    | 'prize_still_active'
    | 'countdown_active'
    | 'missing_timestamp';
  announcedAtIso: string;
  ticketCleanupAtIso: string;
  remainingMs: number;
  countdownLabel: string;
}

export interface TicketCleanupRunSummary {
  ranAt: string;
  processedDraws: Array<{
    drawId: string;
    prizeId: string;
    deletedTicketsCount: number;
    preservedWinningTicket: string;
    summary: PermanentWinningSummary;
  }>;
  skippedDraws: Array<{
    drawId: string;
    prizeId: string;
    reason: DrawCleanupEligibilityResult['reason'];
    ticketCleanupAt: string;
  }>;
  deletedTicketsCount: number;
  errors: Array<{ drawId: string; message: string }>;
}

export interface FirestoreRestTarget {
  projectId: string;
  databaseId: string;
  apiKey: string;
  accessToken: string;
}

interface FirestoreDocResponse {
  name?: string;
  fields?: Record<string, unknown>;
  createTime?: string;
  updateTime?: string;
}

export function validateTestingCollectionAllowlist(collectionName: string): void {
  if (!ALLOWED_TESTING_COLLECTIONS.has(collectionName)) {
    throw new Error(
      `Blocked testing cleanup on non-testing collection "${collectionName}". Production collections are protected.`
    );
  }
}

export function computeCleanupScheduleFromAnnouncement(
  announcedAtIso: string,
  delayMs: number = TICKET_CLEANUP_DELAY_MS
): CleanupScheduleFields {
  const parsed = Date.parse(announcedAtIso);
  const safeAnnouncedMs = Number.isFinite(parsed) ? parsed : Date.now();
  const normalizedAnnouncedIso = new Date(safeAnnouncedMs).toISOString();
  const cleanupAtIso = new Date(safeAnnouncedMs + delayMs).toISOString();
  return {
    winnerAnnouncedAt: normalizedAnnouncedIso,
    ticketCleanupAt: cleanupAtIso,
    ticketCleanupStatus: 'pending',
    cleanedTicketCount: 0,
    cleanedAt: '',
    winningTicketPreserved: true,
  };
}

export function formatCleanupCountdown(ticketCleanupAtIso: string, nowMs: number = Date.now()): string {
  const targetMs = Date.parse(ticketCleanupAtIso);
  if (!Number.isFinite(targetMs)) return 'Unknown';
  const remainingMs = targetMs - nowMs;
  if (remainingMs <= 0) return 'Due now';
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

export function isTicketProtectedFromCleanup(
  ticket: TicketCleanupRecord,
  draw: Pick<DrawCleanupCandidate, 'prizeId' | 'winningTicketId' | 'winningTicketNumber'>
): boolean {
  if (!ticket || ticket.prizeId !== draw.prizeId) return true;
  if (ticket.status === 'won') return true;
  if (draw.winningTicketId && ticket.id === draw.winningTicketId) return true;
  if (
    draw.winningTicketNumber &&
    ticket.ticketNumber.trim().toUpperCase() === draw.winningTicketNumber.trim().toUpperCase()
  ) {
    return true;
  }
  return false;
}

export function buildPermanentWinningSummary(draw: DrawCleanupCandidate): PermanentWinningSummary {
  const announcementDate = draw.winnerAnnouncedAt || draw.executedAt || '';
  return {
    drawId: draw.id,
    prizeId: draw.prizeId,
    prizeDetails: draw.prizeTitle,
    prizeValuePkr: Number(draw.prizeValuePkr || 0),
    winningTicketId: draw.winningTicketId,
    winningTicketSerial: draw.winningTicketNumber,
    winnerCustomerId: draw.winnerUserId,
    winnerName: draw.winnerDisplayName,
    announcementDate,
  };
}

export function evaluateDrawCleanupEligibility(
  draw: DrawCleanupCandidate,
  prize: PrizeCleanupState | null | undefined,
  nowMs: number = Date.now()
): DrawCleanupEligibilityResult {
  const hasAnnouncement =
    draw.status === 'completed' &&
    Boolean(draw.id && draw.prizeId && draw.winningTicketId && draw.winningTicketNumber && draw.winnerUserId);

  const announcedMs =
    (draw.winnerAnnouncedAt && Number.isFinite(Date.parse(draw.winnerAnnouncedAt))
      ? Date.parse(draw.winnerAnnouncedAt)
      : null) ??
    (draw.executedAt && Number.isFinite(Date.parse(draw.executedAt))
      ? Date.parse(draw.executedAt)
      : null) ??
    (typeof draw.createdAtMs === 'number' && Number.isFinite(draw.createdAtMs)
      ? draw.createdAtMs
      : null);

  const cleanupAtMs =
    (draw.ticketCleanupAt && Number.isFinite(Date.parse(draw.ticketCleanupAt))
      ? Date.parse(draw.ticketCleanupAt)
      : null) ?? (announcedMs !== null ? announcedMs + TICKET_CLEANUP_DELAY_MS : null);

  const announcedAtIso = announcedMs !== null ? new Date(announcedMs).toISOString() : '';
  const ticketCleanupAtIso = cleanupAtMs !== null ? new Date(cleanupAtMs).toISOString() : '';
  const remainingMs = cleanupAtMs !== null ? Math.max(0, cleanupAtMs - nowMs) : 0;
  const countdownLabel = ticketCleanupAtIso ? formatCleanupCountdown(ticketCleanupAtIso, nowMs) : 'Unknown';

  if (!hasAnnouncement) {
    return {
      eligible: false,
      reason: 'incomplete_announcement',
      announcedAtIso,
      ticketCleanupAtIso,
      remainingMs,
      countdownLabel,
    };
  }

  if (draw.ticketCleanupStatus === 'completed') {
    return {
      eligible: false,
      reason: 'already_completed',
      announcedAtIso,
      ticketCleanupAtIso,
      remainingMs: 0,
      countdownLabel: 'Cleaned',
    };
  }

  if (draw.ticketCleanupStatus === 'processing') {
    const lockAgeMs =
      typeof draw.updatedAtMs === 'number' && Number.isFinite(draw.updatedAtMs)
        ? nowMs - draw.updatedAtMs
        : 0;
    if (lockAgeMs < STALE_CLEANUP_LOCK_MS) {
      return {
        eligible: false,
        reason: 'currently_processing',
        announcedAtIso,
        ticketCleanupAtIso,
        remainingMs,
        countdownLabel: 'Processing',
      };
    }
  }

  if (prize) {
    const isPrizeActiveOrFuture =
      prize.status === 'active' ||
      prize.status === 'sold_out' ||
      prize.status === 'draw_scheduled' ||
      prize.drawStatus === 'pending' ||
      prize.drawStatus === 'scheduled' ||
      prize.drawStatus === 'live';
    if (isPrizeActiveOrFuture) {
      return {
        eligible: false,
        reason: 'prize_still_active',
        announcedAtIso,
        ticketCleanupAtIso,
        remainingMs,
        countdownLabel: 'Protected (Active)',
      };
    }
  }

  if (cleanupAtMs === null) {
    return {
      eligible: false,
      reason: 'missing_timestamp',
      announcedAtIso,
      ticketCleanupAtIso,
      remainingMs: 0,
      countdownLabel: 'Unknown',
    };
  }

  if (nowMs < cleanupAtMs) {
    return {
      eligible: false,
      reason: 'countdown_active',
      announcedAtIso,
      ticketCleanupAtIso,
      remainingMs,
      countdownLabel,
    };
  }

  return {
    eligible: true,
    reason: 'eligible',
    announcedAtIso,
    ticketCleanupAtIso,
    remainingMs: 0,
    countdownLabel: 'Due now',
  };
}

export function verifyCleanupCronSecret(provided: string, expected: string): boolean {
  const cleanProvided = String(provided || '').trim();
  const cleanExpected = String(expected || '').trim();
  if (!cleanProvided || !cleanExpected || cleanExpected.length < 16) return false;
  const a = Buffer.from(cleanProvided, 'utf8');
  const b = Buffer.from(cleanExpected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getBaseFirestoreUrl(target: Pick<FirestoreRestTarget, 'projectId' | 'databaseId'>): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId
  )}/databases/${encodeURIComponent(target.databaseId || '(default)')}/documents`;
}

function getAuthHeaders(target: Pick<FirestoreRestTarget, 'accessToken'>): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${target.accessToken}`,
  };
}

function parseDocId(docName?: string): string {
  if (!docName) return '';
  const idx = docName.lastIndexOf('/');
  return idx >= 0 ? docName.slice(idx + 1) : docName;
}

function parseDrawDoc(doc: FirestoreDocResponse): DrawCleanupCandidate {
  const fields = doc.fields || {};
  const str = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'string' ? v.trim() : '';
  };
  const num = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  const bool = (k: string) => parseFirestoreDocFieldValue(fields[k]) === true;
  const tsMs = (k: string, fallbackIso?: string) => {
    const raw = parseFirestoreDocFieldValue(fields[k]);
    if (typeof raw === 'string' && Number.isFinite(Date.parse(raw))) {
      return Date.parse(raw);
    }
    if (fallbackIso && Number.isFinite(Date.parse(fallbackIso))) {
      return Date.parse(fallbackIso);
    }
    return null;
  };

  return {
    id: str('id') || parseDocId(doc.name),
    prizeId: str('prizeId'),
    prizeTitle: str('prizeTitle'),
    prizeValuePkr: num('prizeValuePkr'),
    winningTicketId: str('winningTicketId'),
    winningTicketNumber: str('winningTicketNumber'),
    winnerUserId: str('winnerUserId'),
    winnerDisplayName: str('winnerDisplayName'),
    executedAt: str('executedAt'),
    status: str('status'),
    winnerAnnouncedAt: str('winnerAnnouncedAt') || undefined,
    ticketCleanupAt: str('ticketCleanupAt') || undefined,
    ticketCleanupStatus: str('ticketCleanupStatus') || undefined,
    cleanedTicketCount: num('cleanedTicketCount'),
    cleanedAt: str('cleanedAt') || undefined,
    winningTicketPreserved: bool('winningTicketPreserved'),
    createdAtMs: tsMs('createdAt', doc.createTime),
    updatedAtMs: tsMs('updatedAt', doc.updateTime),
  };
}

function parsePrizeDoc(doc: FirestoreDocResponse): PrizeCleanupState {
  const fields = doc.fields || {};
  const str = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'string' ? v.trim() : '';
  };
  return {
    id: str('id') || parseDocId(doc.name),
    status: str('status'),
    drawStatus: str('drawStatus'),
  };
}

function parseTicketDoc(doc: FirestoreDocResponse): TicketCleanupRecord {
  const fields = doc.fields || {};
  const str = (k: string) => {
    const v = parseFirestoreDocFieldValue(fields[k]);
    return typeof v === 'string' ? v.trim() : '';
  };
  return {
    id: str('id') || parseDocId(doc.name),
    ticketNumber: str('ticketNumber'),
    prizeId: str('prizeId'),
    userId: str('userId'),
    status: str('status'),
  };
}

async function listFirestoreCollection(
  target: FirestoreRestTarget,
  collectionId: string,
  pageSize = 300
): Promise<FirestoreDocResponse[]> {
  const baseUrl = getBaseFirestoreUrl(target);
  const docs: FirestoreDocResponse[] = [];
  let pageToken = '';

  for (let page = 0; page < 10; page += 1) {
    const url = new URL(`${baseUrl}/${encodeURIComponent(collectionId)}`);
    url.searchParams.set('pageSize', String(Math.min(300, Math.max(1, pageSize))));
    if (target.apiKey) url.searchParams.set('key', target.apiKey);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const resp = await fetch(url.toString(), {
      headers: getAuthHeaders(target),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      throw new Error(`Firestore read failed for ${collectionId} (HTTP ${resp.status}).`);
    }
    const body = (await resp.json().catch(() => ({}))) as {
      documents?: FirestoreDocResponse[];
      nextPageToken?: string;
    };
    if (Array.isArray(body.documents)) {
      docs.push(...body.documents);
    }
    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
  }

  return docs;
}

async function queryTicketsForPrize(
  target: FirestoreRestTarget,
  prizeId: string,
  maxDocs = 500
): Promise<TicketCleanupRecord[]> {
  const baseUrl = getBaseFirestoreUrl(target);
  const queryUrl = `${baseUrl}:runQuery${target.apiKey ? `?key=${encodeURIComponent(target.apiKey)}` : ''}`;
  const resp = await fetch(queryUrl, {
    method: 'POST',
    headers: getAuthHeaders(target),
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'tickets' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'prizeId' },
            op: 'EQUAL',
            value: { stringValue: prizeId },
          },
        },
        limit: Math.min(500, Math.max(1, maxDocs)),
      },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!resp.ok) {
    throw new Error(`Firestore ticket query failed for prize ${prizeId} (HTTP ${resp.status}).`);
  }
  const rows = (await resp.json().catch(() => [])) as Array<{ document?: FirestoreDocResponse }>;
  return rows.filter((r) => r.document).map((r) => parseTicketDoc(r.document!));
}

async function patchDrawCleanupState(
  target: FirestoreRestTarget,
  drawId: string,
  fields: Partial<{
    ticketCleanupStatus: TicketCleanupStatus;
    cleanedTicketCount: number;
    cleanedAt: string;
    winningTicketPreserved: boolean;
  }>
): Promise<void> {
  if (!FIRESTORE_ID_PATTERN.test(drawId)) {
    throw new Error('Invalid draw ID format.');
  }
  const baseUrl = getBaseFirestoreUrl(target);
  const fieldPaths = Object.keys(fields);
  const updateMaskParams = [...fieldPaths, 'updatedAt']
    .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
    .join('&');
  const keyParam = target.apiKey ? `&key=${encodeURIComponent(target.apiKey)}` : '';

  const restFields: Record<string, unknown> = {
    updatedAt: { timestampValue: new Date().toISOString() },
  };
  if (fields.ticketCleanupStatus !== undefined) {
    restFields.ticketCleanupStatus = { stringValue: fields.ticketCleanupStatus };
  }
  if (fields.cleanedTicketCount !== undefined) {
    restFields.cleanedTicketCount = { integerValue: String(Math.max(0, Math.floor(fields.cleanedTicketCount))) };
  }
  if (fields.cleanedAt !== undefined) {
    restFields.cleanedAt = { stringValue: fields.cleanedAt };
  }
  if (fields.winningTicketPreserved !== undefined) {
    restFields.winningTicketPreserved = { booleanValue: fields.winningTicketPreserved };
  }

  const resp = await fetch(
    `${baseUrl}/draws/${encodeURIComponent(drawId)}?${updateMaskParams}${keyParam}`,
    {
      method: 'PATCH',
      headers: getAuthHeaders(target),
      body: JSON.stringify({ fields: restFields }),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!resp.ok) {
    throw new Error(`Failed to update draw cleanup status for ${drawId} (HTTP ${resp.status}).`);
  }
}

async function batchDeleteDocs(
  target: FirestoreRestTarget,
  collectionId: string,
  docIds: string[]
): Promise<number> {
  if (docIds.length === 0) return 0;
  const docPrefix = `projects/${target.projectId}/databases/${target.databaseId || '(default)'}/documents/${collectionId}`;
  const commitUrl = `${getBaseFirestoreUrl(target)}:commit${target.apiKey ? `?key=${encodeURIComponent(target.apiKey)}` : ''}`;

  let deleted = 0;
  for (let i = 0; i < docIds.length; i += MAX_BATCH_WRITES) {
    const chunk = docIds.slice(i, i + MAX_BATCH_WRITES).filter((id) => FIRESTORE_ID_PATTERN.test(id));
    if (chunk.length === 0) continue;
    const writes = chunk.map((id) => ({
      delete: `${docPrefix}/${id}`,
    }));
    const resp = await fetch(commitUrl, {
      method: 'POST',
      headers: getAuthHeaders(target),
      body: JSON.stringify({ writes }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) {
      throw new Error(`Batch delete failed for ${collectionId} (HTTP ${resp.status}).`);
    }
    deleted += chunk.length;
  }
  return deleted;
}

export async function tryFetchCloudRunMetadataAccessToken(): Promise<string | null> {
  try {
    const resp = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => ({}))) as { access_token?: string };
    return typeof data.access_token === 'string' && data.access_token.trim()
      ? data.access_token.trim()
      : null;
  } catch {
    return null;
  }
}

export async function buildTicketCleanupStatusReport(
  target: FirestoreRestTarget,
  nowMs: number = Date.now()
): Promise<{
  checkedAt: string;
  retentionDays: number;
  draws: Array<{
    summary: PermanentWinningSummary;
    cleanupStatus: string;
    eligibility: DrawCleanupEligibilityResult;
    cleanedTicketCount: number;
    cleanedAt: string;
  }>;
}> {
  const [drawDocs, prizeDocs] = await Promise.all([
    listFirestoreCollection(target, 'draws', 200),
    listFirestoreCollection(target, 'prizes', 200),
  ]);

  const prizeMap = new Map<string, PrizeCleanupState>();
  for (const pDoc of prizeDocs) {
    const prize = parsePrizeDoc(pDoc);
    if (prize.id) prizeMap.set(prize.id, prize);
  }

  const draws = drawDocs
    .map(parseDrawDoc)
    .map((draw) => {
      const eligibility = evaluateDrawCleanupEligibility(draw, prizeMap.get(draw.prizeId), nowMs);
      return {
        summary: buildPermanentWinningSummary(draw),
        cleanupStatus: draw.ticketCleanupStatus || 'pending',
        eligibility,
        cleanedTicketCount: Number(draw.cleanedTicketCount || 0),
        cleanedAt: draw.cleanedAt || '',
      };
    })
    .sort((a, b) => Date.parse(b.summary.announcementDate || '0') - Date.parse(a.summary.announcementDate || '0'));

  return {
    checkedAt: new Date(nowMs).toISOString(),
    retentionDays: TICKET_CLEANUP_DAYS,
    draws,
  };
}

export async function runScheduledTicketCleanup(
  target: FirestoreRestTarget,
  nowMs: number = Date.now()
): Promise<TicketCleanupRunSummary> {
  const summary: TicketCleanupRunSummary = {
    ranAt: new Date(nowMs).toISOString(),
    processedDraws: [],
    skippedDraws: [],
    deletedTicketsCount: 0,
    errors: [],
  };

  const [drawDocs, prizeDocs] = await Promise.all([
    listFirestoreCollection(target, 'draws', 200),
    listFirestoreCollection(target, 'prizes', 200),
  ]);

  const prizeMap = new Map<string, PrizeCleanupState>();
  for (const pDoc of prizeDocs) {
    const prize = parsePrizeDoc(pDoc);
    if (prize.id) prizeMap.set(prize.id, prize);
  }

  for (const rawDraw of drawDocs) {
    const draw = parseDrawDoc(rawDraw);
    const eligibility = evaluateDrawCleanupEligibility(draw, prizeMap.get(draw.prizeId), nowMs);

    if (!eligibility.eligible) {
      summary.skippedDraws.push({
        drawId: draw.id,
        prizeId: draw.prizeId,
        reason: eligibility.reason,
        ticketCleanupAt: eligibility.ticketCleanupAtIso,
      });
      continue;
    }

    try {
      // Idempotent processing lock prevents duplicate concurrent execution
      await patchDrawCleanupState(target, draw.id, {
        ticketCleanupStatus: 'processing',
        winningTicketPreserved: true,
      });

      let totalDeletedForDraw = 0;
      for (let loop = 0; loop < 10; loop += 1) {
        const ticketBatch = await queryTicketsForPrize(target, draw.prizeId, 500);
        const deletableIds = ticketBatch
          .filter((t) => !isTicketProtectedFromCleanup(t, draw))
          .map((t) => t.id);

        if (deletableIds.length === 0) break;
        const deletedNow = await batchDeleteDocs(target, 'tickets', deletableIds);
        totalDeletedForDraw += deletedNow;
        if (ticketBatch.length < 500) break;
      }

      const cleanedAtIso = new Date().toISOString();
      await patchDrawCleanupState(target, draw.id, {
        ticketCleanupStatus: 'completed',
        cleanedTicketCount: Number(draw.cleanedTicketCount || 0) + totalDeletedForDraw,
        cleanedAt: cleanedAtIso,
        winningTicketPreserved: true,
      });

      summary.deletedTicketsCount += totalDeletedForDraw;
      summary.processedDraws.push({
        drawId: draw.id,
        prizeId: draw.prizeId,
        deletedTicketsCount: totalDeletedForDraw,
        preservedWinningTicket: draw.winningTicketNumber,
        summary: buildPermanentWinningSummary(draw),
      });
    } catch (err) {
      // Reset lock to pending so a subsequent retry can safely resume
      await patchDrawCleanupState(target, draw.id, {
        ticketCleanupStatus: 'pending',
        winningTicketPreserved: true,
      }).catch(() => {});
      summary.errors.push({
        drawId: draw.id,
        message: err instanceof Error ? err.message : 'Ticket cleanup failed for draw.',
      });
    }
  }

  return summary;
}

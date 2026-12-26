import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, handleFirestoreError, OperationType } from './firebase';
import {
  formatPkr,
  formatPktDateTime,
  generateId,
  isSyntheticPhoneAuthEmail,
} from './formatters';
import {
  SUPPORT_EMAIL,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_TEL,
  SUPPORT_WHATSAPP_URL,
} from './supportConfig';
import type {
  DrawResult,
  EmailDispatchStatus,
  EmailOutboxRecord,
  Payment,
  Prize,
  TransactionalEmailEvent,
} from '../types/draw';

/**
 * Firebase Cloud Functions callable endpoint names for transactional emails.
 * Deploy matching HTTPS Callable functions (`onCall`) in your Firebase project,
 * or subscribe a Firestore trigger (`onDocumentCreated('emailOutbox/{emailId}')`)
 * to the `/emailOutbox` collection.
 */
export const EMAIL_CLOUD_FUNCTIONS = {
  TICKET_PURCHASE_CONFIRMATION: 'sendTicketPurchaseEmail',
  DRAW_WINNER_NOTIFICATION: 'sendDrawWinnerEmail',
} as const;

export interface CloudFunctionEmailRequest {
  outboxId: string;
  eventType: TransactionalEmailEvent;
  to: string;
  recipientName: string;
  subject: string;
  text: string;
  html: string;
  metadata: Record<string, string | number | string[]>;
}

export interface CloudFunctionEmailResponse {
  delivered: boolean;
  messageId?: string;
  provider?: string;
  error?: string;
}

export interface TestingRecordMetadata {
  isTesting: true;
  environment: 'testing';
  testRunId: string;
}

export interface TicketPurchaseEmailInput {
  payment: Payment;
  prize: Prize;
  recipientEmail: string;
  recipientName: string;
  drawScheduledAt?: string;
  triggeredByUid: string;
  testingMeta?: TestingRecordMetadata | null;
}

export interface DrawWinnerEmailInput {
  draw: DrawResult;
  prize: Prize;
  winnerEmail: string;
  winnerName: string;
  triggeredByUid: string;
  testingMeta?: TestingRecordMetadata | null;
}

export interface EmailDispatchResult {
  outboxId: string;
  status: EmailDispatchStatus;
  functionName: string;
  providerMessageId: string;
  errorMessage: string;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildTicketPurchaseTemplate(input: TicketPurchaseEmailInput): {
  subject: string;
  textBody: string;
  htmlBody: string;
} {
  const { payment, prize, recipientName, drawScheduledAt } = input;
  const formattedTotal = formatPkr(payment.amountPkr);
  const ticketList = payment.ticketNumbers.join(', ');
  const scheduleLabel = drawScheduledAt
    ? formatPktDateTime(drawScheduledAt)
    : 'Scheduled upon 100% campaign sellout (1 Week Later, 8:00 PM PKT)';

  const subject = `QismatDraw Receipt: ${payment.ticketCount} Confirmed Ticket(s) for ${prize.title}`.slice(0, 200);

  const textBody = [
    `Assalam-o-Alaikum ${recipientName},`,
    '',
    `Your payment has been verified and your QismatDraw lucky draw ticket(s) are now CONFIRMED.`,
    '',
    `Campaign: ${prize.title} (${prize.code})`,
    `Ticket Numbers: ${ticketList}`,
    `Quantity: ${payment.ticketCount}`,
    `Total Paid: ${formattedTotal}`,
    `Transaction Reference: ${payment.transactionId}`,
    `Payment Method: ${payment.method.replace('_', ' ').toUpperCase()}`,
    `Draw Schedule: ${scheduleLabel}`,
    '',
    `You can track your tickets and upcoming draw countdown anytime from your QismatDraw Dashboard.`,
  ]
    .join('\n')
    .slice(0, 4000);

  const safeTicketBadges = payment.ticketNumbers
    .map(
      (num) =>
        `<span style="display:inline-block;margin:2px 4px 2px 0;padding:4px 10px;border-radius:6px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-family:monospace;font-weight:700;font-size:13px;">${escapeHtml(num)}</span>`
    )
    .join('');

  const htmlBody = `
<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:28px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#065f46;text-transform:uppercase;">QismatDraw Pakistan · Official Ticket Receipt</div>
    <h1 style="margin:8px 0 12px;font-size:22px;color:#09090b;">Your Tickets Are Confirmed</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#3f3f46;">
      Assalam-o-Alaikum <strong>${escapeHtml(recipientName)}</strong>, your payment verification is complete and your entries are officially entered into the draw pool.
    </p>
    <div style="background:#f4f4f5;border-radius:10px;padding:16px;margin-bottom:18px;">
      <div style="font-size:12px;color:#52525b;margin-bottom:4px;">Campaign Prize</div>
      <div style="font-size:16px;font-weight:700;color:#09090b;">${escapeHtml(prize.title)} (${escapeHtml(prize.code)})</div>
      <div style="margin-top:12px;font-size:12px;color:#52525b;margin-bottom:6px;">Confirmed Ticket Number(s)</div>
      <div>${safeTicketBadges}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#27272a;">
      <tr><td style="padding:6px 0;color:#71717a;">Amount Paid</td><td style="padding:6px 0;text-align:right;font-weight:700;">${escapeHtml(formattedTotal)}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Transaction ID</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${escapeHtml(payment.transactionId)}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Payment Method</td><td style="padding:6px 0;text-align:right;text-transform:uppercase;">${escapeHtml(payment.method.replace('_', ' '))}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Draw Schedule</td><td style="padding:6px 0;text-align:right;">${escapeHtml(scheduleLabel)}</td></tr>
    </table>
    <p style="margin:20px 0 0;font-size:12px;color:#71717a;border-top:1px solid #e4e4e7;padding-top:14px;">
      Keep this receipt for your records. Every confirmed ticket is included in our cryptographically verifiable CSPRNG live draw.
    </p>
  </div>
</div>`.slice(0, 12000);

  return { subject, textBody, htmlBody };
}

function buildDrawWinnerTemplate(input: DrawWinnerEmailInput): {
  subject: string;
  textBody: string;
  htmlBody: string;
} {
  const { draw, prize, winnerName } = input;
  const formattedPrizeValue = formatPkr(draw.prizeValuePkr);
  const executedLabel = formatPktDateTime(draw.executedAt);

  const subject = `Congratulations! Ticket ${draw.winningTicketNumber} Won ${prize.title}`.slice(0, 200);

  const textBody = [
    `Congratulations ${winnerName}!`,
    '',
    `Your confirmed QismatDraw ticket has been selected as the official winner!`,
    '',
    `WINNING TICKET DETAILS`,
    `Prize Won: ${draw.prizeTitle} (${prize.code})`,
    `Estimated Value: ${formattedPrizeValue}`,
    `Winning Ticket Number: ${draw.winningTicketNumber}`,
    `Draw Executed: ${executedLabel}`,
    `Audit Digest (SHA-256): ${draw.auditDigest}`,
    '',
    `Next Step: Sign in to your QismatDraw Dashboard and open "My Wins" to confirm your delivery details and CNIC/contact verification.`,
    '',
    `CONTACT US (QISMATDRAW ADMIN)`,
    `Admin Email ID: ${SUPPORT_EMAIL}`,
    `Contact / WhatsApp Number: ${SUPPORT_PHONE_DISPLAY}`,
    `WhatsApp Direct: ${SUPPORT_WHATSAPP_URL}`,
  ]
    .join('\n')
    .slice(0, 4000);

  const htmlBody = `
<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
  <div style="background:#ffffff;border:1px solid #d1fae5;border-radius:14px;padding:28px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#065f46;text-transform:uppercase;">QismatDraw Pakistan · Official Winner Notice</div>
    <h1 style="margin:8px 0 12px;font-size:24px;color:#064e3b;">Congratulations, ${escapeHtml(winnerName)}!</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#3f3f46;">
      Your ticket was selected via our verifiable server-side CSPRNG lucky draw. Your win has been permanently recorded on the public winners ledger.
    </p>
    <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:18px;margin-bottom:18px;text-align:center;">
      <div style="font-size:12px;font-weight:600;color:#047857;text-transform:uppercase;">Winning Ticket Number</div>
      <div style="font-size:24px;font-weight:800;font-family:monospace;color:#064e3b;margin-top:4px;">${escapeHtml(draw.winningTicketNumber)}</div>
      <div style="font-size:15px;font-weight:700;color:#09090b;margin-top:10px;">${escapeHtml(draw.prizeTitle)} (${escapeHtml(prize.code)})</div>
      <div style="font-size:13px;color:#065f46;margin-top:2px;">Prize Value: ${escapeHtml(formattedPrizeValue)}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#27272a;margin-bottom:16px;">
      <tr><td style="padding:6px 0;color:#71717a;">Draw Executed</td><td style="padding:6px 0;text-align:right;">${escapeHtml(executedLabel)}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Eligible Pool Size</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${draw.eligibleTicketCount} ticket(s)</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Audit Digest</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${escapeHtml(draw.auditDigest.slice(0, 24))}...</td></tr>
    </table>
    <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:14px;margin-bottom:16px;">
      <div style="font-size:12px;font-weight:700;color:#312ecb;text-transform:uppercase;margin-bottom:6px;">Contact Us — QismatDraw Admin</div>
      <div style="font-size:13px;color:#1e1b4b;line-height:1.6;">
        <div><strong>Admin Email ID:</strong> <a href="mailto:${encodeURIComponent(SUPPORT_EMAIL)}" style="color:#312ecb;text-decoration:none;">${escapeHtml(SUPPORT_EMAIL)}</a></div>
        <div><strong>Contact / WhatsApp Number:</strong> <a href="tel:${escapeHtml(SUPPORT_PHONE_TEL)}" style="color:#312ecb;text-decoration:none;">${escapeHtml(SUPPORT_PHONE_DISPLAY)}</a></div>
      </div>
    </div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#27272a;border-top:1px solid #e4e4e7;padding-top:14px;">
      Sign in to your <strong>User Dashboard &rarr; My Wins</strong> on QismatDraw to submit your prize claim and courier delivery details.
    </p>
  </div>
</div>`.slice(0, 12000);

  return { subject, textBody, htmlBody };
}

/**
 * Persists an email dispatch document in `/emailOutbox/{outboxId}` and invokes
 * the corresponding Firebase Cloud Function (`httpsCallable`).
 *
 * If the remote Cloud Function has not been deployed yet or encounters a transient error,
 * the outbox document remains safely recorded for Firestore trigger processing or admin retry.
 */
async function queueAndInvokeEmailCloudFunction(params: {
  eventType: TransactionalEmailEvent;
  functionName: string;
  recipientUid: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  prizeId: string;
  referenceId: string;
  triggeredByUid: string;
  metadata: Record<string, string | number | string[]>;
  testingMeta?: TestingRecordMetadata | null;
}): Promise<EmailDispatchResult> {
  const cleanEmail = params.recipientEmail.trim().slice(0, 160);
  if (!cleanEmail || !cleanEmail.includes('@') || isSyntheticPhoneAuthEmail(cleanEmail)) {
    return {
      outboxId: '',
      status: 'failed',
      functionName: params.functionName,
      providerMessageId: '',
      errorMessage: 'Recipient account uses phone-only registration without an external email address.',
    };
  }

  const outboxId = generateId('eml');
  const outboxRef = doc(db, 'emailOutbox', outboxId);

  const autoInvokeEnabled =
    import.meta.env.VITE_ENABLE_EMAIL_CLOUD_FUNCTIONS === 'true';

  const initialRecord: Omit<EmailOutboxRecord, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    id: outboxId,
    eventType: params.eventType,
    functionName: params.functionName.slice(0, 80),
    recipientUid: params.recipientUid,
    recipientEmail: cleanEmail,
    recipientName: (params.recipientName || 'Participant').trim().slice(0, 100) || 'Participant',
    subject: params.subject.slice(0, 200),
    textBody: params.textBody.slice(0, 4000),
    htmlBody: params.htmlBody.slice(0, 12000),
    prizeId: params.prizeId,
    referenceId: params.referenceId,
    status: 'queued',
    providerMessageId: '',
    errorMessage: autoInvokeEnabled
      ? ''
      : `Queued in Firestore /emailOutbox/${outboxId}; Cloud Function trigger ready.`.slice(0, 500),
    triggeredBy: params.triggeredByUid,
    ...(params.testingMeta?.isTesting === true
      ? {
          isTesting: true,
          environment: 'testing' as const,
          testRunId: params.testingMeta.testRunId.slice(0, 128),
        }
      : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(outboxRef, initialRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `emailOutbox/${outboxId}`);
  }

  let finalStatus: EmailDispatchStatus = 'queued';
  let providerMessageId = '';
  let errorMessage = initialRecord.errorMessage;

  if (autoInvokeEnabled) {
    try {
      const callable = httpsCallable<CloudFunctionEmailRequest, CloudFunctionEmailResponse>(
        functions,
        params.functionName
      );
      const response = await callable({
        outboxId,
        eventType: params.eventType,
        to: cleanEmail,
        recipientName: initialRecord.recipientName,
        subject: initialRecord.subject,
        text: initialRecord.textBody,
        html: initialRecord.htmlBody,
        metadata: params.metadata,
      });

      if (response.data?.delivered) {
        finalStatus = 'sent';
        providerMessageId = String(response.data.messageId || outboxId).slice(0, 160);
        errorMessage = '';
      } else {
        finalStatus = 'failed';
        errorMessage = String(response.data?.error || 'Cloud Function returned delivered=false.').slice(0, 500);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const notDeployed =
        rawMsg.includes('not-found') ||
        rawMsg.includes('UNIMPLEMENTED') ||
        rawMsg.includes('Failed to fetch') ||
        rawMsg.includes('CORS');
      finalStatus = notDeployed ? 'queued' : 'failed';
      errorMessage = (
        notDeployed
          ? `Queued in Firestore /emailOutbox/${outboxId}; Cloud Function "${params.functionName}" awaiting deployment.`
          : rawMsg
      ).slice(0, 500);
    }

    if (finalStatus !== 'queued' || errorMessage) {
      try {
        await updateDoc(outboxRef, {
          status: finalStatus,
          providerMessageId,
          errorMessage,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `emailOutbox/${outboxId}`);
      }
    }
  }

  return {
    outboxId,
    status: finalStatus,
    functionName: params.functionName,
    providerMessageId,
    errorMessage,
  };
}

/**
 * Triggers the `sendTicketPurchaseEmail` Firebase Cloud Function when a user's
 * ticket purchase payment is verified and tickets are confirmed.
 */
export async function sendTicketPurchaseConfirmationEmail(
  input: TicketPurchaseEmailInput
): Promise<EmailDispatchResult> {
  const { subject, textBody, htmlBody } = buildTicketPurchaseTemplate(input);

  return queueAndInvokeEmailCloudFunction({
    eventType: 'ticket_purchase',
    functionName: EMAIL_CLOUD_FUNCTIONS.TICKET_PURCHASE_CONFIRMATION,
    recipientUid: input.payment.userId,
    recipientEmail: input.recipientEmail,
    recipientName: input.recipientName || input.payment.userName,
    subject,
    textBody,
    htmlBody,
    prizeId: input.prize.id,
    referenceId: input.payment.id,
    triggeredByUid: input.triggeredByUid,
    testingMeta: input.testingMeta ?? null,
    metadata: {
      paymentId: input.payment.id,
      transactionId: input.payment.transactionId,
      prizeId: input.prize.id,
      prizeCode: input.prize.code,
      prizeTitle: input.prize.title,
      ticketCount: input.payment.ticketCount,
      ticketNumbers: input.payment.ticketNumbers,
      amountPkr: input.payment.amountPkr,
      drawScheduledAt: input.drawScheduledAt || input.prize.drawScheduledAt || '',
    },
  });
}

/**
 * Triggers the `sendDrawWinnerEmail` Firebase Cloud Function when a live lucky
 * draw selects a winning ticket.
 */
export async function sendDrawWinnerNotificationEmail(
  input: DrawWinnerEmailInput
): Promise<EmailDispatchResult> {
  const { subject, textBody, htmlBody } = buildDrawWinnerTemplate(input);

  return queueAndInvokeEmailCloudFunction({
    eventType: 'draw_winner',
    functionName: EMAIL_CLOUD_FUNCTIONS.DRAW_WINNER_NOTIFICATION,
    recipientUid: input.draw.winnerUserId,
    recipientEmail: input.winnerEmail,
    recipientName: input.winnerName || input.draw.winnerDisplayName,
    subject,
    textBody,
    htmlBody,
    prizeId: input.prize.id,
    referenceId: input.draw.id,
    triggeredByUid: input.triggeredByUid,
    testingMeta: input.testingMeta ?? null,
    metadata: {
      drawId: input.draw.id,
      prizeId: input.prize.id,
      prizeTitle: input.draw.prizeTitle,
      prizeValuePkr: input.draw.prizeValuePkr,
      winningTicketId: input.draw.winningTicketId,
      winningTicketNumber: input.draw.winningTicketNumber,
      auditDigest: input.draw.auditDigest,
      executedAt: input.draw.executedAt,
    },
  });
}

/**
 * Allows administrators to re-invoke the Firebase Cloud Function for an existing
 * queued or failed `/emailOutbox/{emailId}` record.
 */
export async function retryTransactionalEmailDispatch(
  record: EmailOutboxRecord
): Promise<EmailDispatchResult> {
  const outboxRef = doc(db, 'emailOutbox', record.id);
  let status: EmailDispatchStatus = record.status;
  let providerMessageId = '';
  let errorMessage = '';

  try {
    const callable = httpsCallable<CloudFunctionEmailRequest, CloudFunctionEmailResponse>(
      functions,
      record.functionName
    );
    const response = await callable({
      outboxId: record.id,
      eventType: record.eventType,
      to: record.recipientEmail,
      recipientName: record.recipientName,
      subject: record.subject,
      text: record.textBody,
      html: record.htmlBody,
      metadata: {
        prizeId: record.prizeId,
        referenceId: record.referenceId,
        retry: 'true',
      },
    });

    if (response.data?.delivered) {
      status = 'sent';
      providerMessageId = String(response.data.messageId || record.id).slice(0, 160);
      errorMessage = '';
    } else {
      status = 'failed';
      errorMessage = String(response.data?.error || 'Cloud Function returned delivered=false.').slice(0, 500);
    }
  } catch (err) {
    status = 'failed';
    errorMessage = (err instanceof Error ? err.message : String(err)).slice(0, 500);
  }

  try {
    await updateDoc(outboxRef, {
      status,
      providerMessageId,
      errorMessage,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `emailOutbox/${record.id}`);
  }

  return {
    outboxId: record.id,
    status,
    functionName: record.functionName,
    providerMessageId,
    errorMessage,
  };
}

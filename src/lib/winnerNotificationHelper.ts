import { auth } from './firebase';
import { formatPkr, formatPktDateTime, isSyntheticPhoneAuthEmail } from './formatters';
import {
  SUPPORT_EMAIL,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_TEL,
  SUPPORT_WHATSAPP_URL,
} from './supportConfig';
import type { DrawResult, Prize, UserProfile } from '../types/draw';

export interface WinnerCongratulationPayload {
  winnerName: string;
  winnerEmail: string;
  winnerPhone: string;
  adminEmail: string;
  adminPhone: string;
  subject: string;
  whatsappText: string;
  emailText: string;
  emailHtml: string;
  whatsappDirectUrl: string;
  mailtoDirectUrl: string;
}

export interface ChannelDispatchOutcome {
  status: 'sent' | 'queued' | 'ready' | 'skipped' | 'failed';
  provider: string;
  messageId?: string;
  detail: string;
}

export interface WinnerAutoDispatchResponse {
  ok: boolean;
  drawId: string;
  email: ChannelDispatchOutcome;
  whatsapp: ChannelDispatchOutcome;
  whatsappDirectUrl: string;
  mailtoDirectUrl: string;
  adminContact: {
    email: string;
    phone: string;
  };
  error?: string;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizePhoneForWhatsApp(phone?: string | null): string {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Convert Pakistani local mobile numbers like 03001234567 -> 923001234567
  if (digits.length === 11 && digits.startsWith('03')) {
    digits = `92${digits.slice(1)}`;
  }
  if (digits.length < 7 || digits.length > 16) return '';
  return digits;
}

export function buildWinnerCongratulationPayload(params: {
  draw: DrawResult;
  prize?: Pick<Prize, 'code' | 'title' | 'category'> | null;
  winner?: Pick<UserProfile, 'displayName' | 'email' | 'phone' | 'city'> | null;
  adminEmail?: string;
  adminPhone?: string;
}): WinnerCongratulationPayload {
  const { draw, prize, winner } = params;
  const winnerName =
    (winner?.displayName || draw.winnerDisplayName || 'Lucky Winner').trim() || 'Lucky Winner';
  const rawEmail = (winner?.email || '').trim();
  const winnerEmail =
    rawEmail && rawEmail.includes('@') && !isSyntheticPhoneAuthEmail(rawEmail) ? rawEmail : '';
  const winnerPhone = (winner?.phone || '').trim();

  const adminEmail = (params.adminEmail || SUPPORT_EMAIL).trim() || SUPPORT_EMAIL;
  const adminPhone = (params.adminPhone || SUPPORT_PHONE_DISPLAY).trim() || SUPPORT_PHONE_DISPLAY;
  const formattedPrizeValue = formatPkr(draw.prizeValuePkr);
  const executedLabel = formatPktDateTime(draw.executedAt);
  const prizeCodeLabel = prize?.code ? ` (${prize.code})` : '';

  const subject =
    `Congratulations ${winnerName}! Winning Ticket ${draw.winningTicketNumber} Won ${draw.prizeTitle}`.slice(
      0,
      200
    );

  const whatsappText = [
    `CONGRATULATIONS ${winnerName}!`,
    '',
    `You are the official winner of the QismatDraw Lucky Draw!`,
    '',
    `Winning Ticket Details:`,
    `• Prize Won: ${draw.prizeTitle}${prizeCodeLabel}`,
    `• Prize Value: ${formattedPrizeValue}`,
    `• Winning Ticket Number: ${draw.winningTicketNumber}`,
    `• Draw Date & Time: ${executedLabel}`,
    `• Draw Verification ID: ${draw.auditDigest.slice(0, 24)}`,
    '',
    `Next Step: Sign in to your QismatDraw account -> My Wins to submit your delivery/handover details, or contact our team directly:`,
    '',
    `Contact Us (QismatDraw Admin):`,
    `• Admin Email: ${adminEmail}`,
    `• Contact / WhatsApp Number: ${adminPhone}`,
    '',
    `Thank you for participating with QismatDraw!`,
  ].join('\n');

  const emailText = [
    `Congratulations ${winnerName}!`,
    '',
    `Your confirmed QismatDraw ticket has been selected as the official winner!`,
    '',
    `WINNING TICKET DETAILS`,
    `Prize Won: ${draw.prizeTitle}${prizeCodeLabel}`,
    `Estimated Value: ${formattedPrizeValue}`,
    `Winning Ticket Number: ${draw.winningTicketNumber}`,
    `Draw Executed: ${executedLabel}`,
    `Eligible Pool Size: ${draw.eligibleTicketCount} ticket(s)`,
    `Audit Digest (SHA-256): ${draw.auditDigest}`,
    '',
    `NEXT STEP`,
    `Sign in to your QismatDraw Dashboard and open "My Wins" to submit your prize claim and delivery verification details.`,
    '',
    `CONTACT US (QISMATDRAW ADMIN)`,
    `Admin Email ID: ${adminEmail}`,
    `Contact / WhatsApp Number: ${adminPhone}`,
    `WhatsApp Direct: ${SUPPORT_WHATSAPP_URL}`,
  ]
    .join('\n')
    .slice(0, 4000);

  const emailHtml = `
<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
  <div style="background:#ffffff;border:1px solid #d1fae5;border-radius:14px;padding:28px;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#065f46;text-transform:uppercase;">QismatDraw Pakistan · Official Winner Announcement</div>
    <h1 style="margin:8px 0 12px;font-size:24px;color:#064e3b;">Congratulations, ${escapeHtml(winnerName)}!</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#3f3f46;">
      We are thrilled to inform you that your confirmed ticket has won our official cryptographically verifiable QismatDraw lucky draw!
    </p>
    <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:18px;margin-bottom:18px;text-align:center;">
      <div style="font-size:12px;font-weight:600;color:#047857;text-transform:uppercase;">Winning Ticket Number</div>
      <div style="font-size:24px;font-weight:800;font-family:monospace;color:#064e3b;margin-top:4px;">${escapeHtml(draw.winningTicketNumber)}</div>
      <div style="font-size:16px;font-weight:700;color:#09090b;margin-top:10px;">${escapeHtml(draw.prizeTitle)}${escapeHtml(prizeCodeLabel)}</div>
      <div style="font-size:13px;font-weight:700;color:#065f46;margin-top:2px;">Prize Value: ${escapeHtml(formattedPrizeValue)}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#27272a;margin-bottom:18px;">
      <tr><td style="padding:6px 0;color:#71717a;">Winner Name</td><td style="padding:6px 0;text-align:right;font-weight:700;">${escapeHtml(winnerName)}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Draw Executed</td><td style="padding:6px 0;text-align:right;">${escapeHtml(executedLabel)}</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Eligible Pool Size</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${draw.eligibleTicketCount} ticket(s)</td></tr>
      <tr><td style="padding:6px 0;color:#71717a;">Audit Digest</td><td style="padding:6px 0;text-align:right;font-family:monospace;">${escapeHtml(draw.auditDigest.slice(0, 24))}...</td></tr>
    </table>
    <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:16px;margin-bottom:16px;">
      <div style="font-size:12px;font-weight:700;color:#312ecb;text-transform:uppercase;margin-bottom:8px;">Contact Us — QismatDraw Admin Team</div>
      <div style="font-size:13px;color:#1e1b4b;line-height:1.6;">
        <div><strong>Admin Email ID:</strong> <a href="mailto:${encodeURIComponent(adminEmail)}" style="color:#312ecb;text-decoration:none;">${escapeHtml(adminEmail)}</a></div>
        <div><strong>Contact / WhatsApp Number:</strong> <a href="tel:${escapeHtml(SUPPORT_PHONE_TEL)}" style="color:#312ecb;text-decoration:none;">${escapeHtml(adminPhone)}</a></div>
      </div>
    </div>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#27272a;border-top:1px solid #e4e4e7;padding-top:14px;">
      Sign in to your <strong>User Dashboard &rarr; My Wins</strong> on QismatDraw to submit your prize claim and delivery details, or reach out using the Contact Us details above.
    </p>
  </div>
</div>`.slice(0, 12000);

  const waDigits = normalizePhoneForWhatsApp(winnerPhone);
  const whatsappDirectUrl = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappText)}`
    : `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  const mailtoDirectUrl = `mailto:${encodeURIComponent(winnerEmail)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(emailText)}`;

  return {
    winnerName,
    winnerEmail,
    winnerPhone,
    adminEmail,
    adminPhone,
    subject,
    whatsappText,
    emailText,
    emailHtml,
    whatsappDirectUrl,
    mailtoDirectUrl,
  };
}

export async function dispatchWinnerNotificationsServer(params: {
  draw: DrawResult;
  prize?: Pick<Prize, 'code' | 'title' | 'category'> | null;
  winner?: Pick<UserProfile, 'displayName' | 'email' | 'phone' | 'city'> | null;
  adminEmail?: string;
  adminPhone?: string;
}): Promise<WinnerAutoDispatchResponse> {
  const payload = buildWinnerCongratulationPayload(params);

  const fallbackResult = (reason: string): WinnerAutoDispatchResponse => ({
    ok: false,
    drawId: params.draw.id,
    email: {
      status: payload.winnerEmail ? 'queued' : 'skipped',
      provider: 'outbox',
      detail: payload.winnerEmail
        ? reason
        : 'Winner account has no external email address on file.',
    },
    whatsapp: {
      status: payload.winnerPhone ? 'ready' : 'skipped',
      provider: 'whatsapp_direct',
      detail: payload.winnerPhone
        ? 'WhatsApp congratulation message ready to open.'
        : 'Winner account has no phone/WhatsApp number on file.',
    },
    whatsappDirectUrl: payload.whatsappDirectUrl,
    mailtoDirectUrl: payload.mailtoDirectUrl,
    adminContact: {
      email: payload.adminEmail,
      phone: payload.adminPhone,
    },
    error: reason,
  });

  try {
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      await auth.authStateReady().catch(() => undefined);
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return fallbackResult('Admin sign-in is required to dispatch winner notifications.');
    }
    const idToken = await currentUser.getIdToken();

    const resp = await fetch('/api/notifications/winner-dispatch', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Firebase-Auth': idToken,
      },
      body: JSON.stringify({
        drawId: params.draw.id,
        prizeTitle: params.draw.prizeTitle,
        prizeCode: params.prize?.code || '',
        prizeValuePkr: params.draw.prizeValuePkr,
        winningTicketNumber: params.draw.winningTicketNumber,
        executedAt: params.draw.executedAt,
        auditDigest: params.draw.auditDigest,
        eligibleTicketCount: params.draw.eligibleTicketCount,
        winnerName: payload.winnerName,
        winnerEmail: payload.winnerEmail,
        winnerPhone: payload.winnerPhone,
        adminEmail: payload.adminEmail,
        adminPhone: payload.adminPhone,
        subject: payload.subject,
        emailText: payload.emailText,
        emailHtml: payload.emailHtml,
        whatsappText: payload.whatsappText,
      }),
    });

    const text = await resp.text();
    const data = text ? (JSON.parse(text) as Partial<WinnerAutoDispatchResponse>) : {};

    if (!resp.ok) {
      return fallbackResult(data.error || `Server returned ${resp.status}`);
    }

    return {
      ok: Boolean(data.ok),
      drawId: params.draw.id,
      email: data.email || fallbackResult('Email queued.').email,
      whatsapp: data.whatsapp || fallbackResult('WhatsApp ready.').whatsapp,
      whatsappDirectUrl: payload.whatsappDirectUrl,
      mailtoDirectUrl: payload.mailtoDirectUrl,
      adminContact: data.adminContact || {
        email: payload.adminEmail,
        phone: payload.adminPhone,
      },
    };
  } catch (err) {
    return fallbackResult(
      err instanceof Error ? err.message : 'Unable to reach notification dispatch service.'
    );
  }
}

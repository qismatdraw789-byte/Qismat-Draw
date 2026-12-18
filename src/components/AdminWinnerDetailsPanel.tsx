import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
  User,
  Wallet,
} from 'lucide-react';
import {
  copyTextToClipboard,
  formatPkr,
  formatPktDateTime,
  isSyntheticPhoneAuthEmail,
} from '../lib/formatters';
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY } from '../lib/supportConfig';
import {
  buildWinnerCongratulationPayload,
  dispatchWinnerNotificationsServer,
  type WinnerAutoDispatchResponse,
} from '../lib/winnerNotificationHelper';
import type { DrawResult, Prize, UserProfile } from '../types/draw';

interface AdminWinnerDetailsPanelProps {
  draw: DrawResult;
  prize?: Pick<Prize, 'code' | 'title' | 'category'> | null;
  winner?: UserProfile | null;
  formatMoney?: (amountPkr: number) => string;
  variant?: 'light' | 'dark';
  autoDispatchedHint?: boolean;
}

export function AdminWinnerDetailsPanel({
  draw,
  prize = null,
  winner = null,
  formatMoney = formatPkr,
  variant = 'light',
  autoDispatchedHint = false,
}: AdminWinnerDetailsPanelProps) {
  const [sending, setSending] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<WinnerAutoDispatchResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const payload = useMemo(
    () =>
      buildWinnerCongratulationPayload({
        draw,
        prize,
        winner,
        adminEmail: SUPPORT_EMAIL,
        adminPhone: SUPPORT_PHONE_DISPLAY,
      }),
    [draw, prize, winner]
  );

  const hasValidEmail = Boolean(
    winner?.email && !isSyntheticPhoneAuthEmail(winner.email) && winner.email.includes('@')
  );
  const hasPhone = Boolean(winner?.phone && winner.phone.trim().length > 0);
  const isDark = variant === 'dark';

  const handleDispatchNow = async () => {
    setSending(true);
    try {
      const res = await dispatchWinnerNotificationsServer({
        draw,
        prize,
        winner,
        adminEmail: SUPPORT_EMAIL,
        adminPhone: SUPPORT_PHONE_DISPLAY,
      });
      setDispatchResult(res);
    } finally {
      setSending(false);
    }
  };

  const handleCopyMessage = async () => {
    const ok = await copyTextToClipboard(payload.whatsappText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      className={`rounded-xl border p-4 space-y-3.5 text-left ${
        isDark
          ? 'bg-zinc-900/90 border-emerald-400/35 text-zinc-100'
          : 'bg-[var(--qd-accent-soft)] border-[var(--qd-accent-border)] text-zinc-900'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck
            className={`w-4 h-4 shrink-0 ${isDark ? 'text-emerald-400' : 'text-[var(--qd-accent)]'}`}
          />
          <span
            className={`text-xs font-extrabold uppercase tracking-wider ${
              isDark ? 'text-emerald-300' : 'text-[var(--qd-accent)]'
            }`}
          >
            Admin Only · Winner Full Details &amp; Auto Outreach
          </span>
        </div>
        {autoDispatchedHint && !dispatchResult && (
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
              isDark
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                : 'bg-emerald-100 text-emerald-900 border border-emerald-200'
            }`}
          >
            <Check className="w-3 h-3" />
            Email &amp; WhatsApp Auto-Triggered
          </span>
        )}
      </div>

      {/* Winner Full Profile & Ticket Details Grid */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs rounded-lg p-3 border ${
          isDark
            ? 'bg-zinc-950/75 border-white/10'
            : 'bg-white border-[var(--qd-accent-border)]'
        }`}
      >
        <div className="min-w-0">
          <div className={`text-[10px] font-semibold uppercase ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            Winner Full Name
          </div>
          <div className="font-bold flex items-center gap-1.5 mt-0.5 break-words">
            <User className="w-3.5 h-3.5 shrink-0 opacity-70" />
            <span>{payload.winnerName}</span>
          </div>
          <div className={`text-[10px] font-mono-tabular mt-0.5 truncate ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            UID: {draw.winnerUserId}
          </div>
        </div>

        <div className="min-w-0">
          <div className={`text-[10px] font-semibold uppercase ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            Phone / WhatsApp Number
          </div>
          {hasPhone ? (
            <a
              href={`tel:${(winner?.phone || '').replace(/\s+/g, '')}`}
              className={`font-mono-tabular font-bold inline-flex items-center gap-1.5 mt-0.5 hover:underline ${
                isDark ? 'text-emerald-300' : 'text-emerald-800'
              }`}
            >
              <Phone className="w-3.5 h-3.5 shrink-0" />
              <span>{winner?.phone}</span>
            </a>
          ) : (
            <div className={`mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>
              Not on file
            </div>
          )}
          {winner?.city && (
            <div className={`text-[11px] flex items-center gap-1 mt-0.5 ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
              <MapPin className="w-3 h-3 shrink-0 opacity-70" />
              <span>{winner.city}</span>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className={`text-[10px] font-semibold uppercase ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            Winner Email Address
          </div>
          {hasValidEmail ? (
            <a
              href={payload.mailtoDirectUrl}
              className={`font-semibold inline-flex items-center gap-1.5 mt-0.5 break-all hover:underline ${
                isDark ? 'text-amber-300' : 'text-[var(--qd-accent)]'
              }`}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>{winner!.email}</span>
            </a>
          ) : (
            <div className={`mt-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>
              Phone-only account (no email)
            </div>
          )}
          {typeof winner?.walletBalancePkr === 'number' && (
            <div className={`text-[11px] flex items-center gap-1 mt-0.5 font-mono-tabular ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
              <Wallet className="w-3 h-3 shrink-0 opacity-70" />
              <span>Wallet: {formatMoney(winner.walletBalancePkr)}</span>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className={`text-[10px] font-semibold uppercase ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
            Winning Ticket &amp; Claim
          </div>
          <div className={`font-mono-tabular font-extrabold mt-0.5 ${isDark ? 'text-amber-300' : 'text-emerald-900'}`}>
            {draw.winningTicketNumber}
          </div>
          <div className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
            {formatPktDateTime(draw.executedAt)} · <span className="capitalize font-semibold">{draw.claimStatus.replace('_', ' ')}</span>
          </div>
        </div>
      </div>

      {draw.claimNotes && (
        <div
          className={`text-xs rounded-lg px-3 py-2 border ${
            isDark
              ? 'bg-zinc-950/60 border-white/10 text-zinc-200'
              : 'bg-white border-zinc-200 text-zinc-700'
          }`}
        >
          <span className="font-bold">Winner Claim Note:</span> {draw.claimNotes}
        </div>
      )}

      {/* Contact Us Details Included in Outgoing Congratulation Messages */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 text-[11px] rounded-lg px-3 py-2 border ${
          isDark
            ? 'bg-white/10 border-white/15 text-zinc-100'
            : 'bg-white border-[var(--qd-accent-border)] text-zinc-700'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className={`font-bold uppercase tracking-wide ${isDark ? 'text-amber-300' : 'text-[var(--qd-accent)]'}`}>
            Contact Us Included:
          </span>
          <span>
            Admin Email: <strong className="font-mono-tabular">{payload.adminEmail}</strong>
          </span>
          <span>
            Contact Number: <strong className="font-mono-tabular">{payload.adminPhone}</strong>
          </span>
        </div>
        <button
          type="button"
          onClick={() => setPreviewOpen((prev) => !prev)}
          className={`inline-flex items-center gap-1 font-semibold cursor-pointer ${
            isDark ? 'text-amber-300 hover:text-amber-200' : 'text-[var(--qd-accent)] hover:underline'
          }`}
        >
          {previewOpen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{previewOpen ? 'Hide Message' : 'Preview Message'}</span>
        </button>
      </div>

      {previewOpen && (
        <pre
          className={`text-[11px] leading-relaxed whitespace-pre-wrap font-sans rounded-lg p-3 border max-h-56 overflow-y-auto ${
            isDark
              ? 'bg-zinc-950 border-white/15 text-zinc-200'
              : 'bg-white border-zinc-200 text-zinc-800'
          }`}
        >
          {payload.whatsappText}
        </pre>
      )}

      {/* Action Buttons: Auto-Send Server Email+WhatsApp, Direct WhatsApp, Direct Email, Copy */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={sending}
          onClick={() => void handleDispatchNow()}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
            isDark
              ? 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
              : 'bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)]'
          }`}
        >
          {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>{sending ? 'Sending...' : 'Send Email & WhatsApp'}</span>
        </button>

        <a
          href={payload.whatsappDirectUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors whitespace-nowrap"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          <span>{hasPhone ? 'Open WhatsApp Message' : 'Share via WhatsApp'}</span>
        </a>

        {hasValidEmail && (
          <a
            href={payload.mailtoDirectUrl}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap ${
              isDark
                ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                : 'bg-white hover:bg-zinc-50 border-zinc-300 text-zinc-900'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Open Email</span>
          </a>
        )}

        <button
          type="button"
          onClick={() => void handleCopyMessage()}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
            isDark
              ? 'bg-white/5 hover:bg-white/15 border-white/15 text-zinc-200'
              : 'bg-white hover:bg-zinc-50 border-zinc-200 text-zinc-700'
          }`}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied!' : 'Copy Message'}</span>
        </button>
      </div>

      {dispatchResult && (
        <div
          className={`text-[11px] rounded-lg px-3 py-2 border space-y-1 ${
            isDark
              ? 'bg-zinc-950/80 border-emerald-400/30 text-zinc-200'
              : 'bg-white border-emerald-200 text-zinc-700'
          }`}
        >
          <div>
            <strong>Email ({dispatchResult.email.status}):</strong> {dispatchResult.email.detail}
          </div>
          <div>
            <strong>WhatsApp ({dispatchResult.whatsapp.status}):</strong> {dispatchResult.whatsapp.detail}
          </div>
        </div>
      )}
    </div>
  );
}

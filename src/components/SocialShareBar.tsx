import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  MessageSquareText,
  Share2,
} from 'lucide-react';
import {
  buildCampaignShareUrl,
  copyTextToClipboard,
  formatPkr,
  isAiStudioPreviewOrigin,
  isDevPreviewOrigin,
  normalizeCustomPublicOrigin,
} from '../lib/formatters';
import type { Prize, UserProfile } from '../types/draw';

interface SocialShareBarProps {
  prize: Prize;
  user?: UserProfile | null;
  isAdmin?: boolean;
  formatMoney?: (amountPkr: number) => string;
  logosOnly?: boolean;
  publicShareOrigin?: string;
  onSavePublicShareOrigin?: (origin: string) => Promise<void> | void;
  onOpenSharedPrize?: (prize: Prize) => void;
}

export function SocialShareBar({
  prize,
  isAdmin = false,
  formatMoney = formatPkr,
  logosOnly = false,
  publicShareOrigin = '',
  onSavePublicShareOrigin,
  onOpenSharedPrize,
}: SocialShareBarProps) {
  const [copiedState, setCopiedState] = useState<'idle' | 'copied' | 'select'>('idle');
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string>('');
  const [useSharedPreviewOrigin, setUseSharedPreviewOrigin] = useState(true);
  const [showCompactLinkBox, setShowCompactLinkBox] = useState(false);
  const [editingCustomOrigin, setEditingCustomOrigin] = useState(false);
  const [customOriginInput, setCustomOriginInput] = useState(publicShareOrigin);
  const [savingOrigin, setSavingOrigin] = useState(false);
  const [originError, setOriginError] = useState('');
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const isDevHost = isDevPreviewOrigin();
  const isPreviewHost = isAiStudioPreviewOrigin();
  const supportsWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    setCustomOriginInput(publicShareOrigin);
  }, [publicShareOrigin]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showTempFeedback = (msg: string, ms = 3000) => {
    setShareFeedback(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setShareFeedback('');
      feedbackTimerRef.current = null;
    }, ms);
  };

  const effectiveCustomOrigin = normalizeCustomPublicOrigin(publicShareOrigin);
  const remaining = Math.max(0, prize.totalTickets - prize.soldTickets);
  const shareUrl = buildCampaignShareUrl(
    prize.id,
    useSharedPreviewOrigin,
    effectiveCustomOrigin
  );

  const shareUrlHost = (() => {
    try {
      return new URL(shareUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const isShareUrlPreviewOnly =
    shareUrlHost.startsWith('ais-dev-') || shareUrlHost.startsWith('ais-pre-');
  const openInCurrentApp = Boolean(onOpenSharedPrize && isShareUrlPreviewOnly);

  const shareMessage =
    remaining > 0
      ? `Win ${prize.title} (worth ${formatMoney(prize.prizeValuePkr)}) on QismatDraw! Entries from ${formatMoney(prize.ticketPricePkr)} (${remaining} tickets left).`
      : `Watch the Live Lucky Draw for ${prize.title} (worth ${formatMoney(prize.prizeValuePkr)}) on QismatDraw!`;

  const fullShareMessage = `${shareMessage}\n${shareUrl}`;

  // Put URL on a separate line and use wa.me so WhatsApp on iOS, Android, and Web parses the full link cleanly
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(fullShareMessage)}`;
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareMessage)}`;
  const facebookUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`;
  const twitterUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(shareMessage)}&url=${encodeURIComponent(shareUrl)}`;

  const handleCopyLink = async () => {
    if (logosOnly) {
      setShowCompactLinkBox(true);
    }
    const ok = await copyTextToClipboard(shareUrl, linkInputRef.current);
    if (ok) {
      setCopiedState('copied');
      showTempFeedback('Campaign link copied! Paste it in WhatsApp, Telegram, or SMS.');
      window.setTimeout(() => setCopiedState('idle'), 2200);
    } else {
      window.setTimeout(() => {
        if (linkInputRef.current) {
          linkInputRef.current.focus();
          linkInputRef.current.select();
          try {
            linkInputRef.current.setSelectionRange(0, shareUrl.length);
          } catch {
            // Ignore selection range errors
          }
        }
      }, 40);
      setCopiedState('select');
      showTempFeedback('Link selected below — press Ctrl+C (or tap & hold Copy).', 3600);
      window.setTimeout(() => setCopiedState('idle'), 3600);
    }
  };

  const handleCopyMessage = async () => {
    const ok = await copyTextToClipboard(fullShareMessage);
    if (ok) {
      setCopiedMsg(true);
      showTempFeedback('Campaign message + link copied!');
      window.setTimeout(() => setCopiedMsg(false), 2200);
    } else {
      await handleCopyLink();
    }
  };

  const handleNativeShare = async () => {
    if (supportsWebShare) {
      try {
        await navigator.share({
          title: `${prize.title} — QismatDraw`,
          text: shareMessage,
          url: shareUrl,
        });
        showTempFeedback('Share sheet opened!');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await handleCopyLink();
  };

  const handleOpenInApp = () => {
    if (!onOpenSharedPrize) return;
    onOpenSharedPrize(prize);
  };

  const handleSaveOrigin = async () => {
    if (!onSavePublicShareOrigin) return;
    setOriginError('');
    const raw = customOriginInput.trim();
    if (!raw) {
      setSavingOrigin(true);
      try {
        await onSavePublicShareOrigin('');
        setEditingCustomOrigin(false);
        showTempFeedback('Reset to current app URL.');
      } catch (err) {
        setOriginError(err instanceof Error ? err.message : 'Unable to clear public URL.');
      } finally {
        setSavingOrigin(false);
      }
      return;
    }
    const normalized = normalizeCustomPublicOrigin(raw);
    if (!normalized) {
      setOriginError('Enter a valid deployed URL (for example: https://your-app.run.app).');
      return;
    }
    if (normalized.includes('://ais-dev-') || normalized.includes('://ais-pre-')) {
      setOriginError(
        'Avoid private AI Studio preview URLs (ais-dev- / ais-pre-). Enter your deployed public URL instead.'
      );
      return;
    }
    setSavingOrigin(true);
    try {
      await onSavePublicShareOrigin(normalized);
      setCustomOriginInput(normalized);
      setEditingCustomOrigin(false);
      showTempFeedback('Public share URL saved! All share links now use your deployed address.');
    } catch (err) {
      setOriginError(err instanceof Error ? err.message : 'Unable to save public URL.');
    } finally {
      setSavingOrigin(false);
    }
  };

  const logoButtonClass =
    'w-11 h-11 rounded-full bg-white border border-zinc-200/90 hover:border-zinc-300 hover:-translate-y-0.5 shadow-2xs flex items-center justify-center transition-all cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--qd-buy-btn)]';

  const socialLogoRow = (
    <div className="flex flex-wrap items-center gap-2.5">
      {/* WhatsApp */}
      <a
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => showTempFeedback('Opening WhatsApp share...')}
        aria-label={`Share ${prize.title} on WhatsApp`}
        title="Share on WhatsApp"
        className={`${logoButtonClass} hover:bg-emerald-50 hover:border-emerald-300`}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-[#25D366]" aria-hidden="true">
          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2m5.79 14.12c-.24.68-1.41 1.3-1.95 1.38-.51.08-1.15.11-1.85-.11-.43-.14-.98-.32-1.69-.63-2.98-1.29-4.92-4.3-5.07-4.5-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.38.79-.38h.57c.18 0 .43-.07.67.51.25.6.85 2.07.92 2.22.08.15.13.33.03.53-.1.2-.15.33-.3.51-.15.18-.32.4-.45.54-.15.15-.31.32-.13.62.18.3.8 1.31 1.71 2.12 1.18 1.05 2.17 1.38 2.48 1.53.3.15.48.13.66-.08.18-.2.76-.88.96-1.19.2-.3.41-.25.68-.15.28.1 1.76.83 2.06.98.3.15.5.23.58.35.07.13.07.73-.17 1.41Z" />
        </svg>
      </a>

      {/* Facebook */}
      <a
        href={facebookUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => showTempFeedback('Opening Facebook share...')}
        aria-label={`Share ${prize.title} on Facebook`}
        title="Share on Facebook"
        className={`${logoButtonClass} hover:bg-blue-50 hover:border-blue-300`}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-[#1877F2]" aria-hidden="true">
          <path d="M22 12a10 10 0 1 0-11.56 9.88v-6.99H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.78-3.89 1.09 0 2.24.2 2.24.2v2.46H15.2c-1.24 0-1.63.77-1.63 1.56V12h2.77l-.44 2.89h-2.33v6.99A10 10 0 0 0 22 12Z" />
        </svg>
      </a>

      {/* Telegram */}
      <a
        href={telegramUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => showTempFeedback('Opening Telegram share...')}
        aria-label={`Share ${prize.title} on Telegram`}
        title="Share on Telegram"
        className={`${logoButtonClass} hover:bg-sky-50 hover:border-sky-300`}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5 fill-[#229ED9]" aria-hidden="true">
          <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 0 0-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
        </svg>
      </a>

      {/* X (Twitter) */}
      <a
        href={twitterUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => showTempFeedback('Opening X share...')}
        aria-label={`Share ${prize.title} on X`}
        title="Share on X"
        className={`${logoButtonClass} hover:bg-zinc-100`}
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-zinc-900" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      </a>

      {/* Copy Campaign Link Logo Button */}
      <button
        type="button"
        onClick={handleCopyLink}
        aria-label={`Copy share link for ${prize.title}`}
        title={copiedState === 'copied' ? 'Link Copied' : 'Copy Campaign Link'}
        className={`${logoButtonClass} hover:bg-[var(--qd-accent-soft)] hover:border-[var(--qd-accent-border)]`}
      >
        {copiedState === 'copied' ? (
          <Check className="w-4 h-4 text-emerald-600" />
        ) : (
          <Link2 className="w-4 h-4 text-[var(--qd-accent)]" />
        )}
      </button>

      {/* Copy Campaign Message + Link */}
      <button
        type="button"
        onClick={handleCopyMessage}
        aria-label={`Copy share message for ${prize.title}`}
        title={copiedMsg ? 'Message Copied' : 'Copy Message + Link'}
        className={`${logoButtonClass} hover:bg-[var(--qd-accent-soft)] hover:border-[var(--qd-accent-border)]`}
      >
        {copiedMsg ? (
          <Check className="w-4 h-4 text-emerald-600" />
        ) : (
          <MessageSquareText className="w-4 h-4 text-zinc-700" />
        )}
      </button>

      {/* Native Share Sheet (when supported by device) */}
      {supportsWebShare && (
        <button
          type="button"
          onClick={handleNativeShare}
          aria-label={`More share options for ${prize.title}`}
          title="Share via device"
          className={`${logoButtonClass} hover:bg-[var(--qd-accent-soft)] hover:border-[var(--qd-accent-border)]`}
        >
          <Share2 className="w-4 h-4 text-[var(--qd-accent)]" />
        </button>
      )}
    </div>
  );

  const openActionControl = openInCurrentApp ? (
    <button
      type="button"
      onClick={handleOpenInApp}
      title="Open this shared campaign directly inside the app"
      className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 rounded-xl text-xs font-semibold transition-colors shrink-0 cursor-pointer"
    >
      <ExternalLink className="w-3.5 h-3.5 text-[var(--qd-accent)] shrink-0" />
      <span className="hidden sm:inline">Open</span>
    </button>
  ) : (
    <a
      href={shareUrl}
      target="_blank"
      rel="noopener noreferrer"
      title="Open campaign share link in new tab"
      className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-800 rounded-xl text-xs font-semibold transition-colors shrink-0"
    >
      <ExternalLink className="w-3.5 h-3.5 text-[var(--qd-accent)] shrink-0" />
      <span className="hidden sm:inline">Open</span>
    </a>
  );

  // Compact Social Media Logos-Only Bar (used in Live Draw Window)
  if (logosOnly) {
    return (
      <div className="pt-2 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-semibold text-zinc-600">Share Active Campaign</span>
            {socialLogoRow}
          </div>
          {shareFeedback && (
            <span className="text-[11px] font-semibold text-emerald-700">{shareFeedback}</span>
          )}
        </div>
        {showCompactLinkBox && (
          <div className="space-y-2">
            {isPreviewHost && !effectiveCustomOrigin && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                <span>
                  Preview URLs require AI Studio login outside this window. Deploy the app for public WhatsApp sharing.
                </span>
                {isDevHost && (
                  <button
                    type="button"
                    onClick={() => setUseSharedPreviewOrigin((prev) => !prev)}
                    className="font-bold text-[var(--qd-accent)] hover:underline cursor-pointer shrink-0"
                  >
                    {useSharedPreviewOrigin ? 'Use Dev URL' : 'Use Shared Preview URL'}
                  </button>
                )}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={linkInputRef}
                type="text"
                readOnly
                value={shareUrl}
                onClick={(e) => e.currentTarget.select()}
                aria-label="Campaign share link"
                className="flex-1 min-w-0 px-3 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg font-mono-tabular text-[11px] text-zinc-700 focus:outline-none focus:border-[var(--qd-buy-btn)]"
              />
              {openInCurrentApp ? (
                <button
                  type="button"
                  onClick={handleOpenInApp}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-lg text-[11px] font-semibold text-zinc-800 shrink-0 cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3 text-[var(--qd-accent)]" />
                  Open
                </button>
              ) : (
                <a
                  href={shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-lg text-[11px] font-semibold text-zinc-800 shrink-0"
                >
                  <ExternalLink className="w-3 h-3 text-[var(--qd-accent)]" />
                  Open
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[#F4F4F7] border border-zinc-200/90 rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
          <Share2 className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
          <span>Share Active Campaign</span>
        </div>
        {isPreviewHost && effectiveCustomOrigin && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
            <Globe className="w-3 h-3" />
            Public URL Active
          </span>
        )}
      </div>

      {/* Preview Host Notice + Optional Deployed Public URL Configuration */}
      {isPreviewHost && (
        <div
          className={`rounded-xl p-3 text-[11px] space-y-2 border ${
            effectiveCustomOrigin
              ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
              : 'bg-amber-50/90 border-amber-200 text-amber-950'
          }`}
        >
          {effectiveCustomOrigin && !editingCustomOrigin ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-emerald-900">
                  Using Public Deployed URL for Sharing
                </div>
                <div className="font-mono-tabular text-[11px] text-emerald-800 truncate">
                  {effectiveCustomOrigin}
                </div>
              </div>
              {onSavePublicShareOrigin && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomOriginInput(effectiveCustomOrigin);
                      setOriginError('');
                      setEditingCustomOrigin(true);
                    }}
                    className="font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSavePublicShareOrigin('')}
                    className="font-semibold text-zinc-600 hover:text-zinc-900 hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="font-bold text-amber-950">
                    {isDevHost
                      ? 'Private Preview URL — Deploy App for WhatsApp & Social Preview Cards'
                      : 'Private Preview Host — Deploy App for Public Link Previews'}
                  </div>
                  <p className="leading-relaxed text-amber-900/90">
                    Links on <span className="font-mono-tabular">ais-dev-</span> /{' '}
                    <span className="font-mono-tabular">ais-pre-</span> sit behind Google sign-in,
                    so WhatsApp, Facebook, and Telegram crawlers cannot read the preview thumbnail
                    until you deploy the app publicly. Click <strong>Open</strong> to test inside
                    this app, or deploy and save your public URL below for instant rich link
                    previews.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {isDevHost && !editingCustomOrigin && (
                  <div className="inline-flex items-center rounded-lg bg-white/90 border border-amber-200 p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setUseSharedPreviewOrigin(false)}
                      className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        !useSharedPreviewOrigin
                          ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Current Preview URL
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseSharedPreviewOrigin(true)}
                      className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                        useSharedPreviewOrigin
                          ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      Shared Preview URL
                    </button>
                  </div>
                )}

                {onSavePublicShareOrigin && !editingCustomOrigin && (
                  <button
                    type="button"
                    onClick={() => {
                      setOriginError('');
                      setEditingCustomOrigin(true);
                    }}
                    className="inline-flex items-center gap-1 font-bold text-[var(--qd-accent)] hover:underline cursor-pointer"
                  >
                    <Globe className="w-3 h-3" />
                    Set Deployed Public URL
                  </button>
                )}
              </div>

              {onSavePublicShareOrigin && editingCustomOrigin && (
                <div className="space-y-1.5 pt-1 border-t border-amber-200/80">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={customOriginInput}
                      onChange={(e) => {
                        setCustomOriginInput(e.target.value);
                        if (originError) setOriginError('');
                      }}
                      placeholder="https://your-deployed-app.run.app"
                      aria-label="Deployed public app URL"
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg font-mono-tabular text-[11px] text-zinc-800 focus:outline-none focus:border-[var(--qd-buy-btn)]"
                    />
                    <button
                      type="button"
                      disabled={savingOrigin}
                      onClick={() => void handleSaveOrigin()}
                      className="px-3 py-1.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] rounded-lg text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      {savingOrigin ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomOrigin(false);
                        setCustomOriginInput(publicShareOrigin);
                        setOriginError('');
                      }}
                      className="px-2 py-1.5 text-zinc-600 hover:text-zinc-900 text-[11px] font-semibold shrink-0 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  {originError && (
                    <div className="text-[11px] font-semibold text-red-700">{originError}</div>
                  )}
                  {isAdmin && (
                    <div className="text-[10px] text-amber-800">
                      Saved as admin — automatically applied for all visitors and campaigns.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          ref={linkInputRef}
          type="text"
          readOnly
          value={shareUrl}
          onClick={(e) => e.currentTarget.select()}
          aria-label="Campaign share link"
          className="flex-1 min-w-0 px-3 py-2 bg-white border border-zinc-200 rounded-xl font-mono-tabular text-[11px] text-zinc-700 focus:outline-none focus:border-[var(--qd-buy-btn)]"
        />
        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] rounded-xl text-xs font-bold transition-colors shrink-0 cursor-pointer"
        >
          {copiedState === 'copied' ? (
            <>
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>Copied</span>
            </>
          ) : copiedState === 'select' ? (
            <>
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Ctrl+C</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copy</span>
            </>
          )}
        </button>
        {openActionControl}
      </div>

      {shareFeedback && (
        <div className="px-3 py-1.5 rounded-lg bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] text-[11px] font-medium text-[var(--qd-accent)]">
          {shareFeedback}
        </div>
      )}

      {socialLogoRow}
    </div>
  );
}

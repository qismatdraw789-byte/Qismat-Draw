import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  Share2,
  Sparkles,
} from 'lucide-react';
import {
  buildWinnerShareUrl,
  copyTextToClipboard,
  formatPkr,
} from '../lib/formatters';
import {
  generateWinnerAnnouncementClipFile,
  isWinnerClipRecordingSupported,
} from '../lib/winnerClipGenerator';
import type { DrawResult, Prize } from '../types/draw';

interface WinnerVideoShareBarProps {
  draw: DrawResult;
  prize?: Prize | null;
  videoUrl?: string;
  formatMoney?: (amountPkr: number) => string;
  publicShareOrigin?: string;
  theme?: 'dark' | 'light';
}

function isSafeHttpOrRelativeUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function triggerFileDownload(file: File): void {
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.name;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5000);
}

export function WinnerVideoShareBar({
  draw,
  prize = null,
  videoUrl = '',
  formatMoney = formatPkr,
  publicShareOrigin = '',
  theme = 'light',
}: WinnerVideoShareBarProps) {
  const [preparingAction, setPreparingAction] = useState<string | null>(null);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [feedback, setFeedback] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const cachedFileRef = useRef<{ drawId: string; file: File } | null>(null);

  const isDark = theme === 'dark';

  const shareUrl = useMemo(
    () => buildWinnerShareUrl(draw.id, true, publicShareOrigin),
    [draw.id, publicShareOrigin]
  );

  const shareHost = useMemo(() => {
    try {
      return new URL(shareUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  }, [shareUrl]);
  const isPrivatePreviewHost =
    shareHost.startsWith('ais-dev-') || shareHost.startsWith('ais-pre-');

  const shareTitle = `${draw.winnerDisplayName} Won ${draw.prizeTitle} — QismatDraw Winner`;
  const shareTextOnly = useMemo(() => {
    const formattedVal = formatMoney(draw.prizeValuePkr);
    return `I just won ${draw.prizeTitle} (Worth ${formattedVal}) on QismatDraw! Official Winning Ticket: ${draw.winningTicketNumber} · Winner: ${draw.winnerDisplayName}. #QismatDraw #Winner`;
  }, [draw.prizeTitle, draw.prizeValuePkr, draw.winningTicketNumber, draw.winnerDisplayName, formatMoney]);
  // Put URL on its own clean trailing line so WhatsApp / Telegram / SMS always parse the rich link preview card
  const shareCaption = useMemo(
    () => `${shareTextOnly}\n${shareUrl}`,
    [shareTextOnly, shareUrl]
  );

  const showTempFeedback = (msg: string) => {
    setErrorMsg('');
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((prev) => (prev === msg ? '' : prev));
    }, 5000);
  };

  const getOrCreateVideoFile = async (): Promise<File> => {
    if (cachedFileRef.current && cachedFileRef.current.drawId === draw.id) {
      return cachedFileRef.current.file;
    }

    // 1. Try fetching existing stored video file if available & safe
    const cleanUrl = (videoUrl || '').trim();
    if (cleanUrl && (cleanUrl.startsWith('data:video/') || isSafeHttpOrRelativeUrl(cleanUrl))) {
      try {
        const resp = await fetch(cleanUrl);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob.size > 4096 && blob.type.startsWith('video/')) {
            const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
            const safeId = draw.id.replace(/[^a-zA-Z0-9_-]/g, '');
            const fetchedFile = new File([blob], `qismatdraw_winner_${safeId}.${ext}`, {
              type: blob.type,
            });
            cachedFileRef.current = { drawId: draw.id, file: fetchedFile };
            return fetchedFile;
          }
        }
      } catch {
        // Fall back to generating a fresh HD winner announcement video clip
      }
    }

    // 2. Generate the official HD winner announcement clip right in the browser
    if (!isWinnerClipRecordingSupported()) {
      throw new Error(
        'Your browser does not support automatic video clip export. You can still share your winner post directly using the social buttons below.'
      );
    }

    const generated = await generateWinnerAnnouncementClipFile({
      draw,
      prize,
      formatMoney,
    });
    cachedFileRef.current = { drawId: draw.id, file: generated };
    return generated;
  };

  const handleNativeVideoShare = async () => {
    setErrorMsg('');
    setPreparingAction('native');
    try {
      let videoFile: File | null = null;
      try {
        videoFile = await getOrCreateVideoFile();
      } catch {
        videoFile = null;
      }

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        if (
          videoFile &&
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [videoFile] })
        ) {
          await navigator.share({
            title: shareTitle,
            text: shareCaption,
            files: [videoFile],
          });
          showTempFeedback('Announcement video shared!');
          return;
        }

        // Fall back to sharing link + caption via native share sheet (and download video if ready)
        if (videoFile) {
          triggerFileDownload(videoFile);
        }
        await navigator.share({
          title: shareTitle,
          text: shareCaption,
          url: shareUrl,
        });
        showTempFeedback('Winner announcement shared!');
        return;
      }

      // Desktop fallback without navigator.share: download clip + copy caption
      if (videoFile) {
        triggerFileDownload(videoFile);
      }
      await copyTextToClipboard(shareCaption);
      showTempFeedback(
        videoFile
          ? 'Video downloaded & caption copied! Upload it to any social platform below.'
          : 'Winner caption & link copied! Paste it into any social app below.'
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to share right now. Try downloading the video or copying the link.'
      );
    } finally {
      setPreparingAction(null);
    }
  };

  const handleDownloadVideo = async () => {
    setErrorMsg('');
    setPreparingAction('download');
    try {
      const file = await getOrCreateVideoFile();
      triggerFileDownload(file);
      showTempFeedback('Winner announcement video downloaded to your device!');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to export video clip right now.'
      );
    } finally {
      setPreparingAction(null);
    }
  };

  const handlePrepareForVideoApp = async (appName: string) => {
    setErrorMsg('');
    setPreparingAction(appName);
    try {
      await copyTextToClipboard(shareCaption);
      let downloaded = false;
      try {
        const file = await getOrCreateVideoFile();
        triggerFileDownload(file);
        downloaded = true;
      } catch {
        downloaded = false;
      }
      showTempFeedback(
        downloaded
          ? `Video saved & caption copied for ${appName}! Upload the saved clip in ${appName} and paste your caption.`
          : `Winner caption & link copied for ${appName}! Paste it in your ${appName} post.`
      );
    } catch {
      setErrorMsg(`Unable to prepare clip for ${appName}.`);
    } finally {
      setPreparingAction(null);
    }
  };

  const handleCopyCaption = async () => {
    const ok = await copyTextToClipboard(shareCaption);
    if (ok) {
      setCopiedCaption(true);
      showTempFeedback('Winner caption & link copied!');
      window.setTimeout(() => setCopiedCaption(false), 2200);
    } else {
      setErrorMsg('Unable to copy automatically. Please try again.');
    }
  };

  const handleCopyLinkOnly = async () => {
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedLink(true);
      showTempFeedback('Winner share link copied!');
      window.setTimeout(() => setCopiedLink(false), 2200);
    } else {
      setErrorMsg('Unable to copy link automatically. Please select and copy it.');
    }
  };

  const encodedCaption = encodeURIComponent(shareCaption);
  const encodedTextOnly = encodeURIComponent(shareTextOnly);
  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedSubject = encodeURIComponent(shareTitle);

  const directShareLinks = [
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      href: `https://wa.me/?text=${encodedCaption}`,
      badgeClass: 'bg-[#25D366] text-white',
      abbr: 'WA',
    },
    {
      id: 'facebook',
      label: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedTextOnly}`,
      badgeClass: 'bg-[#1877F2] text-white',
      abbr: 'FB',
    },
    {
      id: 'telegram',
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTextOnly}`,
      badgeClass: 'bg-[#229ED9] text-white',
      abbr: 'TG',
    },
    {
      id: 'x',
      label: 'X / Twitter',
      href: `https://x.com/intent/tweet?text=${encodeURIComponent(
        `I won ${draw.prizeTitle} (${formatMoney(draw.prizeValuePkr)}) on QismatDraw! Ticket: ${draw.winningTicketNumber} #QismatDraw #Winner`
      )}&url=${encodedUrl}`,
      badgeClass: 'bg-zinc-900 text-white border border-white/20',
      abbr: 'X',
    },
    {
      id: 'linkedin',
      label: 'LinkedIn',
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
      badgeClass: 'bg-[#0A66C2] text-white',
      abbr: 'in',
    },
    {
      id: 'sms',
      label: 'SMS',
      href: `sms:?body=${encodedCaption}`,
      badgeClass: 'bg-emerald-600 text-white',
      icon: MessageSquare,
    },
    {
      id: 'email',
      label: 'Email',
      href: `mailto:?subject=${encodedSubject}&body=${encodedCaption}`,
      badgeClass: 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)]',
      icon: Mail,
    },
  ];

  const videoUploadPlatforms = [
    {
      id: 'instagram',
      label: 'Instagram',
      href: 'https://www.instagram.com/',
      badgeClass: 'bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white',
      abbr: 'IG',
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      href: 'https://www.tiktok.com/upload',
      badgeClass: 'bg-zinc-950 text-white border border-cyan-400/50',
      abbr: 'TT',
    },
    {
      id: 'snapchat',
      label: 'Snapchat',
      href: 'https://web.snapchat.com/',
      badgeClass: 'bg-[#FFFC00] text-zinc-950',
      abbr: 'SC',
    },
    {
      id: 'youtube',
      label: 'YouTube',
      href: 'https://studio.youtube.com/',
      badgeClass: 'bg-[#FF0000] text-white',
      abbr: 'YT',
    },
  ];

  const containerCls = isDark
    ? 'rounded-2xl bg-white/[0.05] border border-white/15 p-3.5 sm:p-4 space-y-3 text-white'
    : 'rounded-xl bg-zinc-50 border border-zinc-200 p-3 space-y-2.5 text-zinc-900';

  const tileCls = isDark
    ? 'flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.13] border border-white/10 text-xs font-semibold text-white transition-colors cursor-pointer min-w-0'
    : 'flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-xs font-semibold text-zinc-800 transition-colors cursor-pointer min-w-0';

  return (
    <div className={containerCls}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold">
          <Sparkles className={isDark ? 'w-3.5 h-3.5 text-amber-300' : 'w-3.5 h-3.5 text-[var(--qd-accent)]'} />
          <span>Share Your Winner Announcement Video</span>
        </div>
        {preparingAction && (
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
              isDark ? 'text-amber-200' : 'text-[var(--qd-accent)]'
            }`}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Preparing HD video clip...
          </span>
        )}
      </div>

      {/* Primary Video Actions: Native Share Video File, Download Video, Copy Caption */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          disabled={Boolean(preparingAction)}
          onClick={() => void handleNativeVideoShare()}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
            isDark
              ? 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-zinc-950'
              : 'bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)]'
          }`}
        >
          {preparingAction === 'native' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Share2 className="w-3.5 h-3.5" />
          )}
          <span>Share Video Clip</span>
        </button>

        <button
          type="button"
          disabled={Boolean(preparingAction)}
          onClick={() => void handleDownloadVideo()}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
            isDark
              ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200'
              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
          }`}
        >
          {preparingAction === 'download' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span>Download Video</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopyCaption()}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            isDark
              ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
              : 'bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-800'
          }`}
        >
          {copiedCaption ? (
            <Check className="w-3.5 h-3.5 text-emerald-500" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          <span>{copiedCaption ? 'Copied!' : 'Copy Caption'}</span>
        </button>
      </div>

      {/* Copyable Winner Share Link Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            readOnly
            value={shareUrl}
            onClick={(e) => e.currentTarget.select()}
            aria-label="Winner announcement share link"
            className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg font-mono-tabular text-[11px] focus:outline-none ${
              isDark
                ? 'bg-white/[0.08] border border-white/15 text-zinc-200'
                : 'bg-white border border-zinc-200 text-zinc-700'
            }`}
          />
          <button
            type="button"
            onClick={() => void handleCopyLinkOnly()}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${
              isDark
                ? 'bg-white/15 hover:bg-white/25 text-white border border-white/15'
                : 'bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)]'
            }`}
          >
            {copiedLink ? <Check className="w-3 h-3" /> : <Link2 className="w-3 h-3" />}
            <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
          </button>
        </div>
        {isPrivatePreviewHost && (
          <div
            className={`text-[10px] leading-relaxed px-2.5 py-1.5 rounded-lg border ${
              isDark
                ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            Preview URLs require Google sign-in, so WhatsApp & Facebook preview cards activate once the app is deployed to a public URL.
          </div>
        )}
      </div>

      {/* All Social Media Platforms Grid */}
      <div className="space-y-1.5">
        <div className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
          Direct Share on Social Media
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {directShareLinks.map((platform) => {
            const Icon = platform.icon;
            return (
              <a
                key={platform.id}
                href={platform.href}
                target="_blank"
                rel="noopener noreferrer"
                className={tileCls}
              >
                <span
                  className={`w-6 h-6 rounded-lg inline-flex items-center justify-center text-[10px] font-black shrink-0 ${platform.badgeClass}`}
                >
                  {Icon ? <Icon className="w-3.5 h-3.5" /> : platform.abbr}
                </span>
                <span className="truncate">{platform.label}</span>
              </a>
            );
          })}
        </div>
      </div>

      {/* Reel / Short Video Social Platforms (saves video + copies caption + opens platform) */}
      <div className="space-y-1.5">
        <div className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
          Post Video to Reels, Stories & Shorts
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {videoUploadPlatforms.map((platform) => (
            <a
              key={platform.id}
              href={platform.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void handlePrepareForVideoApp(platform.label);
              }}
              className={tileCls}
            >
              <span
                className={`w-6 h-6 rounded-lg inline-flex items-center justify-center text-[10px] font-black shrink-0 ${platform.badgeClass}`}
              >
                {platform.abbr}
              </span>
              <span className="truncate">{platform.label}</span>
            </a>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
            isDark
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback}
        </div>
      )}

      {errorMsg && (
        <div
          className={`text-[11px] font-medium px-3 py-2 rounded-lg border ${
            isDark
              ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {errorMsg}
        </div>
      )}
    </div>
  );
}

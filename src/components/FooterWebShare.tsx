import { useCallback, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  MessageCircle,
  Share2,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { copyTextToClipboard, getPublicAppOrigin } from '../lib/formatters';
import {
  isRunningInsideNativeWrapper,
  openExternalUrlInBrowser,
  resolveMobileBackendOrigin,
} from '../lib/mobileSessionBridge';

interface CapacitorSharePluginLike {
  share?: (opts: {
    title?: string;
    text?: string;
    url?: string;
    dialogTitle?: string;
  }) => Promise<unknown>;
}

interface FooterWebShareProps {
  publicShareOrigin?: string;
  compact?: boolean;
}

export function FooterWebShare({ publicShareOrigin = '', compact = false }: FooterWebShareProps) {
  const { t } = useLanguage();
  const isNative = isRunningInsideNativeWrapper();
  const [shareTarget, setShareTarget] = useState<'web' | 'app'>(isNative ? 'app' : 'web');
  const [copied, setCopied] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const baseOrigin = useMemo(() => {
    if (isNative) {
      return (publicShareOrigin || '').trim().replace(/\/+$/, '') || resolveMobileBackendOrigin();
    }
    return getPublicAppOrigin(true, publicShareOrigin);
  }, [isNative, publicShareOrigin]);

  const webUrl = useMemo(() => {
    try {
      return new URL('/', baseOrigin).toString();
    } catch {
      return baseOrigin || 'https://qismatdraw.app/';
    }
  }, [baseOrigin]);

  const appDownloadUrl = useMemo(() => {
    try {
      return new URL('/download', baseOrigin).toString();
    } catch {
      return `${(baseOrigin || 'https://qismatdraw.app').replace(/\/+$/, '')}/download`;
    }
  }, [baseOrigin]);

  const activeUrl = shareTarget === 'app' ? appDownloadUrl : webUrl;

  const activeTitle =
    shareTarget === 'app'
      ? 'QismatDraw Mobile App (Android & iOS)'
      : 'QismatDraw — Official Prize Draws';

  const activeMessage = useMemo(
    () =>
      shareTarget === 'app'
        ? `Download the QismatDraw Mobile App for Android & iOS to join official prize draws and live draws! ${appDownloadUrl}`
        : `Join QismatDraw for official prize draws and instant tickets! ${webUrl}`,
    [appDownloadUrl, shareTarget, webUrl]
  );

  const whatsappHref = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(activeMessage)}`,
    [activeMessage]
  );

  const facebookHref = useMemo(
    () => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(activeUrl)}`,
    [activeUrl]
  );

  const handleCopyLink = useCallback(async () => {
    const ok = await copyTextToClipboard(activeUrl);
    if (ok) {
      setCopied(true);
      setShareNote(t('footer.copied'));
      window.setTimeout(() => {
        setCopied(false);
        setShareNote('');
      }, 2600);
    }
  }, [activeUrl, t]);

  const handleNativeShare = useCallback(async () => {
    // 1. Native Capacitor Share plugin when available inside Android/iOS wrapper
    try {
      const cap = (
        window as unknown as {
          Capacitor?: { Plugins?: { Share?: CapacitorSharePluginLike } };
        }
      ).Capacitor;
      if (cap?.Plugins?.Share?.share) {
        await cap.Plugins.Share.share({
          title: activeTitle,
          text: activeMessage,
          url: activeUrl,
          dialogTitle: activeTitle,
        });
        setShareNote('Shared!');
        window.setTimeout(() => setShareNote(''), 2200);
        return;
      }
    } catch {
      // Fall through to Web Share API / clipboard
    }

    // 2. Standard Web Share API (works on Android Chrome, iOS Safari, and modern WebViews)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: activeTitle,
          text:
            shareTarget === 'app'
              ? 'Download the QismatDraw Mobile App for Android & iOS!'
              : 'Join QismatDraw for official prize draws and instant tickets!',
          url: activeUrl,
        });
        setShareNote('Shared!');
        window.setTimeout(() => setShareNote(''), 2200);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    // 3. Fallback: copy link cleanly to clipboard
    await handleCopyLink();
  }, [activeMessage, activeTitle, activeUrl, handleCopyLink, shareTarget]);

  const handleExternalSocialShare = useCallback(
    (url: string, e: React.MouseEvent<HTMLAnchorElement>) => {
      if (isNative) {
        e.preventDefault();
        void openExternalUrlInBrowser(url);
      }
    },
    [isNative]
  );

  return (
    <div
      className={`${
        compact ? 'w-full' : 'mt-2.5 w-full sm:w-auto max-w-md'
      } rounded-2xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] p-2.5 shadow-[0_6px_20px_var(--qd-accent-shadow)]`}
    >
      {/* Website | Mobile App Switcher */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div
          role="tablist"
          aria-label="Choose Website or Mobile App to share"
          className="inline-flex items-center p-0.5 rounded-full bg-white/90 border border-[var(--qd-accent-border)] shadow-2xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={shareTarget === 'web'}
            onClick={() => {
              setShareTarget('web');
              setCopied(false);
              setShareNote('');
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
              shareTarget === 'web'
                ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Globe className="w-3 h-3 shrink-0" />
            <span>{t('footer.webTab')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={shareTarget === 'app'}
            onClick={() => {
              setShareTarget('app');
              setCopied(false);
              setShareNote('');
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
              shareTarget === 'app'
                ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)] shadow-xs'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Smartphone className="w-3 h-3 shrink-0" />
            <span>{t('footer.appTab')}</span>
          </button>
        </div>

        <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200/80 shrink-0">
          {shareTarget === 'app' ? 'Android · iOS' : 'Web Link'}
        </span>
      </div>

      {/* Highlighted Share Action Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleNativeShare}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-extrabold tracking-wide shadow-[0_4px_14px_var(--qd-accent-shadow)] ring-2 ring-[var(--qd-accent-border)] transition-all active:scale-95 cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5 shrink-0" />
          <span>{shareTarget === 'app' ? t('footer.shareApp') : t('footer.shareWebsite')}</span>
          <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
        </button>

        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => handleExternalSocialShare(whatsappHref, e)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{t('footer.whatsappShare')}</span>
        </a>

        <button
          type="button"
          onClick={handleCopyLink}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
            copied
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : 'bg-white hover:bg-zinc-50 border-[var(--qd-accent-border)] text-[var(--qd-accent)]'
          }`}
        >
          {copied ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
          <span>{copied ? t('footer.copied') : t('footer.copyLink')}</span>
        </button>

        <a
          href={facebookHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => handleExternalSocialShare(facebookHref, e)}
          aria-label="Share on Facebook"
          className="inline-flex items-center justify-center px-2.5 py-2 rounded-full bg-white hover:bg-blue-50 border border-blue-200 text-[#1877F2] text-xs font-extrabold transition-colors"
        >
          f
        </a>
      </div>

      <div className="mt-1.5 px-1 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[var(--qd-accent)] truncate">
          {shareNote || (shareTarget === 'app' ? t('footer.shareAppTagline') : t('footer.shareTagline'))}
        </span>
      </div>
    </div>
  );
}

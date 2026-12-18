import { useEffect } from 'react';
import { Share2, X } from 'lucide-react';
import { formatPkr } from '../lib/formatters';
import type { Prize, UserProfile } from '../types/draw';
import { BrandLogo } from './BrandLogo';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { SocialShareBar } from './SocialShareBar';

interface ShareModalProps {
  prize: Prize | null;
  user: UserProfile | null;
  isAdmin?: boolean;
  formatMoney?: (amountPkr: number) => string;
  publicShareOrigin?: string;
  onSavePublicShareOrigin?: (origin: string) => Promise<void> | void;
  onOpenSharedPrize?: (prize: Prize) => void;
  onClose: () => void;
}

export function ShareModal({
  prize,
  user,
  isAdmin = false,
  formatMoney = formatPkr,
  publicShareOrigin = '',
  onSavePublicShareOrigin,
  onOpenSharedPrize,
  onClose,
}: ShareModalProps) {
  useEffect(() => {
    if (!prize) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [prize, onClose]);

  if (!prize) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-zinc-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Share ${prize.title}`}
        className="bg-white border border-zinc-200 rounded-3xl max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 border-b border-zinc-200/80 bg-white">
          <BrandLogo size="sm" showWordmark />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share window"
            title="Close window"
            className="shrink-0 w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 hover:text-zinc-950 border border-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[var(--qd-accent)]">
              <Share2 className="w-4 h-4 shrink-0" />
              <span>Share Campaign Link</span>
            </div>
            <span className="text-[11px] font-semibold text-zinc-500">
              {prize.category} · {prize.code}
            </span>
          </div>

          {/* Live Social Link Preview Card (shows how WhatsApp / Facebook / Telegram render this link) */}
          {(() => {
            const remaining = Math.max(0, prize.totalTickets - prize.soldTickets);
            const previewDesc =
              remaining > 0
                ? `Win ${prize.title} (worth ${formatMoney(prize.prizeValuePkr)}) on QismatDraw! Entries from ${formatMoney(prize.ticketPricePkr)} (${remaining} tickets left).`
                : `Watch the Live Lucky Draw for ${prize.title} (worth ${formatMoney(prize.prizeValuePkr)}) on QismatDraw!`;
            const previewImageSrc =
              prize.imageUrl || `/api/public/prize/${encodeURIComponent(prize.id)}/og-image.jpg`;
            const displayHost = (() => {
              const candidate =
                publicShareOrigin ||
                (typeof window !== 'undefined' ? window.location.origin : 'https://qismatdraw.app');
              try {
                return new URL(candidate).hostname;
              } catch {
                return 'qismatdraw.app';
              }
            })();
            const isPrivatePreviewHost =
              displayHost.startsWith('ais-dev-') || displayHost.startsWith('ais-pre-');
            return (
              <div className="rounded-2xl border border-zinc-200 overflow-hidden bg-zinc-50 shadow-2xs">
                <div className="px-3.5 py-2 border-b border-zinc-200/80 bg-white flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-zinc-700">
                    Link Preview Card
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                      isPrivatePreviewHost
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {isPrivatePreviewHost
                      ? 'Private Preview Host'
                      : 'Public Rich Preview Active'}
                  </span>
                </div>
                <PrizePhotoFrame
                  src={previewImageSrc}
                  alt={prize.title}
                  fallbackTitle={prize.title}
                  aspectClassName="aspect-[1200/630]"
                  roundedClassName="rounded-none"
                  fitMode="fit"
                />
                <div className="p-3.5 space-y-1 bg-[#F4F4F7] border-t border-zinc-200/80">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wide text-zinc-500 truncate">
                    {displayHost}
                  </div>
                  <div className="text-sm font-extrabold text-zinc-900 font-display leading-snug line-clamp-1">
                    {prize.title} — QismatDraw
                  </div>
                  <p className="text-xs text-zinc-600 leading-relaxed line-clamp-2">
                    {previewDesc}
                  </p>
                </div>
              </div>
            );
          })()}

          <SocialShareBar
            prize={prize}
            user={user}
            isAdmin={isAdmin}
            formatMoney={formatMoney}
            publicShareOrigin={publicShareOrigin}
            onSavePublicShareOrigin={onSavePublicShareOrigin}
            onOpenSharedPrize={(targetPrize) => {
              onClose();
              onOpenSharedPrize?.(targetPrize);
            }}
          />
        </div>
      </div>
    </div>
  );
}

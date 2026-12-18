import { useState } from 'react';
import { Film, Play, Share2, Sparkles, Trash2, Trophy } from 'lucide-react';
import { formatPkr, formatPktDateTime } from '../lib/formatters';
import { isOfficialAnnouncementClip } from '../lib/winnerClipGenerator';
import type { DrawResult, Prize, WinnerMediaItem } from '../types/draw';
import { WinnerVideoShareBar } from './WinnerVideoShareBar';

interface WinnerVideoCardProps {
  item: WinnerMediaItem;
  draw?: DrawResult | null;
  prize?: Prize | null;
  posterUrl?: string;
  canShare?: boolean;
  formatMoney?: (amountPkr: number) => string;
  publicShareOrigin?: string;
  canDelete?: boolean;
  deleting?: boolean;
  onDelete?: (item: WinnerMediaItem) => void;
  onPlayInteractiveClip?: () => void;
}

function withFirstFrameHint(url: string): string {
  const clean = (url || '').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:') || clean.includes('#')) {
    return clean;
  }
  return `${clean}#t=0.1`;
}

export function WinnerVideoCard({
  item,
  draw = null,
  prize = null,
  posterUrl = '',
  canShare = false,
  formatMoney = formatPkr,
  publicShareOrigin = '',
  canDelete = false,
  deleting = false,
  onDelete,
  onPlayInteractiveClip,
}: WinnerVideoCardProps) {
  const isOfficialClip = isOfficialAnnouncementClip(item.caption, item.mediaType);
  const [videoFailed, setVideoFailed] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const resolvedPoster = posterUrl || draw?.prizeImageUrl || '';
  const showInteractivePreview = (isOfficialClip && Boolean(onPlayInteractiveClip)) || videoFailed;

  return (
    <div className="bg-zinc-50 border border-zinc-200 rounded-xl overflow-hidden flex flex-col">
      <div className="relative aspect-video bg-zinc-950 flex items-center justify-center overflow-hidden">
        {showInteractivePreview ? (
          <button
            type="button"
            onClick={() => onPlayInteractiveClip?.()}
            disabled={!onPlayInteractiveClip}
            className="relative w-full h-full flex flex-col items-center justify-center text-white group cursor-pointer disabled:cursor-default overflow-hidden"
            aria-label={`Play winner announcement video clip for ${draw?.prizeTitle || item.prizeTitle}`}
          >
            {resolvedPoster ? (
              <img
                src={resolvedPoster}
                alt={draw?.prizeTitle || item.prizeTitle}
                className="absolute inset-0 w-full h-full object-cover opacity-35 group-hover:scale-105 transition-transform duration-500"
              />
            ) : null}
            <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/60 to-emerald-950/45" />

            <div className="relative z-10 flex flex-col items-center justify-center px-4 text-center space-y-2.5">
              <div className="w-14 h-14 rounded-full bg-gradient-to-br from-amber-400 to-amber-500 text-zinc-950 flex items-center justify-center shadow-lg shadow-amber-500/30 group-hover:scale-110 transition-transform">
                <Play className="w-6 h-6 fill-current ml-0.5" />
              </div>
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-bold uppercase tracking-wider">
                  <Sparkles className="w-3 h-3" />
                  <span>Tap to Play Announcement Clip</span>
                </div>
                {(draw?.winningTicketNumber || item.winningTicketNumber) && (
                  <div className="text-xs font-mono-tabular font-extrabold text-white pt-0.5">
                    {draw?.winningTicketNumber || item.winningTicketNumber}
                  </div>
                )}
              </div>
            </div>

            {draw?.winnerDisplayName && (
              <div className="absolute bottom-2 inset-x-3 z-10 flex items-center justify-between gap-2 text-[10px] text-zinc-200">
                <span className="inline-flex items-center gap-1 font-semibold truncate">
                  <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">{draw.winnerDisplayName}</span>
                </span>
                <span className="font-semibold text-amber-300 shrink-0 truncate max-w-[45%]">
                  {draw.prizeTitle}
                </span>
              </div>
            )}
          </button>
        ) : (
          <video
            src={withFirstFrameHint(item.mediaUrl)}
            poster={resolvedPoster || undefined}
            controls
            playsInline
            preload="metadata"
            onError={() => setVideoFailed(true)}
            className="w-full h-full object-contain bg-black"
          />
        )}

        <span className="absolute top-2 left-2 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-950/80 text-white text-[10px] font-semibold pointer-events-none">
          <Film className="w-3 h-3 text-amber-300" />
          {isOfficialClip ? 'Announcement Clip' : 'Video'}
        </span>
      </div>

      <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between bg-white">
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-zinc-900 truncate">{item.uploaderName}</span>
            {item.uploaderRole !== 'admin' && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize shrink-0 ${
                  item.uploaderRole === 'winner'
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'bg-zinc-200 text-zinc-700'
                }`}
              >
                {item.uploaderRole}
              </span>
            )}
          </div>
          {item.caption && (
            <p className="text-xs text-zinc-600 mt-1 line-clamp-2">{item.caption}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-zinc-400">
          <span className="font-mono-tabular">
            {item.createdAt ? formatPktDateTime(item.createdAt) : 'Just now'}
          </span>
          <div className="flex items-center gap-2.5">
            {canShare && draw && (
              <button
                type="button"
                onClick={() => setShareOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  shareOpen
                    ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)]'
                    : 'bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] border border-[var(--qd-accent-border)]'
                }`}
              >
                <Share2 className="w-3 h-3" />
                <span>{shareOpen ? 'Hide Share' : 'Share Video'}</span>
              </button>
            )}
            {canDelete && onDelete && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => onDelete(item)}
                className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 font-semibold cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" />
                {deleting ? 'Removing...' : 'Remove'}
              </button>
            )}
          </div>
        </div>

        {canShare && draw && shareOpen && (
          <div className="pt-2 border-t border-zinc-100">
            <WinnerVideoShareBar
              draw={draw}
              prize={prize}
              videoUrl={item.mediaUrl}
              formatMoney={formatMoney}
              publicShareOrigin={publicShareOrigin}
              theme="light"
            />
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  ImageDown,
  ImagePlus,
  Loader2,
  MoreVertical,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import {
  clearAllWinnerHistoryByAdmin,
  createWinnerMediaEntry,
  deletePrizeByAdmin,
  deleteWinnerAnnouncement,
  deleteWinnerMediaEntry,
  resolveWinnerMediaFileInfo,
  syncDrawWinnerFullNameByAdmin,
  syncWinnerMediaOwnerByAdmin,
  updateDrawClaimStatus,
  uploadWinnerMediaFile,
} from '../lib/drawService';
import {
  generateWinnerCertificate,
  triggerBlobDownload,
  type GeneratedWinnerCertificate,
} from '../lib/winnerCertificateGenerator';
import { isOfficialAnnouncementClip } from '../lib/winnerClipGenerator';
import { formatPkr, formatPktDateTime } from '../lib/formatters';
import type { DrawResult, Prize, UserProfile, WinnerMediaItem } from '../types/draw';
import { AdminWinnerDetailsPanel } from './AdminWinnerDetailsPanel';
import { BrandLogo } from './BrandLogo';
import { PrizePhotoFrame } from './PrizePhotoFrame';
import { WinnerClipReplayModal } from './WinnerClipReplayModal';
import { WinnerVideoCard } from './WinnerVideoCard';

interface WinnersArchiveProps {
  draws: DrawResult[];
  prizes?: Prize[];
  customers?: UserProfile[];
  winnerMedia: WinnerMediaItem[];
  user: UserProfile | null;
  isAdmin: boolean;
  highlightedDrawId?: string | null;
  formatMoney?: (amountPkr: number) => string;
  clipStatusByDrawId?: Record<string, 'recording' | 'posted' | 'error'>;
  clipErrorByDrawId?: Record<string, string>;
  onGenerateAndPostClip?: (draw: DrawResult, prize?: Prize | null) => Promise<void> | void;
  onOpenCustomerSupport?: () => void;
  onRequireAuth?: () => void;
  publicShareOrigin?: string;
}

export function WinnersArchive({
  draws,
  prizes = [],
  customers = [],
  winnerMedia,
  user,
  isAdmin,
  highlightedDrawId = null,
  formatMoney = formatPkr,
  onOpenCustomerSupport,
  onRequireAuth,
  publicShareOrigin = '',
}: WinnersArchiveProps) {
  const prizeById = useMemo(() => {
    const map = new Map<string, Prize>();
    for (const p of prizes) {
      map.set(p.id, p);
    }
    return map;
  }, [prizes]);

  const customerNameByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      const clean = (c.displayName || '').replace(/\s+/g, ' ').trim();
      if (c.uid && clean.length >= 2) {
        map.set(c.uid, clean);
      }
    }
    if (user?.uid) {
      const ownClean = (user.displayName || '').replace(/\s+/g, ' ').trim();
      if (ownClean.length >= 2) {
        map.set(user.uid, ownClean);
      }
    }
    return map;
  }, [customers, user]);

  const resolveWinnerFullName = (draw: DrawResult): string => {
    const lookedUp = customerNameByUid.get(draw.winnerUserId);
    if (lookedUp && lookedUp.length >= 2) {
      return lookedUp;
    }
    return draw.winnerDisplayName;
  };

  const syncedFullNameDrawsRef = useRef<Set<string>>(new Set());
  const syncedMediaOwnerIdsRef = useRef<Set<string>>(new Set());
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<Record<string, boolean | null>>({});
  const [uploaderOpen, setUploaderOpen] = useState(false);
  const [selectedDrawId, setSelectedDrawId] = useState<string>(draws[0]?.id || 'general');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewType, setPreviewType] = useState<'photo' | 'video' | null>(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteDrawId, setConfirmDeleteDrawId] = useState<string | null>(null);
  const [deletingDrawId, setDeletingDrawId] = useState<string | null>(null);
  const [confirmDeletePrizeDrawId, setConfirmDeletePrizeDrawId] = useState<string | null>(null);
  const [deletingPrizeDrawId, setDeletingPrizeDrawId] = useState<string | null>(null);
  const [confirmClearAllWinners, setConfirmClearAllWinners] = useState(false);
  const [clearingAllWinners, setClearingAllWinners] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<WinnerMediaItem | null>(null);
  const [replayClipDraw, setReplayClipDraw] = useState<DrawResult | null>(null);
  const [certificateModalDraw, setCertificateModalDraw] = useState<DrawResult | null>(null);
  const [certificatePreview, setCertificatePreview] = useState<GeneratedWinnerCertificate | null>(null);
  const [generatingCertDrawId, setGeneratingCertDrawId] = useState<string | null>(null);
  const [certificateError, setCertificateError] = useState('');
  const [adminDetailsDrawId, setAdminDetailsDrawId] = useState<string | null>(null);
  const certificateCacheRef = useRef<Map<string, GeneratedWinnerCertificate>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (highlightedDrawId && draws.some((d) => d.id === highlightedDrawId)) {
      setSelectedDrawId(highlightedDrawId);
      const timer = window.setTimeout(() => {
        const el = document.getElementById(`winner-card-${highlightedDrawId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
      return () => window.clearTimeout(timer);
    }
    if (draws.length > 0 && selectedDrawId === 'general') {
      setSelectedDrawId(draws[0].id);
    }
  }, [draws, selectedDrawId, highlightedDrawId]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Silently upgrade any legacy masked winnerDisplayName (e.g. "Qismat D.") in Firestore to the full name when Admin views Winners
  useEffect(() => {
    if (!isAdmin || customerNameByUid.size === 0) return;
    for (const draw of draws) {
      const fullName = customerNameByUid.get(draw.winnerUserId);
      if (
        fullName &&
        fullName.length >= 2 &&
        fullName !== draw.winnerDisplayName &&
        !syncedFullNameDrawsRef.current.has(draw.id)
      ) {
        syncedFullNameDrawsRef.current.add(draw.id);
        void syncDrawWinnerFullNameByAdmin(draw.id, fullName);
      }
    }
  }, [isAdmin, draws, customerNameByUid]);

  // Silently backfill missing winnerUserId on legacy draw media docs so winners can read their own announcement videos
  useEffect(() => {
    if (!isAdmin || draws.length === 0 || winnerMedia.length === 0) return;
    const drawById = new Map<string, DrawResult>();
    for (const d of draws) {
      drawById.set(d.id, d);
    }
    for (const media of winnerMedia) {
      if (media.drawId === 'general' || syncedMediaOwnerIdsRef.current.has(media.id)) continue;
      const matched = drawById.get(media.drawId);
      if (matched?.winnerUserId && media.winnerUserId !== matched.winnerUserId) {
        syncedMediaOwnerIdsRef.current.add(media.id);
        void syncWinnerMediaOwnerByAdmin(media.id, matched.winnerUserId);
      }
    }
  }, [isAdmin, draws, winnerMedia]);

  const verifyRecord = async (draw: DrawResult) => {
    if (!isAdmin || !user) return;
    setVerifyingId(draw.id);
    setUploadError('');
    try {
      const resp = await fetch('/api/draws/verify-audit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          prizeId: draw.prizeId,
          eligiblePoolSha256: draw.eligiblePoolSha256,
          serverSeedHash: draw.serverSeedHash,
          winningIndex: draw.winningIndex,
          winningTicketNumber: draw.winningTicketNumber,
          executedAt: draw.executedAt,
          auditDigest: draw.auditDigest,
        }),
      });
      const text = await resp.text();
      let data: { verified?: boolean } = {};
      try {
        data = text ? (JSON.parse(text) as { verified?: boolean }) : {};
      } catch {
        data = {};
      }
      const isAuthentic = resp.ok && Boolean(data.verified);
      setVerifiedMap((prev) => ({
        ...prev,
        [draw.id]: isAuthentic,
      }));

      if (isAuthentic) {
        const fullWinnerName = resolveWinnerFullName(draw);
        if (draw.claimStatus === 'unclaimed') {
          await updateDrawClaimStatus(
            draw,
            'claimed',
            draw.claimNotes || 'Verified authentic via Admin Audit Proof.',
            user.uid,
            user.email,
            true,
            fullWinnerName
          );
          setUploadNotice(
            `Audit proof verified — Ticket ${draw.winningTicketNumber} (${fullWinnerName}) automatically updated to Claimed.`
          );
        } else if (fullWinnerName !== draw.winnerDisplayName) {
          await syncDrawWinnerFullNameByAdmin(draw.id, fullWinnerName);
        }
      }
    } catch (err) {
      setVerifiedMap((prev) => ({ ...prev, [draw.id]: false }));
      setUploadError(
        err instanceof Error ? err.message : 'Unable to verify audit proof right now.'
      );
    } finally {
      setVerifyingId(null);
    }
  };

  const getOrCreateCertificate = async (
    draw: DrawResult
  ): Promise<GeneratedWinnerCertificate> => {
    const fullWinnerName = resolveWinnerFullName(draw);
    const prizeImage = prizeById.get(draw.prizeId)?.imageUrl || draw.prizeImageUrl || '';
    const cacheKey = `v2|${draw.id}|${fullWinnerName}|${prizeImage}|${draw.auditDigest}`;
    const cached = certificateCacheRef.current.get(cacheKey);
    if (cached) return cached;

    const generated = await generateWinnerCertificate({
      draw,
      winnerFullName: fullWinnerName,
      prize: prizeById.get(draw.prizeId) || null,
      formatMoney,
    });
    certificateCacheRef.current.set(cacheKey, generated);
    return generated;
  };

  const handleOpenCertificateModal = async (draw: DrawResult) => {
    if (!user?.uid || !draw.winnerUserId || user.uid !== draw.winnerUserId) {
      return;
    }
    setCertificateModalDraw(draw);
    setCertificateError('');
    setCertificatePreview(null);
    setGeneratingCertDrawId(draw.id);
    try {
      const cert = await getOrCreateCertificate(draw);
      setCertificatePreview(cert);
    } catch (err) {
      setCertificateError(
        err instanceof Error ? err.message : 'Unable to generate winner certificate right now.'
      );
    } finally {
      setGeneratingCertDrawId(null);
    }
  };

  const handleDownloadCertificateFormat = async (
    draw: DrawResult,
    format: 'pdf' | 'png'
  ) => {
    if (!user?.uid || !draw.winnerUserId || user.uid !== draw.winnerUserId) {
      return;
    }
    setCertificateError('');
    setGeneratingCertDrawId(draw.id);
    try {
      const cert =
        certificateModalDraw?.id === draw.id && certificatePreview
          ? certificatePreview
          : await getOrCreateCertificate(draw);
      if (certificateModalDraw?.id === draw.id && !certificatePreview) {
        setCertificatePreview(cert);
      }
      if (format === 'pdf') {
        triggerBlobDownload(cert.pdfBlob, `${cert.baseFilename}.pdf`);
      } else {
        triggerBlobDownload(cert.pngBlob, `${cert.baseFilename}.png`);
      }
    } catch (err) {
      setCertificateError(
        err instanceof Error ? err.message : 'Unable to download winner certificate.'
      );
    } finally {
      setGeneratingCertDrawId(null);
    }
  };

  const handleOpenUploaderForDraw = (drawId: string) => {
    if (!user) {
      onRequireAuth?.();
      return;
    }
    if (!isAdmin) {
      setUploadError('Only administrators can upload winner photos and videos.');
      return;
    }
    setSelectedDrawId(drawId);
    setUploadError('');
    setUploadNotice('');
    setUploaderOpen(true);
  };

  const handleDeleteDrawAnnouncement = async (draw: DrawResult) => {
    if (!user || !isAdmin) return;
    setDeletingDrawId(draw.id);
    setUploadError('');
    setUploadNotice('');
    try {
      const res = await deleteWinnerAnnouncement(draw, user.uid, user.email);
      setConfirmDeleteDrawId(null);
      setUploadNotice(
        `Deleted winner announcement for "${draw.prizeTitle}" (Ticket ${draw.winningTicketNumber})${
          res.prizeRevertedTo ? ` — prize returned to ${res.prizeRevertedTo.replace('_', ' ')}.` : '.'
        }`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Unable to delete winner announcement.'
      );
    } finally {
      setDeletingDrawId(null);
    }
  };

  const handleDeleteWinnerPrize = async (draw: DrawResult, matchedPrize?: Prize) => {
    if (!user || !isAdmin) return;
    setDeletingPrizeDrawId(draw.id);
    setUploadError('');
    setUploadNotice('');
    try {
      const res = await deletePrizeByAdmin(
        matchedPrize || {
          id: draw.prizeId,
          title: draw.prizeTitle,
          status: 'completed',
        },
        user.uid,
        user.email
      );
      setConfirmDeletePrizeDrawId(null);
      setConfirmDeleteDrawId(null);
      setUploadNotice(
        `Permanently deleted winner prize "${draw.prizeTitle}" (${res.deletedDrawsCount} draw record, ${res.deletedTicketsCount} ticket(s), ${res.deletedMediaCount} media item(s) removed).`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Unable to delete winner prize.'
      );
    } finally {
      setDeletingPrizeDrawId(null);
    }
  };

  const handleClearAllWinnerHistory = async () => {
    if (!user || !isAdmin) return;
    setClearingAllWinners(true);
    setUploadError('');
    setUploadNotice('');
    try {
      const res = await clearAllWinnerHistoryByAdmin(user.uid, user.email);
      setConfirmClearAllWinners(false);
      setConfirmDeleteDrawId(null);
      setConfirmDeletePrizeDrawId(null);
      setUploadNotice(
        `Cleared all winner history (${res.deletedDrawsCount} draw record(s), ${res.deletedMediaCount} media item(s), ${res.deletedNotificationsCount} notification(s) removed).`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Unable to clear winner history.'
      );
    } finally {
      setClearingAllWinners(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const resolved = resolveWinnerMediaFileInfo(file);
    if (!resolved) {
      setUploadError('Please select a photo (JPG, PNG, WebP) or video (MP4, WebM, MOV).');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setUploadError('File must be 25 MB or smaller.');
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(file);
    setPreviewType(resolved.mediaType);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const clearSelection = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl('');
    setPreviewType(null);
    setCaption('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth?.();
      return;
    }
    if (!isAdmin) {
      setUploadError('Only administrators can upload winner photos and videos.');
      return;
    }
    if (!selectedFile) {
      setUploadError('Please select a photo or video file to upload.');
      return;
    }
    setUploadError('');
    setUploadNotice('');
    setUploading(true);
    try {
      const targetDraw = draws.find((d) => d.id === selectedDrawId) || null;
      const uploaded = await uploadWinnerMediaFile(selectedFile);
      await createWinnerMediaEntry({
        draw: targetDraw,
        mediaType: uploaded.mediaType,
        mediaUrl: uploaded.mediaUrl,
        mimeType: uploaded.mimeType,
        caption,
        user,
        isAdmin,
      });
      clearSelection();
      setUploaderOpen(false);
      setUploadNotice(
        `Winner ${uploaded.mediaType} uploaded and published in the Winners window.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload media.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteMedia = async (item: WinnerMediaItem) => {
    setDeletingId(item.id);
    try {
      await deleteWinnerMediaEntry(item.id);
      if (lightboxMedia?.id === item.id) {
        setLightboxMedia(null);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to remove media.');
    } finally {
      setDeletingId(null);
    }
  };

  const drawByIdMap = useMemo(() => {
    const map = new Map<string, DrawResult>();
    for (const d of draws) {
      map.set(d.id, d);
    }
    return map;
  }, [draws]);

  const allGalleryPhotos = useMemo(() => {
    return winnerMedia
      .filter((m) => m.mediaType === 'photo' && !isOfficialAnnouncementClip(m.caption, m.mediaType))
      .map((item) => {
        const linkedDraw = item.drawId !== 'general' ? drawByIdMap.get(item.drawId) || null : null;
        const winnerName = linkedDraw
          ? resolveWinnerFullName(linkedDraw)
          : item.uploaderName || 'Verified Winner';
        return {
          item,
          linkedDraw,
          winnerName,
          prizeTitle: linkedDraw?.prizeTitle || item.prizeTitle || 'QismatDraw Winner Moment',
          ticketNumber: linkedDraw?.winningTicketNumber || item.winningTicketNumber || '',
          prizeValuePkr: linkedDraw?.prizeValuePkr || 0,
        };
      });
  }, [winnerMedia, drawByIdMap, customerNameByUid]);

  const lightboxGalleryIndex = useMemo(() => {
    if (!lightboxMedia) return -1;
    return allGalleryPhotos.findIndex((entry) => entry.item.id === lightboxMedia.id);
  }, [lightboxMedia, allGalleryPhotos]);

  const handleStepLightbox = (direction: -1 | 1) => {
    if (allGalleryPhotos.length <= 1 || lightboxGalleryIndex < 0) return;
    const nextIdx =
      (lightboxGalleryIndex + direction + allGalleryPhotos.length) % allGalleryPhotos.length;
    setLightboxMedia(allGalleryPhotos[nextIdx].item);
  };

  const renderMediaCard = (
    item: WinnerMediaItem,
    contextDraw?: DrawResult | null,
    posterUrl = ''
  ) => {
    const canDelete = Boolean(isAdmin);
    if (item.mediaType === 'video') {
      const targetDraw =
        contextDraw || draws.find((d) => d.id === item.drawId) || null;
      const targetPrize = targetDraw ? prizeById.get(targetDraw.prizeId) : undefined;
      const resolvedPoster =
        posterUrl || targetPrize?.imageUrl || targetDraw?.prizeImageUrl || '';
      const resolvedForReplay = targetDraw
        ? (() => {
            const fullName = resolveWinnerFullName(targetDraw);
            return fullName !== targetDraw.winnerDisplayName
              ? { ...targetDraw, winnerDisplayName: fullName }
              : targetDraw;
          })()
        : null;
      const isWinnerForDraw = Boolean(
        resolvedForReplay && user?.uid && resolvedForReplay.winnerUserId === user.uid
      );
      return (
        <WinnerVideoCard
          key={item.id}
          item={item}
          draw={resolvedForReplay}
          prize={targetPrize || null}
          posterUrl={resolvedPoster}
          canShare={isWinnerForDraw}
          formatMoney={formatMoney}
          publicShareOrigin={publicShareOrigin}
          canDelete={canDelete}
          deleting={deletingId === item.id}
          onDelete={handleDeleteMedia}
          onPlayInteractiveClip={
            isWinnerForDraw && resolvedForReplay
              ? () => setReplayClipDraw(resolvedForReplay)
              : undefined
          }
        />
      );
    }

    return (
      <div
        key={item.id}
        className="bg-zinc-50 border border-zinc-200 rounded-xl overflow-hidden flex flex-col"
      >
        <div className="relative aspect-video bg-zinc-900 flex items-center justify-center overflow-hidden">
          <button
            type="button"
            onClick={() => setLightboxMedia(item)}
            className="w-full h-full cursor-pointer group"
            aria-label={`View photo uploaded by ${item.uploaderName}`}
          >
            <img
              src={item.mediaUrl}
              alt={item.caption || `${item.prizeTitle} winner photo`}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
          </button>
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-950/75 text-white text-[10px] font-semibold">
            <Camera className="w-3 h-3" />
            Photo
          </span>
        </div>

        <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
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

          <div className="flex items-center justify-between gap-2 pt-1 text-[10px] text-zinc-400">
            <span className="font-mono-tabular">
              {item.createdAt ? formatPktDateTime(item.createdAt) : 'Just now'}
            </span>
            {canDelete && (
              <button
                type="button"
                disabled={deletingId === item.id}
                onClick={() => handleDeleteMedia(item)}
                className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 font-semibold cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" />
                {deletingId === item.id ? 'Removing...' : 'Remove'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-emerald-800 mb-0.5">
            Official Draw Results &amp; Winner Moments
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 font-display tracking-tight">
            Verified Winners
          </h1>
          <p className="text-xs sm:text-sm text-zinc-600 mt-0.5 max-w-2xl">
            Official completed lucky draw winners and handover moments. Winner certificates and announcement clips are private to each draw&apos;s winner.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenUploaderForDraw(draws[0]?.id || 'general')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              Upload Photo / Video
            </button>
            {(draws.length > 0 || winnerMedia.length > 0) && (
              <button
                type="button"
                disabled={clearingAllWinners}
                onClick={() => setConfirmClearAllWinners(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-full transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear History
              </button>
            )}
          </div>
        )}
      </div>

      {isAdmin && confirmClearAllWinners && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900">
          <span>
            Permanently delete all <strong>{draws.length}</strong> winner draw record(s) and{' '}
            <strong>{winnerMedia.length}</strong> winner photo/video clip(s) from the Winners Window?
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={clearingAllWinners}
              onClick={() => void handleClearAllWinnerHistory()}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold rounded-lg cursor-pointer whitespace-nowrap"
            >
              {clearingAllWinners ? 'Deleting...' : 'Confirm Delete All'}
            </button>
            <button
              type="button"
              disabled={clearingAllWinners}
              onClick={() => setConfirmClearAllWinners(false)}
              className="px-3.5 py-2 bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 font-semibold rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {uploadNotice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-semibold flex items-center justify-between gap-3">
          <span>{uploadNotice}</span>
          <button
            type="button"
            onClick={() => setUploadNotice('')}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {uploadError && !uploaderOpen && (
        <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs font-semibold flex items-center justify-between gap-3">
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError('')}
            className="text-red-700 hover:text-red-950 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isAdmin && uploaderOpen && (
        <form
          onSubmit={handleUploadSubmit}
          className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-5 shadow-xs"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-zinc-900 font-display flex items-center gap-2">
                <Upload className="w-4 h-4 text-[var(--qd-accent)]" />
                Upload Winner Photo or Video
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Share celebration photos (JPG, PNG, WebP) or prize handover videos (MP4, WebM, MOV up to 25 MB).
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                clearSelection();
                setUploaderOpen(false);
              }}
              className="p-2 text-zinc-400 hover:text-zinc-800 rounded-full hover:bg-zinc-100 cursor-pointer"
              aria-label="Close upload panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Select Winner / Draw
              </label>
              <select
                value={selectedDrawId}
                onChange={(e) => setSelectedDrawId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)]"
              >
                {draws.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.prizeTitle} — {resolveWinnerFullName(d)} ({d.winningTicketNumber})
                  </option>
                ))}
                <option value="general">General Winner Showcase / Community Testimonial</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                Photo or Video File (Max 25 MB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                onChange={handleFileChange}
                className="w-full text-xs text-zinc-600 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-[var(--qd-accent-soft)] file:text-[var(--qd-accent)] hover:file:bg-[var(--qd-accent-soft-hover)] cursor-pointer"
              />
            </div>
          </div>

          {previewUrl && (
            <div className="bg-zinc-950 rounded-xl p-3 flex flex-col items-center">
              {previewType === 'video' ? (
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  className="max-h-64 rounded-lg w-full object-contain"
                />
              ) : (
                <img
                  src={previewUrl}
                  alt="Selected winner upload preview"
                  className="max-h-64 rounded-lg object-contain"
                />
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              Caption / Message (Optional)
            </label>
            <input
              type="text"
              maxLength={300}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="e.g. Congratulations on receiving the prize handover!"
              className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 rounded-xl focus:outline-none focus:border-[var(--qd-buy-btn)]"
            />
          </div>

          {uploadError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
              {uploadError}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                clearSelection();
                setUploaderOpen(false);
              }}
              className="px-4 py-2 text-xs font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] disabled:opacity-60 text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Uploading Media...' : 'Publish Photo / Video'}
            </button>
          </div>
        </form>
      )}

      {draws.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-3">
          <Award className="w-10 h-10 text-zinc-400 mx-auto" />
          <h2 className="text-lg font-semibold text-zinc-900">No Completed Draws Yet</h2>
          <p className="text-sm text-zinc-600 max-w-lg mx-auto">
            Completed lucky draw winners, official announcement clips, and prize handover photos and videos will appear here.
          </p>
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 gap-4 ${
            isAdmin ? 'lg:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'
          }`}
        >
          {draws.map((draw) => {
            const verifyState = verifiedMap[draw.id];
            const isDrawWinner = Boolean(
              user?.uid && draw.winnerUserId && user.uid === draw.winnerUserId
            );
            const drawMedia = winnerMedia.filter((m) => m.drawId === draw.id);
            const matchedPrize = prizeById.get(draw.prizeId);
            const winnerCustomer =
              customers.find((c) => c.uid === draw.winnerUserId) || null;
            const isHighlighted = Boolean(highlightedDrawId && highlightedDrawId === draw.id);
            const fullWinnerName = resolveWinnerFullName(draw);
            const resolvedDraw: DrawResult =
              fullWinnerName !== draw.winnerDisplayName
                ? { ...draw, winnerDisplayName: fullWinnerName }
                : draw;
            const isClaimedStatus =
              draw.claimStatus === 'claimed' || draw.claimStatus === 'delivered';

            return (
              <article
                id={`winner-card-${draw.id}`}
                key={draw.id}
                className={`bg-white rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-all ${
                  isHighlighted
                    ? 'border-2 border-amber-400 ring-2 ring-amber-400/20 shadow-md'
                    : 'border border-zinc-200/90 shadow-2xs hover:border-zinc-300'
                }`}
              >
                <div className="space-y-3">
                  {isHighlighted && (
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-700">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>Just Announced · Moved from Live Draw</span>
                    </div>
                  )}

                  {/* Compact Win-Window Framed Photo + Prize Summary */}
                  <div className="flex items-start gap-3.5">
                    <div className="w-28 sm:w-32 shrink-0">
                      <PrizePhotoFrame
                        src={matchedPrize?.imageUrl || draw.prizeImageUrl || ''}
                        alt={draw.prizeTitle}
                        fallbackTitle={draw.prizeTitle}
                        aspectClassName="aspect-[4/3]"
                        roundedClassName="rounded-xl"
                        fitMode="fit"
                      >
                        {matchedPrize?.category && (
                          <div className="absolute top-1.5 left-1.5 z-10 bg-white/95 backdrop-blur-xs px-1.5 py-0.5 rounded text-[9px] font-bold text-zinc-800 border border-zinc-200/70 max-w-[85%] truncate">
                            {matchedPrize.category}
                          </div>
                        )}
                      </PrizePhotoFrame>
                      <div className="flex justify-center -mt-2.5 relative z-10">
                        <div className="bg-emerald-700 text-white font-display font-extrabold text-[10px] tracking-wider px-3 py-0.5 rounded-full shadow-xs inline-flex items-center gap-1">
                          <Trophy className="w-2.5 h-2.5 text-amber-300" />
                          <span>WINNER</span>
                        </div>
                      </div>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1 pt-0.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 truncate">
                        {matchedPrize?.code && (
                          <>
                            <span className="font-mono-tabular font-semibold text-zinc-700 shrink-0">
                              {matchedPrize.code}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="truncate">{formatPktDateTime(draw.executedAt)}</span>
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold text-zinc-900 font-display tracking-tight leading-tight tabular-nums">
                        {formatMoney(draw.prizeValuePkr)}
                      </div>
                      <h2 className="text-xs sm:text-sm font-semibold text-zinc-700 leading-snug line-clamp-2">
                        {draw.prizeTitle}
                      </h2>
                      <div className="text-[11px] text-zinc-500 font-mono-tabular">
                        Pool: {draw.eligibleTicketCount} Tickets
                      </div>
                    </div>
                  </div>

                  {/* Compact Official Winner Strip */}
                  <div className="rounded-xl bg-emerald-50/85 border border-emerald-200/80 px-3 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] font-semibold text-emerald-800/80">
                          Official Winner
                        </div>
                        <div className="text-sm font-extrabold text-zinc-900 truncate">
                          {fullWinnerName}
                        </div>
                      </div>
                      <div className="flex items-start gap-1.5 shrink-0">
                        <div className="text-right">
                          <div className="text-[10px] font-semibold text-emerald-800/80">
                            Winning Ticket
                          </div>
                          <div className="text-xs sm:text-sm font-extrabold font-mono-tabular text-emerald-900">
                            {draw.winningTicketNumber}
                          </div>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setAdminDetailsDrawId(draw.id)}
                            aria-label="Admin winner full details"
                            title="Winner Full Details (Admin Only)"
                            className="w-7 h-7 -mt-0.5 -mr-1 rounded-lg text-emerald-900 hover:bg-emerald-200/70 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isDrawWinner && (
                      <div className="mt-2 pt-2 border-t border-emerald-200/70 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-emerald-900">
                          Your Prize Status
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenCustomerSupport?.()}
                          title="Tap to open Customer Support for your prize claim"
                          aria-label={`${draw.claimStatus.replace('_', ' ')} — open Customer Support`}
                          className={`inline-flex items-center gap-1 capitalize font-bold px-2.5 py-1 rounded-lg text-[11px] transition-colors cursor-pointer active:scale-95 ${
                            isClaimedStatus
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                              : draw.claimStatus === 'unclaimed'
                                ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                                : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-300'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>{draw.claimStatus.replace('_', ' ')}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Winner-Only Actions: Certificate Download + Announcement Clip */}
                  {isDrawWinner && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={generatingCertDrawId === draw.id}
                        onClick={() => void handleOpenCertificateModal(resolvedDraw)}
                        className="min-h-[40px] px-3 py-2 text-xs font-bold bg-[var(--qd-brand-deep-end)] hover:bg-[var(--qd-brand-deep)] disabled:opacity-60 text-white rounded-xl transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                      >
                        {generatingCertDrawId === draw.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>Preparing...</span>
                          </>
                        ) : (
                          <>
                            <Award className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                            <span>Certificate</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setReplayClipDraw(resolvedDraw)}
                        className="min-h-[40px] px-3 py-2 text-xs font-bold bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-zinc-950 rounded-xl transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span>Winner Clip</span>
                      </button>
                    </div>
                  )}

                  {/* Admin Controls (Compact Grid) */}
                  {isAdmin && (
                    <div className="space-y-2 pt-2 border-t border-zinc-100">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={verifyingId === draw.id}
                          onClick={() => void verifyRecord(draw)}
                          className={`min-h-[36px] px-2.5 py-1.5 text-[11px] font-semibold border rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                            verifyState === true || draw.claimStatus === 'claimed'
                              ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900'
                              : 'border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-zinc-900'
                          }`}
                        >
                          {verifyingId === draw.id ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700 shrink-0" />
                              <span>Verifying...</span>
                            </>
                          ) : verifyState === true || draw.claimStatus === 'claimed' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              <span>Verified</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                              <span>{verifyState === false ? 'Failed' : 'Verify Proof'}</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenUploaderForDraw(draw.id)}
                          className="min-h-[36px] px-2.5 py-1.5 text-[11px] font-semibold border border-[var(--qd-accent-border)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] text-[var(--qd-accent)] rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                          <span>Add Media</span>
                        </button>

                        {confirmDeleteDrawId !== draw.id && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeletePrizeDrawId(null);
                              setConfirmDeleteDrawId(draw.id);
                            }}
                            className="min-h-[36px] px-2.5 py-1.5 text-[11px] font-semibold border border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-amber-900 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Delete Result</span>
                          </button>
                        )}

                        {confirmDeletePrizeDrawId !== draw.id && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteDrawId(null);
                              setConfirmDeletePrizeDrawId(draw.id);
                            }}
                            className="min-h-[36px] px-2.5 py-1.5 text-[11px] font-semibold border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-700 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Delete Prize</span>
                          </button>
                        )}
                      </div>

                      {confirmDeleteDrawId === draw.id && (
                        <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 space-y-2">
                          <p className="text-[11px] font-semibold text-red-800 leading-snug">
                            Delete this winner announcement?
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingDrawId === draw.id}
                              onClick={() => handleDeleteDrawAnnouncement(draw)}
                              className="flex-1 py-1.5 px-2.5 text-[11px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-md cursor-pointer"
                            >
                              {deletingDrawId === draw.id ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingDrawId === draw.id}
                              onClick={() => setConfirmDeleteDrawId(null)}
                              className="py-1.5 px-2.5 text-[11px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-md cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {confirmDeletePrizeDrawId === draw.id && (
                        <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 space-y-2">
                          <p className="text-[11px] font-semibold text-red-900 leading-snug">
                            Permanently delete this winner prize, draw record &amp; all tickets?
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingPrizeDrawId === draw.id}
                              onClick={() => handleDeleteWinnerPrize(draw, matchedPrize)}
                              className="flex-1 py-1.5 px-2.5 text-[11px] font-bold bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-md cursor-pointer"
                            >
                              {deletingPrizeDrawId === draw.id ? 'Deleting...' : 'Delete Prize'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingPrizeDrawId === draw.id}
                              onClick={() => setConfirmDeletePrizeDrawId(null)}
                              className="py-1.5 px-2.5 text-[11px] font-semibold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-200 rounded-md cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                </div>

                {/* Winner Photos (Public) & Announcement Video Clips (Winner-Only) */}
                {(() => {
                  const visibleDrawMedia = drawMedia.filter((m) => {
                    if (m.mediaType === 'video') {
                      return isDrawWinner;
                    }
                    return !isOfficialAnnouncementClip(m.caption, m.mediaType);
                  });
                  if (visibleDrawMedia.length === 0) return null;

                  const hasVideo = visibleDrawMedia.some((m) => m.mediaType === 'video');
                  const hasPhoto = visibleDrawMedia.some((m) => m.mediaType === 'photo');
                  const sectionHeading =
                    hasVideo && hasPhoto
                      ? `Photos & Clips (${visibleDrawMedia.length})`
                      : hasVideo
                        ? `Your Winner Clips (${visibleDrawMedia.length})`
                        : `Winner Photos (${visibleDrawMedia.length})`;

                  return (
                    <div className="pt-3 border-t border-zinc-100 space-y-2.5">
                      <div className="text-[11px] font-semibold text-zinc-700 flex items-center gap-1.5">
                        {hasVideo && !hasPhoto ? (
                          <Film className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                        ) : (
                          <Camera className="w-3.5 h-3.5 text-[var(--qd-accent)]" />
                        )}
                        {sectionHeading}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {visibleDrawMedia.map((m) =>
                          renderMediaCard(
                            m,
                            resolvedDraw,
                            matchedPrize?.imageUrl || draw.prizeImageUrl || ''
                          )
                        )}
                      </div>
                    </div>
                  );
                })()}
              </article>
            );
          })}
        </div>
      )}

      {/* Celebratory Winner Gallery Section */}
      <section
        id="winner-gallery"
        aria-labelledby="winner-gallery-heading"
        className="bg-white border border-zinc-200/90 rounded-3xl overflow-hidden shadow-xs"
      >
        <div
          className="px-5 sm:px-7 py-5 sm:py-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          style={{ background: 'linear-gradient(to right, var(--qd-brand-deep), var(--qd-brand-deep-end), var(--qd-brand-deep))' }}
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-amber-400/15 border border-amber-300/40 flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Celebration Moments &amp; Prize Handovers</span>
              </div>
              <h2
                id="winner-gallery-heading"
                className="text-xl sm:text-2xl font-extrabold font-display tracking-tight mt-0.5"
              >
                Winner Gallery
              </h2>
              <p className="text-xs sm:text-sm text-blue-100/85 mt-0.5 max-w-2xl">
                Official celebration portraits, prize handovers, and verified winning highlights from our past lucky draw winners.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs font-mono-tabular font-bold text-white">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              {allGalleryPhotos.length > 0
                ? `${allGalleryPhotos.length} ${allGalleryPhotos.length === 1 ? 'Photo' : 'Photos'}`
                : `${draws.length} ${draws.length === 1 ? 'Winner' : 'Winners'}`}
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => handleOpenUploaderForDraw(draws[0]?.id || 'general')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-extrabold transition-colors cursor-pointer shadow-xs"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Add Winner Photo</span>
              </button>
            )}
          </div>
        </div>

        <div className="p-5 sm:p-7">
          {allGalleryPhotos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
              {allGalleryPhotos.map(
                ({ item, linkedDraw, winnerName, prizeTitle, ticketNumber, prizeValuePkr }) => (
                  <figure
                    key={`gallery-${item.id}`}
                    className="group bg-white border border-zinc-200/90 hover:border-amber-300 rounded-2xl overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-zinc-900 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setLightboxMedia(item)}
                        aria-label={`View winner photo of ${winnerName} — ${prizeTitle}`}
                        className="w-full h-full block cursor-pointer focus:outline-none"
                      >
                        <img
                          src={item.mediaUrl}
                          alt={item.caption || `${winnerName} — ${prizeTitle}`}
                          loading="lazy"
                          className="w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-500"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/80 via-zinc-950/15 to-transparent opacity-90 group-hover:opacity-100 transition-opacity" />
                      </button>

                      <span className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-700/95 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-xs">
                        <Trophy className="w-3 h-3 text-amber-300" />
                        Verified Winner
                      </span>

                      {ticketNumber && (
                        <span className="pointer-events-none absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-zinc-950/75 backdrop-blur-xs border border-white/15 text-amber-300 text-[10px] font-mono-tabular font-bold">
                          {ticketNumber}
                        </span>
                      )}

                      <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 text-left">
                        <div className="text-sm font-extrabold text-white truncate drop-shadow-xs">
                          {winnerName}
                        </div>
                        <div className="text-[11px] font-medium text-zinc-200 truncate">
                          {prizeTitle}
                        </div>
                      </div>
                    </div>

                    <figcaption className="p-3.5 flex-1 flex flex-col justify-between gap-2 bg-white">
                      <div className="space-y-1">
                        {prizeValuePkr > 0 && (
                          <div className="text-xs font-mono-tabular font-bold text-emerald-800">
                            Prize Value: {formatMoney(prizeValuePkr)}
                          </div>
                        )}
                        {item.caption ? (
                          <p className="text-xs text-zinc-600 line-clamp-2 leading-relaxed">
                            “{item.caption}”
                          </p>
                        ) : (
                          <p className="text-xs text-zinc-500">
                            Official QismatDraw winner celebration moment.
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 text-[11px] text-zinc-400">
                        <span className="font-mono-tabular truncate">
                          {linkedDraw?.executedAt
                            ? formatPktDateTime(linkedDraw.executedAt)
                            : item.createdAt
                              ? formatPktDateTime(item.createdAt)
                              : 'Official Photo'}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setLightboxMedia(item)}
                            className="text-[var(--qd-accent)] hover:underline font-bold cursor-pointer"
                          >
                            View
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => void handleDeleteMedia(item)}
                              className="inline-flex items-center gap-0.5 text-red-600 hover:text-red-800 font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{deletingId === item.id ? '...' : 'Remove'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </figcaption>
                  </figure>
                )
              )}
            </div>
          ) : draws.length > 0 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
                {draws.map((draw) => {
                  const matchedPrize = prizeById.get(draw.prizeId);
                  const winnerCustomer = customers.find((c) => c.uid === draw.winnerUserId) || null;
                  const fullWinnerName = resolveWinnerFullName(draw);
                  const initials = fullWinnerName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((part) => part[0]?.toUpperCase() || '')
                    .join('') || 'W';
                  const resolvedDraw: DrawResult =
                    fullWinnerName !== draw.winnerDisplayName
                      ? { ...draw, winnerDisplayName: fullWinnerName }
                      : draw;

                  return (
                    <article
                      key={`gallery-draw-${draw.id}`}
                      className="group bg-white border border-zinc-200/90 hover:border-amber-300 rounded-2xl overflow-hidden shadow-xs hover:shadow-md transition-all flex flex-col"
                    >
                      <div className="p-2.5 pb-0">
                        <PrizePhotoFrame
                          src={matchedPrize?.imageUrl || draw.prizeImageUrl || ''}
                          alt={draw.prizeTitle}
                          fallbackTitle={draw.prizeTitle}
                          aspectClassName="aspect-[4/3]"
                          roundedClassName="rounded-xl"
                          fitMode="fit"
                          onClick={() => void handleOpenCertificateModal(resolvedDraw)}
                        >
                          <span className="absolute top-2 left-2 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-700/95 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-xs">
                            <Trophy className="w-2.5 h-2.5 text-amber-300" />
                            Winner
                          </span>
                          <span className="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-md bg-white/95 backdrop-blur-xs border border-zinc-200/80 text-zinc-900 text-[10px] font-mono-tabular font-bold">
                            {draw.winningTicketNumber}
                          </span>
                        </PrizePhotoFrame>
                      </div>

                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {winnerCustomer?.photoURL ? (
                            <img
                              src={winnerCustomer.photoURL}
                              alt={fullWinnerName}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-full object-cover border-2 border-amber-300 shrink-0"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded-full text-amber-300 font-display font-extrabold text-xs flex items-center justify-center border-2 border-amber-300/70 shrink-0"
                              style={{ background: 'linear-gradient(to bottom right, var(--qd-brand-deep-end), var(--qd-buy-btn))' }}
                            >
                              {initials}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-zinc-900 truncate">
                              {fullWinnerName}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate">
                              Won {draw.prizeTitle}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 text-[11px]">
                          <span className="font-mono-tabular font-bold text-emerald-800">
                            {formatMoney(draw.prizeValuePkr)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleOpenCertificateModal(resolvedDraw)}
                            className="inline-flex items-center gap-1 font-bold text-[var(--qd-accent)] hover:underline cursor-pointer shrink-0"
                          >
                            <Award className="w-3.5 h-3.5 text-amber-600" />
                            <span>Certificate</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {isAdmin && (
                <div className="p-3.5 rounded-xl bg-[var(--qd-accent-soft)] border border-[var(--qd-accent-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-zinc-900">
                  <span>
                    Upload real prize handover and winner celebration photos to showcase them here in the Winner Gallery.
                  </span>
                  <button
                    type="button"
                    onClick={() => handleOpenUploaderForDraw(draws[0]?.id || 'general')}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--qd-brand-deep-end)] hover:bg-[var(--qd-brand-deep)] text-white font-bold cursor-pointer shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Handover Photo</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="py-10 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-400 flex items-center justify-center mx-auto">
                <Camera className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-zinc-900">
                Winner Celebration Photos Coming Soon
              </h3>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                As lucky draws conclude and prizes are handed over, official winner photos and celebration moments will be showcased in this gallery.
              </p>
            </div>
          )}
        </div>
      </section>

      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-zinc-200 bg-white">
              <div className="flex items-center gap-3 min-w-0">
                <BrandLogo size="sm" showWordmark />
                {lightboxGalleryIndex >= 0 && allGalleryPhotos.length > 1 && (
                  <span className="text-xs font-mono-tabular font-semibold text-zinc-500">
                    Photo {lightboxGalleryIndex + 1} of {allGalleryPhotos.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label="Close media window"
                className="shrink-0 w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative bg-zinc-950 flex items-center justify-center max-h-[70vh]">
              {lightboxMedia.mediaType === 'video' ? (
                <video
                  src={lightboxMedia.mediaUrl}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-[70vh] w-full object-contain"
                />
              ) : (
                <img
                  src={lightboxMedia.mediaUrl}
                  alt={lightboxMedia.caption || lightboxMedia.prizeTitle}
                  className="max-h-[70vh] w-full object-contain"
                />
              )}

              {lightboxGalleryIndex >= 0 && allGalleryPhotos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleStepLightbox(-1)}
                    aria-label="Previous winner photo"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-zinc-950/75 hover:bg-zinc-900 text-white border border-white/20 flex items-center justify-center transition-colors cursor-pointer shadow-lg"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepLightbox(1)}
                    aria-label="Next winner photo"
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-zinc-950/75 hover:bg-zinc-900 text-white border border-white/20 flex items-center justify-center transition-colors cursor-pointer shadow-lg"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
            <div className="p-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-bold text-zinc-900 truncate">
                  {lightboxMedia.prizeTitle}
                  {lightboxMedia.winningTicketNumber ? (
                    <span className="ml-2 font-mono-tabular text-xs font-bold text-emerald-700">
                      ({lightboxMedia.winningTicketNumber})
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-zinc-600 mt-0.5">
                  {lightboxGalleryIndex >= 0 && allGalleryPhotos[lightboxGalleryIndex] ? (
                    <>
                      Winner:{' '}
                      <strong>{allGalleryPhotos[lightboxGalleryIndex].winnerName}</strong>
                    </>
                  ) : (
                    <>
                      Uploaded by <strong>{lightboxMedia.uploaderName}</strong>
                    </>
                  )}
                  {lightboxMedia.caption ? ` — ${lightboxMedia.caption}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                className="px-4 py-2 text-xs font-bold bg-zinc-900 text-white rounded-full cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {certificateModalDraw &&
        user?.uid &&
        certificateModalDraw.winnerUserId === user.uid && (
        <div
          className="fixed inset-0 z-50 bg-zinc-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => {
            setCertificateModalDraw(null);
            setCertificatePreview(null);
            setCertificateError('');
          }}
        >
          <div
            className="max-w-4xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl border border-zinc-200 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-zinc-200 bg-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--qd-brand-deep-end)] text-amber-300 flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-zinc-900 font-display truncate">
                    Official Winner Certificate
                  </h3>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {resolveWinnerFullName(certificateModalDraw)} · {certificateModalDraw.winningTicketNumber}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCertificateModalDraw(null);
                  setCertificatePreview(null);
                  setCertificateError('');
                }}
                aria-label="Close certificate preview"
                className="shrink-0 w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 bg-zinc-100/90 space-y-4">
              {certificateError ? (
                <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs font-semibold text-red-800 text-center">
                  {certificateError}
                </div>
              ) : !certificatePreview ? (
                <div className="aspect-[1600/1132] w-full rounded-xl bg-white border border-zinc-200 flex flex-col items-center justify-center gap-2.5 text-zinc-600">
                  <Loader2 className="w-7 h-7 animate-spin text-[var(--qd-accent)]" />
                  <span className="text-xs font-semibold">
                    Preparing your official winner certificate...
                  </span>
                </div>
              ) : (
                <div className="rounded-xl overflow-hidden border border-zinc-300 shadow-md bg-white">
                  <img
                    src={certificatePreview.pngDataUrl}
                    alt={`Official QismatDraw Winner Certificate for ${resolveWinnerFullName(certificateModalDraw)}`}
                    className="w-full h-auto block"
                  />
                </div>
              )}

              <div className="bg-white border border-zinc-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-bold text-zinc-900 truncate">
                    {certificateModalDraw.prizeTitle}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    Winner: <strong className="text-zinc-800">{resolveWinnerFullName(certificateModalDraw)}</strong> · Print-ready A4 Landscape
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!certificatePreview || generatingCertDrawId === certificateModalDraw.id}
                    onClick={() =>
                      void handleDownloadCertificateFormat(certificateModalDraw, 'pdf')
                    }
                    className="flex-1 sm:flex-initial min-h-[38px] px-4 py-2 text-xs font-bold bg-[var(--qd-brand-deep-end)] hover:bg-[var(--qd-brand-deep)] disabled:opacity-50 text-white rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <FileText className="w-3.5 h-3.5 text-amber-300" />
                    <span>Download PDF (A4)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!certificatePreview || generatingCertDrawId === certificateModalDraw.id}
                    onClick={() =>
                      void handleDownloadCertificateFormat(certificateModalDraw, 'png')
                    }
                    className="flex-1 sm:flex-initial min-h-[38px] px-4 py-2 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <ImageDown className="w-3.5 h-3.5" />
                    <span>Download PNG Image</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <WinnerClipReplayModal
        draw={
          replayClipDraw && user?.uid && replayClipDraw.winnerUserId === user.uid
            ? replayClipDraw
            : null
        }
        prize={replayClipDraw ? prizeById.get(replayClipDraw.prizeId) || null : null}
        videoUrl={
          replayClipDraw
            ? winnerMedia.find((m) => m.drawId === replayClipDraw.id && m.mediaType === 'video')
                ?.mediaUrl || ''
            : ''
        }
        formatMoney={formatMoney}
        publicShareOrigin={publicShareOrigin}
        onClose={() => setReplayClipDraw(null)}
      />
      {isAdmin && adminDetailsDrawId && (() => {
        const modalDraw = draws.find((d) => d.id === adminDetailsDrawId);
        if (!modalDraw) return null;
        const modalPrize = prizeById.get(modalDraw.prizeId) || null;
        const modalWinner = customers.find((c) => c.uid === modalDraw.winnerUserId);
        const modalFullName = resolveWinnerFullName(modalDraw);
        const modalResolvedDraw: DrawResult =
          modalFullName && modalFullName !== modalDraw.winnerDisplayName
            ? { ...modalDraw, winnerDisplayName: modalFullName }
            : modalDraw;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Admin Winner Full Details"
            onClick={() => setAdminDetailsDrawId(null)}
            className="fixed inset-0 z-[75] bg-zinc-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl max-w-md w-full max-h-[88vh] overflow-y-auto shadow-2xl border border-zinc-200 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-100">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-zinc-900 truncate">
                    Winner Full Details
                  </div>
                  <div className="text-[11px] font-mono-tabular text-zinc-500 truncate">
                    {modalResolvedDraw.winningTicketNumber}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAdminDetailsDrawId(null)}
                  aria-label="Close winner details"
                  className="w-8 h-8 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <AdminWinnerDetailsPanel
                draw={modalResolvedDraw}
                prize={modalPrize}
                winner={modalWinner}
                formatMoney={formatMoney}
                variant="light"
                autoDispatchedHint={highlightedDrawId === modalDraw.id}
              />
            </div>
          </div>
        );
      })()}
    </section>
  );
}

import { lazy, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { BrandLogo } from './BrandLogo';

const AppDownloadOptions = lazy(() =>
  import('./AppDownloadView').then((m) => ({ default: m.AppDownloadOptions }))
);

interface PWAInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PWAInstallModal({ isOpen, onClose }: PWAInstallModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[75] bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Download QismatDraw App"
        className="bg-[#F8FAFC] border border-zinc-200 rounded-3xl max-w-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 border-b border-zinc-200/80 bg-white">
          <BrandLogo size="sm" showWordmark />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close download window"
            title="Close window"
            className="shrink-0 w-9 h-9 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 hover:text-zinc-950 border border-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-xl font-extrabold text-zinc-900 font-display">
              Download QismatDraw Mobile App
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 mt-1">
              Same verified draws, sign-in, PKR wallet, and payment checkout in a full-screen mobile app for Android and iPhone.
            </p>
          </div>

          <Suspense
            fallback={
              <div className="py-10 text-center text-xs font-semibold text-zinc-500">
                Loading download options...
              </div>
            }
          >
            <AppDownloadOptions compact onSuccessClose={onClose} />
          </Suspense>
        </div>
      </div>
    </div>,
    document.body
  );
}

interface PWAInstallButtonProps {
  variant?: 'header' | 'header-mobile' | 'drawer' | 'footer' | 'auth' | 'auth-corner';
  onAfterClick?: () => void;
}

export function PWAInstallButton({
  variant = 'header',
  onAfterClick,
}: PWAInstallButtonProps) {
  const { isStandaloneApp, isAndroid, isIOS } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);

  // Automatically suppress install UI only when running inside standalone PWA or native app wrapper
  if (isStandaloneApp) {
    return null;
  }

  const label = isAndroid
    ? 'Get Android App'
    : isIOS
      ? 'Get iOS App'
      : 'Get App';

  const handleClick = () => {
    setModalOpen(true);
  };

  return (
    <>
      {variant === 'header' && (
        <button
          type="button"
          onClick={handleClick}
          title="Download QismatDraw App (Android APK & iPhone iOS)"
          className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>{label}</span>
        </button>
      )}

      {variant === 'header-mobile' && (
        <button
          type="button"
          onClick={handleClick}
          title="Download QismatDraw App"
          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>App</span>
        </button>
      )}

      {variant === 'drawer' && (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold text-[var(--qd-accent)] bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>Download Mobile App ({isAndroid ? 'Android APK' : isIOS ? 'iPhone iOS' : 'Android & iOS'})</span>
          </span>
          <Download className="w-4 h-4 shrink-0" />
        </button>
      )}

      {variant === 'footer' && (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] text-[var(--qd-accent)] text-xs font-semibold transition-colors cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isAndroid
              ? 'Download Android App'
              : isIOS
                ? 'Download iOS App'
                : 'Download App (Android & iOS)'}
          </span>
        </button>
      )}

      {variant === 'auth' && (
        <button
          type="button"
          onClick={handleClick}
          title="Download Qismat Draw App on Android or iPhone"
          className="w-full min-h-[46px] py-2.5 px-4 bg-[var(--qd-accent-soft)] hover:bg-[var(--qd-accent-soft-hover)] border border-[var(--qd-accent-border)] text-[var(--qd-accent)] text-sm font-semibold rounded-full transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{isAndroid ? 'Get Android App' : isIOS ? 'Get iPhone App' : 'Get QismatDraw App'}</span>
        </button>
      )}

      {variant === 'auth-corner' && (
        <button
          type="button"
          onClick={handleClick}
          title="Download Qismat Draw App"
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-bold text-white bg-white/20 hover:bg-white/30 border border-white/35 backdrop-blur-xs rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Get App</span>
        </button>
      )}

      <PWAInstallModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          onAfterClick?.();
        }}
      />
    </>
  );
}

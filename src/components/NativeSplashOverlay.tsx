import { useEffect, useState } from 'react';
import { detectDeviceInfo } from '../lib/deviceDetection';
import { QISMATDRAW_LOGO_SRC } from './BrandLogo';

/**
 * Brief branded launch splash screen shown only when running inside the installed
 * standalone mobile app or native Capacitor wrapper. Never blocks desktop web visitors.
 */
export function NativeSplashOverlay() {
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const info = detectDeviceInfo();
    return info.isStandalone || info.isNativeWrapper;
  });
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const fadeTimer = window.setTimeout(() => setFading(true), 650);
    const hideTimer = window.setTimeout(() => setVisible(false), 1000);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className={`fixed inset-0 z-[120] bg-[var(--qd-brand-deep)] flex flex-col items-center justify-center px-6 transition-opacity duration-300 pointer-events-none ${
        fading ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="w-24 h-24 rounded-3xl overflow-hidden shadow-2xl border border-[var(--qd-accent-border)] bg-[var(--qd-brand-deep)]">
        <img
          src={QISMATDRAW_LOGO_SRC}
          alt="QismatDraw"
          className="w-full h-full object-cover"
        />
      </div>
      <div className="mt-5 font-display text-2xl font-extrabold tracking-tight text-white">
        Qismat<span className="text-amber-300">Draw</span>
      </div>
      <div className="mt-1.5 text-xs font-medium text-white/75 tracking-wide">
        Verified Online Lucky Draws
      </div>
    </div>
  );
}

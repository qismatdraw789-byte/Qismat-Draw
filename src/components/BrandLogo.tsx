import { useState } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: { box: 'w-7 h-7 sm:w-8 sm:h-8 rounded-lg', text: 'text-[15px] sm:text-base' },
  md: { box: 'w-9 h-9 rounded-xl', text: 'text-xl' },
  lg: { box: 'w-11 h-11 rounded-xl', text: 'text-2xl' },
};

export const QISMATDRAW_LOGO_SRC = '/pwa-192x192.png?v=2';

export function BrandLogo({
  size = 'md',
  showWordmark = true,
  className = '',
}: BrandLogoProps) {
  const [imgError, setImgError] = useState(false);
  const dims = SIZE_MAP[size];

  return (
    <span className={`inline-flex items-center gap-2 sm:gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      <span
        className={`${dims.box} relative inline-flex items-center justify-center overflow-hidden bg-[var(--qd-brand-deep)] border border-[var(--qd-accent-border)] shadow-xs shrink-0`}
      >
        {!imgError ? (
          <img
            src={QISMATDRAW_LOGO_SRC}
            alt="QismatDraw logo"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover object-center"
          />
        ) : (
          <span className="font-display font-extrabold text-amber-300 text-sm leading-none">
            Q
          </span>
        )}
      </span>
      {showWordmark && (
        <span
          className={`${dims.text} font-extrabold tracking-tight text-[var(--qd-text-color)] font-display leading-none`}
        >
          Qismat<span className="text-[var(--qd-accent)]">Draw</span>
        </span>
      )}
    </span>
  );
}

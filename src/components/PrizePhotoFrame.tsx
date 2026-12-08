import { useEffect, useState, type ReactNode } from 'react';
import { Award } from 'lucide-react';

export interface PrizePhotoFrameProps {
  src: string;
  alt: string;
  fallbackTitle?: string;
  aspectClassName?: string;
  roundedClassName?: string;
  fitMode?: 'fit' | 'cover';
  focalPosition?: 'top' | 'center' | 'bottom';
  priority?: boolean;
  onClick?: () => void;
  className?: string;
  children?: ReactNode;
}

export function PrizePhotoFrame({
  src,
  alt,
  fallbackTitle,
  aspectClassName = 'aspect-[4/3]',
  roundedClassName = 'rounded-2xl',
  fitMode = 'fit',
  focalPosition = 'center',
  priority = false,
  onClick,
  className = '',
  children,
}: PrizePhotoFrameProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const cleanSrc = src.trim();
  const objectPosClass =
    focalPosition === 'top'
      ? 'object-top'
      : focalPosition === 'bottom'
        ? 'object-bottom'
        : 'object-center';

  return (
    <div
      onClick={onClick}
      className={`${aspectClassName} ${roundedClassName} bg-gradient-to-b from-zinc-50 to-zinc-100 overflow-hidden relative border border-zinc-200/80 ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {!imgFailed && cleanSrc ? (
        <img
          src={cleanSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'low'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`relative z-0 w-full h-full ${
            fitMode === 'cover'
              ? `object-cover ${objectPosClass}`
              : 'object-contain object-center'
          }`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 p-4 text-center">
          <Award className="w-9 h-9 text-zinc-400 mb-1.5" />
          <span className="text-xs font-medium text-zinc-500 line-clamp-2">
            {fallbackTitle || alt || 'No Prize Photo'}
          </span>
        </div>
      )}

      {children}
    </div>
  );
}

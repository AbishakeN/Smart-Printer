import React, { useEffect, useState } from 'react';
import { FileImage } from 'lucide-react';
import { isNonBrowserImageUrl } from '@/lib/utils';

interface ResilientImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallbackSrc?: string | null;
  fallbackNode?: React.ReactNode;
}

/**
 * Displays an image with automatic fallback to processed/original sibling URLs
 * and clean handling for non-browser-native uploads (e.g., HEIC/TIFF originals).
 */
export function ResilientImage({
  src,
  fallbackSrc,
  fallbackNode,
  alt = '',
  className,
  onError,
  ...rest
}: ResilientImageProps) {
  const initialSrc =
    src && isNonBrowserImageUrl(src) && fallbackSrc ? fallbackSrc : src || fallbackSrc || '';

  const [currentSrc, setCurrentSrc] = useState<string>(initialSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const next =
      src && isNonBrowserImageUrl(src) && fallbackSrc ? fallbackSrc : src || fallbackSrc || '';
    setCurrentSrc(next);
    setFailed(false);
  }, [src, fallbackSrc]);

  if (!currentSrc || failed) {
    if (fallbackNode) return <>{fallbackNode}</>;
    return (
      <div className="flex h-full min-h-[40px] w-full flex-col items-center justify-center gap-1 rounded bg-[var(--color-surface-subtle)] p-2 text-center text-[11px] text-[var(--color-text-secondary)]">
        <FileImage className="h-4 w-4 opacity-70" />
        <span>Preview unavailable</span>
      </div>
    );
  }

  return (
    <img
      {...rest}
      src={currentSrc}
      alt={alt}
      className={className}
      onError={(e) => {
        if (fallbackSrc && currentSrc !== fallbackSrc && !isNonBrowserImageUrl(fallbackSrc)) {
          setCurrentSrc(fallbackSrc);
          return;
        }
        if (src && currentSrc !== src && !isNonBrowserImageUrl(src)) {
          setCurrentSrc(src);
          return;
        }
        setFailed(true);
        onError?.(e);
      }}
    />
  );
}

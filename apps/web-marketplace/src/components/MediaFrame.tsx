'use client';

import React, { useEffect, useState } from 'react';

interface MediaFrameProps {
  src?: string;
  alt: string;
  aspectClassName?: string;
  className?: string;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
  children?: React.ReactNode;
}

const FALLBACK_CORRIDOR_SVG = '/images/hero_yemen_gcc_corridor_map.svg';

/**
 * Resilient media frame implementing the Zero-Broken-Image policy.
 * Displays the editorial image with a measured contrast scrim when children are overlaid,
 * falls back first to the crisp local Yemen & GCC corridor SVG map, and never renders a
 * broken browser <img> icon or raw alt-text border.
 */
export function MediaFrame({
  src,
  alt,
  aspectClassName = 'aspect-[16/10]',
  className = '',
  fallbackTitle,
  fallbackSubtitle,
  children,
}: MediaFrameProps) {
  const [stage, setStage] = useState<'primary' | 'svg' | 'gradient'>(
    src ? 'primary' : 'svg'
  );

  useEffect(() => {
    setStage(src ? 'primary' : 'svg');
  }, [src]);

  const activeSrc = stage === 'primary' ? src : stage === 'svg' ? FALLBACK_CORRIDOR_SVG : undefined;

  return (
    <div
      className={`relative overflow-hidden bg-slate-950 ${aspectClassName} ${className}`}
    >
      {activeSrc ? (
        <img
          src={activeSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() =>
            setStage((prev) => (prev === 'primary' && activeSrc !== FALLBACK_CORRIDOR_SVG ? 'svg' : 'gradient'))
          }
          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          role="img"
          aria-label={fallbackTitle || alt}
          className="w-full h-full bg-gradient-to-br from-slate-950 via-slate-900 to-amber-950/70 flex flex-col items-center justify-center p-6 text-center text-slate-200"
        >
          {fallbackTitle && <div className="font-bold text-sm">{fallbackTitle}</div>}
          {fallbackSubtitle && (
            <div className="text-xs text-slate-400 mt-1">{fallbackSubtitle}</div>
          )}
        </div>
      )}

      {children && (
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent flex flex-col justify-end p-5 text-white">
          {children}
        </div>
      )}
    </div>
  );
}

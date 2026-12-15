'use client';

import React, { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';

interface MediaFrameProps {
  src?: string;
  alt: string;
  aspectClassName?: string;
  className?: string;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
  children?: React.ReactNode;
}

/**
 * Resilient media frame implementing the Zero-Broken-Image policy.
 * Displays the generated editorial image with a measured contrast scrim when children
 * are overlaid, and gracefully renders a styled typographic + SVG fallback if loading fails.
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
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div
      className={`relative overflow-hidden bg-slate-900 ${aspectClassName} ${className}`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="w-full h-full bg-gradient-to-br from-slate-900 via-slate-800 to-amber-950/70 flex flex-col items-center justify-center p-6 text-center text-slate-200">
          <div className="p-3 rounded-xl bg-amber-500/15 text-amber-400 mb-3">
            <Truck className="w-6 h-6" />
          </div>
          <div className="font-bold text-sm">{fallbackTitle || alt}</div>
          {fallbackSubtitle && (
            <div className="text-xs text-slate-400 mt-1">{fallbackSubtitle}</div>
          )}
        </div>
      )}

      {children && (
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent flex flex-col justify-end p-5 text-white">
          {children}
        </div>
      )}
    </div>
  );
}

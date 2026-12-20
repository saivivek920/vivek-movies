interface BrandLogoProps {
  compact?: boolean;
  showPowered?: boolean;
}

/**
 * Bold crimson V emblem for VIVEK MOVIES — POWERED BY VIVEK.
 */
export function BrandLogo({ compact = false, showPowered = true }: BrandLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-500/35 bg-black/90 shadow-[0_0_24px_rgba(229,9,20,0.45)] sm:h-10 sm:w-10">
        <svg viewBox="0 0 40 40" className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true">
          <defs>
            <linearGradient id="vmRedLeft" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ff2e3d" />
              <stop offset="100%" stopColor="#b80610" />
            </linearGradient>
            <linearGradient id="vmRedRight" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ff5864" />
              <stop offset="100%" stopColor="#e50914" />
            </linearGradient>
          </defs>
          <path d="M6.5 8.5L17.8 32L21.8 24L13.8 8.5H6.5Z" fill="url(#vmRedLeft)" />
          <path d="M26.2 8.5L17.8 32H22.2L33.5 8.5H26.2Z" fill="url(#vmRedRight)" />
        </svg>
      </span>
      {!compact ? (
        <span className="flex flex-col leading-none">
          <span className="font-title text-[1.32rem] tracking-[0.1em] text-white sm:text-[1.46rem]">
            VIVEK MOVIES
          </span>
          <span className="text-[0.52rem] font-semibold uppercase tracking-[0.26em] text-white/60">
            {showPowered ? 'POWERED BY VIVEK' : 'CINEMA'}
          </span>
        </span>
      ) : null}
    </span>
  );
}

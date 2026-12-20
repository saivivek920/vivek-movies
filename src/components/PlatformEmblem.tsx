interface PlatformEmblemProps {
  slug: string;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Clean vector & typographic glass emblems for supported OTT streaming hubs.
 * Original vector geometry & styling (no external/proprietary bitmap logos).
 */
export function PlatformEmblem({ slug, size = 'md' }: PlatformEmblemProps) {
  const heightCls = size === 'sm' ? 'h-8' : size === 'lg' ? 'h-14' : 'h-11';

  switch (slug) {
    case 'netflix':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <svg viewBox="0 0 36 48" className="h-full w-auto drop-shadow-[0_0_16px_rgba(229,9,20,0.75)]" aria-hidden="true">
            <path d="M5 4h7.5v40H5z" fill="#b20710" />
            <path d="M23.5 4H31v40h-7.5z" fill="#b20710" />
            <path d="M5 4h7.8l18.2 40h-7.8z" fill="#e50914" />
          </svg>
        </span>
      );
    case 'prime-video':
      return (
        <span className={`inline-flex ${heightCls} flex-col items-center justify-center`}>
          <span className="text-[1.05rem] font-extrabold tracking-tight text-[#00a8e1] drop-shadow-[0_0_14px_rgba(0,168,225,0.6)]">
            prime video
          </span>
          <svg viewBox="0 0 90 16" className="-mt-1 h-3 w-16" aria-hidden="true">
            <path d="M8 3c22 12 52 12 72 0" fill="none" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" />
            <path d="M74 1l7 2-3 7" fill="none" stroke="#38bdf8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      );
    case 'jiohotstar':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center gap-1.5`}>
          <svg viewBox="0 0 40 40" className="h-8 w-8 drop-shadow-[0_0_16px_rgba(63,107,255,0.85)]" aria-hidden="true">
            <defs>
              <linearGradient id="jhStar" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="55%" stopColor="#8b5cf6" />
                <stop offset="100%" stopColor="#ec4899" />
              </linearGradient>
            </defs>
            <path
              d="M20 3l3.9 12.2L37 20l-13.1 4.8L20 37l-3.9-12.2L3 20l13.1-4.8z"
              fill="url(#jhStar)"
            />
          </svg>
        </span>
      );
    case 'zee5':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <span
            className="flex h-10 w-10 items-center justify-center rounded-full p-[2px] shadow-[0_0_18px_rgba(168,85,247,0.6)]"
            style={{ background: 'conic-gradient(from 40deg, #a855f7, #ec4899, #f59e0b, #22c55e, #3b82f6, #a855f7)' }}
          >
            <span className="flex h-full w-full items-center justify-center rounded-full bg-[#0a0b12] text-[0.78rem] font-black tracking-tight text-white">
              ZEE5
            </span>
          </span>
        </span>
      );
    case 'sonyliv':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <span
            className="flex h-10 w-11 flex-col items-center justify-center rounded-xl border border-white/25 px-1.5 text-white shadow-[0_0_18px_rgba(245,158,11,0.45)]"
            style={{ background: 'linear-gradient(135deg, #2563eb 0%, #9333ea 52%, #f59e0b 100%)' }}
          >
            <span className="text-[0.52rem] font-bold tracking-[0.14em] opacity-90">SONY</span>
            <span className="-mt-0.5 text-[0.82rem] font-black leading-none">LIV</span>
          </span>
        </span>
      );
    case 'apple-tv':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <span className="text-[1.25rem] font-bold tracking-tight text-white drop-shadow-[0_0_14px_rgba(255,255,255,0.45)]">
            <span className="text-white/90"></span>tv+
          </span>
        </span>
      );
    case 'hbo-max':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <span className="bg-gradient-to-r from-[#c084fc] via-[#818cf8] to-[#e879f9] bg-clip-text font-black tracking-tight text-transparent drop-shadow-[0_0_16px_rgba(168,85,247,0.65)] text-[1.1rem]">
            HBO<span className="font-bold">max</span>
          </span>
        </span>
      );
    case 'crunchyroll':
      return (
        <span className={`inline-flex ${heightCls} items-center justify-center`}>
          <svg viewBox="0 0 40 40" className="h-9 w-9 drop-shadow-[0_0_16px_rgba(249,115,22,0.75)]" aria-hidden="true">
            <circle cx="20" cy="20" r="16" fill="#f97316" />
            <circle cx="22.5" cy="20" r="11" fill="#090a10" />
            <circle cx="24" cy="20" r="7.5" fill="#f97316" />
            <circle cx="27" cy="18" r="3" fill="#090a10" />
          </svg>
        </span>
      );
    default:
      return <span className="font-title text-lg text-white">{slug.toUpperCase()}</span>;
  }
}

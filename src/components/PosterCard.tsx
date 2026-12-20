import { useState } from 'react';
import { Film, Play, Star } from 'lucide-react';
import { navigate } from '../lib/router';
import { img, type MediaType } from '../lib/tmdb';

export interface CardItem {
  id: number;
  media_type: MediaType;
  title: string;
  year: string;
  poster: string | null;
  backdrop?: string | null;
  rating: number;
  lang?: string;
}

interface PosterCardProps {
  item: CardItem;
  badge?: string;
  progressPct?: number;
  rank?: number;
  variant?: 'poster' | 'landscape';
}

export function PosterCard({ item, badge, progressPct, rank, variant = 'poster' }: PosterCardProps) {
  const [imgError, setImgError] = useState(false);
  const detailPath = `/${item.media_type}/${item.id}`;
  const watchPath = `/watch/${item.media_type}/${item.id}`;

  if (variant === 'landscape') {
    const pctRounded = typeof progressPct === 'number' ? Math.min(100, Math.max(3, Math.round(progressPct))) : 0;
    const artPath = item.backdrop || item.poster;
    return (
      <a
        href={`#${watchPath}`}
        onClick={(e) => {
          e.preventDefault();
          navigate(watchPath);
        }}
        className="group relative block overflow-hidden rounded-xl border border-white/[0.1] bg-[#0d0f17] transition-transform duration-200 hover:-translate-y-1 hover:border-[#e50914]/65 hover:shadow-[0_14px_30px_rgba(0,0,0,0.65)]"
      >
        <div className="relative aspect-video w-full overflow-hidden">
          {artPath && !imgError ? (
            <img
              src={img(artPath, 'w500')}
              alt={item.title}
              loading="lazy"
              decoding="async"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-ink-800">
              <Film size={24} className="text-text-dim" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
          <span className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-black/65 text-white transition-transform group-hover:scale-110 group-hover:bg-[#e50914]">
            <Play size={14} fill="currentColor" className="ml-0.5" />
          </span>
          {badge ? (
            <span className="absolute right-2.5 top-2.5 rounded-md bg-black/80 px-1.5 py-0.5 text-[0.62rem] font-bold text-white/90">
              {badge}
            </span>
          ) : null}
          <div className="absolute inset-x-0 bottom-0 px-3 pb-2">
            <div className="flex items-end justify-between gap-2">
              <p className="truncate text-[0.82rem] font-semibold text-white">{item.title}</p>
              {pctRounded > 0 ? (
                <span className="shrink-0 text-[0.68rem] font-semibold text-white/80 tabular-nums">{pctRounded}%</span>
              ) : null}
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/25">
              <div className="h-full rounded-full bg-[#e50914]" style={{ width: `${pctRounded}%` }} />
            </div>
          </div>
        </div>
      </a>
    );
  }

  return (
    <div className={`group relative flex items-end ${rank ? 'pl-5 sm:pl-8' : ''}`}>
      {rank ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1.5 left-0 z-0 select-none font-title text-[4.1rem] leading-[0.82] tracking-tighter text-transparent sm:text-[5.3rem]"
          style={{ WebkitTextStroke: '2px rgba(255,255,255,0.42)' }}
        >
          {rank}
        </span>
      ) : null}

      <a
        href={`#${detailPath}`}
        onClick={(e) => {
          e.preventDefault();
          navigate(detailPath);
        }}
        aria-label={item.title}
        className="poster-card relative z-10 w-full"
      >
        {item.poster && !imgError ? (
          <img
            src={img(item.poster, 'w342')}
            alt={item.title}
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-ink-700 to-ink-950 p-3 text-center">
            <Film size={22} className="text-text-dim" />
            <span className="line-clamp-3 text-[0.74rem] font-semibold text-text-muted">{item.title}</span>
          </div>
        )}
        <div className="poster-fade" />

        {badge ? (
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[0.62rem] font-bold uppercase tracking-wider text-accent-light">
            {badge}
          </span>
        ) : null}

        <button
          type="button"
          aria-label={`Play ${item.title}`}
          title={`Watch ${item.title}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            navigate(watchPath);
          }}
          className="absolute right-2 bottom-11 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-[#e50914] text-white shadow-[0_6px_18px_rgba(229,9,20,0.65)] transition-transform duration-150 hover:scale-110 sm:opacity-0 sm:translate-y-1 sm:group-hover:opacity-100 sm:group-hover:translate-y-0"
        >
          <Play size={14} fill="currentColor" className="ml-0.5" />
        </button>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-2.5 pb-2.5 pt-4">
          <p className="truncate text-[0.78rem] font-semibold leading-snug text-white sm:text-[0.8rem]">
            {item.title}
          </p>
          <div className="mt-0.5 flex items-center gap-1.5 text-[0.66rem] text-white/70">
            <span>{item.year || (item.media_type === 'tv' ? 'Series' : 'Movie')}</span>
            {item.rating > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-accent-light">
                · <Star size={9} fill="currentColor" /> {item.rating.toFixed(1)}
              </span>
            ) : null}
          </div>
        </div>
      </a>
    </div>
  );
}

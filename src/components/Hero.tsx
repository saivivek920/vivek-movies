import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Flame,
  Info,
  Play,
  Plus,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { navigate } from '../lib/router';
import { fetchLiveStats, type LiveStatsSnapshot } from '../lib/telemetry';
import { genreNames, img, langLabel, tmdb, type Item } from '../lib/tmdb';
import { toStored, useStorageTick, watchlist } from '../lib/storage';

interface HeroProps {
  items: Item[];
  eyebrow?: string;
  accentColor?: string;
  showLiveCard?: boolean;
}

interface TrailerRes {
  videos?: { results?: Array<{ key: string; site: string; type: string }> };
}

export function Hero({ items, eyebrow = 'Trending Now', accentColor, showLiveCard = false }: HeroProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [trailerKey, setTrailerKey] = useState<string | null>(null);
  const [showTrailer, setShowTrailer] = useState(false);
  const [trailerLoading, setTrailerLoading] = useState(false);
  const [liveStats, setLiveStats] = useState<LiveStatsSnapshot | null>(null);
  const tick = useStorageTick();
  const featured = useMemo(() => items.slice(0, 6), [items]);
  void tick;

  useEffect(() => {
    if (featured.length < 2 || paused || showTrailer) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % featured.length);
    }, 7500);
    return () => window.clearInterval(id);
  }, [featured.length, paused, showTrailer]);

  useEffect(() => {
    if (!showLiveCard) return;
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      void fetchLiveStats().then((s) => {
        if (alive && s) setLiveStats(s);
      });
    };
    load();
    const timer = window.setInterval(load, 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [showLiveCard]);

  useEffect(() => {
    if (!showTrailer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowTrailer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTrailer]);

  if (featured.length === 0) {
    return (
      <section className="relative h-[68vh] min-h-[420px] overflow-hidden">
        <div className="skeleton absolute inset-0 rounded-none" />
      </section>
    );
  }

  const safeIdx = index % featured.length;
  const active = featured[safeIdx];
  const next = featured[(safeIdx + 1) % featured.length];
  const inList = watchlist.has(active.id, active.media_type);
  const watchPath = `/watch/${active.media_type}/${active.id}`;
  const detailPath = `/${active.media_type}/${active.id}`;
  const genres = genreNames(active.genreIds, 3);
  const topLiveMovie = liveStats?.mostWatched?.[0];

  const openTrailer = async () => {
    setTrailerLoading(true);
    try {
      const path = active.media_type === 'movie' ? `/movie/${active.id}` : `/tv/${active.id}`;
      const d = await tmdb<TrailerRes>(path, { append_to_response: 'videos' });
      const vids = d.videos?.results || [];
      const pick =
        vids.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
        vids.find((v) => v.site === 'YouTube' && v.type === 'Teaser') ||
        vids.find((v) => v.site === 'YouTube');
      if (pick) {
        setTrailerKey(pick.key);
        setShowTrailer(true);
      } else {
        navigate(detailPath);
      }
    } catch {
      navigate(detailPath);
    } finally {
      setTrailerLoading(false);
    }
  };

  return (
    <section
      className="relative min-h-[500px] h-[74vh] max-h-[820px] w-full overflow-hidden pt-12 lg:pt-0"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Only keep active and preloaded next backdrop in GPU memory */}
      <div className="absolute inset-0">
        {next && next.id !== active.id ? (
          <img
            key={`next-${next.media_type}-${next.id}`}
            src={img(next.backdrop, 'w1280')}
            alt=""
            className="hidden"
            decoding="async"
          />
        ) : null}
        <img
          key={`active-${active.media_type}-${active.id}`}
          src={img(active.backdrop, 'w1280')}
          alt=""
          className="h-full w-full object-cover transition-opacity duration-500"
          loading="eager"
          decoding="async"
        />
      </div>

      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(5,5,8,0.96) 0%, rgba(5,5,8,0.74) 44%, rgba(5,5,8,0.18) 76%, rgba(5,5,8,0.52) 100%)',
        }}
      />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'var(--gradient-hero)' }} />

      <div className="page-wrap relative flex h-full items-end justify-between gap-8 pb-[clamp(1.6rem,4.5vw,3.2rem)] pt-24">
        <div className="max-w-[650px]">
          <div
            className="mb-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.68rem] font-bold uppercase tracking-[0.14em] text-white shadow-lg"
            style={{ backgroundColor: accentColor || '#e50914' }}
          >
            <Flame size={12} fill="currentColor" />
            {eyebrow}
          </div>

          <h1 className="fs-hero line-clamp-2 text-white drop-shadow-[0_6px_30px_rgba(0,0,0,0.85)]">
            {active.title}
          </h1>

          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.78rem] font-medium text-white/85 sm:text-[0.82rem]">
            {active.year ? <span>{active.year}</span> : null}
            {genres.length > 0 ? <span className="text-white/65">• {genres.join(', ')}</span> : null}
            {active.rating > 0 ? (
              <span className="inline-flex items-center gap-1 font-bold text-accent-light">
                • {active.rating.toFixed(1)} <Star size={12} className="text-accent-main" fill="currentColor" />
              </span>
            ) : null}
            {active.lang ? <span className="text-white/75">• {langLabel(active.lang)}</span> : null}
            <span className="rounded border border-white/25 bg-white/10 px-1.5 py-0.5 text-[0.64rem] font-bold uppercase tracking-wider text-white/90">
              {active.media_type === 'tv' ? 'Series' : 'Film'}
            </span>
          </div>

          <p className="mt-2.5 line-clamp-2 max-w-[540px] text-[0.86rem] leading-relaxed text-white/75 sm:text-[0.9rem]">
            {active.overview || 'Stream now on VIVEK MOVIES — POWERED BY VIVEK.'}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2 sm:mt-5 sm:gap-2.5">
            <a
              href={`#${watchPath}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(watchPath);
              }}
              className="btn btn-primary min-h-[44px] !rounded-xl !px-5 !py-2.5"
            >
              <Play size={17} fill="currentColor" /> Watch Now
            </a>
            <a
              href={`#${detailPath}`}
              onClick={(e) => {
                e.preventDefault();
                navigate(detailPath);
              }}
              className="btn btn-ghost min-h-[44px] !rounded-xl"
            >
              <Info size={16} /> More Info
            </a>
            <button
              type="button"
              className="btn btn-ghost min-h-[44px] !rounded-xl"
              onClick={() => watchlist.toggle(toStored(active))}
            >
              {inList ? <Check size={16} className="text-accent-main" /> : <Plus size={16} />}
              {inList ? 'In My List' : 'My List'}
            </button>
            <button
              type="button"
              onClick={() => void openTrailer()}
              disabled={trailerLoading}
              className="btn btn-ghost min-h-[44px] !rounded-xl"
            >
              <Play size={15} /> {trailerLoading ? 'Loading…' : 'Trailer'}
            </button>
          </div>

          {featured.length > 1 ? (
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous spotlight"
                onClick={() => setIndex((i) => (i - 1 + featured.length) % featured.length)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 hover:bg-white/15 hover:text-white"
              >
                <ChevronLeft size={14} />
              </button>
              {featured.map((it, i) => (
                <button
                  key={`${it.media_type}-${it.id}`}
                  type="button"
                  aria-label={`Show ${it.title}`}
                  onClick={() => setIndex(i)}
                  className={
                    i === safeIdx
                      ? 'h-1.5 w-8 rounded-full bg-[#e50914] shadow-[0_0_12px_rgba(229,9,20,0.8)] transition-all'
                      : 'h-1.5 w-2.5 rounded-full bg-white/30 transition-all hover:bg-white/60'
                  }
                />
              ))}
              <button
                type="button"
                aria-label="Next spotlight"
                onClick={() => setIndex((i) => (i + 1) % featured.length)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 hover:bg-white/15 hover:text-white"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          ) : null}
        </div>

        {showLiveCard && liveStats ? (
          <aside
            aria-label="Live Activity"
            className="glass-strong hidden w-[290px] shrink-0 self-start rounded-2xl border border-white/15 p-4 xl:block"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <div>
                <span className="text-[0.82rem] font-bold text-white">Platform Activity</span>
                <p className="text-[0.6rem] text-white/45">
                  Updated {new Date(liveStats.measuredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[0.68rem] font-semibold text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                Live
              </span>
            </div>

            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e50914]/20 text-[#ff4d5a]">
                  <Play size={14} fill="currentColor" />
                </span>
                <div>
                  <p className="text-[0.68rem] text-white/60">Currently Watching</p>
                  <p className="text-[0.98rem] font-bold leading-tight text-white tabular-nums">
                    {liveStats.currentlyWatching.toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
                  <Activity size={14} />
                </span>
                <div>
                  <p className="text-[0.68rem] text-white/60">Active Sessions</p>
                  <p className="text-[0.98rem] font-bold leading-tight text-white tabular-nums">
                    {liveStats.totalActiveSessions.toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300">
                  <TrendingUp size={14} />
                </span>
                <div className="min-w-0">
                  <p className="text-[0.68rem] text-white/60">Trending Daily #1</p>
                  <p className="truncate text-[0.82rem] font-bold text-white">
                    {featured[0]?.title}
                  </p>
                </div>
              </div>

              {topLiveMovie ? (
                <a
                  href={`#/${topLiveMovie.mediaType}/${topLiveMovie.mediaId}`}
                  className="mt-1 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] p-2 transition-colors hover:border-white/25"
                >
                  {topLiveMovie.poster ? (
                    <img
                      src={img(topLiveMovie.poster, 'w92')}
                      alt=""
                      className="h-10 w-7 rounded object-cover"
                    />
                  ) : (
                    <span className="flex h-10 w-7 items-center justify-center rounded bg-white/10">
                      <Film size={13} className="text-white/60" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.64rem] uppercase tracking-wider text-white/50">Most Watched Here</p>
                    <p className="truncate text-[0.76rem] font-semibold text-white">{topLiveMovie.title}</p>
                    <p className="text-[0.66rem] text-white/60">
                      {topLiveMovie.views.toLocaleString()} {topLiveMovie.views === 1 ? 'play' : 'plays'}
                    </p>
                  </div>
                </a>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {showTrailer && trailerKey ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setShowTrailer(false)}
        >
          <div className="relative w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="icon-btn absolute -top-12 right-0"
              onClick={() => setShowTrailer(false)}
              aria-label="Close trailer"
            >
              <X size={18} />
            </button>
            <div className="player-shell aspect-video">
              <iframe
                className="h-full w-full"
                src={`https://www.youtube-nocookie.com/embed/${trailerKey}?autoplay=1&rel=0`}
                title={`${active.title} Trailer`}
                allow="autoplay; encrypted-media; fullscreen"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

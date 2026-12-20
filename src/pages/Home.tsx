import { useEffect, useState } from 'react';
import { CardRow } from '../components/CardRow';
import { Hero } from '../components/Hero';
import { LiveShelf } from '../components/LiveShelf';
import { LiveStatsSection } from '../components/LiveStatsSection';
import { OttPlatformsHub } from '../components/OttPlatformsHub';
import { PosterCard } from '../components/PosterCard';
import { Shelf } from '../components/Shelf';
import {
  fetchTrending,
  GENRE_SHELVES,
  HOME_SECTIONS,
  peekTrending,
  REGIONAL_SHELVES,
  tmdb,
  toItem,
  type Item,
  type TmdbList,
} from '../lib/tmdb';
import { history, langPreference, progress, useStorageTick } from '../lib/storage';
import { sendHeartbeat } from '../lib/telemetry';

export function Home() {
  const langPref = langPreference.get();
  const [trendState, setTrendState] = useState<{ lang: string; items: Item[] | null }>(() => {
    const cached = peekTrending(langPref);
    return cached ? { lang: langPref, items: cached } : { lang: '', items: null };
  });
  const [becauseYouWatched, setBecauseYouWatched] = useState<{ seedId: string; seedTitle: string; items: Item[] } | null>(null);
  const tick = useStorageTick();
  void tick;

  useEffect(() => {
    const cached = peekTrending(langPref);
    if (cached) return;
    const ctrl = new AbortController();
    fetchTrending(langPref, ctrl.signal)
      .then((list) => {
        if (!ctrl.signal.aborted) setTrendState({ lang: langPref, items: list });
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return;
        if (!ctrl.signal.aborted) setTrendState({ lang: langPref, items: [] });
      });
    return () => ctrl.abort();
  }, [langPref]);

  useEffect(() => {
    void sendHeartbeat({ mode: 'browsing' });
    const timer = window.setInterval(() => {
      if (!document.hidden) void sendHeartbeat({ mode: 'browsing' });
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  const hist = history.all();
  const topSeed = hist[0];
  const seedKey = topSeed ? `${topSeed.media_type}:${topSeed.id}` : '';

  useEffect(() => {
    if (!topSeed || !seedKey) return;
    const ctrl = new AbortController();
    tmdb<TmdbList>(
      `/${topSeed.media_type}/${topSeed.id}/recommendations`,
      { page: 1 },
      ctrl.signal,
    )
      .then((d) => {
        if (ctrl.signal.aborted) return;
        const list = (d.results || []).filter((r) => r && r.id).map((r) => toItem(r, topSeed.media_type));
        setBecauseYouWatched(
          list.length > 0 ? { seedId: seedKey, seedTitle: topSeed.title, items: list.slice(0, 18) } : null,
        );
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setBecauseYouWatched(null);
      });
    return () => ctrl.abort();
  }, [topSeed, seedKey]);

  const trending = trendState.lang === langPref ? trendState.items : peekTrending(langPref);
  const inProgress = progress
    .list()
    .filter((p) => !p.completed && p.dur > 0 && p.pos > 10 && p.pos < p.dur - 25);

  return (
    <div className="pb-14">
      {trending === null || trending.length === 0 ? (
        <section className="relative h-[68vh] min-h-[420px] w-full overflow-hidden">
          <div className="skeleton absolute inset-0 rounded-none" />
        </section>
      ) : (
        <Hero items={trending} eyebrow="Trending Today" showLiveCard />
      )}

      <OttPlatformsHub />

      {inProgress.length > 0 ? (
        <CardRow
          title="Continue Watching"
          seeAllHref="#/library"
          wide
          items={inProgress.slice(0, 12).map((p) => (
            <PosterCard
              key={`${p.item.media_type}-${p.item.id}-${p.season ?? 0}-${p.episode ?? 0}`}
              item={p.item}
              variant="landscape"
              progressPct={p.dur > 0 ? (p.pos / p.dur) * 100 : 0}
              badge={p.item.media_type === 'tv' && p.season != null ? `S${p.season} E${p.episode}` : undefined}
            />
          ))}
        />
      ) : null}

      {HOME_SECTIONS.slice(0, 4).map((def) => (
        <Shelf key={def.key} def={def} langOverride={langPref || undefined} />
      ))}

      {topSeed && becauseYouWatched && becauseYouWatched.seedId === seedKey ? (
        <CardRow
          title={`Recommended For You · Because You Watched ${becauseYouWatched.seedTitle}`}
          items={becauseYouWatched.items.map((it) => (
            <PosterCard key={`rec-${it.media_type}-${it.id}`} item={it} />
          ))}
        />
      ) : null}

      {HOME_SECTIONS.slice(4).map((def) => (
        <Shelf key={def.key} def={def} langOverride={langPref || undefined} />
      ))}

      {REGIONAL_SHELVES.map((def) => (
        <Shelf key={def.key} def={def} />
      ))}

      {GENRE_SHELVES.map((def) => (
        <Shelf key={def.key} def={def} langOverride={langPref || undefined} />
      ))}

      <LiveShelf />

      <div className="xl:hidden">
        <LiveStatsSection />
      </div>

      <footer className="page-wrap mt-16 border-t border-white/[0.08] pt-8 pb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-title text-[1.45rem] tracking-[0.14em] text-white">
              VIVEK <span className="text-[#e50914]">MOVIES</span>
            </p>
            <p className="text-[0.64rem] font-semibold uppercase tracking-[0.28em] text-text-dim">
              POWERED BY VIVEK
            </p>
          </div>
          <p className="text-[0.74rem] text-text-dim">
            Next-generation OTT platform · Live trending catalog · Real platform telemetry &amp; adaptive playback
          </p>
        </div>
      </footer>
    </div>
  );
}

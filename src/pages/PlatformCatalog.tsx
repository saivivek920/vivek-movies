import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Search as SearchIcon, Sparkles } from 'lucide-react';
import { CardRow } from '../components/CardRow';
import { Hero } from '../components/Hero';
import { PlatformEmblem } from '../components/PlatformEmblem';
import { PosterCard } from '../components/PosterCard';
import { buildQuery, navigate } from '../lib/router';
import { progress } from '../lib/storage';
import {
  findPlatform,
  LANGUAGES,
  MOVIE_GENRES,
  PLATFORMS,
  peekTmdb,
  tmdb,
  todayIsoDate,
  toItem,
  TV_GENRES,
  type Item,
  type MediaType,
  type PlatformDef,
  type TmdbList,
} from '../lib/tmdb';
import { trackPlatformVisit } from '../lib/telemetry';

interface PlatformCatalogProps {
  slug?: string;
  query: URLSearchParams;
}

interface ProviderTheme {
  collectionLabel: string;
  atmosphere: string;
  pillBg: string;
  landscapeShowcase?: boolean;
  quickFilters: Array<{ label: string; patch: Record<string, string> }>;
  rowOrder: Array<'top10' | 'originals' | 'movies' | 'series' | 'recent'>;
}

const PROVIDER_THEMES: Record<string, ProviderTheme> = {
  netflix: {
    collectionLabel: 'VIVEK × Netflix Collection',
    atmosphere: 'radial-gradient(920px 420px at 18% 0%, rgba(229,9,20,0.22), rgba(5,5,8,0.98) 70%)',
    pillBg: '#e50914',
    quickFilters: [
      { label: 'Popular Series', patch: { type: 'tv', genre: '', sort: 'popularity' } },
      { label: 'Popular Movies', patch: { type: 'movie', genre: '', sort: 'popularity' } },
      { label: 'New Releases', patch: { sort: 'newest', genre: '' } },
      { label: 'Top Rated', patch: { sort: 'rating', genre: '' } },
    ],
    rowOrder: ['top10', 'originals', 'movies', 'series', 'recent'],
  },
  'prime-video': {
    collectionLabel: 'VIVEK × Prime Video Collection',
    atmosphere: 'radial-gradient(920px 440px at 80% 0%, rgba(0,168,225,0.24), rgba(5,12,24,0.98) 72%)',
    pillBg: '#00a8e1',
    quickFilters: [
      { label: 'Prime Movies', patch: { type: 'movie', genre: '', sort: 'popularity' } },
      { label: 'Prime Series', patch: { type: 'tv', genre: '', sort: 'popularity' } },
      { label: 'Recently Added', patch: { sort: 'newest', genre: '' } },
      { label: 'Top 10 Rated', patch: { sort: 'rating', genre: '' } },
    ],
    rowOrder: ['movies', 'series', 'top10', 'recent', 'originals'],
  },
  jiohotstar: {
    collectionLabel: 'VIVEK × JioHotstar Collection',
    atmosphere: 'radial-gradient(920px 440px at 50% 0%, rgba(63,107,255,0.24), rgba(6,10,24,0.98) 72%)',
    pillBg: '#3f6bff',
    quickFilters: [
      { label: 'Hindi', patch: { lang: 'hi' } },
      { label: 'Telugu', patch: { lang: 'te' } },
      { label: 'Tamil', patch: { lang: 'ta' } },
      { label: 'All Languages', patch: { lang: '' } },
    ],
    rowOrder: ['top10', 'movies', 'originals', 'series', 'recent'],
  },
  zee5: {
    collectionLabel: 'VIVEK × ZEE5 Regional Collection',
    atmosphere: 'radial-gradient(920px 440px at 20% 0%, rgba(168,85,247,0.22), rgba(14,7,22,0.98) 72%)',
    pillBg: '#8b5cf6',
    quickFilters: [
      { label: 'Hindi', patch: { lang: 'hi' } },
      { label: 'Telugu', patch: { lang: 'te' } },
      { label: 'Tamil', patch: { lang: 'ta' } },
      { label: 'All', patch: { lang: '' } },
    ],
    rowOrder: ['movies', 'recent', 'series', 'originals', 'top10'],
  },
  sonyliv: {
    collectionLabel: 'VIVEK × SonyLIV Collection',
    atmosphere: 'radial-gradient(920px 440px at 78% 0%, rgba(245,158,11,0.2), rgba(8,13,22,0.98) 72%)',
    pillBg: '#f59e0b',
    quickFilters: [
      { label: 'Indian Series', patch: { type: 'tv', lang: 'hi' } },
      { label: 'Hindi Cinema', patch: { type: 'movie', lang: 'hi' } },
      { label: 'Top Rated', patch: { sort: 'rating' } },
      { label: 'Newest', patch: { sort: 'newest' } },
    ],
    rowOrder: ['originals', 'series', 'movies', 'top10', 'recent'],
  },
  'apple-tv': {
    collectionLabel: 'VIVEK × Apple TV+ Studio Showcase',
    atmosphere: 'radial-gradient(920px 440px at 50% 0%, rgba(226,232,240,0.16), rgba(9,10,13,0.99) 72%)',
    pillBg: '#334155',
    landscapeShowcase: true,
    quickFilters: [
      { label: 'Apple Originals', patch: { type: 'tv', sort: 'popularity' } },
      { label: 'Original Films', patch: { type: 'movie', sort: 'popularity' } },
      { label: 'Sci-Fi', patch: { genre: '878' } },
      { label: 'Acclaimed', patch: { sort: 'rating', genre: '' } },
    ],
    rowOrder: ['originals', 'series', 'movies', 'recent', 'top10'],
  },
  'hbo-max': {
    collectionLabel: 'VIVEK × HBO Max Prestige Hub',
    atmosphere: 'radial-gradient(920px 440px at 30% 0%, rgba(168,85,247,0.24), rgba(10,5,20,0.98) 72%)',
    pillBg: '#9333ea',
    quickFilters: [
      { label: 'HBO Series', patch: { type: 'tv', genre: '' } },
      { label: 'Warner Films', patch: { type: 'movie', genre: '' } },
      { label: 'Action', patch: { type: 'movie', genre: '28' } },
      { label: 'Top Rated', patch: { sort: 'rating', genre: '' } },
    ],
    rowOrder: ['originals', 'movies', 'series', 'top10', 'recent'],
  },
  crunchyroll: {
    collectionLabel: 'VIVEK × Crunchyroll Anime World',
    atmosphere: 'radial-gradient(920px 440px at 70% 0%, rgba(249,115,22,0.24), rgba(13,8,4,0.98) 72%)',
    pillBg: '#f97316',
    quickFilters: [
      { label: 'Anime Series', patch: { type: 'tv', genre: '' } },
      { label: 'Anime Movies', patch: { type: 'movie', genre: '' } },
      { label: 'Action Shonen', patch: { type: 'tv', genre: '10759' } },
      { label: 'Top Rated', patch: { sort: 'rating', genre: '' } },
    ],
    rowOrder: ['series', 'movies', 'top10', 'recent', 'originals'],
  },
};

export function PlatformCatalog({ slug, query }: PlatformCatalogProps) {
  const platform = findPlatform(slug || '');

  if (!platform) {
    return (
      <div className="relative min-h-[82vh] overflow-hidden pt-[calc(var(--header-h)+2.8rem)] pb-14 lg:pt-[calc(var(--header-h)+1.4rem)]">
        <div
          className="pointer-events-none absolute -top-20 right-0 h-[400px] w-[580px] rounded-full opacity-35 blur-[120px]"
          style={{ background: 'radial-gradient(circle, rgba(229,9,20,0.45), rgba(99,102,241,0.35), transparent 70%)' }}
        />
        <div className="page-wrap relative">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[0.7rem] font-semibold uppercase tracking-[0.26em] text-[#ff4d5a]">
                VIVEK MOVIES Entertainment Hubs
              </p>
              <h1 className="fs-display mt-1 text-white">OTT Platforms</h1>
              <p className="mt-1 text-[0.84rem] text-text-muted">
                Enter each provider collection for its tailored browsing world and verified regional availability.
              </p>
            </div>
            <a href="#/" className="btn btn-ghost">
              <ArrowLeft size={16} /> Home
            </a>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {PLATFORMS.map((p) => (
              <a
                key={p.slug}
                href={`#/platform/${p.slug}`}
                onClick={() => trackPlatformVisit(p.slug)}
                className="group relative flex min-h-[176px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0d1019]/85 p-6 text-center transition-all duration-200 hover:-translate-y-1.5 hover:border-white/30 hover:shadow-[0_24px_50px_rgba(0,0,0,0.68)]"
              >
                <div
                  className="pointer-events-none absolute inset-0 opacity-20 transition-opacity duration-200 group-hover:opacity-50"
                  style={{ background: `radial-gradient(circle at 50% 42%, ${p.tint}, transparent 70%)` }}
                />
                <div
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-70"
                  style={{ background: `linear-gradient(90deg, transparent, ${p.tint}, transparent)` }}
                />
                <div className="relative flex h-14 items-center justify-center transition-transform duration-200 group-hover:scale-110">
                  <PlatformEmblem slug={p.slug} size="lg" />
                </div>
                <h2 className="relative mt-4 font-title text-[1.45rem] tracking-[0.05em] text-white">
                  {p.name === 'Amazon Prime Video' ? 'Prime Video' : p.name}
                </h2>
                <p className="relative mt-0.5 line-clamp-1 text-[0.7rem] text-text-dim">{p.region} Availability</p>
              </a>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return <PlatformCatalogInner platform={platform} query={query} />;
}

function prioritizeRealtimeTrending(providerItems: Item[], globalDayMap: Map<string, number>): Item[] {
  return [...providerItems].sort((a, b) => {
    const ar = globalDayMap.get(`${a.media_type}:${a.id}`);
    const br = globalDayMap.get(`${b.media_type}:${b.id}`);
    if (ar !== undefined && br !== undefined) return ar - br;
    if (ar !== undefined) return -1;
    if (br !== undefined) return 1;
    return 0;
  });
}

function PlatformCatalogInner({ platform, query }: { platform: PlatformDef; query: URLSearchParams }) {
  const theme = PROVIDER_THEMES[platform.slug] || PROVIDER_THEMES.netflix;
  const type: MediaType =
    query.get('type') === 'tv' || (platform.defaultType === 'tv' && !query.get('type')) ? 'tv' : 'movie';
  const genre = query.get('genre') || '';
  const lang = query.get('lang') || '';
  const sort = query.get('sort') || 'popularity';
  const searchWithin = query.get('q') || '';
  const page = Math.max(1, parseInt(query.get('page') || '1', 10) || 1);

  const reqKey = `${platform.slug}|${type}|${genre}|${lang}|${sort}|${page}`;
  const spotKey = `${platform.slug}|${type}`;

  const [spotState, setSpotState] = useState<{
    key: string;
    hero: Item[];
    trendingToday: Item[];
    movies: Item[];
    series: Item[];
    newReleases: Item[];
    originals: Item[];
  }>({
    key: '',
    hero: [],
    trendingToday: [],
    movies: [],
    series: [],
    newReleases: [],
    originals: [],
  });

  const buildDiscoverParams = useCallback(
    (targetPage: number) => {
      const today = todayIsoDate();
      const params: Record<string, string | number> = {
        page: targetPage,
        include_adult: 'false',
        with_watch_providers: platform.ids,
        watch_region: platform.region,
      };
      if (sort === 'rating') {
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 100;
      } else if (sort === 'newest') {
        params.sort_by = type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc';
        params[type === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] = today;
        params['vote_count.gte'] = 5;
      } else if (sort === 'votes') {
        params.sort_by = 'vote_count.desc';
      } else {
        params.sort_by = 'popularity.desc';
      }
      if (genre) params.with_genres = genre;
      if (lang) params.with_original_language = lang;
      return params;
    },
    [platform.ids, platform.region, sort, type, genre, lang],
  );

  const [gridState, setGridState] = useState<{
    key: string;
    items: Item[];
    totalPages: number;
    totalResults: number;
    error: boolean;
  }>(() => {
    const cached = peekTmdb<TmdbList>(`/discover/${type}`, buildDiscoverParams(page));
    if (cached) {
      const list = (cached.results || []).filter((r) => r && r.id).map((r) => toItem(r, type));
      return {
        key: reqKey,
        items: list,
        totalPages: Math.min(500, Math.max(1, cached.total_pages || 1)),
        totalResults: cached.total_results || list.length,
        error: false,
      };
    }
    return { key: '', items: [], totalPages: 1, totalResults: 0, error: false };
  });

  const [extraState, setExtraState] = useState<{ key: string; items: Item[]; loadedUpTo: number }>({
    key: '',
    items: [],
    loadedUpTo: page,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [localSearch, setLocalSearch] = useState(searchWithin);

  const heroItems = spotState.key === spotKey ? spotState.hero : [];
  const trendingToday = spotState.key === spotKey ? spotState.trendingToday : [];
  const spotlightMovies = spotState.key === spotKey ? spotState.movies : [];
  const spotlightSeries = spotState.key === spotKey ? spotState.series : [];
  const newReleases = spotState.key === spotKey ? spotState.newReleases : [];
  const originals = spotState.key === spotKey ? spotState.originals : [];

  const cachedGrid = peekTmdb<TmdbList>(`/discover/${type}`, buildDiscoverParams(page));
  const gridItems =
    gridState.key === reqKey
      ? gridState.items
      : cachedGrid
        ? (cachedGrid.results || []).filter((r) => r && r.id).map((r) => toItem(r, type))
        : null;
  const totalPages =
    gridState.key === reqKey
      ? gridState.totalPages
      : cachedGrid
        ? Math.min(500, Math.max(1, cachedGrid.total_pages || 1))
        : 1;
  const totalResults =
    gridState.key === reqKey
      ? gridState.totalResults
      : cachedGrid
        ? cachedGrid.total_results || 0
        : 0;
  const error = gridState.key === reqKey && gridState.error;
  const extraItems = useMemo(() => (extraState.key === reqKey ? extraState.items : []), [extraState, reqKey]);
  const loadedUpToPage = extraState.key === reqKey ? extraState.loadedUpTo : page;

  const continueWatching = useMemo(
    () =>
      progress
        .list()
        .filter((p) => !p.completed && p.dur > 0 && p.pos > 10 && p.pos < p.dur - 25)
        .slice(0, 8),
    [],
  );

  useEffect(() => {
    trackPlatformVisit(platform.slug);
  }, [platform.slug]);

  useEffect(() => {
    const ctrl = new AbortController();
    const today = todayIsoDate();
    const base = {
      include_adult: 'false',
      with_watch_providers: platform.ids,
      watch_region: platform.region,
      page: 1,
    };

    void Promise.all([
      tmdb<TmdbList>('/trending/all/day', { page: 1 }, ctrl.signal)
        .then((d) => d.results || [])
        .catch(() => []),
      tmdb<TmdbList>('/discover/movie', { ...base, sort_by: 'popularity.desc' }, ctrl.signal)
        .then((d) => (d.results || []).filter((r) => r.id).map((r) => toItem(r, 'movie')))
        .catch(() => [] as Item[]),
      tmdb<TmdbList>('/discover/tv', { ...base, sort_by: 'popularity.desc' }, ctrl.signal)
        .then((d) => (d.results || []).filter((r) => r.id).map((r) => toItem(r, 'tv')))
        .catch(() => [] as Item[]),
      tmdb<TmdbList>(
        `/discover/${type}`,
        {
          ...base,
          sort_by: type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc',
          ...(type === 'movie'
            ? { 'primary_release_date.lte': today }
            : { 'first_air_date.lte': today }),
          'vote_count.gte': 10,
        },
        ctrl.signal,
      )
        .then((d) => (d.results || []).filter((r) => r.id).map((r) => toItem(r, type)))
        .catch(() => [] as Item[]),
      platform.networkIds
        ? tmdb<TmdbList>(
            '/discover/tv',
            {
              include_adult: 'false',
              with_networks: platform.networkIds,
              sort_by: 'popularity.desc',
              page: 1,
            },
            ctrl.signal,
          )
            .then((d) => (d.results || []).filter((r) => r.id).map((r) => toItem(r, 'tv')))
            .catch(() => [] as Item[])
        : Promise.resolve([] as Item[]),
    ]).then(([globalDay, movies, series, recent, orig]) => {
      if (ctrl.signal.aborted) return;
      const dayRank = new Map<string, number>();
      globalDay.forEach((r, i) => {
        if (r && r.id) {
          const mt = r.media_type === 'tv' || r.first_air_date ? 'tv' : 'movie';
          dayRank.set(`${mt}:${r.id}`, i);
        }
      });

      const pool = type === 'tv' ? [...series, ...movies] : [...movies, ...series];
      const realtime = prioritizeRealtimeTrending(pool, dayRank);
      const dedupedRealtime: Item[] = [];
      const seen = new Set<string>();
      for (const it of realtime) {
        const k = `${it.media_type}:${it.id}`;
        if (!seen.has(k)) {
          seen.add(k);
          dedupedRealtime.push(it);
        }
      }

      const heroCandidates = dedupedRealtime.filter((it) => Boolean(it.backdrop));
      setSpotState({
        key: spotKey,
        hero: heroCandidates.length > 0 ? heroCandidates : dedupedRealtime,
        trendingToday: dedupedRealtime,
        movies: prioritizeRealtimeTrending(movies, dayRank),
        series: prioritizeRealtimeTrending(series, dayRank),
        newReleases: recent,
        originals: orig,
      });
    });

    return () => ctrl.abort();
  }, [platform, type, spotKey]);

  useEffect(() => {
    const params = buildDiscoverParams(page);
    const cached = peekTmdb<TmdbList>(`/discover/${type}`, params);
    if (cached) return;

    const ctrl = new AbortController();
    tmdb<TmdbList>(`/discover/${type}`, params, ctrl.signal)
      .then((d) => {
        if (ctrl.signal.aborted) return;
        const list = (d.results || []).filter((r) => r && r.id).map((r) => toItem(r, type));
        setGridState({
          key: reqKey,
          items: list,
          totalPages: Math.min(500, Math.max(1, d.total_pages || 1)),
          totalResults: d.total_results || list.length,
          error: false,
        });
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return;
        setGridState({ key: reqKey, items: [], totalPages: 1, totalResults: 0, error: true });
      });

    return () => ctrl.abort();
  }, [type, buildDiscoverParams, page, reqKey]);

  const handleLoadMore = async () => {
    if (loadingMore || loadedUpToPage >= totalPages) return;
    const next = loadedUpToPage + 1;
    setLoadingMore(true);
    try {
      const d = await tmdb<TmdbList>(`/discover/${type}`, buildDiscoverParams(next));
      const list = (d.results || []).filter((r) => r && r.id).map((r) => toItem(r, type));
      setExtraState((prev) => ({
        key: reqKey,
        items: prev.key === reqKey ? [...prev.items, ...list] : list,
        loadedUpTo: next,
      }));
    } catch {
      // Ignore transient load-more failure
    } finally {
      setLoadingMore(false);
    }
  };

  const update = (patch: Record<string, string>) => {
    const merged: Record<string, string> = { type, genre, lang, sort, q: localSearch, page: '1', ...patch };
    const qs = buildQuery({
      type: merged.type,
      genre: merged.genre,
      lang: merged.lang,
      sort: merged.sort === 'popularity' ? '' : merged.sort,
      q: merged.q,
      page: merged.page === '1' ? '' : merged.page,
    });
    navigate(`/platform/${platform.slug}${qs}`);
  };

  const combinedItems = useMemo(() => {
    const all = [...(gridItems || []), ...extraItems];
    const seen = new Set<string>();
    const deduped = all.filter((it) => {
      const k = `${it.media_type}-${it.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const q = localSearch.trim().toLowerCase();
    if (!q) return deduped;
    return deduped.filter((it) => `${it.title} ${it.year} ${it.overview}`.toLowerCase().includes(q));
  }, [gridItems, extraItems, localSearch]);

  const genres = type === 'movie' ? MOVIE_GENRES : TV_GENRES;

  const pageNumbers = useMemo(() => {
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, start + 4);
    const out: number[] = [];
    for (let i = Math.max(1, end - 4); i <= end; i++) out.push(i);
    return out;
  }, [page, totalPages]);

  const renderProviderSection = (sectionId: ProviderTheme['rowOrder'][number]) => {
    switch (sectionId) {
      case 'top10':
        return trendingToday.length > 0 ? (
          <CardRow
            key="top10"
            title={`Top 10 on ${platform.name} Today`}
            subtitle={`Verified ${platform.region} availability ranked against today's trends`}
            ranked
            items={trendingToday.slice(0, 10).map((it, idx) => (
              <PosterCard key={`top-${it.media_type}-${it.id}`} item={it} rank={idx + 1} />
            ))}
          />
        ) : null;
      case 'originals':
        return originals.length > 0 ? (
          <CardRow
            key="originals"
            title={platform.slug === 'apple-tv' ? 'Apple Originals · Studio Showcase' : `${platform.name} Originals`}
            wide={theme.landscapeShowcase}
            items={originals.slice(0, 16).map((it) => (
              <PosterCard
                key={`orig-${it.id}`}
                item={it}
                variant={theme.landscapeShowcase ? 'landscape' : 'poster'}
                badge="Original"
              />
            ))}
          />
        ) : null;
      case 'movies':
        return spotlightMovies.length > 0 ? (
          <CardRow
            key="movies"
            title={platform.slug === 'crunchyroll' ? 'Crunchyroll Anime Films' : `Popular Movies on ${platform.name}`}
            items={spotlightMovies.slice(0, 16).map((it) => (
              <PosterCard key={`sm-${it.id}`} item={it} />
            ))}
          />
        ) : null;
      case 'series':
        return spotlightSeries.length > 0 ? (
          <CardRow
            key="series"
            title={platform.slug === 'crunchyroll' ? 'Top Anime Series' : `Popular Series on ${platform.name}`}
            items={spotlightSeries.slice(0, 16).map((it) => (
              <PosterCard key={`ss-${it.id}`} item={it} />
            ))}
          />
        ) : null;
      case 'recent':
        return newReleases.length > 0 ? (
          <CardRow
            key="recent"
            title={`New Releases on ${platform.name}`}
            items={newReleases.slice(0, 16).map((it) => (
              <PosterCard key={`new-${it.id}`} item={it} />
            ))}
          />
        ) : null;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen pb-14" style={{ backgroundImage: theme.atmosphere }}>
      {heroItems.length > 0 ? (
        <Hero
          items={heroItems}
          eyebrow={theme.collectionLabel}
          accentColor={theme.pillBg}
        />
      ) : (
        <section className="relative h-[58vh] min-h-[360px] w-full overflow-hidden">
          <div className="skeleton absolute inset-0 rounded-none" />
        </section>
      )}

      {/* Provider Identity Strip & Tailored Quick-Category Bar */}
      <section className="page-wrap relative z-10 -mt-3">
        <div
          className="rounded-2xl border bg-[#0b0d14]/90 p-3.5 shadow-2xl sm:p-4"
          style={{ borderColor: `${platform.tint}44` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span
                className="flex h-11 w-14 shrink-0 items-center justify-center rounded-xl border bg-black/50 px-2"
                style={{ borderColor: `${platform.tint}66` }}
              >
                <PlatformEmblem slug={platform.slug} size="sm" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-title text-[1.45rem] leading-none text-white sm:text-[1.65rem]">
                    {platform.name}
                  </h1>
                  <span className="badge">{platform.region} Catalog</span>
                  {totalResults > 0 ? (
                    <span className="text-[0.72rem] text-text-dim">{totalResults.toLocaleString()} titles</span>
                  ) : null}
                </div>
                <p className="truncate text-[0.72rem] text-text-muted">{theme.collectionLabel} · {platform.tagline}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                className={type === 'movie' ? 'btn text-white !rounded-lg !px-4 !py-2' : 'btn btn-ghost !rounded-lg !py-2'}
                style={type === 'movie' ? { backgroundColor: theme.pillBg } : undefined}
                onClick={() => update({ type: 'movie', genre: '' })}
              >
                Movies
              </button>
              <button
                type="button"
                className={type === 'tv' ? 'btn text-white !rounded-lg !px-4 !py-2' : 'btn btn-ghost !rounded-lg !py-2'}
                style={type === 'tv' ? { backgroundColor: theme.pillBg } : undefined}
                onClick={() => update({ type: 'tv', genre: '' })}
              >
                TV Series
              </button>
            </div>
          </div>

          <div className="no-scrollbar mt-3 flex items-center gap-2 overflow-x-auto border-t border-white/[0.07] pt-3">
            {theme.quickFilters.map((qf) => (
              <button
                key={qf.label}
                type="button"
                onClick={() => update(qf.patch)}
                className="shrink-0 rounded-full border border-white/15 bg-white/[0.05] px-3.5 py-1.5 text-[0.72rem] font-semibold text-white/85 transition-colors hover:border-white/35 hover:bg-white/[0.12]"
              >
                {qf.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Bespoke Provider Shelves */}
      {page === 1 && !genre && !lang && !localSearch ? (
        <div className="mt-2">
          {(platform.slug === 'netflix' || platform.slug === 'prime-video') && continueWatching.length > 0 ? (
            <CardRow
              title="Continue Watching"
              seeAllHref="#/library"
              wide
              items={continueWatching.map((p) => (
                <PosterCard
                  key={`pcw-${p.item.media_type}-${p.item.id}`}
                  item={p.item}
                  variant="landscape"
                  progressPct={p.dur > 0 ? (p.pos / p.dur) * 100 : 0}
                />
              ))}
            />
          ) : null}
          {theme.rowOrder.map((sec) => renderProviderSection(sec))}
        </div>
      ) : null}

      {/* Paginated Full Provider Catalog */}
      <section className="page-wrap mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="shelf-title">
            <Sparkles size={16} style={{ color: platform.tint }} />
            Explore {platform.name} {type === 'tv' ? 'Series' : 'Movies'}
          </h2>
          <p className="text-[0.74rem] text-text-dim">
            Page {page} of {totalPages}
          </p>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
          <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-3.5 py-2">
            <SearchIcon size={15} className="shrink-0 text-text-dim" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder={`Filter loaded ${platform.name} titles…`}
              aria-label={`Search within ${platform.name}`}
              className="w-full bg-transparent text-[0.82rem] text-white outline-none placeholder:text-text-dim"
            />
          </label>

          <select
            aria-label="Genre"
            className="player-select"
            value={genre}
            onChange={(e) => update({ genre: e.target.value })}
          >
            <option value="">All Genres</option>
            {genres.map((g) => (
              <option key={g.id} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Language"
            className="player-select"
            value={lang}
            onChange={(e) => update({ lang: e.target.value })}
          >
            <option value="">All Languages</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort"
            className="player-select"
            value={sort}
            onChange={(e) => update({ sort: e.target.value })}
          >
            <option value="popularity">Most Popular</option>
            <option value="newest">Newest First</option>
            <option value="rating">Top Rated</option>
            <option value="votes">Most Voted</option>
          </select>
        </div>

        {error ? (
          <p className="mt-6 text-sm text-brand-red">Could not load this provider catalog page. Please retry.</p>
        ) : null}

        {gridItems === null ? (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
            {Array.from({ length: 14 }).map((_, i) => (
              <div key={i} className="skeleton aspect-[2/3] w-full rounded-2xl" />
            ))}
          </div>
        ) : combinedItems.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
            <p className="text-[0.95rem] font-semibold text-white">No matching titles on this page</p>
            <p className="mt-1 text-[0.78rem] text-text-muted">Try switching Movies/Series or clearing filters.</p>
          </div>
        ) : (
          <>
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
              {combinedItems.map((it) => (
                <PosterCard key={`${it.media_type}-${it.id}`} item={it} />
              ))}
            </div>

            <div className="mt-8 flex flex-col items-center gap-4">
              {loadedUpToPage < totalPages ? (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                  className="btn text-white"
                  style={{ backgroundColor: theme.pillBg }}
                >
                  {loadingMore ? 'Loading more…' : `Load More (Page ${loadedUpToPage + 1})`}
                </button>
              ) : null}

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  className="btn btn-ghost !px-3.5 !py-2"
                  disabled={page <= 1}
                  onClick={() => update({ page: String(page - 1) })}
                  style={page <= 1 ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
                >
                  <ChevronLeft size={15} /> Prev
                </button>

                {pageNumbers.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => update({ page: String(n) })}
                    className={`h-9 min-w-[36px] rounded-full border px-3 text-[0.78rem] font-semibold transition-colors ${
                      n === page
                        ? 'text-white'
                        : 'border-white/10 bg-white/[0.04] text-text-muted hover:text-white'
                    }`}
                    style={n === page ? { backgroundColor: theme.pillBg, borderColor: theme.pillBg } : undefined}
                  >
                    {n}
                  </button>
                ))}

                <button
                  type="button"
                  className="btn btn-ghost !px-3.5 !py-2"
                  disabled={page >= totalPages}
                  onClick={() => update({ page: String(page + 1) })}
                  style={page >= totalPages ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
                >
                  Next <ChevronRight size={15} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PosterCard } from '../components/PosterCard';
import { buildQuery, navigate } from '../lib/router';
import {
  LANGUAGES,
  MOVIE_GENRES,
  PLATFORMS,
  tmdb,
  toItem,
  TV_GENRES,
  type Item,
  type MediaType,
  type TmdbList,
} from '../lib/tmdb';

interface BrowseProps {
  query: URLSearchParams;
}

const YEARS = Array.from({ length: 2026 - 1980 + 1 }, (_, i) => String(2026 - i));

export function Browse({ query }: BrowseProps) {
  const type: MediaType = query.get('type') === 'tv' ? 'tv' : 'movie';
  const genre = query.get('genre') || '';
  const lang = query.get('lang') || '';
  const year = query.get('year') || '';
  const sort = query.get('sort') || 'popularity';
  const platform = query.get('platform') || '';
  const page = Math.max(1, parseInt(query.get('page') || '1', 10) || 1);

  const reqKey = `${type}|${genre}|${lang}|${year}|${sort}|${platform}|${page}`;
  const [fetchState, setFetchState] = useState<{
    key: string;
    items: Item[];
    totalPages: number;
    totalResults: number;
    error: boolean;
  }>({ key: '', items: [], totalPages: 1, totalResults: 0, error: false });
  const [extraState, setExtraState] = useState<{ key: string; items: Item[]; loadedUpTo: number }>({
    key: '',
    items: [],
    loadedUpTo: page,
  });
  const [loadingMore, setLoadingMore] = useState(false);

  const isLoading = fetchState.key !== reqKey;
  const results = isLoading ? null : fetchState.items;
  const totalPages = fetchState.key === reqKey ? fetchState.totalPages : 1;
  const totalResults = fetchState.key === reqKey ? fetchState.totalResults : 0;
  const error = fetchState.key === reqKey && fetchState.error;
  const extra = useMemo(() => (extraState.key === reqKey ? extraState.items : []), [extraState, reqKey]);
  const loadedUpTo = extraState.key === reqKey ? extraState.loadedUpTo : page;

  const buildParams = useCallback(
    (targetPage: number) => {
      const params: Record<string, string | number> = { page: targetPage, include_adult: 'false' };
      if (sort === 'rating') {
        params.sort_by = 'vote_average.desc';
        params['vote_count.gte'] = 200;
      } else if (sort === 'newest') {
        params.sort_by = type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc';
        params['vote_count.gte'] = 5;
      } else if (sort === 'votes') {
        params.sort_by = 'vote_count.desc';
      } else {
        params.sort_by = 'popularity.desc';
      }
      if (genre) params.with_genres = genre;
      if (lang) params.with_original_language = lang;
      if (year) params[type === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = year;
      const plat = PLATFORMS.find((p) => p.slug === platform);
      if (plat) {
        params.with_watch_providers = plat.ids;
        params.watch_region = plat.region;
      }
      return params;
    },
    [sort, type, genre, lang, year, platform],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    tmdb<TmdbList>(`/discover/${type}`, buildParams(page), ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        const list = Array.isArray(data.results) ? data.results : [];
        setFetchState({
          key: reqKey,
          items: list.filter((r) => r && r.id).map((r) => toItem(r, type)),
          totalPages: Math.min(500, Math.max(1, data.total_pages || 1)),
          totalResults: data.total_results || list.length,
          error: false,
        });
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return;
        setFetchState({ key: reqKey, items: [], totalPages: 1, totalResults: 0, error: true });
      });

    return () => ctrl.abort();
  }, [type, buildParams, page, reqKey]);

  const loadMore = async () => {
    if (loadingMore || loadedUpTo >= totalPages) return;
    const next = loadedUpTo + 1;
    setLoadingMore(true);
    try {
      const data = await tmdb<TmdbList>(`/discover/${type}`, buildParams(next));
      const list = Array.isArray(data.results) ? data.results : [];
      const mapped = list.filter((r) => r && r.id).map((r) => toItem(r, type));
      setExtraState((prev) => ({
        key: reqKey,
        items: prev.key === reqKey ? [...prev.items, ...mapped] : mapped,
        loadedUpTo: next,
      }));
    } catch {
      // ignore transient error
    } finally {
      setLoadingMore(false);
    }
  };

  const update = (patch: Record<string, string>) => {
    const merged: Record<string, string> = { type, genre, lang, year, sort, platform, page: '1', ...patch };
    const qs = buildQuery({
      type: merged.type === 'movie' ? '' : merged.type,
      genre: merged.genre,
      lang: merged.lang,
      year: merged.year,
      sort: merged.sort === 'popularity' ? '' : merged.sort,
      platform: merged.platform,
      page: merged.page === '1' ? '' : merged.page,
    });
    navigate(`/browse${qs}`);
  };

  const genres = type === 'movie' ? MOVIE_GENRES : TV_GENRES;

  const heading = useMemo(() => {
    const plat = PLATFORMS.find((p) => p.slug === platform);
    if (plat) return `${plat.name} · ${type === 'movie' ? 'Movies' : 'Series'}`;
    const g = genres.find((x) => String(x.id) === genre);
    if (g) return `${g.name} · ${type === 'movie' ? 'Movies' : 'Series'}`;
    return type === 'movie' ? 'Explore Movies' : 'Explore TV Series';
  }, [platform, genre, genres, type]);

  const combined = useMemo(() => {
    const all = [...(results || []), ...extra];
    const seen = new Set<string>();
    return all.filter((it) => {
      const k = `${it.media_type}-${it.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [results, extra]);

  const pageNumbers = useMemo(() => {
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, start + 4);
    const out: number[] = [];
    for (let i = Math.max(1, end - 4); i <= end; i++) out.push(i);
    return out;
  }, [page, totalPages]);

  return (
    <div className="page-wrap pt-[calc(var(--header-h)+3rem)] pb-14 lg:pt-[calc(var(--header-h)+1.2rem)]">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="fs-display text-white">{heading}</h1>
          <p className="mt-1 text-[0.78rem] text-text-dim">
            {totalResults > 0 ? `${totalResults.toLocaleString()} titles · ` : ''}Page {page} of {totalPages}
          </p>
        </div>
        {platform ? (
          <a href={`#/platform/${platform}`} className="btn btn-primary !py-2">
            Open Full {PLATFORMS.find((p) => p.slug === platform)?.name} Hub →
          </a>
        ) : null}
      </div>

      <div className="glass mt-4 rounded-2xl p-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={type === 'movie' ? 'chip chip-active' : 'chip'}
            onClick={() => update({ type: 'movie', genre: '' })}
          >
            Movies
          </button>
          <button
            type="button"
            className={type === 'tv' ? 'chip chip-active' : 'chip'}
            onClick={() => update({ type: 'tv', genre: '' })}
          >
            TV Series
          </button>
          <span className="hidden w-px self-stretch bg-white/10 sm:block" />
          <button
            type="button"
            className={!genre ? 'chip chip-active' : 'chip'}
            onClick={() => update({ genre: '' })}
          >
            All Genres
          </button>
          {genres.map((g) => (
            <button
              key={g.id}
              type="button"
              className={genre === String(g.id) ? 'chip chip-active' : 'chip'}
              onClick={() => update({ genre: String(g.id) })}
            >
              {g.name}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <select aria-label="Language" className="player-select" value={lang} onChange={(e) => update({ lang: e.target.value })}>
            <option value="">All languages</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
          <select aria-label="Year" className="player-select" value={year} onChange={(e) => update({ year: e.target.value })}>
            <option value="">All years</option>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <select aria-label="Sort" className="player-select" value={sort} onChange={(e) => update({ sort: e.target.value })}>
            <option value="popularity">Most popular</option>
            <option value="rating">Top rated</option>
            <option value="newest">Newest first</option>
            <option value="votes">Most voted</option>
          </select>
          <select aria-label="Platform" className="player-select" value={platform} onChange={(e) => update({ platform: e.target.value })}>
            <option value="">All OTT platforms</option>
            {PLATFORMS.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
          {genre || lang || year || platform || sort !== 'popularity' ? (
            <button
              type="button"
              className="text-[0.74rem] text-text-dim underline-offset-2 hover:text-white hover:underline"
              onClick={() => update({ genre: '', lang: '', year: '', platform: '', sort: 'popularity' })}
            >
              Reset filters
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="mt-8 text-sm text-brand-red">Catalog request failed. Please retry.</p> : null}

      {results === null ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="skeleton aspect-[2/3] w-full rounded-2xl" />
          ))}
        </div>
      ) : combined.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
          <p className="text-[0.95rem] font-semibold text-white">Nothing matches these filters</p>
          <p className="mt-1 text-[0.78rem] text-text-muted">Try clearing a filter or switching between Movies and TV Series.</p>
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
            {combined.map((it) => (
              <PosterCard key={`${it.media_type}-${it.id}`} item={it} />
            ))}
          </div>

          <div className="mt-8 flex flex-col items-center gap-4">
            {loadedUpTo < totalPages ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? 'Loading more…' : `Load More (Page ${loadedUpTo + 1})`}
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
                      ? 'border-primary-main bg-primary-main/30 text-white'
                      : 'border-white/10 bg-white/[0.04] text-text-muted hover:text-white'
                  }`}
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
    </div>
  );
}

const BASE = '/api/tmdb';
const TTL = 10 * 60 * 1000;
const LIVE_TTL = 3 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;

type Params = Record<string, string | number | boolean | undefined>;

const cache = new Map<string, { t: number; ttl: number; v: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildTmdbUrl(path: string, params: Params = {}): string {
  const q = new URLSearchParams();
  if (!params.language) q.set('language', 'en-US');
  Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== false) q.set(k, String(v));
    });
  return `${BASE}${path}?${q.toString()}`;
}

export function peekTmdb<T>(path: string, params: Params = {}): T | null {
  const url = buildTmdbUrl(path, params);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < hit.ttl) return hit.v as T;
  return null;
}

export async function tmdb<T>(
  path: string,
  params: Params = {},
  signal?: AbortSignal,
): Promise<T> {
  const url = buildTmdbUrl(path, params);
  const isLivePath =
    path.startsWith('/trending/') ||
    path === '/movie/now_playing' ||
    path === '/movie/upcoming' ||
    path === '/tv/on_the_air';
  const entryTtl = isLivePath ? LIVE_TTL : TTL;

  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < hit.ttl) return hit.v as T;

  let pending = inflight.get(url) as Promise<T> | undefined;
  if (!pending) {
    pending = (async () => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(url, {
            headers: { Accept: 'application/json' },
          });
          if (res.status === 429 && attempt === 0) {
            await sleep(900);
            continue;
          }
          if (!res.ok) throw new Error(`Metadata request failed (${res.status})`);
          const data: unknown = await res.json();
          if (cache.size >= MAX_CACHE_ENTRIES) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(url, { t: Date.now(), ttl: entryTtl, v: data });
          return data as T;
        } catch (e) {
          lastErr = e;
          if (attempt === 0) await sleep(350);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('Metadata request failed');
    })().finally(() => {
      inflight.delete(url);
    });
    inflight.set(url, pending);
  }

  if (!signal) return pending;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export type MediaType = 'movie' | 'tv';

export interface TmdbResult {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  profile_path?: string | null;
  known_for_department?: string;
  vote_average?: number;
  vote_count?: number;
  overview?: string;
  original_language?: string;
  genre_ids?: number[];
}

export interface TmdbList {
  page?: number;
  results?: TmdbResult[];
  total_pages?: number;
  total_results?: number;
}

export interface Item {
  id: number;
  media_type: MediaType;
  title: string;
  year: string;
  poster: string | null;
  backdrop: string | null;
  rating: number;
  voteCount: number;
  overview: string;
  lang: string;
  genreIds: number[];
}

export interface PersonItem {
  id: number;
  name: string;
  department: string;
  profile: string | null;
}

export function img(path: string | null | undefined, size = 'w500'): string {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : '';
}

export function toItem(r: TmdbResult, fallbackType?: MediaType): Item {
  const mt: MediaType =
    r.media_type === 'tv' || r.media_type === 'movie'
      ? r.media_type
      : fallbackType ?? (r.first_air_date || r.name ? 'tv' : 'movie');
  const date: string = r.release_date || r.first_air_date || '';
  return {
    id: r.id,
    media_type: mt,
    title: r.title || r.name || r.original_title || r.original_name || 'Untitled',
    year: date ? date.slice(0, 4) : '',
    poster: r.poster_path ?? null,
    backdrop: r.backdrop_path ?? null,
    rating: typeof r.vote_average === 'number' ? r.vote_average : 0,
    voteCount: typeof r.vote_count === 'number' ? r.vote_count : 0,
    overview: r.overview || '',
    lang: String(r.original_language || '').toUpperCase(),
    genreIds: Array.isArray(r.genre_ids) ? r.genre_ids : [],
  };
}

export interface PlatformDef {
  slug: string;
  name: string;
  shortName: string;
  tagline: string;
  ids: string;
  region: 'IN' | 'US';
  networkIds?: string;
  tint: string;
  accentTo: string;
  defaultLang?: string;
  defaultType?: MediaType | 'all';
}

export const PLATFORMS: PlatformDef[] = [
  {
    slug: 'netflix',
    name: 'Netflix',
    shortName: 'N',
    tagline: 'Global cinema, acclaimed originals & binge-worthy series',
    ids: '8',
    region: 'IN',
    networkIds: '213',
    tint: '#e50914',
    accentTo: '#ff4b5c',
  },
  {
    slug: 'prime-video',
    name: 'Amazon Prime Video',
    shortName: 'prime',
    tagline: 'Blockbusters, Indian originals & Amazon MGM hits',
    ids: '119|9',
    region: 'IN',
    networkIds: '1024',
    tint: '#00a8e1',
    accentTo: '#38bdf8',
  },
  {
    slug: 'jiohotstar',
    name: 'JioHotstar',
    shortName: 'JH',
    tagline: 'Indian blockbusters, Disney+ universes & Star originals',
    ids: '2336|122',
    region: 'IN',
    networkIds: '3919|2739',
    tint: '#3f6bff',
    accentTo: '#60a5fa',
  },
  {
    slug: 'zee5',
    name: 'ZEE5',
    shortName: 'Z5',
    tagline: 'Regional hits, Hindi originals & theatrical premieres',
    ids: '232',
    region: 'IN',
    networkIds: '2834',
    tint: '#8b5cf6',
    accentTo: '#c084fc',
  },
  {
    slug: 'sonyliv',
    name: 'SonyLIV',
    shortName: 'SL',
    tagline: 'Critically acclaimed Indian dramas & cinema',
    ids: '237',
    region: 'IN',
    networkIds: '2964',
    tint: '#f59e0b',
    accentTo: '#fbbf24',
  },
  {
    slug: 'apple-tv',
    name: 'Apple TV+',
    shortName: 'tv+',
    tagline: 'Prestige sci-fi, cinema & Apple Original series',
    ids: '350',
    region: 'US',
    networkIds: '2552',
    tint: '#e5e7eb',
    accentTo: '#94a3b8',
  },
  {
    slug: 'hbo-max',
    name: 'HBO Max',
    shortName: 'MAX',
    tagline: 'Warner Bros. films, DC & iconic HBO drama series',
    ids: '1899',
    region: 'US',
    networkIds: '49|3186',
    tint: '#a855f7',
    accentTo: '#6366f1',
  },
  {
    slug: 'crunchyroll',
    name: 'Crunchyroll',
    shortName: 'CR',
    tagline: 'Simulcast anime, classic shonen & Japanese animation',
    ids: '283',
    region: 'US',
    networkIds: '1112',
    tint: '#f97316',
    accentTo: '#fb923c',
    defaultType: 'tv',
  },
];

export function findPlatform(slug: string): PlatformDef | undefined {
  return PLATFORMS.find((p) => p.slug === slug);
}

export interface ShelfDef {
  key: string;
  title: string;
  subtitle?: string;
  path: string;
  params?: Record<string, string | number>;
  type?: MediaType;
  seeAll?: string;
}

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);

export const HOME_SECTIONS: ShelfDef[] = [
  {
    key: 'trending-today',
    title: 'Trending Today',
    subtitle: 'Real-time top movers on VIVEK MOVIES right now',
    path: '/trending/all/day',
    seeAll: '#/browse?sort=popularity',
  },
  {
    key: 'top-10-today',
    title: 'Top 10 Movies Today',
    subtitle: 'Most watched films worldwide today',
    path: '/trending/movie/day',
    type: 'movie',
    seeAll: '#/browse?type=movie&sort=popularity',
  },
  {
    key: 'new-releases',
    title: 'New Releases',
    subtitle: 'Fresh theatrical & OTT debuts updated automatically',
    path: '/movie/now_playing',
    type: 'movie',
    seeAll: '#/browse?type=movie&sort=newest',
  },
  {
    key: 'latest-digital',
    title: 'Just Added This Month',
    subtitle: 'Brand-new cinema synced live',
    path: '/discover/movie',
    params: {
      include_adult: 'false',
      sort_by: 'primary_release_date.desc',
      'vote_count.gte': 12,
    },
    type: 'movie',
    seeAll: '#/browse?type=movie&sort=newest',
  },
  {
    key: 'popular-tv',
    title: 'Trending TV Series',
    subtitle: 'Binge-worthy seasons & new episodes',
    path: '/trending/tv/day',
    type: 'tv',
    seeAll: '#/browse?type=tv',
  },
  {
    key: 'top-rated',
    title: 'Critically Acclaimed',
    subtitle: 'Top rated films of all time',
    path: '/movie/top_rated',
    type: 'movie',
    seeAll: '#/browse?type=movie&sort=rating',
  },
  {
    key: 'anime-series',
    title: 'Crunchyroll & Anime Series',
    subtitle: 'Top Japanese anime shows',
    path: '/discover/tv',
    params: {
      include_adult: 'false',
      with_genres: 16,
      with_original_language: 'ja',
      sort_by: 'popularity.desc',
    },
    type: 'tv',
    seeAll: '#/platform/crunchyroll',
  },
  {
    key: 'anime-movies',
    title: 'Anime Feature Films',
    subtitle: 'Blockbuster theatrical anime cinema',
    path: '/discover/movie',
    params: {
      include_adult: 'false',
      with_genres: 16,
      with_original_language: 'ja',
      sort_by: 'popularity.desc',
    },
    type: 'movie',
    seeAll: '#/platform/crunchyroll?type=movie',
  },
  {
    key: 'recently-updated',
    title: 'New Episodes This Week',
    subtitle: 'Ongoing series airing fresh episodes',
    path: '/tv/on_the_air',
    type: 'tv',
    seeAll: '#/browse?type=tv&sort=newest',
  },
];

export const REGIONAL_SHELVES: ShelfDef[] = [
  {
    key: 'l-telugu',
    title: 'Trending in Telugu',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_original_language: 'te' },
    type: 'movie',
    seeAll: '#/browse?type=movie&lang=te',
  },
  {
    key: 'l-hindi',
    title: 'Bollywood & Hindi Hits',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_original_language: 'hi' },
    type: 'movie',
    seeAll: '#/browse?type=movie&lang=hi',
  },
  {
    key: 'l-tamil',
    title: 'Tamil Cinema',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_original_language: 'ta' },
    type: 'movie',
    seeAll: '#/browse?type=movie&lang=ta',
  },
  {
    key: 'l-malayalam',
    title: 'Malayalam Cinema',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_original_language: 'ml' },
    type: 'movie',
    seeAll: '#/browse?type=movie&lang=ml',
  },
  {
    key: 'l-kannada',
    title: 'Kannada Cinema',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_original_language: 'kn' },
    type: 'movie',
    seeAll: '#/browse?type=movie&lang=kn',
  },
];

export const GENRE_SHELVES: ShelfDef[] = [
  {
    key: 'g-action',
    title: 'Action & Adventure',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_genres: 28 },
    type: 'movie',
    seeAll: '#/browse?type=movie&genre=28',
  },
  {
    key: 'g-scifi',
    title: 'Sci-Fi & Cyberpunk',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_genres: 878 },
    type: 'movie',
    seeAll: '#/browse?type=movie&genre=878',
  },
  {
    key: 'g-thriller',
    title: 'Mystery & Thrillers',
    path: '/discover/movie',
    params: { include_adult: 'false', sort_by: 'popularity.desc', with_genres: 53 },
    type: 'movie',
    seeAll: '#/browse?type=movie&genre=53',
  },
];

function resolveShelfParams(def: ShelfDef, page = 1, langOverride?: string): Record<string, string | number> {
  const params: Record<string, string | number> = { ...(def.params || {}), page };
  if (def.key === 'latest-digital') {
    params['primary_release_date.lte'] = isoDaysAgo(0);
    params['primary_release_date.gte'] = isoDaysAgo(45);
  }
  if (langOverride && def.path.startsWith('/discover/') && !params.with_original_language) {
    params.with_original_language = langOverride;
  }
  return params;
}

export function peekShelfPage(def: ShelfDef, page = 1, langOverride?: string): TmdbList | null {
  return peekTmdb<TmdbList>(def.path, resolveShelfParams(def, page, langOverride));
}

export async function fetchShelfPage(
  def: ShelfDef,
  page = 1,
  langOverride?: string,
  signal?: AbortSignal,
): Promise<TmdbList> {
  return tmdb<TmdbList>(def.path, resolveShelfParams(def, page, langOverride), signal);
}

export function peekTrending(langFilter?: string): Item[] | null {
  if (langFilter) {
    const data = peekTmdb<TmdbList>('/discover/movie', {
      include_adult: 'false',
      sort_by: 'popularity.desc',
      with_original_language: langFilter,
      'primary_release_date.lte': isoDaysAgo(0),
      page: 1,
    });
    if (data?.results?.length) {
      const mapped = data.results.filter((r) => r && r.id && r.backdrop_path).map((r) => toItem(r, 'movie'));
      if (mapped.length > 0) return mapped;
    }
  }
  const data = peekTmdb<TmdbList>('/trending/all/day', { page: 1 });
  if (!data?.results) return null;
  return data.results
    .filter((r) => r && r.id && r.media_type !== 'person' && r.backdrop_path)
    .map((r) => toItem(r));
}

export async function fetchTrending(langFilter?: string, signal?: AbortSignal): Promise<Item[]> {
  if (langFilter) {
    const data = await tmdb<TmdbList>(
      '/discover/movie',
      {
        include_adult: 'false',
        sort_by: 'popularity.desc',
        with_original_language: langFilter,
        'primary_release_date.lte': isoDaysAgo(0),
        page: 1,
      },
      signal,
    );
    const list = Array.isArray(data.results) ? data.results : [];
    const withBackdrop = list.filter((r) => r && r.id && r.backdrop_path).map((r) => toItem(r, 'movie'));
    if (withBackdrop.length > 0) return withBackdrop;
  }
  const data = await tmdb<TmdbList>('/trending/all/day', { page: 1 }, signal);
  const list = Array.isArray(data.results) ? data.results : [];
  return list
    .filter((r) => r && r.id && r.media_type !== 'person' && r.backdrop_path)
    .map((r) => toItem(r));
}

export function todayIsoDate(): string {
  return isoDaysAgo(0);
}

export interface Genre {
  id: number;
  name: string;
}

export const MOVIE_GENRES: Genre[] = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 14, name: 'Fantasy' },
  { id: 36, name: 'History' },
  { id: 27, name: 'Horror' },
  { id: 10402, name: 'Music' },
  { id: 9648, name: 'Mystery' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Sci-Fi' },
  { id: 10770, name: 'TV Movie' },
  { id: 53, name: 'Thriller' },
  { id: 10752, name: 'War' },
  { id: 37, name: 'Western' },
];

export const TV_GENRES: Genre[] = [
  { id: 10759, name: 'Action & Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 10762, name: 'Kids' },
  { id: 9648, name: 'Mystery' },
  { id: 10764, name: 'Reality' },
  { id: 10765, name: 'Sci-Fi & Fantasy' },
  { id: 10766, name: 'Soap' },
  { id: 10768, name: 'War & Politics' },
  { id: 37, name: 'Western' },
];

export const LANGUAGES: { code: string; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'Hindi' },
  { code: 'te', name: 'Telugu' },
  { code: 'ta', name: 'Tamil' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'kn', name: 'Kannada' },
  { code: 'ko', name: 'Korean' },
  { code: 'ja', name: 'Japanese' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
];

const GENRE_MAP = new Map<number, string>([
  ...MOVIE_GENRES.map((g) => [g.id, g.name] as const),
  ...TV_GENRES.map((g) => [g.id, g.name] as const),
]);

export function genreNames(ids: number[], limit = 3): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const name = GENRE_MAP.get(id);
    if (name && !out.includes(name)) {
      out.push(name);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function langLabel(code: string): string {
  const c = code.toLowerCase();
  return LANGUAGES.find((l) => l.code === c)?.name || code.toUpperCase();
}

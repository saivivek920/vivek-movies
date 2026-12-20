import { useEffect, useMemo, useState } from 'react';
import { Flame, History, Layers, Loader2, Search as SearchIcon, User, X } from 'lucide-react';
import { CardRow } from '../components/CardRow';
import { PosterCard } from '../components/PosterCard';
import {
  fetchTrending,
  img,
  LANGUAGES,
  MOVIE_GENRES,
  PLATFORMS,
  tmdb,
  toItem,
  type Item,
  type PersonItem,
  type TmdbList,
} from '../lib/tmdb';
import { recentSearches, useStorageTick } from '../lib/storage';

interface SearchProps {
  query: URLSearchParams;
}

interface PersonCreditsRes {
  cast?: Array<{
    id: number;
    media_type?: string;
    title?: string;
    name?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    release_date?: string;
    first_air_date?: string;
    vote_average?: number;
    vote_count?: number;
    overview?: string;
    original_language?: string;
  }>;
}

function fuzzyMatch(haystack: string, needle: string): boolean {
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase().trim();
  if (!n) return false;
  if (h.includes(n)) return true;
  // Simple subsequence / 1-char typo tolerance for short queries
  if (n.length >= 4) {
    let i = 0;
    for (const ch of h) {
      if (ch === n[i]) i += 1;
      if (i === n.length) return true;
    }
  }
  return false;
}

export function Search({ query }: SearchProps) {
  const urlQ = query.get('q') || '';
  const [prevUrlQ, setPrevUrlQ] = useState(urlQ);
  const [value, setValue] = useState(urlQ);
  const [term, setTerm] = useState(urlQ.trim());
  if (urlQ !== prevUrlQ) {
    setPrevUrlQ(urlQ);
    setValue(urlQ);
    setTerm(urlQ.trim());
  }

  const [searchState, setSearchState] = useState<{
    term: string;
    results: Item[];
    people: PersonItem[];
  }>({ term: '', results: [], people: [] });
  const [selectedPerson, setSelectedPerson] = useState<{ term: string; name: string; items: Item[] } | null>(null);
  const [filterTab, setFilterTab] = useState<'all' | 'movie' | 'tv' | 'person'>('all');
  const [trending, setTrending] = useState<Item[]>([]);
  const [focused, setFocused] = useState(false);
  const tick = useStorageTick();
  void tick;

  const loading = Boolean(term) && searchState.term !== term;
  const results = useMemo(
    () => (!term ? null : searchState.term === term ? searchState.results : null),
    [term, searchState],
  );
  const people = useMemo(
    () => (term && searchState.term === term ? searchState.people : []),
    [term, searchState],
  );
  const filteredResults = useMemo(() => {
    if (!results) return null;
    if (filterTab === 'movie') return results.filter((r) => r.media_type === 'movie');
    if (filterTab === 'tv') return results.filter((r) => r.media_type === 'tv');
    if (filterTab === 'person') return [];
    return results;
  }, [results, filterTab]);

  useEffect(() => {
    const t = window.setTimeout(() => setTerm(value.trim()), 320);
    return () => window.clearTimeout(t);
  }, [value]);

  useEffect(() => {
    fetchTrending()
      .then((list) => setTrending(list.slice(0, 10)))
      .catch(() => setTrending([]));
  }, []);

  useEffect(() => {
    if (!term) return;
    const ctrl = new AbortController();

    tmdb<TmdbList>('/search/multi', { query: term, page: 1, include_adult: 'false' }, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        const list = Array.isArray(data.results) ? data.results : [];
        const titles = list
          .filter((r) => r && r.id && (r.media_type === 'movie' || r.media_type === 'tv'))
          .map((r) => toItem(r));
        const matchedPeople: PersonItem[] = list
          .filter((r) => r && r.id && r.media_type === 'person')
          .slice(0, 8)
          .map((r) => ({
            id: r.id,
            name: r.name || 'Unknown',
            department: r.known_for_department || 'Cast & Crew',
            profile: r.profile_path ?? null,
          }));
        setSearchState({ term, results: titles, people: matchedPeople });
        if (titles.length > 0 || matchedPeople.length > 0) recentSearches.push(term);
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return;
        setSearchState({ term, results: [], people: [] });
      });

    return () => ctrl.abort();
  }, [term]);

  const applyTerm = (next: string) => {
    setValue(next);
    setTerm(next.trim());
    setFocused(false);
  };

  const openPerson = async (person: PersonItem) => {
    try {
      const data = await tmdb<PersonCreditsRes>(`/person/${person.id}/combined_credits`);
      const items = (data.cast || [])
        .filter((r) => r?.id && (r.media_type === 'movie' || r.media_type === 'tv'))
        .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))
        .slice(0, 16)
        .map((r) => toItem(r));
      setSelectedPerson({ term, name: person.name, items });
    } catch {
      setSelectedPerson({ term, name: person.name, items: [] });
    }
  };

  const matchedPlatforms = useMemo(
    () => (term ? PLATFORMS.filter((p) => fuzzyMatch(`${p.name} ${p.slug}`, term)) : []),
    [term],
  );
  const matchedGenres = useMemo(
    () => (term ? MOVIE_GENRES.filter((g) => fuzzyMatch(g.name, term)).slice(0, 5) : []),
    [term],
  );
  const matchedLanguages = useMemo(
    () => (term ? LANGUAGES.filter((l) => fuzzyMatch(`${l.name} ${l.code}`, term)).slice(0, 5) : []),
    [term],
  );

  const recents = recentSearches.all();
  const quickSuggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q || !focused) return [];
    const pool = [...recents, ...trending.map((t) => t.title)];
    return Array.from(new Set(pool)).filter((s) => s.toLowerCase().includes(q) && s.toLowerCase() !== q).slice(0, 5);
  }, [value, focused, recents, trending]);

  return (
    <div className="page-wrap pt-[calc(var(--header-h)+3rem)] pb-14 lg:pt-[calc(var(--header-h)+1.2rem)]">
      <h1 className="fs-display text-white">Search VIVEK MOVIES</h1>
      <p className="mt-1 text-[0.78rem] text-text-dim">
        Movies, TV shows, actors, directors, genres, languages &amp; OTT platforms
      </p>

      <div className="relative mt-4">
        <div className="glass flex items-center gap-2.5 rounded-2xl px-4 py-3">
          <SearchIcon size={18} className="shrink-0 text-primary-light" />
          <input
            type="search"
            value={value}
            autoFocus
            placeholder="Search movies, series, actors, Netflix, Telugu, Action…"
            aria-label="Search"
            className="min-w-0 flex-1 bg-transparent py-1 text-[0.95rem] text-white outline-none placeholder:text-text-dim"
            onFocus={() => setFocused(true)}
            onBlur={() => window.setTimeout(() => setFocused(false), 180)}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setFocused(false);
            }}
          />
          {value ? (
            <button
              type="button"
              aria-label="Clear search"
              className="text-text-dim hover:text-white"
              onClick={() => applyTerm('')}
            >
              <X size={17} />
            </button>
          ) : null}
        </div>

        {quickSuggestions.length > 0 ? (
          <div className="glass-strong absolute inset-x-0 top-full z-20 mt-2 rounded-2xl p-2">
            {quickSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                onMouseDown={() => applyTerm(s)}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[0.84rem] text-white hover:bg-white/10"
              >
                <SearchIcon size={14} className="text-text-dim" />
                {s}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {!term && recents.length > 0 ? (
        <section className="mt-7">
          <div className="flex items-center justify-between">
            <h2 className="shelf-title">
              <History size={15} className="text-primary-light" /> Recent Searches
            </h2>
            <button
              type="button"
              className="text-[0.74rem] text-text-dim hover:text-white"
              onClick={() => recentSearches.clear()}
            >
              Clear
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {recents.map((r) => (
              <button key={r} type="button" className="chip" onClick={() => applyTerm(r)}>
                {r}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {!term && trending.length > 0 ? (
        <section className="mt-7">
          <h2 className="shelf-title">
            <Flame size={15} className="text-accent-main" /> Popular &amp; Trending Searches
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {trending.map((t) => (
              <button key={`${t.media_type}-${t.id}`} type="button" className="chip" onClick={() => applyTerm(t.title)}>
                {t.title}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {!term ? (
        <section className="mt-8">
          <h2 className="shelf-title">Browse by OTT Platform or Genre</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {PLATFORMS.map((p) => (
              <a key={p.slug} href={`#/platform/${p.slug}`} className="chip">
                {p.name}
              </a>
            ))}
            {MOVIE_GENRES.slice(0, 8).map((g) => (
              <a key={g.id} href={`#/browse?type=movie&genre=${g.id}`} className="chip">
                {g.name}
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {term ? (
        <section className="mt-6 space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'All'],
                ['movie', 'Movies'],
                ['tv', 'TV Shows'],
                ['person', 'People'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={filterTab === key ? 'chip chip-active' : 'chip'}
                onClick={() => setFilterTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {(matchedPlatforms.length > 0 || matchedGenres.length > 0 || matchedLanguages.length > 0) ? (
            <div className="flex flex-wrap gap-2">
              {matchedPlatforms.map((p) => (
                <a key={p.slug} href={`#/platform/${p.slug}`} className="chip chip-active">
                  <Layers size={13} /> Open {p.name} Hub →
                </a>
              ))}
              {matchedGenres.map((g) => (
                <a key={g.id} href={`#/browse?type=movie&genre=${g.id}`} className="chip">
                  Genre: {g.name} →
                </a>
              ))}
              {matchedLanguages.map((l) => (
                <a key={l.code} href={`#/browse?type=movie&lang=${l.code}`} className="chip">
                  Language: {l.name} →
                </a>
              ))}
            </div>
          ) : null}

          {loading && results === null ? (
            <div className="flex items-center gap-2 text-[0.84rem] text-text-muted">
              <Loader2 size={16} className="animate-spin" /> Searching catalog…
            </div>
          ) : null}

          {(filterTab === 'all' || filterTab === 'person') && people.length > 0 ? (
            <div>
              <h2 className="shelf-title">
                <User size={15} className="text-[#ff4d5a]" /> Actors &amp; Directors
              </h2>
              <div className="mt-3 flex flex-wrap gap-3">
                {people.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => void openPerson(person)}
                    className="glass flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors hover:border-[#e50914]/55"
                  >
                    {person.profile ? (
                      <img src={img(person.profile, 'w185')} alt={person.name} className="h-11 w-11 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-xs text-text-dim">
                        <User size={16} />
                      </span>
                    )}
                    <div>
                      <p className="text-[0.84rem] font-semibold text-white">{person.name}</p>
                      <p className="text-[0.68rem] text-text-dim">{person.department}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {selectedPerson && selectedPerson.term === term && selectedPerson.items.length > 0 ? (
            <CardRow
              title={`Titles Featuring ${selectedPerson.name}`}
              items={selectedPerson.items.map((it) => (
                <PosterCard key={`sp-${it.media_type}-${it.id}`} item={it} />
              ))}
            />
          ) : null}

          {filteredResults && filteredResults.length > 0 ? (
            <div>
              <h2 className="shelf-title">Search Results for “{term}”</h2>
              <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                {filteredResults.map((it) => (
                  <PosterCard key={`${it.media_type}-${it.id}`} item={it} />
                ))}
              </div>
            </div>
          ) : null}

          {filteredResults &&
          filteredResults.length === 0 &&
          (filterTab !== 'person' || people.length === 0) &&
          matchedPlatforms.length === 0 &&
          matchedGenres.length === 0 &&
          matchedLanguages.length === 0 &&
          !loading ? (
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
              <p className="text-[0.95rem] font-semibold text-white">No results for “{term}”</p>
              <p className="mt-1 text-[0.78rem] text-text-muted">
                Check spelling or try searching by movie, actor, genre, language, or OTT platform.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Film, Languages, Monitor, Play, Plus, Star, Subtitles, X } from 'lucide-react';
import { CardRow } from '../components/CardRow';
import { PosterCard } from '../components/PosterCard';
import { audioLabel, peekCachedSources, type Source } from '../lib/sources';
import { img, peekTmdb, tmdb, toItem, type Item, type MediaType, type TmdbResult } from '../lib/tmdb';
import { history, toStored, useStorageTick, watchlist } from '../lib/storage';

interface Credit {
  id: number;
  name: string;
  character?: string;
  job?: string;
  profile_path?: string | null;
}

interface Video {
  key: string;
  site: string;
  type: string;
  name?: string;
}

interface Season {
  season_number: number;
  name?: string;
  episode_count?: number;
  poster_path?: string | null;
}

interface Episode {
  episode_number: number;
  name?: string;
  overview?: string;
  still_path?: string | null;
  runtime?: number | null;
  air_date?: string | null;
}

interface DetailData {
  id: number;
  title?: string;
  name?: string;
  overview?: string;
  tagline?: string;
  release_date?: string;
  first_air_date?: string;
  runtime?: number | null;
  episode_run_time?: number[];
  vote_average?: number;
  vote_count?: number;
  status?: string;
  original_language?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: { id: number; name: string }[];
  spoken_languages?: { english_name?: string; name?: string }[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  seasons?: Season[];
  created_by?: { id: number; name: string }[];
  credits?: { cast?: Credit[]; crew?: Credit[] };
  videos?: { results?: Video[] };
  similar?: { results?: TmdbResult[] };
  recommendations?: { results?: TmdbResult[] };
}

interface SeasonData {
  episodes?: Episode[];
}

interface PersonCreditsRes {
  cast?: TmdbResult[];
  crew?: TmdbResult[];
}

interface DetailProps {
  type: MediaType;
  id: number;
}

export function Detail({ type, id }: DetailProps) {
  const detailKey = `${type}:${id}`;
  const detailPath = type === 'movie' ? `/movie/${id}` : `/tv/${id}`;
  const [detailState, setDetailState] = useState<{ key: string; data: DetailData | null; error: boolean }>(() => {
    const cached = peekTmdb<DetailData>(detailPath, { append_to_response: 'credits,videos,similar,recommendations' });
    return cached ? { key: detailKey, data: cached, error: false } : { key: '', data: null, error: false };
  });
  const [seasonChoice, setSeasonChoice] = useState<{ key: string; num: number }>({ key: '', num: 1 });
  const [epState, setEpState] = useState<{ key: string; list: Episode[] }>({ key: '', list: [] });
  const [showTrailer, setShowTrailer] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<{ id: number; name: string; items: Item[] } | null>(null);
  const [personLoading, setPersonLoading] = useState(false);
  const personAbortRef = useRef<AbortController | null>(null);
  const tick = useStorageTick();
  void tick;

  const detail = detailState.key === detailKey ? detailState.data : peekTmdb<DetailData>(detailPath, { append_to_response: 'credits,videos,similar,recommendations' });
  const error = detailState.key === detailKey && detailState.error;
  const defaultSeason = useMemo(() => {
    if (!detail) return 1;
    const withEp = (detail.seasons || []).find((s) => s.season_number > 0) || (detail.seasons || [])[0];
    return withEp ? withEp.season_number : 1;
  }, [detail]);
  const season = seasonChoice.key === detailKey ? seasonChoice.num : defaultSeason;
  const epKey = `${detailKey}:${season}`;
  const seasonPath = `/tv/${id}/season/${season}`;
  const cachedSeason = type === 'tv' ? peekTmdb<SeasonData>(seasonPath, {}) : null;
  const episodes = epState.key === epKey ? epState.list : (cachedSeason?.episodes ?? null);
  const resolvedSources = useMemo<Source[] | null>(
    () => peekCachedSources({ type, id, season: type === 'tv' ? season : undefined, episode: type === 'tv' ? 1 : undefined }),
    [type, id, season],
  );
  const trailerKey = useMemo(() => {
    const vids = detail?.videos?.results || [];
    const pick =
      vids.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      vids.find((v) => v.site === 'YouTube' && v.type === 'Teaser') ||
      vids.find((v) => v.site === 'YouTube');
    return pick ? pick.key : null;
  }, [detail]);

  useEffect(() => {
    const cached = peekTmdb<DetailData>(detailPath, { append_to_response: 'credits,videos,similar,recommendations' });
    if (cached) return;
    const ctrl = new AbortController();
    tmdb<DetailData>(detailPath, { append_to_response: 'credits,videos,similar,recommendations' }, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setDetailState({ key: detailKey, data: d, error: false });
      })
      .catch((e) => {
        if ((e as Error)?.name !== 'AbortError') setDetailState({ key: detailKey, data: null, error: true });
      });

    return () => ctrl.abort();
  }, [detailPath, detailKey]);

  useEffect(() => {
    if (type !== 'tv' || !detail) return;
    const cached = peekTmdb<SeasonData>(`/tv/${id}/season/${season}`, {});
    if (cached) return;
    const ctrl = new AbortController();
    tmdb<SeasonData>(`/tv/${id}/season/${season}`, {}, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setEpState({ key: epKey, list: Array.isArray(d.episodes) ? d.episodes : [] });
      })
      .catch((e) => {
        if ((e as Error)?.name === 'AbortError') return;
        if (!ctrl.signal.aborted) setEpState({ key: epKey, list: [] });
      });
    return () => ctrl.abort();
  }, [type, id, season, detail, epKey]);

  useEffect(() => {
    return () => {
      personAbortRef.current?.abort();
    };
  }, [detailKey]);

  useEffect(() => {
    if (!showTrailer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowTrailer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTrailer]);

  const stored = useMemo(() => {
    if (!detail) return null;
    const date = detail.release_date || detail.first_air_date || '';
    return toStored({
      id: detail.id,
      media_type: type,
      title: detail.title || detail.name || 'Untitled',
      poster: detail.poster_path ?? null,
      backdrop: detail.backdrop_path ?? null,
      year: date ? date.slice(0, 4) : '',
      rating: detail.vote_average ?? 0,
      lang: detail.original_language?.toUpperCase(),
    });
  }, [detail, type]);

  useEffect(() => {
    if (stored) history.push(stored);
  }, [stored]);

  const loadPersonCredits = async (personId: number, name: string) => {
    personAbortRef.current?.abort();
    const ctrl = new AbortController();
    personAbortRef.current = ctrl;
    setPersonLoading(true);
    try {
      const data = await tmdb<PersonCreditsRes>(`/person/${personId}/combined_credits`, {}, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const merged = [...(data.cast || []), ...(data.crew || [])];
      const seen = new Set<string>();
      const items = merged
        .filter((r) => {
          if (!r?.id || (r.media_type !== 'movie' && r.media_type !== 'tv')) return false;
          if (r.id === id && r.media_type === type) return false;
          const k = `${r.media_type}-${r.id}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))
        .slice(0, 16)
        .map((r) => toItem(r));
      setSelectedPerson({ id: personId, name, items });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      setSelectedPerson({ id: personId, name, items: [] });
    } finally {
      if (!ctrl.signal.aborted) setPersonLoading(false);
    }
  };

  const mediaInfo = useMemo(() => {
    const list = resolvedSources || [];
    const qualities = Array.from(new Set(list.map((s) => s.quality).filter(Boolean)));
    const audios = Array.from(new Set(list.map((s) => audioLabel(s)).filter(Boolean)));
    const subs = Array.from(
      new Set(list.flatMap((s) => s.tracks.map((t) => t.label)).filter(Boolean)),
    );
    return { qualities, audios, subs };
  }, [resolvedSources]);

  if (error) {
    return (
      <div className="page-wrap flex min-h-[70vh] flex-col items-center justify-center gap-4 pt-24 text-center">
        <p className="fs-heading text-white">Could not load this title</p>
        <p className="text-sm text-text-muted">The metadata service did not respond. Try again in a moment.</p>
        <a href="#/" className="btn btn-primary">
          Back to Home
        </a>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="page-wrap pt-24">
        <div className="skeleton h-[38vh] w-full rounded-3xl" />
        <div className="mt-6 flex gap-5">
          <div className="skeleton aspect-[2/3] w-[130px] rounded-2xl sm:w-[200px]" />
          <div className="flex-1 space-y-3">
            <div className="skeleton h-10 w-2/3" />
            <div className="skeleton h-5 w-1/2" />
            <div className="skeleton h-5 w-1/3" />
            <div className="skeleton h-10 w-56 rounded-full" />
          </div>
        </div>
      </div>
    );
  }

  const title = detail.title || detail.name || 'Untitled';
  const date = detail.release_date || detail.first_air_date || '';
  const cast = (detail.credits?.cast || []).slice(0, 12);
  const directors =
    type === 'movie'
      ? (detail.credits?.crew || []).filter((c) => c.job === 'Director')
      : detail.created_by || [];
  const similarList = (detail.similar?.results || []).filter((r) => r && r.id);
  const recList = (detail.recommendations?.results || []).filter((r) => r && r.id);
  const inList = watchlist.has(detail.id, type);
  const watchHref =
    type === 'movie' ? `#/watch/movie/${detail.id}` : `#/watch/tv/${detail.id}/${season}/1`;
  const runtime = detail.runtime ?? detail.episode_run_time?.[0] ?? null;
  const runtimeFormatted = runtime
    ? runtime >= 60
      ? `${Math.floor(runtime / 60)}h ${runtime % 60}m`
      : `${runtime}m`
    : '';
  const spokenLangs = (detail.spoken_languages || []).map((l) => l.english_name || l.name).filter(Boolean);

  return (
    <div className="pb-14">
      <div className="relative h-[50vh] min-h-[310px] max-h-[540px] w-full overflow-hidden">
        {detail.backdrop_path ? (
          <img src={img(detail.backdrop_path, 'w1280')} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-ink-700 to-ink-950" />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(5,5,8,0.35) 0%, rgba(5,5,8,0.75) 68%, #050508 100%)',
          }}
        />
        <div className="page-wrap absolute inset-x-0 top-[calc(var(--header-h)+0.6rem)]">
          <a href="#/" className="btn btn-ghost !px-3.5 !py-2">
            <ArrowLeft size={16} /> Back
          </a>
        </div>
      </div>

      <div className="page-wrap relative z-10 -mt-[clamp(6rem,18vw,13rem)]">
        {/* Reference-matched Glass Cinema Hero Card */}
        <div className="glass-strong rounded-3xl p-5 sm:p-7">
          <div className="grid gap-6 lg:grid-cols-[220px_1fr_320px] xl:grid-cols-[240px_1fr_360px]">
            {/* Left: Poster with Direct Play Trigger */}
            <a
              href={watchHref}
              className="group relative mx-auto block w-[150px] shrink-0 overflow-hidden rounded-2xl border border-white/15 shadow-2xl sm:w-[200px] lg:mx-0 lg:w-full"
              aria-label={`Watch ${title} now`}
            >
              {detail.poster_path ? (
                <img
                  src={img(detail.poster_path, 'w500')}
                  alt={title}
                  className="aspect-[2/3] w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              ) : (
                <div className="aspect-[2/3] w-full bg-ink-800" />
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-90 transition-colors group-hover:bg-black/40">
                <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/35 bg-white/95 text-black shadow-2xl transition-transform group-hover:scale-110">
                  <Play size={22} fill="currentColor" className="ml-0.5" />
                </span>
              </span>
            </a>

            {/* Center: Title, Rating, Metadata, Overview & Actions */}
            <div className="min-w-0 flex flex-col justify-between">
              <div>
                <h1 className="fs-display text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)]">{title}</h1>
                {detail.tagline ? <p className="mt-1 text-[0.86rem] italic text-white/65">“{detail.tagline}”</p> : null}

                <div className="mt-3 flex flex-wrap items-center gap-2 text-[0.8rem]">
                  {detail.vote_average && detail.vote_average > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-accent-main/40 bg-accent-main/15 px-2.5 py-0.5 font-bold text-accent-light">
                      <Star size={12} className="text-accent-main" fill="currentColor" />
                      {detail.vote_average.toFixed(1)}/10
                    </span>
                  ) : null}
                  {date ? <span className="chip">{date.slice(0, 4)}</span> : null}
                  {runtimeFormatted ? <span className="chip">{runtimeFormatted}</span> : null}
                  {(detail.genres || []).slice(0, 3).map((g) => (
                    <a
                      key={g.id}
                      href={`#/browse?type=${type}&genre=${g.id}`}
                      className="chip hover:border-[#e50914]/60"
                    >
                      {g.name}
                    </a>
                  ))}
                </div>

                <p className="mt-4 text-[0.92rem] leading-relaxed text-white/80">
                  {detail.overview || 'No synopsis available yet.'}
                </p>

                {/* Verified Metadata Row (Never Fabricated) */}
                <div className="mt-4 flex flex-wrap gap-2 text-[0.74rem] text-white/75">
                  {mediaInfo.qualities.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1">
                      <Monitor size={13} className="text-accent-main" /> {mediaInfo.qualities.join(' · ')}
                    </span>
                  ) : null}
                  {(mediaInfo.audios.length > 0 || spokenLangs.length > 0) ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1">
                      <Languages size={13} className="text-[#ff4d5a]" />{' '}
                      {mediaInfo.audios.length > 0 ? mediaInfo.audios.join(', ') : spokenLangs.slice(0, 4).join(', ')}
                    </span>
                  ) : null}
                  {mediaInfo.subs.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1">
                      <Subtitles size={13} className="text-emerald-300" /> {mediaInfo.subs.slice(0, 3).join(', ')}
                    </span>
                  ) : null}
                </div>

                {directors.length > 0 ? (
                  <p className="mt-3 text-[0.76rem] text-white/60">
                    {type === 'movie' ? 'Director:' : 'Created by:'}{' '}
                    {directors.map((d, i) => (
                      <span key={d.id}>
                        {i > 0 ? ', ' : ''}
                        <button
                          type="button"
                          onClick={() => void loadPersonCredits(d.id, d.name)}
                          className="font-semibold text-white/90 hover:text-[#ff4d5a] hover:underline"
                        >
                          {d.name}
                        </button>
                      </span>
                    ))}
                  </p>
                ) : null}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <a href={watchHref} className="btn btn-primary !rounded-xl !px-6 !py-2.5">
                  <Play size={16} fill="currentColor" /> Watch Now
                </a>
                {trailerKey ? (
                  <button type="button" className="btn btn-ghost !rounded-xl" onClick={() => setShowTrailer(true)}>
                    <Film size={16} /> Trailer
                  </button>
                ) : null}
                {stored ? (
                  <button type="button" className="btn btn-ghost !rounded-xl" onClick={() => watchlist.toggle(stored)}>
                    {inList ? <Check size={16} className="text-accent-main" /> : <Plus size={16} />}
                    {inList ? 'In My List' : 'Add to My List'}
                  </button>
                ) : null}
              </div>
            </div>

            {/* Right Column: Embedded Cast Portraits & Similar Preview */}
            <aside className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.1] bg-white/[0.03] p-4">
              {cast.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="font-title text-[1.1rem] tracking-[0.06em] text-white">Cast</h2>
                    <span className="text-[0.65rem] text-text-dim">Tap to explore</span>
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2.5">
                    {cast.slice(0, 8).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void loadPersonCredits(c.id, c.name)}
                        className={`group flex flex-col items-center text-center transition-transform hover:-translate-y-0.5 ${
                          selectedPerson?.id === c.id ? 'text-[#ff4d5a]' : 'text-white'
                        }`}
                      >
                        {c.profile_path ? (
                          <img
                            src={img(c.profile_path, 'w185')}
                            alt={c.name}
                            loading="lazy"
                            className={`h-12 w-12 rounded-full border object-cover ${
                              selectedPerson?.id === c.id
                                ? 'border-[#e50914] ring-2 ring-[#e50914]/40'
                                : 'border-white/15 group-hover:border-white/40'
                            }`}
                          />
                        ) : (
                          <div className="h-12 w-12 rounded-full border border-white/10 bg-white/[0.07]" />
                        )}
                        <span className="mt-1.5 line-clamp-2 text-[0.64rem] font-medium leading-tight text-white/85">
                          {c.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {similarList.length > 0 ? (
                <div className="border-t border-white/[0.08] pt-3">
                  <p className="font-title text-[1rem] tracking-[0.06em] text-white">Similar Movies</p>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {similarList.slice(0, 4).map((r) => {
                      const it = toItem(r, type);
                      return (
                        <a
                          key={`mini-sim-${it.id}`}
                          href={`#/${it.media_type}/${it.id}`}
                          title={it.title}
                          className="block overflow-hidden rounded-lg border border-white/10 transition-transform hover:scale-105 hover:border-[#e50914]/65"
                        >
                          {it.poster ? (
                            <img src={img(it.poster, 'w185')} alt={it.title} className="aspect-[2/3] w-full object-cover" />
                          ) : (
                            <div className="aspect-[2/3] bg-ink-800" />
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </aside>
          </div>
        </div>

        {personLoading ? (
          <p className="mt-5 text-[0.8rem] text-text-muted">Loading filmography…</p>
        ) : selectedPerson && selectedPerson.items.length > 0 ? (
          <CardRow
            title={`More Featuring ${selectedPerson.name}`}
            items={selectedPerson.items.map((it) => (
              <PosterCard key={`person-${it.media_type}-${it.id}`} item={it} />
            ))}
          />
        ) : null}

        {type === 'tv' && detail.seasons && detail.seasons.length > 0 ? (
          <section className="mt-9">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="shelf-title">Episodes</h2>
              <select
                aria-label="Season"
                value={season}
                onChange={(e) => setSeasonChoice({ key: detailKey, num: Number(e.target.value) })}
                className="player-select"
              >
                {detail.seasons
                  .filter((s) => s.season_number > 0 || (detail.seasons || []).length === 1)
                  .map((s) => (
                    <option key={s.season_number} value={s.season_number}>
                      {s.name || `Season ${s.season_number}`}
                    </option>
                  ))}
              </select>
            </div>

            <div className="mt-3 flex flex-col gap-2.5">
              {episodes === null
                ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[92px] rounded-2xl" />)
                : episodes.slice(0, 40).map((ep) => (
                    <a
                      key={ep.episode_number}
                      href={`#/watch/tv/${detail.id}/${season}/${ep.episode_number}`}
                      className="glass flex gap-3 rounded-2xl p-2.5 transition-colors hover:border-primary-main/50"
                    >
                      <div className="relative aspect-video w-[104px] shrink-0 overflow-hidden rounded-xl bg-ink-800 sm:w-[168px]">
                        {ep.still_path ? (
                          <img
                            src={img(ep.still_path, 'w300')}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                        <span className="badge absolute left-1.5 top-1.5">E{ep.episode_number}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.86rem] font-semibold text-white">
                          {ep.name || `Episode ${ep.episode_number}`}
                        </p>
                        <p className="text-[0.68rem] text-text-dim">
                          {ep.air_date || ''}
                          {ep.runtime ? ` · ${ep.runtime} min` : ''}
                        </p>
                        <p className="mt-1 line-clamp-2 text-[0.74rem] text-text-muted">{ep.overview || ''}</p>
                      </div>
                    </a>
                  ))}
            </div>
          </section>
        ) : null}

        {similarList.length > 0 ? (
          <CardRow
            title={type === 'tv' ? 'Related Series' : 'Similar Movies'}
            items={similarList.slice(0, 18).map((r) => {
              const it = toItem(r, type);
              return <PosterCard key={`sim-${it.media_type}-${it.id}`} item={it} />;
            })}
          />
        ) : null}

        {recList.length > 0 ? (
          <CardRow
            title="Recommended Titles"
            items={recList.slice(0, 18).map((r) => {
              const it = toItem(r, type);
              return <PosterCard key={`rec-${it.media_type}-${it.id}`} item={it} />;
            })}
          />
        ) : null}
      </div>

      {showTrailer && trailerKey ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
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
                title="Trailer"
                allow="autoplay; encrypted-media; fullscreen"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

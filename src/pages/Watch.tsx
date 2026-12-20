import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Film, Loader2, Play, RefreshCw, X } from 'lucide-react';
import { CardRow } from '../components/CardRow';
import { Player } from '../components/Player';
import { PosterCard } from '../components/PosterCard';
import { navigate } from '../lib/router';
import {
  audioLabel,
  expandSources,
  getResolverMeta,
  pickPreferredAudioKey,
  resolveSources,
  type Candidate,
  type Source,
} from '../lib/sources';
import { img, tmdb, toItem, type MediaType, type TmdbResult } from '../lib/tmdb';
import { history, langPreference, progress, toStored, type StoredItem } from '../lib/storage';
import { sendHeartbeat } from '../lib/telemetry';

interface WatchDetail {
  id: number;
  title?: string;
  name?: string;
  original_language?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  number_of_episodes?: number;
  seasons?: { season_number: number; name?: string; episode_count?: number }[];
  videos?: { results?: { key: string; site: string; type: string }[] };
  recommendations?: { results?: TmdbResult[] };
  similar?: { results?: TmdbResult[] };
}

interface WatchEpisode {
  episode_number: number;
  name?: string;
  still_path?: string | null;
  runtime?: number | null;
}

interface WatchProps {
  type: MediaType;
  id: number;
  season?: number;
  episode?: number;
}

function orderPlaylist(all: Source[], preferred: Source[], quality: string): Candidate[] {
  const chosen = preferred.slice().sort((a, b) => {
    if (quality === 'auto') {
      const aOk = a.height > 0 && a.height <= 1080 ? 0 : 1;
      const bOk = b.height > 0 && b.height <= 1080 ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      if (b.height !== a.height) return b.height - a.height;
    } else {
      const aMatch = String(a.height) === quality ? 0 : 1;
      const bMatch = String(b.height) === quality ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      if (b.height !== a.height) return b.height - a.height;
    }
    const av = a.verified === b.verified ? 0 : a.verified ? -1 : 1;
    if (av !== 0) return av;
    return (a.latency ?? 9999) - (b.latency ?? 9999);
  });
  const rest = all
    .filter((s) => !preferred.includes(s))
    .sort((a, b) => b.height - a.height || (a.latency ?? 9999) - (b.latency ?? 9999));
  return expandSources([...chosen, ...rest]);
}

export function Watch({ type, id, season, episode }: WatchProps) {
  const seasonNo = type === 'tv' ? season ?? 1 : undefined;
  const episodeNo = type === 'tv' ? episode ?? 1 : undefined;

  const [detail, setDetail] = useState<WatchDetail | null>(null);
  const [episodes, setEpisodes] = useState<WatchEpisode[]>([]);
  const [retryTick, setRetryTick] = useState(0);
  const [resolveState, setResolveState] = useState<{
    key: string;
    list: Source[];
    rateLimited: boolean;
    retryAfterSec: number;
  }>({ key: '', list: [], rateLimited: false, retryAfterSec: 0 });
  const [audioChoice, setAudioChoice] = useState<{ key: string; val: string }>({ key: '', val: '' });
  const [quality, setQuality] = useState('auto');
  const [idxState, setIdxState] = useState<{ key: string; idx: number; dead: boolean }>({ key: '', idx: 0, dead: false });
  const [autoRetries, setAutoRetries] = useState(0);
  const [showTrailer, setShowTrailer] = useState(false);
  const [initialResume] = useState(() => {
    const saved = progress.get(type, id, seasonNo, episodeNo);
    return saved && saved.dur > 0 && saved.pos > 10 && saved.pos < saved.dur - 25 ? saved.pos : 0;
  });
  const lastSaveRef = useRef(0);

  const reqKey = `${type}:${id}:${seasonNo ?? ''}:${episodeNo ?? ''}:${retryTick}`;
  const resolving = resolveState.key !== reqKey;
  const sources = resolving ? null : resolveState.list;
  const rateLimited = !resolving && resolveState.rateLimited;
  const retryAfterSec = resolveState.retryAfterSec;

  useEffect(() => {
    const ctrl = new AbortController();
    const path = type === 'movie' ? `/movie/${id}` : `/tv/${id}`;
    tmdb<WatchDetail>(path, { append_to_response: 'videos,recommendations,similar' }, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setDetail(d);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setDetail(null);
      });
    return () => ctrl.abort();
  }, [type, id]);

  useEffect(() => {
    if (type !== 'tv' || !seasonNo) return;
    const ctrl = new AbortController();
    tmdb<{ episodes?: WatchEpisode[] }>(`/tv/${id}/season/${seasonNo}`, {}, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setEpisodes(Array.isArray(d.episodes) ? d.episodes : []);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setEpisodes([]);
      });
    return () => ctrl.abort();
  }, [type, id, seasonNo]);

  useEffect(() => {
    const ctrl = new AbortController();
    resolveSources({ type, id, season: seasonNo, episode: episodeNo }, retryTick > 0, ctrl.signal)
      .then((list) => {
        if (ctrl.signal.aborted) return;
        const meta = getResolverMeta({ type, id, season: seasonNo, episode: episodeNo });
        setResolveState({
          key: reqKey,
          list,
          rateLimited: meta.rateLimited,
          retryAfterSec: meta.retryAfterSec,
        });
        if (list.length > 0) {
          setAudioChoice((prev) =>
            prev.key === reqKey
              ? prev
              : { key: reqKey, val: pickPreferredAudioKey(list, langPreference.get()) },
          );
        }
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setResolveState({ key: reqKey, list: [], rateLimited: false, retryAfterSec: 0 });
      });

    return () => ctrl.abort();
  }, [type, id, seasonNo, episodeNo, retryTick, reqKey]);

  const stored = useMemo<StoredItem | null>(() => {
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

  const audioOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    (sources || []).forEach((s) => {
      const key = `${s.provider}::${audioLabel(s)}`;
      if (!map.has(key)) map.set(key, { key, label: `${audioLabel(s)} · ${s.provider}` });
    });
    return Array.from(map.values());
  }, [sources]);

  const audioKey = useMemo(() => {
    if (!sources || sources.length === 0) return '';
    if (audioChoice.key === reqKey && audioOptions.some((o) => o.key === audioChoice.val)) {
      return audioChoice.val;
    }
    return audioOptions[0]?.key || '';
  }, [sources, audioChoice, reqKey, audioOptions]);

  const preferred = useMemo(
    () => (sources || []).filter((s) => `${s.provider}::${audioLabel(s)}` === audioKey),
    [sources, audioKey],
  );

  const qualityOptions = useMemo(
    () => Array.from(new Set(preferred.map((s) => s.height).filter((h) => h > 0))).sort((a, b) => b - a),
    [preferred],
  );

  const playlist = useMemo(
    () => orderPlaylist(sources || [], preferred, quality),
    [sources, preferred, quality],
  );

  const playlistKey = `${reqKey}|${audioKey}|${quality}`;
  const idx = idxState.key === playlistKey ? idxState.idx : 0;
  const dead = idxState.key === playlistKey ? idxState.dead : false;
  const active = playlist.length > 0 ? playlist[Math.min(idx, playlist.length - 1)] : null;

  useEffect(() => {
    if (!active || dead) return;
    const send = () => {
      void sendHeartbeat({
        mode: 'watching',
        mediaType: type,
        mediaId: id,
        title: detail?.title || detail?.name || `Title #${id}`,
        poster: detail?.poster_path ?? null,
        quality: active.quality,
        audio: active.audioName,
      });
    };
    send();
    const timer = window.setInterval(send, 15000);
    return () => window.clearInterval(timer);
  }, [active, dead, type, id, detail?.title, detail?.name, detail?.poster_path]);

  const handleProgress = useCallback(
    (pos: number, dur: number) => {
      if (!stored) return;
      const now = Date.now();
      if (now - lastSaveRef.current < 4000) return;
      lastSaveRef.current = now;
      progress.save(stored, pos, dur, seasonNo, episodeNo);
    },
    [stored, seasonNo, episodeNo],
  );

  const episodeCount =
    detail?.seasons?.find((s) => s.season_number === (seasonNo ?? -1))?.episode_count ??
    detail?.number_of_episodes ??
    0;

  const handleEnded = useCallback(() => {
    if (stored) {
      progress.save(stored, 1, 1, seasonNo, episodeNo);
    }
    if (type === 'tv' && episodeNo && episodeCount > episodeNo) {
      navigate(`/watch/tv/${id}/${seasonNo ?? 1}/${episodeNo + 1}`);
    }
  }, [stored, type, id, seasonNo, episodeNo, episodeCount]);

  const handlePlayError = useCallback(() => {
    if (idx + 1 < playlist.length) {
      setIdxState({ key: playlistKey, idx: idx + 1, dead: false });
      return;
    }
    if (autoRetries < 1 && !rateLimited) {
      setAutoRetries((n) => n + 1);
      setRetryTick((t) => t + 1);
      return;
    }
    setIdxState({ key: playlistKey, idx, dead: true });
  }, [idx, playlist.length, playlistKey, autoRetries, rateLimited]);

  const handleAudioGroup = useCallback(
    (val: string) => {
      setAudioChoice({ key: reqKey, val });
      setQuality('auto');
      setAutoRetries(0);
    },
    [reqKey],
  );

  const handleQuality = useCallback((next: string) => {
    setQuality(next);
    setAutoRetries(0);
  }, []);

  const handleResolve = useCallback(() => {
    setAutoRetries(0);
    setRetryTick((t) => t + 1);
  }, []);

  const title = detail?.title || detail?.name || 'Loading…';
  const subtitleText = type === 'tv' ? `Season ${seasonNo} · Episode ${episodeNo}` : 'Feature Film';
  const similar = (detail?.recommendations?.results || detail?.similar?.results || []).filter(
    (r) => r && r.id,
  );
  const trailerKey = useMemo(() => {
    const vids = detail?.videos?.results || [];
    const pick =
      vids.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      vids.find((v) => v.site === 'YouTube' && v.type === 'Teaser') ||
      vids.find((v) => v.site === 'YouTube');
    return pick ? pick.key : null;
  }, [detail]);

  return (
    <div className="pb-14">
      <div className="page-wrap pt-[calc(var(--header-h)+0.8rem)]">
        {!active || dead ? (
          <div className="flex items-center gap-3">
            <a href={`#/${type}/${id}`} className="icon-btn shrink-0" aria-label="Back to details">
              <ArrowLeft size={18} />
            </a>
            <div className="min-w-0">
              <p className="truncate text-[0.95rem] font-semibold text-white">{title}</p>
              <p className="truncate text-[0.7rem] text-text-dim">{subtitleText}</p>
            </div>
          </div>
        ) : null}

        <div className={active && !dead ? '' : 'mt-4'}>
          {resolving ? (
            <div className="player-shell flex aspect-video flex-col items-center justify-center gap-3">
              <Loader2 size={32} className="animate-spin text-primary-light" />
              <p className="text-[0.86rem] font-medium text-text-main">Loading stream…</p>
              <p className="text-[0.68rem] text-text-dim">Connecting to high-speed CDN mirrors</p>
            </div>
          ) : active && !dead ? (
            <Player
              src={active.url}
              kind={active.kind}
              poster={img(detail?.backdrop_path, 'w1280')}
              tracks={active.tracks}
              startAt={initialResume}
              onProgress={handleProgress}
              onEnded={handleEnded}
              onError={handlePlayError}
              title={title}
              subtitle={`${subtitleText} · ${active.audioName} · ${active.quality}`}
              onBack={() => navigate(`/${type}/${id}`)}
              audioGroups={audioOptions}
              audioKey={audioKey}
              onAudioGroup={handleAudioGroup}
              qualities={qualityOptions}
              quality={quality}
              onQuality={handleQuality}
              onResolve={handleResolve}
            />
          ) : (
            <div className="player-shell flex aspect-video flex-col items-center justify-center gap-3.5 px-6 text-center">
              <p className="fs-subheading text-white">
                {rateLimited ? 'Stream resolver cooling down' : 'No playable stream available right now'}
              </p>
              <p className="max-w-[460px] text-[0.8rem] text-text-muted">
                {rateLimited
                  ? `Upstream resolver is temporarily throttling requests (~${retryAfterSec || 45}s cooldown). Please wait a moment and tap Retry, or watch the official trailer below.`
                  : 'This title does not have an indexed stream on our current upstream resolver yet, or its mirror refused playback.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button type="button" className="btn btn-primary" onClick={handleResolve}>
                  <RefreshCw size={15} /> Retry Streams
                </button>
                {trailerKey ? (
                  <button type="button" className="btn btn-ghost" onClick={() => setShowTrailer(true)}>
                    <Film size={15} /> Watch Trailer
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Clean Active Stream Status Strip */}
        {sources && sources.length > 0 && active ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-[0.72rem] text-text-dim">
            <p>
              {`${active.audioName} · ${active.quality} · ${active.kind.toUpperCase()}`}
              {active.tracks.length > 0 ? ` · ${active.tracks.length} subtitles` : ''}
              {` · mirror ${Math.min(idx + 1, playlist.length)}/${playlist.length}`}
              {initialResume > 2 ? ' · resumed' : ''}
            </p>
            {type === 'tv' && episodeNo && episodeCount > episodeNo ? (
              <a
                href={`#/watch/tv/${id}/${seasonNo ?? 1}/${episodeNo + 1}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-semibold text-white hover:bg-white/15"
              >
                <Play size={12} fill="currentColor" /> Next Episode (E{episodeNo + 1})
              </a>
            ) : null}
          </div>
        ) : null}

        {/* Quick Season & Episode Selector for TV / Crunchyroll Anime */}
        {type === 'tv' && episodes.length > 0 ? (
          <section className="mt-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="shelf-title">Episodes · Season {seasonNo}</h2>
              {(detail?.seasons || []).filter((s) => s.season_number > 0).length > 1 ? (
                <select
                  aria-label="Season"
                  className="player-select"
                  value={seasonNo}
                  onChange={(e) => navigate(`/watch/tv/${id}/${e.target.value}/1`)}
                >
                  {(detail?.seasons || [])
                    .filter((s) => s.season_number > 0)
                    .map((s) => (
                      <option key={s.season_number} value={s.season_number}>
                        Season {s.season_number}
                      </option>
                    ))}
                </select>
              ) : null}
            </div>

            <div className="no-scrollbar mt-3 flex snap-x gap-3 overflow-x-auto pb-2">
              {episodes.map((ep) => {
                const isCurrent = ep.episode_number === episodeNo;
                return (
                  <a
                    key={ep.episode_number}
                    href={`#/watch/tv/${id}/${seasonNo ?? 1}/${ep.episode_number}`}
                    className={`group flex w-[210px] shrink-0 snap-start flex-col overflow-hidden rounded-xl border transition-all ${
                      isCurrent
                        ? 'border-primary-main bg-primary-main/15'
                        : 'border-white/[0.08] bg-white/[0.03] hover:border-white/25'
                    }`}
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-ink-800">
                      {ep.still_path ? (
                        <img
                          src={img(ep.still_path, 'w300')}
                          alt={ep.name || `Episode ${ep.episode_number}`}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : null}
                      <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 text-[0.65rem] font-bold text-white">
                        E{ep.episode_number}
                      </span>
                    </div>
                    <div className="p-2.5">
                      <p className="truncate text-[0.76rem] font-semibold text-white">
                        {ep.name || `Episode ${ep.episode_number}`}
                      </p>
                    </div>
                  </a>
                );
              })}
            </div>
          </section>
        ) : null}

        {similar.length > 0 ? (
          <CardRow
            title="More Like This"
            items={similar.slice(0, 18).map((r) => {
              const it = toItem(r, type);
              return <PosterCard key={`${it.media_type}-${it.id}`} item={it} />;
            })}
          />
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
                title={`${title} Trailer`}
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

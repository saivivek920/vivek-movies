import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { PosterCard } from '../components/PosterCard';
import { history, progress, useStorageTick, watchlist } from '../lib/storage';

type Tab = 'list' | 'continue' | 'history';

function formatMinutes(sec: number): string {
  const m = Math.max(0, Math.round(sec / 60));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

export function Library() {
  const [tab, setTab] = useState<Tab>('list');
  const tick = useStorageTick();
  void tick;

  const list = watchlist.all();
  const cont = progress.list().filter((p) => !p.completed && p.dur > 0 && p.pos > 5 && p.pos < p.dur - 15);
  const hist = history.all();

  return (
    <div className="page-wrap pt-[calc(var(--header-h)+3rem)] pb-14 lg:pt-[calc(var(--header-h)+1.2rem)]">
      <h1 className="fs-display text-white">My Library</h1>
      <p className="mt-1 text-[0.78rem] text-text-dim">
        Saved locally and synced automatically when signed into your Profile
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={tab === 'list' ? 'chip chip-active' : 'chip'} onClick={() => setTab('list')}>
          My List ({list.length})
        </button>
        <button
          type="button"
          className={tab === 'continue' ? 'chip chip-active' : 'chip'}
          onClick={() => setTab('continue')}
        >
          Continue Watching ({cont.length})
        </button>
        <button
          type="button"
          className={tab === 'history' ? 'chip chip-active' : 'chip'}
          onClick={() => setTab('history')}
        >
          Watch History ({hist.length})
        </button>
      </div>

      {tab === 'list' ? (
        list.length === 0 ? (
          <Empty text="Nothing saved yet. Tap “Add to My List” on any title to keep it here." />
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
            {list.map((it) => (
              <div key={`${it.media_type}-${it.id}`} className="flex flex-col">
                <PosterCard item={it} />
                <button
                  type="button"
                  onClick={() => watchlist.remove(it.id, it.media_type)}
                  className="mt-1.5 inline-flex items-center justify-center gap-1 text-[0.68rem] text-text-dim hover:text-brand-red"
                >
                  <Trash2 size={12} /> Remove
                </button>
              </div>
            ))}
          </div>
        )
      ) : null}

      {tab === 'continue' ? (
        cont.length === 0 ? (
          <Empty text="Nothing in progress. Start watching a title and resume from where you left off." />
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
            {cont.map((p) => {
              const href =
                p.item.media_type === 'tv'
                  ? `#/watch/tv/${p.item.id}/${p.season ?? 1}/${p.episode ?? 1}`
                  : `#/watch/movie/${p.item.id}`;
              return (
                <div key={`${p.item.media_type}-${p.item.id}-${p.season ?? 0}-${p.episode ?? 0}`}>
                  <PosterCard
                    item={p.item}
                    progressPct={p.dur > 0 ? (p.pos / p.dur) * 100 : 0}
                    badge={p.item.media_type === 'tv' && p.season != null ? `S${p.season} E${p.episode}` : undefined}
                  />
                  <p className="mt-1.5 truncate text-[0.66rem] text-text-dim">
                    {formatMinutes(p.pos)} / {formatMinutes(p.dur)}
                  </p>
                  <div className="mt-1.5 flex gap-1.5">
                    <a href={href} className="btn btn-primary flex-1 !px-2 !py-1.5 text-[0.72rem]">
                      Resume
                    </a>
                    <button
                      type="button"
                      aria-label="Remove progress"
                      onClick={() => progress.remove(p.item.media_type, p.item.id, p.season, p.episode)}
                      className="btn btn-ghost !px-2.5 !py-1.5 text-text-dim hover:text-brand-red"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : null}

      {tab === 'history' ? (
        hist.length === 0 ? (
          <Empty text="No watch history yet." />
        ) : (
          <>
            <div className="mt-5 flex items-center justify-between">
              <p className="text-[0.78rem] text-text-muted">{hist.length} titles viewed</p>
              <button
                type="button"
                className="text-[0.74rem] text-text-dim hover:text-brand-red"
                onClick={() => history.clear()}
              >
                Clear all history
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
              {hist.map((it) => (
                <div key={`${it.media_type}-${it.id}`} className="flex flex-col">
                  <PosterCard item={it} />
                  <button
                    type="button"
                    onClick={() => history.remove(it.id, it.media_type)}
                    className="mt-1.5 inline-flex items-center justify-center gap-1 text-[0.68rem] text-text-dim hover:text-brand-red"
                  >
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
              ))}
            </div>
          </>
        )
      ) : null}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="mt-8 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-8 text-center">
      <p className="text-[0.86rem] text-text-muted">{text}</p>
    </div>
  );
}

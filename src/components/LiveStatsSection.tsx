import { useEffect, useState } from 'react';
import { Activity, Eye, Flame, Radio, Tv } from 'lucide-react';
import { fetchLiveStats, type LiveStatsSnapshot } from '../lib/telemetry';
import { findPlatform, img } from '../lib/tmdb';

/**
 * Real-time viewer telemetry section backed strictly by live backend measurements.
 */
export function LiveStatsSection() {
  const [stats, setStats] = useState<LiveStatsSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchLiveStats().then((s) => {
        if (alive && s) setStats(s);
      });
    };
    load();
    const timer = window.setInterval(load, 10000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!stats) return null;

  return (
    <section className="page-wrap mt-10" aria-label="Real-Time Viewer Activity">
      <div className="glass rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="shelf-title">Real-Time VIVEK MOVIES Activity</h2>
            <p className="mt-1 text-[0.74rem] text-text-dim">
              Internal platform telemetry · Updated{' '}
              {new Date(stats.measuredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-[0.7rem] font-semibold text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            Live Server Stats
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <div className="flex items-center justify-between text-text-dim">
              <span className="text-[0.72rem] font-medium">Currently Watching</span>
              <Eye size={15} className="text-brand-red" />
            </div>
            <p className="mt-2 font-title text-[2rem] leading-none text-white tabular-nums">
              {stats.currentlyWatching.toLocaleString()}
            </p>
            <p className="mt-1 text-[0.66rem] text-text-dim">Active playback streams</p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <div className="flex items-center justify-between text-text-dim">
              <span className="text-[0.72rem] font-medium">Active Sessions</span>
              <Activity size={15} className="text-primary-light" />
            </div>
            <p className="mt-2 font-title text-[2rem] leading-none text-white tabular-nums">
              {stats.totalActiveSessions.toLocaleString()}
            </p>
            <p className="mt-1 text-[0.66rem] text-text-dim">Connected viewers now</p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <div className="flex items-center justify-between text-text-dim">
              <span className="text-[0.72rem] font-medium">Recorded Sessions</span>
              <Radio size={15} className="text-accent-main" />
            </div>
            <p className="mt-2 font-title text-[2rem] leading-none text-white tabular-nums">
              {stats.totalSessionsStarted.toLocaleString()}
            </p>
            <p className="mt-1 text-[0.66rem] text-text-dim">Measured since server start</p>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4">
            <div className="flex items-center justify-between text-text-dim">
              <span className="text-[0.72rem] font-medium">Top Platform</span>
              <Tv size={15} className="text-emerald-300" />
            </div>
            {stats.popularPlatforms.length > 0 ? (
              (() => {
                const top = stats.popularPlatforms[0];
                const plat = findPlatform(top.slug);
                return (
                  <>
                    <p className="mt-2 truncate font-title text-[1.6rem] leading-none text-white">
                      {plat?.name || top.slug}
                    </p>
                    <p className="mt-1 text-[0.66rem] text-text-dim">
                      {top.visits.toLocaleString()} catalog visits
                    </p>
                  </>
                );
              })()
            ) : (
              <>
                <p className="mt-2 font-title text-[1.5rem] leading-none text-white">Exploring</p>
                <p className="mt-1 text-[0.66rem] text-text-dim">Click any OTT hub to track</p>
              </>
            )}
          </div>
        </div>

        {stats.mostWatched.length > 0 ? (
          <div className="mt-4 border-t border-white/[0.07] pt-4">
            <p className="mb-2.5 flex items-center gap-1.5 text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-text-muted">
              <Flame size={13} className="text-accent-main" /> Most Watched Right Here
            </p>
            <div className="flex flex-wrap gap-2.5">
              {stats.mostWatched.slice(0, 6).map((item) => (
                <a
                  key={`${item.mediaType}-${item.mediaId}`}
                  href={`#/${item.mediaType}/${item.mediaId}`}
                  className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 transition-colors hover:border-primary-main/50 hover:bg-white/[0.07]"
                >
                  {item.poster ? (
                    <img
                      src={img(item.poster, 'w92')}
                      alt=""
                      className="h-9 w-6 rounded object-cover"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <p className="max-w-[160px] truncate text-[0.76rem] font-semibold text-white">
                      {item.title}
                    </p>
                    <p className="text-[0.64rem] text-text-dim">
                      {item.views} {item.views === 1 ? 'play' : 'plays'}
                      {item.activeViewers > 0 ? ` · ${item.activeViewers} watching` : ''}
                    </p>
                  </div>
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

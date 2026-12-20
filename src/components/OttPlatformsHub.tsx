import { Crown } from 'lucide-react';
import { PLATFORMS } from '../lib/tmdb';
import { trackPlatformVisit } from '../lib/telemetry';
import { PlatformEmblem } from './PlatformEmblem';

/**
 * Frosted glassmorphism OTT entertainment strip matching the VIVEK MOVIES visual reference.
 * Clicking any provider opens its dedicated real-time catalog experience (#/platform/:slug).
 */
export function OttPlatformsHub() {
  return (
    <section className="page-wrap relative z-10 mt-6 sm:mt-8" aria-label="OTT Streaming Platforms">
      <div className="glass rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-title text-[1.22rem] tracking-[0.06em] text-white sm:text-[1.35rem]">
            <Crown size={18} className="text-accent-main" fill="currentColor" />
            OTT Platforms
          </h2>
          <a
            href="#/platforms"
            className="text-[0.76rem] font-semibold text-white/75 transition-colors hover:text-white"
          >
            Explore All →
          </a>
        </div>

        <div className="no-scrollbar mt-3.5 flex snap-x gap-3 overflow-x-auto pb-1 lg:grid lg:grid-cols-8 lg:overflow-visible">
          {PLATFORMS.map((p) => (
            <a
              key={p.slug}
              href={`#/platform/${p.slug}`}
              onClick={() => trackPlatformVisit(p.slug)}
              className="group relative flex w-[132px] shrink-0 snap-start flex-col items-center justify-center overflow-hidden rounded-xl border border-white/[0.11] bg-white/[0.045] px-3 py-4 backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:border-white/30 hover:bg-white/[0.09] lg:w-auto"
              style={{
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12), 0 10px 26px rgba(0,0,0,0.45)',
              }}
            >
              <div
                className="pointer-events-none absolute inset-0 opacity-20 transition-opacity duration-300 group-hover:opacity-45"
                style={{ background: `radial-gradient(circle at 50% 35%, ${p.tint}, transparent 72%)` }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] opacity-60"
                style={{ background: `linear-gradient(90deg, transparent, ${p.tint}, transparent)` }}
              />

              <div className="relative flex h-11 items-center justify-center transition-transform duration-300 group-hover:scale-110">
                <PlatformEmblem slug={p.slug} />
              </div>

              <p className="relative mt-2.5 truncate text-[0.76rem] font-semibold text-white/90 group-hover:text-white">
                {p.name === 'Amazon Prime Video' ? 'Prime Video' : p.name}
              </p>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

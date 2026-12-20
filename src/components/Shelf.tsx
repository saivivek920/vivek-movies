import { useEffect, useRef, useState } from 'react';
import { fetchShelfPage, peekShelfPage, toItem, type Item, type ShelfDef } from '../lib/tmdb';
import { CardRow } from './CardRow';
import { PosterCard } from './PosterCard';

interface ShelfProps {
  def: ShelfDef;
  seeAllHref?: string;
  limit?: number;
  langOverride?: string;
}

function mapShelf(results: unknown[] | undefined, fallbackType?: 'movie' | 'tv'): Item[] {
  if (!Array.isArray(results)) return [];
  return (results as Parameters<typeof toItem>[0][])
    .filter((r) => r && r.id && (r as { media_type?: string }).media_type !== 'person')
    .map((r) => toItem(r, fallbackType));
}

export function Shelf({ def, seeAllHref, limit = 18, langOverride }: ShelfProps) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const reqKey = `${def.key}|${langOverride || ''}`;
  const [state, setState] = useState<{ key: string; items: Item[] | null; failed: boolean }>(() => {
    const cached = peekShelfPage(def, 1, langOverride);
    return cached
      ? { key: reqKey, items: mapShelf(cached.results, def.type), failed: false }
      : { key: '', items: null, failed: false };
  });

  useEffect(() => {
    const cached = peekShelfPage(def, 1, langOverride);
    if (cached) return;

    const el = anchorRef.current;
    if (!el) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const data = await fetchShelfPage(def, 1, langOverride, ctrl.signal);
        if (!ctrl.signal.aborted) {
          setState({ key: reqKey, items: mapShelf(data.results, def.type), failed: false });
        }
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return;
        if (!ctrl.signal.aborted) setState({ key: reqKey, items: [], failed: true });
      }
    };

    if (!('IntersectionObserver' in window)) {
      void load();
      return () => ctrl.abort();
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          timer = setTimeout(() => void load(), 30);
        }
      },
      { rootMargin: '500px 0px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [def, langOverride, reqKey]);

  const items = state.key === reqKey ? state.items : peekShelfPage(def, 1, langOverride) ? mapShelf(peekShelfPage(def, 1, langOverride)!.results, def.type) : null;
  const failed = state.key === reqKey && state.failed;

  if (failed) return null;
  if (items && items.length === 0) return null;

  const ranked = def.key === 'top-10-today';
  const maxCards = ranked ? Math.min(10, limit) : limit;
  const cards =
    items === null
      ? Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="skeleton aspect-[2/3] w-full rounded-2xl" />
        ))
      : items
          .slice(0, maxCards)
          .map((it, idx) => (
            <PosterCard
              key={`${it.media_type}-${it.id}`}
              item={it}
              rank={ranked ? idx + 1 : undefined}
            />
          ));

  return (
    <div ref={anchorRef}>
      <CardRow
        title={def.title}
        subtitle={def.subtitle}
        items={cards}
        seeAllHref={seeAllHref || def.seeAll}
        ranked={ranked}
      />
    </div>
  );
}

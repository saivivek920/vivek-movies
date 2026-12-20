import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CardRowProps {
  title: string;
  subtitle?: string;
  items: ReactNode[];
  seeAllHref?: string;
  ranked?: boolean;
  wide?: boolean;
}

export function CardRow({ title, subtitle, items, seeAllHref, ranked = false, wide = false }: CardRowProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  if (items.length === 0) return null;

  const scrollBy = (dir: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <section className="mt-8 sm:mt-11">
      <div className="page-wrap flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="shelf-title">{title}</h2>
          {subtitle ? <p className="mt-0.5 truncate text-[0.74rem] text-text-dim">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {seeAllHref ? (
            <a
              href={seeAllHref}
              className="text-[0.74rem] font-semibold text-text-muted transition-colors hover:text-white"
            >
              See All →
            </a>
          ) : null}
          <button
            type="button"
            aria-label="Scroll left"
            onClick={() => scrollBy(-1)}
            className="hidden h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-colors hover:bg-white/15 sm:inline-flex"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="Scroll right"
            onClick={() => scrollBy(1)}
            className="hidden h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-colors hover:bg-white/15 sm:inline-flex"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="no-scrollbar mt-3.5 flex snap-x snap-mandatory gap-3 overflow-x-auto px-[var(--section-px)] pb-3 sm:gap-4"
      >
        {items.map((node, i) => (
          <div
            key={i}
            className={`shrink-0 snap-start ${
              wide
                ? 'w-[228px] sm:w-[264px] md:w-[288px]'
                : ranked
                  ? 'w-[152px] sm:w-[176px] md:w-[196px]'
                  : 'w-[130px] sm:w-[156px] md:w-[176px]'
            }`}
          >
            {node}
          </div>
        ))}
      </div>
    </section>
  );
}

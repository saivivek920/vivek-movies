import { Home, Layers, Library, Radio, Search } from 'lucide-react';

const TABS = [
  { label: 'Home', href: '#/', icon: Home },
  { label: 'OTT Hubs', href: '#/platforms', icon: Layers },
  { label: 'Search', href: '#/search', icon: Search },
  { label: 'Live TV', href: '#/live', icon: Radio },
  { label: 'My List', href: '#/library', icon: Library },
];

export function BottomNav({ active }: { active: string }) {
  return (
    <nav
      className="pb-safe fixed inset-x-0 bottom-0 z-50 border-t border-white/[0.08] bg-ink-950/92 backdrop-blur-2xl lg:hidden"
      aria-label="Mobile navigation"
    >
      <div className="grid grid-cols-5">
        {TABS.map((t) => {
          const Icon = t.icon;
          const on = active === t.href;
          return (
            <a
              key={t.href}
              href={t.href}
              className={
                on
                  ? 'flex h-[var(--bottom-nav-h)] flex-col items-center justify-center gap-1 text-[#ff3b4e]'
                  : 'flex h-[var(--bottom-nav-h)] flex-col items-center justify-center gap-1 text-text-dim hover:text-white'
              }
            >
              <Icon size={19} />
              <span className="text-[0.62rem] font-medium">{t.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

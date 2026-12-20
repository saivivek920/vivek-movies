import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Bell, Globe, Search, User } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ProfileModal } from './ProfileModal';
import { navigate } from '../lib/router';
import { LANGUAGES } from '../lib/tmdb';
import { authSession, langPreference, useStorageTick, type UserProfile } from '../lib/storage';

const NAV = [
  { label: 'Home', href: '#/', match: (p: string) => p === '/' },
  { label: 'Movies', href: '#/browse?type=movie', match: (p: string, q: string) => p === '/browse' && q.includes('type=movie') },
  { label: 'Series', href: '#/browse?type=tv', match: (p: string, q: string) => p === '/browse' && q.includes('type=tv') && !q.includes('genre=16') },
  { label: 'Anime', href: '#/browse?type=tv&genre=16&lang=ja', match: (_p: string, q: string) => q.includes('genre=16') },
  { label: 'OTT Platforms', href: '#/platforms', match: (p: string) => p.startsWith('/platform') },
  { label: 'Trending', href: '#/browse?sort=popularity', match: (_p: string, q: string) => q.includes('sort=popularity') },
  { label: 'My List', href: '#/library', match: (p: string) => p === '/library' },
];

interface HeaderProps {
  currentPath?: string;
  currentQuery?: string;
}

export function Header({ currentPath = '/', currentQuery = '' }: HeaderProps) {
  const [scrolled, setScrolled] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [user, setUser] = useState<UserProfile | null>(() => authSession.current());
  const tick = useStorageTick();
  void tick;

  const lang = langPreference.get();
  const isWatchScreen = currentPath.startsWith('/watch') || (currentPath.startsWith('/live/') && currentPath.length > 6);

  useEffect(() => {
    const onScroll = () => {
      const next = window.scrollY > 24;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    void authSession.hydrate().then((u) => setUser(u));
  }, []);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = navSearch.trim();
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-colors duration-200 ${
          scrolled
            ? 'border-b border-white/[0.08] bg-[#050508]/95 backdrop-blur-xl shadow-[0_8px_28px_rgba(0,0,0,0.65)]'
            : 'bg-gradient-to-b from-[#050508]/95 via-[#050508]/60 to-transparent'
        }`}
      >
        <div className="page-wrap flex h-[var(--header-h)] items-center justify-between gap-2.5">
          <a href="#/" className="shrink-0" aria-label="VIVEK MOVIES home">
            <BrandLogo showPowered />
          </a>

          {/* Tablet Landscape + Desktop Navigation (1024px+) */}
          <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Primary navigation">
            {NAV.map((n) => {
              const active = n.match(currentPath, currentQuery);
              return (
                <a
                  key={n.label}
                  href={n.href}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[0.78rem] font-semibold transition-colors xl:px-3 xl:text-[0.8rem] ${
                    active
                      ? 'bg-[#e50914] text-white shadow-[0_4px_18px_rgba(229,9,20,0.45)]'
                      : 'text-white/75 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  {n.label}
                </a>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <form
              onSubmit={handleSearchSubmit}
              className="hidden items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 transition-colors focus-within:border-[#e50914]/60 md:flex"
            >
              <Search size={14} className="shrink-0 text-white/60" />
              <input
                type="search"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Search movies, shows..."
                aria-label="Quick search"
                className="w-[130px] bg-transparent text-[0.75rem] text-white outline-none placeholder:text-white/45 xl:w-[180px]"
              />
            </form>

            <a href="#/search" className="icon-btn min-h-[40px] min-w-[40px] md:hidden" aria-label="Search">
              <Search size={17} />
            </a>

            <label className="hidden items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1.5 text-[0.74rem] text-white sm:inline-flex">
              <Globe size={13} className="text-white/75" />
              <select
                aria-label="Preferred language"
                value={lang}
                onChange={(e) => langPreference.set(e.target.value)}
                className="cursor-pointer bg-transparent text-[0.74rem] font-semibold uppercase text-white outline-none"
              >
                <option value="" className="bg-ink-900">ALL</option>
                {LANGUAGES.slice(0, 8).map((l) => (
                  <option key={l.code} value={l.code} className="bg-ink-900">
                    {l.code.toUpperCase()} · {l.name}
                  </option>
                ))}
              </select>
            </label>

            <a href="#/live" className="icon-btn hidden sm:inline-flex" aria-label="Live TV" title="Live TV">
              <Bell size={16} />
            </a>

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-2.5 text-[0.74rem] font-semibold transition-colors ${
                user
                  ? 'border-[#e50914]/60 bg-[#e50914]/20 text-white'
                  : 'border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.16]'
              }`}
              aria-label="Profile"
            >
              <User size={15} />
              <span className="hidden sm:inline max-w-[78px] truncate">
                {user ? user.displayName : 'Profile'}
              </span>
            </button>
          </div>
        </div>

        {/* Dedicated Touch-First Mobile Category Strip (< 1024px, hidden in player screens) */}
        {!isWatchScreen ? (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.06] bg-[#050508]/90 px-3 py-2 lg:hidden">
            {NAV.slice(1).map((n) => {
              const active = n.match(currentPath, currentQuery);
              return (
                <a
                  key={`m-${n.label}`}
                  href={n.href}
                  className={`shrink-0 rounded-full border px-3 py-1 text-[0.72rem] font-semibold transition-colors ${
                    active
                      ? 'border-[#e50914] bg-[#e50914] text-white'
                      : 'border-white/12 bg-white/[0.05] text-white/80 hover:text-white'
                  }`}
                >
                  {n.label}
                </a>
              );
            })}
          </div>
        ) : null}
      </header>

      <ProfileModal
        open={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onAuthChange={(next) => setUser(next)}
      />
    </>
  );
}

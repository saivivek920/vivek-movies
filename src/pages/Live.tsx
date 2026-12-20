import { useEffect, useMemo, useState } from 'react';
import { Loader2, Radio, Search as SearchIcon } from 'lucide-react';
import { ChannelCard } from '../components/ChannelCard';
import { groupCounts, loadChannels, type Channel } from '../lib/live';

interface LiveProps {
  query: URLSearchParams;
}

export function Live({ query }: LiveProps) {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [bucket, setBucket] = useState(query.get('bucket') || 'All');
  const [lang, setLang] = useState('All');
  const [term, setTerm] = useState('');

  useEffect(() => {
    let alive = true;
    loadChannels()
      .then((list) => {
        if (alive) setChannels(list);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const buckets = useMemo(() => (channels ? groupCounts(channels) : []), [channels]);

  const languages = useMemo(() => {
    if (!channels) return [];
    const counts = new Map<string, number>();
    channels.forEach((c) => counts.set(c.lang, (counts.get(c.lang) || 0) + 1));
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
  }, [channels]);

  const filtered = useMemo(() => {
    if (!channels) return [];
    const q = term.trim().toLowerCase();
    return channels.filter((c) => {
      if (bucket !== 'All' && c.bucket !== bucket) return false;
      if (lang !== 'All' && c.lang !== lang) return false;
      if (q && !`${c.name} ${c.cat} ${c.bucket} ${c.lang}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, bucket, lang, term]);

  return (
    <div className="page-wrap pb-16 pt-[calc(var(--header-h)+3rem)] lg:pt-[calc(var(--header-h)+1.2rem)]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 font-title text-[1.7rem] tracking-[0.06em] text-white">
            <Radio size={20} className="text-brand-red" /> Live TV
          </h1>
          <p className="mt-1 text-[0.76rem] text-text-dim">
            {channels ? `${channels.length} free-to-air channels · News, Sports, Movies, Devotional and more` : 'Loading the channel line-up…'}
          </p>
        </div>
        <label className="glass flex w-full items-center gap-2 rounded-full px-3.5 py-2 sm:w-[300px]">
          <SearchIcon size={15} className="shrink-0 text-text-dim" />
          <input
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Search channels"
            aria-label="Search live channels"
            className="w-full bg-transparent text-[0.82rem] text-white outline-none placeholder:text-text-dim"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setBucket('All')}
          className={
            bucket === 'All'
              ? 'rounded-full bg-brand-red px-3.5 py-1.5 text-[0.74rem] font-semibold text-white'
              : 'rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-[0.74rem] text-text-muted transition-colors hover:text-white'
          }
        >
          All
        </button>
        {buckets.map((b) => (
          <button
            key={b.bucket}
            type="button"
            onClick={() => setBucket(b.bucket)}
            className={
              bucket === b.bucket
                ? 'rounded-full bg-brand-red px-3.5 py-1.5 text-[0.74rem] font-semibold text-white'
                : 'rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-[0.74rem] text-text-muted transition-colors hover:text-white'
            }
          >
            {b.bucket} <span className="text-[0.64rem] opacity-70">{b.count}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex items-center gap-2.5">
        <span className="text-[0.64rem] uppercase tracking-[0.2em] text-text-dim">Language</span>
        <select aria-label="Channel language" className="player-select" value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="All">All languages</option>
          {languages.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <span className="text-[0.7rem] text-text-dim">{filtered.length} channels</span>
      </div>

      {failed ? (
        <p className="mt-10 text-center text-[0.85rem] text-brand-red">The channel list could not be loaded.</p>
      ) : channels === null ? (
        <div className="mt-16 flex items-center justify-center gap-2 text-text-muted">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-[0.82rem]">Loading channels…</span>
        </div>
      ) : filtered.length === 0 ? (
        <p className="mt-12 text-center text-[0.85rem] text-text-muted">No channels match that filter.</p>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-6">
          {filtered.map((c) => (
            <ChannelCard key={c.id} channel={c} />
          ))}
        </div>
      )}
    </div>
  );
}

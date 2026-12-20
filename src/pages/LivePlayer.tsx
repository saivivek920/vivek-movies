import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Radio, RefreshCw } from 'lucide-react';
import { CardRow } from '../components/CardRow';
import { ChannelCard } from '../components/ChannelCard';
import { Player } from '../components/Player';
import { navigate } from '../lib/router';
import { channelInitials, loadChannels, type Channel } from '../lib/live';

interface LivePlayerProps {
  id: string;
}

export function LivePlayer({ id }: LivePlayerProps) {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [playState, setPlayState] = useState<{ id: string; idx: number; dead: boolean }>({
    id,
    idx: 0,
    dead: false,
  });

  useEffect(() => {
    let alive = true;
    loadChannels()
      .then((list) => {
        if (alive) setChannels(list);
      })
      .catch(() => {
        if (alive) setChannels([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const channel = useMemo(
    () => (channels || []).find((c) => c.id === id) || null,
    [channels, id],
  );
  const urls = channel?.urls ?? [];
  const idx = playState.id === id ? playState.idx : 0;
  const dead = playState.id === id ? playState.dead : false;

  const handleError = useCallback(() => {
    if (idx + 1 < urls.length) {
      setPlayState({ id, idx: idx + 1, dead: false });
      return;
    }
    setPlayState({ id, idx, dead: true });
  }, [id, idx, urls.length]);

  const related = useMemo(() => {
    if (!channels || !channel) return [];
    const same = channels.filter((c) => c.bucket === channel.bucket && c.id !== channel.id);
    const others = channels.filter((c) => c.bucket !== channel.bucket && c.id !== channel.id);
    return [...same, ...others].slice(0, 16);
  }, [channels, channel]);

  const nextChannel = useMemo(() => {
    if (!channels || !channel) return null;
    const i = channels.findIndex((c) => c.id === channel.id);
    if (i === -1) return null;
    return channels[(i + 1) % channels.length];
  }, [channels, channel]);

  return (
    <div className="pb-14">
      <div className="page-wrap pt-[calc(var(--header-h)+0.8rem)]">
        <div className="flex items-center gap-3">
          <a href="#/live" className="icon-btn shrink-0" aria-label="Back to Live TV">
            <ArrowLeft size={18} />
          </a>
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-900">
              {channel?.logo ? (
                <img src={channel.logo} alt={channel.name} className="h-full w-full object-contain p-1" />
              ) : (
                <span className="font-title text-[0.8rem] tracking-[0.14em] text-text-muted">
                  {channel ? channelInitials(channel.name) : 'TV'}
                </span>
              )}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[0.95rem] font-semibold text-white">{channel?.name || 'Loading…'}</p>
              <p className="truncate text-[0.7rem] text-text-dim">
                {channel ? `${channel.bucket} · ${channel.lang} · Live` : 'Channel'}
              </p>
            </div>
          </div>
          {nextChannel ? (
            <button
              type="button"
              className="btn btn-ghost hidden shrink-0 !px-3 !py-1.5 sm:inline-flex"
              onClick={() => navigate(`/live/${encodeURIComponent(nextChannel.id)}`)}
            >
              Next channel
            </button>
          ) : null}
        </div>

        <div className="mt-4">
          {channels === null ? (
            <div className="player-shell flex aspect-video flex-col items-center justify-center gap-3">
              <Loader2 size={30} className="animate-spin text-primary-light" />
              <p className="text-[0.82rem] text-text-muted">Tuning in…</p>
            </div>
          ) : channel && urls.length > 0 && !dead ? (
            <Player
              key={`${channel.id}-${urls[idx]}`}
              src={urls[idx]}
              kind="hls"
              tracks={[]}
              onError={handleError}
            />
          ) : (
            <div className="player-shell flex aspect-video flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="fs-subheading text-white">Channel is not broadcasting right now</p>
              <p className="max-w-[440px] text-[0.8rem] text-text-muted">
                Every stream we had for this channel refused to load. Try again in a moment or pick another channel.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setPlayState({ id, idx: 0, dead: false })}
                >
                  <RefreshCw size={15} /> Try again
                </button>
                <a href="#/live" className="btn btn-ghost">
                  <Radio size={15} /> All channels
                </a>
              </div>
            </div>
          )}
        </div>

        {channel && urls.length > 1 && !dead ? (
          <p className="mt-2 text-[0.7rem] text-text-dim">
            Live stream {idx + 1} of {urls.length}
          </p>
        ) : null}

        {related.length > 0 ? (
          <CardRow
            title="More channels"
            seeAllHref="#/live"
            items={related.map((c) => (
              <ChannelCard key={c.id} channel={c} compact />
            ))}
          />
        ) : null}
      </div>
    </div>
  );
}

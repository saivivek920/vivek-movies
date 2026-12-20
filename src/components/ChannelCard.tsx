import { useState } from 'react';
import { channelInitials, type Channel } from '../lib/live';

interface ChannelCardProps {
  channel: Channel;
  compact?: boolean;
}

export function ChannelCard({ channel, compact = false }: ChannelCardProps) {
  const [broken, setBroken] = useState(false);

  return (
    <a
      href={`#/live/${encodeURIComponent(channel.id)}`}
      className={
        compact
          ? 'group flex w-[136px] shrink-0 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.03] p-2.5 transition-colors hover:border-primary-main/50 hover:bg-white/[0.06]'
          : 'group flex flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3 transition-colors hover:border-primary-main/50 hover:bg-white/[0.06]'
      }
      title={channel.name}
    >
      <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl bg-ink-900">
        {channel.logo && !broken ? (
          <img
            src={channel.logo}
            alt={channel.name}
            loading="lazy"
            className="h-full w-full object-contain p-1.5 transition-transform duration-300 group-hover:scale-[1.04]"
            onError={() => setBroken(true)}
          />
        ) : (
          <span className="font-title text-[1.1rem] tracking-[0.18em] text-text-muted">
            {channelInitials(channel.name)}
          </span>
        )}
        <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-brand-red/90 px-1.5 py-0.5 text-[0.52rem] font-bold uppercase tracking-[0.12em] text-white">
          <span className="h-1 w-1 rounded-full bg-white" /> live
        </span>
      </span>
      <span className={`mt-2 truncate font-semibold text-white ${compact ? 'text-[0.76rem]' : 'text-[0.82rem]'}`}>
        {channel.name}
      </span>
      <span className="truncate text-[0.62rem] text-text-dim">
        {channel.bucket} · {channel.lang}
      </span>
    </a>
  );
}

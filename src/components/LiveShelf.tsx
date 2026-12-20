import { useEffect, useState } from 'react';
import { loadChannels, type Channel } from '../lib/live';
import { CardRow } from './CardRow';
import { ChannelCard } from './ChannelCard';

const MIX = ['Sports', 'News', 'Movies', 'Entertainment', 'Music'];

function pick(list: Channel[]): Channel[] {
  const out: Channel[] = [];
  const seen = new Set<string>();
  MIX.forEach((bucket) => {
    list
      .filter((c) => c.bucket === bucket && c.logo && !seen.has(c.id))
      .slice(0, 20)
      .forEach((c) => {
        if (out.length >= 16) return;
        seen.add(c.id);
        out.push(c);
      });
  });
  return out;
}

export function LiveShelf() {
  const [items, setItems] = useState<Channel[] | null>(null);

  useEffect(() => {
    let alive = true;
    loadChannels()
      .then((list) => {
        if (alive) setItems(pick(list));
      })
      .catch(() => {
        if (alive) setItems([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <div className="mt-6">
      <CardRow
        title="Live TV"
        seeAllHref="#/live"
        items={items.map((c) => (
          <ChannelCard key={c.id} channel={c} compact />
        ))}
      />
    </div>
  );
}

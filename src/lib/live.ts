export interface Channel {
  id: string;
  name: string;
  cat: string;
  bucket: string;
  lang: string;
  logo: string;
  urls: string[];
}

let cache: Channel[] | null = null;
let inflight: Promise<Channel[]> | null = null;

/** The channel catalogue ships as a static JSON asset, so it is fetched once per session. */
export async function loadChannels(): Promise<Channel[]> {
  if (cache) return cache;
  if (inflight) return inflight;
  inflight = fetch('/data/live.json')
    .then((res) => {
      if (!res.ok) throw new Error(`live catalogue ${res.status}`);
      return res.json() as Promise<Channel[]>;
    })
    .then((list) => {
      cache = Array.isArray(list) ? list : [];
      inflight = null;
      return cache;
    })
    .catch((err) => {
      inflight = null;
      throw err;
    });
  return inflight;
}

export function groupCounts(list: Channel[]): { bucket: string; count: number }[] {
  const counts = new Map<string, number>();
  list.forEach((c) => {
    const b = c.bucket || 'General';
    counts.set(b, (counts.get(b) || 0) + 1);
  });
  return Array.from(counts.entries())
    .map(([bucket, count]) => ({ bucket, count }))
    .sort((a, b) => b.count - a.count);
}

export function channelInitials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/);
  if (words.length === 0) return 'TV';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

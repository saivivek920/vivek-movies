export interface Track {
  label: string;
  lang: string;
  url: string;
}

export interface Source {
  id: string;
  provider: string;
  label: string;
  quality: string;
  height: number;
  kind: 'mp4' | 'hls';
  url: string;
  /** Extra mirror URLs for the same rendition — used when the primary URL fails. */
  alt: string[];
  tracks: Track[];
  verified: boolean;
  latency: number | null;
}

export interface ResolveArgs {
  type: 'movie' | 'tv';
  id: number;
  season?: number;
  episode?: number;
  title?: string;
}

interface RawSource {
  id?: unknown;
  label?: unknown;
  scraperName?: unknown;
  quality?: unknown;
  type?: unknown;
  url?: unknown;
  mirrors?: unknown;
  verified?: unknown;
  latencyMs?: unknown;
  tracks?: unknown;
}

interface RawPayload {
  sources?: unknown;
  source?: unknown;
  found?: unknown;
}

const UPSTREAM = 'https://embed.reelsdownload.online';

function absUrl(u: string): string {
  return u.startsWith('/') ? `${UPSTREAM}${u}` : u;
}

function heightFromQuality(q: string): number {
  const m = q.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/4k|uhd/i.test(q)) return 2160;
  return 0;
}

function kindOf(url: string, type: unknown): 'mp4' | 'hls' {
  if (type === 'hls' || /\.m3u8(\?|$)/i.test(url)) return 'hls';
  return 'mp4';
}

function readSource(raw: unknown, provider: string, out: Source[]): void {
  if (!raw || typeof raw !== 'object') return;
  const src = raw as RawSource;
  const rawUrl = typeof src.url === 'string' ? src.url : '';
  if (!rawUrl) return;
  const url = absUrl(rawUrl);
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) return;

  const alt: string[] = [];
  if (Array.isArray(src.mirrors)) {
    src.mirrors.forEach((m) => {
      const s = typeof m === 'string' ? absUrl(m) : '';
      if (s && (/^https?:\/\//i.test(s) || s.startsWith('/')) && s !== url && !alt.includes(s)) {
        alt.push(s);
      }
    });
  }

  const tracks: Track[] = [];
  if (Array.isArray(src.tracks)) {
    src.tracks.forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      const t = entry as { label?: unknown; lang?: unknown; url?: unknown };
      if (typeof t.url !== 'string') return;
      tracks.push({
        label: typeof t.label === 'string' ? t.label : typeof t.lang === 'string' ? t.lang : 'Subtitle',
        lang: typeof t.lang === 'string' ? t.lang : 'en',
        url: absUrl(t.url),
      });
    });
  }

  const quality = typeof src.quality === 'string' ? src.quality : '';
  const height = heightFromQuality(quality);

  out.push({
    id: typeof src.id === 'string' ? src.id : `${provider}-${out.length}`,
    provider,
    label:
      typeof src.label === 'string' && src.label
        ? src.label
        : typeof src.scraperName === 'string' && src.scraperName
          ? src.scraperName
          : provider,
    quality: quality || (height ? `${height}p` : 'HD'),
    height,
    kind: kindOf(url, src.type),
    url,
    alt,
    tracks,
    verified: src.verified === true,
    latency: typeof src.latencyMs === 'number' ? src.latencyMs : null,
  });
}

function readPayload(obj: unknown, provider: string, out: Source[]): void {
  if (!obj || typeof obj !== 'object') return;
  const payload = obj as RawPayload;
  if (Array.isArray(payload.sources)) payload.sources.forEach((s) => readSource(s, provider, out));
  if (payload.source) readSource(payload.source, provider, out);
}

function collectPayload(text: string, provider: string, out: Source[]): void {
  const body = text.trim();
  if (!body) return;
  try {
    readPayload(JSON.parse(body) as unknown, provider, out);
    return;
  } catch {
    // Fall through to NDJSON parsing
  }
  body.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') return;
    try {
      readPayload(JSON.parse(trimmed) as unknown, provider, out);
    } catch {
      // Ignore malformed stream lines
    }
  });
}

interface Job {
  prefix: string;
  name: string;
}

export interface ResolverMeta {
  rateLimited: boolean;
  retryAfterSec: number;
}

const metaByKey = new Map<string, ResolverMeta>();

export function getResolverMeta(args: ResolveArgs): ResolverMeta {
  const base: Record<string, string> = { type: args.type, tmdb_id: String(args.id) };
  if (args.type === 'tv') {
    base.season = String(args.season ?? 1);
    base.episode = String(args.episode ?? 1);
  }
  return metaByKey.get(JSON.stringify(base)) ?? { rateLimited: false, retryAfterSec: 0 };
}

export function peekCachedSources(args: ResolveArgs): Source[] | null {
  const base: Record<string, string> = { type: args.type, tmdb_id: String(args.id) };
  if (args.type === 'tv') {
    base.season = String(args.season ?? 1);
    base.episode = String(args.episode ?? 1);
  }
  const hit = cache.get(JSON.stringify(base));
  return hit && Date.now() - hit.t < TTL ? hit.v : null;
}

async function runJob(
  job: Job,
  base: Record<string, string>,
  out: Source[],
  force: boolean,
): Promise<{ rateLimited: boolean; retryAfterSec: number }> {
  const qs = new URLSearchParams(base);
  if (force) qs.set('fresh', '1');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${job.prefix}?${qs.toString()}`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    if (res.ok) {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('{')) {
              collectPayload(trimmed, job.name, out);
            }
          }
        }
        if (buf.trim()) collectPayload(buf, job.name, out);
      } else {
        const text = await res.text();
        collectPayload(text, job.name, out);
      }
      return { rateLimited: false, retryAfterSec: 0 };
    }
    if (res.status === 403 || res.status === 429) {
      const retryHeader = Number(res.headers.get('retry-after') || '0');
      let retryAfterSec = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 45;
      try {
        const body = (await res.json()) as { retryAfterSec?: unknown };
        if (typeof body.retryAfterSec === 'number' && body.retryAfterSec > 0) {
          retryAfterSec = body.retryAfterSec;
        }
      } catch {
        // Ignore non-JSON error body
      }
      return { rateLimited: true, retryAfterSec };
    }
    return { rateLimited: false, retryAfterSec: 0 };
  } catch {
    return { rateLimited: false, retryAfterSec: 0 };
  } finally {
    clearTimeout(timer);
  }
}

const TTL = 15 * 60 * 1000;
const cache = new Map<string, { t: number; v: Source[] }>();
const inflight = new Map<string, Promise<Source[]>>();

async function resolveUncached(
  base: Record<string, string>,
  force: boolean,
  key: string,
): Promise<Source[]> {
  const collected: Source[] = [];
  // Primary extractor (/api2/): covers MovieBoxV2 + CinemaOS multi-audio & multi-quality streams
  const r1 = await runJob({ prefix: '/api2/', name: 'CinemaOS' }, base, collected, force);
  let rateLimited = r1.rateLimited;
  let retryAfterSec = r1.retryAfterSec;

  // Only query secondary extractor (/api3/) when primary yielded 0 sources and isn't cooling down
  if (collected.length === 0 && !rateLimited) {
    const r2 = await runJob({ prefix: '/api3/', name: 'CineVerse' }, base, collected, force);
    rateLimited = r2.rateLimited;
    retryAfterSec = r2.retryAfterSec;
  }

  metaByKey.set(key, { rateLimited, retryAfterSec });

  const seen = new Set<string>();
  const unique: Source[] = [];
  collected.forEach((s) => {
    if (!seen.has(s.url)) {
      seen.add(s.url);
      unique.push(s);
      return;
    }
    const existing = unique.find((u) => u.url === s.url);
    if (existing) s.alt.forEach((m) => existing.alt.includes(m) || existing.alt.push(m));
  });

  unique.sort((a, b) => {
    if (b.height !== a.height) return b.height - a.height;
    if (a.verified !== b.verified) return a.verified ? -1 : 1;
    return (a.latency ?? 9999) - (b.latency ?? 9999);
  });
  return unique;
}

export async function resolveSources(
  args: ResolveArgs,
  force = false,
  signal?: AbortSignal,
): Promise<Source[]> {
  const base: Record<string, string> = {
    type: args.type,
    tmdb_id: String(args.id),
  };
  if (args.type === 'tv') {
    base.season = String(args.season ?? 1);
    base.episode = String(args.episode ?? 1);
  }

  const key = JSON.stringify(base);
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.t < TTL) return hit.v;

  let p = !force ? inflight.get(key) : undefined;
  if (!p) {
    p = resolveUncached(base, force, key)
      .then((list) => {
        if (list.length > 0) {
          cache.set(key, { t: Date.now(), v: list });
        }
        return list;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, p);
  }

  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise<Source[]>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export function audioLabel(source: Source): string {
  const parts = source.label.split(/\s*-\s*/);
  return (parts.length > 1 ? parts[parts.length - 1] : source.label).trim();
}

const LANG_NAME_BY_CODE: Record<string, string[]> = {
  en: ['english', 'eng'],
  hi: ['hindi', 'hin'],
  te: ['telugu', 'tel'],
  ta: ['tamil', 'tam'],
  ml: ['malayalam', 'mal'],
  kn: ['kannada', 'kan'],
  ko: ['korean', 'kor'],
  ja: ['japanese', 'jpn'],
  es: ['spanish', 'esp'],
  fr: ['french', 'fre'],
};

/**
 * Picks the best default audio group key based on the user's preferred language
 * or the title's original language, falling back to English or the highest-quality verified source.
 */
export function pickPreferredAudioKey(
  sources: Source[],
  preferredCode?: string,
  originalLangCode?: string,
): string {
  if (sources.length === 0) return '';
  const targets = [preferredCode, originalLangCode, 'en']
    .filter((c): c is string => Boolean(c))
    .flatMap((c) => LANG_NAME_BY_CODE[c.toLowerCase()] || [c.toLowerCase()]);

  for (const needle of targets) {
    const match = sources.find((s) => audioLabel(s).toLowerCase().includes(needle));
    if (match) return `${match.provider}::${audioLabel(match)}`;
  }
  return `${sources[0].provider}::${audioLabel(sources[0])}`;
}

export interface Candidate {
  url: string;
  kind: 'mp4' | 'hls';
  label: string;
  audioName: string;
  quality: string;
  height: number;
  provider: string;
  tracks: Track[];
}

export function expandSources(list: Source[]): Candidate[] {
  const out: Candidate[] = [];
  list.forEach((s) => {
    const audioName = audioLabel(s);
    [s.url, ...s.alt].forEach((url) => {
      out.push({
        url,
        kind: s.kind,
        label: s.label,
        audioName,
        quality: s.quality,
        height: s.height,
        provider: s.provider,
        tracks: s.tracks,
      });
    });
  });
  return out;
}

const subBlobCache = new Map<string, string>();

/**
 * Resolves a subtitle URL into a same-origin Blob URL so <track> elements
 * never get blocked by cross-origin restrictions on <video> without crossOrigin.
 */
export async function fetchSubtitleBlobUrl(rawUrl: string): Promise<string> {
  const cached = subBlobCache.get(rawUrl);
  if (cached) return cached;

  const isLocal = rawUrl.startsWith('/') || rawUrl.startsWith(window.location.origin);
  const target = isLocal ? rawUrl : `/api/subs?url=${encodeURIComponent(rawUrl)}`;
  const res = await fetch(target);
  if (!res.ok) throw new Error(`Subtitle fetch ${res.status}`);
  let text = await res.text();
  if (!/^WEBVTT/i.test(text.trimStart())) {
    text = `WEBVTT\n\n${text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
  }
  const blob = new Blob([text], { type: 'text/vtt' });
  const blobUrl = URL.createObjectURL(blob);
  subBlobCache.set(rawUrl, blobUrl);
  return blobUrl;
}

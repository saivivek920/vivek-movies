import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(ROOT, '..');
const PORT = Number(process.env.PORT || 8099);
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const TMDB_KEY = process.env.TMDB_API_KEY || '0cf86c54213b53cde3a962cefaa89d90';
const UP = 'https://embed.reelsdownload.online';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.vtt': 'text/vtt; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
  '.zip': 'application/zip',
};

const tlsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 128,
  keepAliveMsecs: 30000,
});

/* Singleflight + Bounded LRU Cache ----------------------------------------- */
class ApiCache {
  constructor(maxEntries = 600) {
    this.max = maxEntries;
    this.store = new Map();
    this.inflight = new Map();
  }
  get(key) {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (hit.exp < Date.now()) {
      this.store.delete(key);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, hit);
    return hit.val;
  }
  set(key, val, ttlMs) {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { val, exp: Date.now() + ttlMs });
    if (this.store.size > this.max) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
  }
  async getOrLoad(key, ttlMs, loader) {
    const hit = this.get(key);
    if (hit !== null) return hit;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = Promise.resolve()
      .then(loader)
      .then((val) => {
        if (val && val.status === 200) this.set(key, val, ttlMs);
        return val;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}

const apiCache = new ApiCache(800);

function fetchUpstream(url, timeoutMs = 15000, accept = 'application/json, text/plain, */*') {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: 'GET',
        agent: tlsAgent,
        headers: {
          Accept: accept,
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 502,
            ct: res.headers['content-type'] || 'application/json; charset=utf-8',
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('upstream timeout')));
    req.end();
  });
}

async function fetchWithRetry(url, timeoutMs = 15000) {
  for (let i = 0; i < 2; i += 1) {
    try {
      const r = await fetchUpstream(url, timeoutMs);
      if (r.status < 500 && r.status !== 429) return r;
    } catch (e) {
      if (i === 1) throw e;
    }
  }
  return { status: 502, ct: 'application/json; charset=utf-8', body: Buffer.from('{"error":"upstream"}') };
}

/* Pre-compressed static file memory cache */
const staticCache = new Map();
function readStaticAsset(filePath) {
  const cached = staticCache.get(filePath);
  if (cached) return cached;
  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath);
  const compressible = ['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest'].includes(ext);
  const gz = compressible ? zlib.gzipSync(raw, { level: 6 }) : null;
  const etag = '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"';
  const entry = {
    raw,
    gz,
    etag,
    mime: MIME[ext] || 'application/octet-stream',
    immutable: /\.(js|css|png|svg)$/.test(ext) && filePath !== path.join(ROOT, 'index.html'),
  };
  staticCache.set(filePath, entry);
  return entry;
}

function sendStatic(req, res, entry) {
  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const useGz = Boolean(entry.gz && acceptEnc.includes('gzip'));
  const body = useGz ? entry.gz : entry.raw;
  res.writeHead(200, {
    'content-type': entry.mime,
    'content-length': String(body.length),
    etag: entry.etag,
    'cache-control': entry.immutable ? 'public, max-age=86400' : 'no-cache, no-store, must-revalidate',
    ...(useGz ? { 'content-encoding': 'gzip', vary: 'Accept-Encoding' } : {}),
  });
  res.end(body);
}

/* Find downloadable APK/ZIP across Render repo downloads/ or local Android storage */
function resolveDownloadFile(name) {
  const candidates = [
    path.join(REPO_ROOT, 'downloads', name),
    path.join(REPO_ROOT, 'out-app', 'app', name),
    path.join('/storage/emulated/0/Download', name),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const ZAKA_HOST = 'https://vivekcinema-k7q2.web.zaka.live';
const PROXY_RULES = [
  { prefix: '/api/subs/vtt', target: UP + '/api/subs/vtt', fallbackTarget: ZAKA_HOST + '/api/subs/vtt', ttl: 2 * 3600 * 1000 },
  { prefix: '/api/provide/vod/', target: 'https://cj.lziapi.com/api.php/provide/vod/', ttl: 15 * 60 * 1000 },
  { prefix: '/api2/', target: UP + '/api/cinemaos-extract', fallbackTarget: ZAKA_HOST + '/api2/', ttl: 30 * 60 * 1000 },
  { prefix: '/api3/', target: UP + '/api/stream', fallbackTarget: ZAKA_HOST + '/api3/', ttl: 30 * 60 * 1000 },
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'vivek-cinema', cached: apiCache.store.size }));
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': '*',
    });
    res.end();
    return;
  }

  /* Downloadable APK & ZIPs */
  const dlName = url.pathname.replace(/^\/(__download\/)?/, '');
  if (['VIVEK-CINEMA.apk', 'vivek-cinema-app.zip', 'vivek-cinema-web.zip'].includes(dlName)) {
    const filePath = resolveDownloadFile(dlName);
    if (filePath) {
      const stat = fs.statSync(filePath);
      res.writeHead(200, {
        'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'content-disposition': `attachment; filename="${dlName}"`,
        'content-length': String(stat.size),
        'cache-control': 'public, max-age=300',
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
  }

  /* Optional fallback TMDB Image proxy (/img/w342/abc.jpg) for ISP-blocked networks */
  if (url.pathname.startsWith('/img/')) {
    const imgPath = url.pathname.slice('/img'.length);
    if (!/^\/(w185|w300|w342|w500|w780|w1280|original)\/[a-zA-Z0-9._-]+$/.test(imgPath)) {
      res.writeHead(400);
      res.end('bad image path');
      return;
    }
    try {
      const r = await apiCache.getOrLoad(`img:${imgPath}`, 6 * 3600 * 1000, () =>
        fetchUpstream(`https://image.tmdb.org/t/p${imgPath}`, 12000, 'image/*'),
      );
      res.writeHead(r.status, {
        'content-type': r.ct || 'image/jpeg',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=604800',
      });
      res.end(r.body);
    } catch {
      res.writeHead(502);
      res.end();
    }
    return;
  }

  /* Server-cached TMDB proxy (/api/tmdb/*) with CORS for APK WebView */
  if (url.pathname.startsWith('/api/tmdb/')) {
    const tmdbPath = url.pathname.slice('/api/tmdb'.length);
    if (!/^\/[a-zA-Z0-9/_-]+$/.test(tmdbPath) || tmdbPath.includes('..')) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end('{"error":"invalid_path"}');
      return;
    }
    const qs = new URLSearchParams(url.searchParams);
    qs.set('api_key', TMDB_KEY);
    if (!qs.has('language')) qs.set('language', 'en-US');
    const sorted = new URLSearchParams([...qs.entries()].sort((a, b) => a[0].localeCompare(b[0])));
    const upstreamUrl = `https://api.themoviedb.org/3${tmdbPath}?${sorted.toString()}`;
    const cacheKey = `tmdb:${tmdbPath}?${sorted.toString()}`;
    try {
      const r = await apiCache.getOrLoad(cacheKey, 15 * 60 * 1000, async () => {
        const resUp = await fetchWithRetry(upstreamUrl, 12000);
        return { ...resUp, gz: resUp.status === 200 ? zlib.gzipSync(resUp.body) : null };
      });
      const useGz = Boolean(r.gz && String(req.headers['accept-encoding'] || '').includes('gzip'));
      const payload = useGz ? r.gz : r.body;
      res.writeHead(r.status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(payload.length),
        ...(useGz ? { 'content-encoding': 'gzip', vary: 'Accept-Encoding' } : {}),
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=180',
      });
      res.end(payload);
    } catch {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
      res.end('{"error":"tmdb_upstream"}');
    }
    return;
  }

  /* Batch verified OTT provider lookup (/api/providers?ids=movie:123,tv:456) */
  if (url.pathname === '/api/providers') {
    const rawIds = String(url.searchParams.get('ids') || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^(movie|tv):\d+$/.test(s))
      .slice(0, 24);
    const PROVIDER_MAP = {
      8: { slug: 'netflix', name: 'Netflix', mark: 'N', color: '#e50914' },
      119: { slug: 'prime', name: 'Prime', mark: 'PV', color: '#00a8e1' },
      9: { slug: 'prime', name: 'Prime', mark: 'PV', color: '#00a8e1' },
      2336: { slug: 'jiohotstar', name: 'Hotstar', mark: 'JH', color: '#3b82f6' },
      122: { slug: 'jiohotstar', name: 'Hotstar', mark: 'JH', color: '#3b82f6' },
      232: { slug: 'zee5', name: 'ZEE5', mark: 'Z5', color: '#a855f7' },
      237: { slug: 'sonyliv', name: 'SonyLIV', mark: 'SL', color: '#f97316' },
      350: { slug: 'appletv', name: 'Apple TV+', mark: 'TV+', color: '#e2e8f0' },
      1899: { slug: 'hbomax', name: 'Max', mark: 'MAX', color: '#7c3aed' },
      283: { slug: 'crunchyroll', name: 'Crunchyroll', mark: 'CR', color: '#ff6d00' },
    };
    const out = {};
    await Promise.allSettled(
      rawIds.map(async (key) => {
        const [kind, id] = key.split(':');
        const r = await apiCache.getOrLoad(`wp:${key}`, 6 * 3600 * 1000, async () => {
          return await fetchWithRetry(`https://api.themoviedb.org/3/${kind}/${id}/watch/providers?api_key=${TMDB_KEY}`, 9000);
        });
        if (!r || r.status !== 200) return;
        const parsed = JSON.parse(r.body.toString('utf8'));
        const resMap = parsed?.results || {};
        const pool = [...(resMap.IN?.flatrate || []), ...(resMap.US?.flatrate || [])];
        const seen = new Set();
        const hits = [];
        for (const p of pool) {
          const mapped = PROVIDER_MAP[p.provider_id];
          if (mapped && !seen.has(mapped.slug)) {
            seen.add(mapped.slug);
            hits.push(mapped);
          }
        }
        if (hits.length) out[key] = hits.slice(0, 3);
      }),
    );
    const body = Buffer.from(JSON.stringify(out));
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(body.length),
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=600',
    });
    res.end(body);
    return;
  }

  /* Resolver, VOD & Subtitle Proxies */
  for (const rule of PROXY_RULES) {
    const clean = rule.prefix.replace(/\/$/, '');
    if (url.pathname === rule.prefix || url.pathname === clean || url.pathname.startsWith(rule.prefix)) {
      const rest = url.pathname.startsWith(rule.prefix) ? url.pathname.slice(rule.prefix.length) : '';
      const sp = new URLSearchParams(url.searchParams);
      sp.delete('fresh');
      const q = sp.toString();
      const upstreamUrl = `${rule.target}${rest}${q ? `?${q}` : ''}`;
      const isExtractor = rule.prefix === '/api2/' || rule.prefix === '/api3/';
      const cacheKey = isExtractor
        ? `px:${rule.prefix}:${sp.get('type') || ''}:${sp.get('tmdb_id') || sp.get('id') || ''}:${sp.get('season') || ''}:${sp.get('episode') || ''}`
        : `px:${upstreamUrl}`;
      try {
        const r = await apiCache.getOrLoad(cacheKey, rule.ttl, async () => {
          let primary = null;
          try {
            primary = await fetchWithRetry(upstreamUrl, 15000);
          } catch {
            primary = null;
          }
          if (primary && primary.status === 200 && (rule.prefix !== '/api2/' || primary.body.length > 25)) {
            return primary;
          }
          if (rule.fallbackTarget) {
            const fbUrl = `${rule.fallbackTarget}${rest}${q ? `?${q}` : ''}`;
            try {
              const fb = await fetchWithRetry(fbUrl, 18000);
              if (fb && fb.status === 200) return fb;
              if (!primary) return fb;
            } catch {
              /* return primary status if fallback also fails */
            }
          }
          return primary || { status: 502, ct: 'application/json; charset=utf-8', body: Buffer.from('{"error":"upstream"}') };
        });
        res.writeHead(r.status, {
          'content-type': r.ct,
          'access-control-allow-origin': '*',
          'cache-control': r.status === 200 ? 'public, max-age=300' : 'no-store',
        });
        res.end(r.body);
      } catch {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
        res.end('{"error":"upstream"}');
      }
      return;
    }
  }

  /* Static SPA serving */
  const reqPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const safePath = path.resolve(ROOT, '.' + reqPath);
  if (!safePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  const finalFile =
    fs.existsSync(safePath) && !fs.statSync(safePath).isDirectory() ? safePath : path.join(ROOT, 'index.html');
  sendStatic(req, res, readStaticAsset(finalFile));
});

/* Background pre-warm homepage TMDB catalogs on boot for instant first load */
async function warmCache() {
  const warmPaths = [
    '/trending/all/week?language=en-US',
    '/trending/all/day?language=en-US',
    '/movie/popular?language=en-US&page=1',
    '/movie/now_playing?language=en-US',
    '/tv/popular?language=en-US',
    '/discover/tv?language=en-US&page=1&sort_by=popularity.desc&with_genres=16&with_origin_country=JP',
    '/discover/movie?language=en-US&page=1&sort_by=popularity.desc&with_original_language=te',
    '/discover/movie?language=en-US&page=1&sort_by=popularity.desc&with_original_language=hi',
    '/discover/movie?language=en-US&page=1&sort_by=popularity.desc&with_original_language=ta',
  ];
  await Promise.allSettled(
    warmPaths.map(async (p) => {
      const [pathPart, qsPart] = p.split('?');
      const sp = new URLSearchParams(qsPart);
      sp.set('api_key', TMDB_KEY);
      const sorted = new URLSearchParams([...sp.entries()].sort((a, b) => a[0].localeCompare(b[0])));
      const key = `tmdb:${pathPart}?${sorted.toString()}`;
      const url = `https://api.themoviedb.org/3${pathPart}?${sorted.toString()}`;
      await apiCache.getOrLoad(key, 15 * 60 * 1000, () => fetchWithRetry(url, 12000)).catch(() => {});
    }),
  );
}

server.listen(PORT, HOST, () => {
  console.log(`VIVEK CINEMA server listening at http://${HOST}:${PORT}`);
  void warmCache();
});

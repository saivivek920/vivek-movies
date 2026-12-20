import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { URL } from 'node:url';

import { CONFIG, DATA_DIR, DIST_DIR } from './config.mjs';
import { SingleflightCache } from './cache.mjs';
import { RateLimiter } from './rate-limit.mjs';
import { TelemetryStore } from './telemetry.mjs';
import { UserStore } from './store.mjs';
import { MetricsCollector } from './metrics.mjs';
import { SyntheticHlsAssets } from './hls-synth.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8',
};

const COMPRESSIBLE = new Set([
  'text/html; charset=utf-8',
  'text/javascript; charset=utf-8',
  'text/css; charset=utf-8',
  'application/json; charset=utf-8',
  'image/svg+xml',
  'application/manifest+json; charset=utf-8',
  'application/vnd.apple.mpegurl',
  'text/vtt; charset=utf-8',
]);

const TMDB_ALLOWED_PREFIXES = [
  '/trending/',
  '/movie/',
  '/tv/',
  '/discover/',
  '/search/',
  '/person/',
  '/watch/providers/',
  '/genre/',
];

const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 256,
  maxFreeSockets: 64,
});

const tmdbCache = new SingleflightCache({ maxEntries: 3000, defaultTtlMs: 10 * 60 * 1000 });
const RESOLVER_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours (CDN signed URLs expire much later)
const resolverCache = new SingleflightCache({ maxEntries: 1500, defaultTtlMs: RESOLVER_TTL_MS });
const RESOLVER_DISK_FILE = path.join(DATA_DIR, 'resolver-cache.json');
let resolverCooldownUntil = 0;
let resolverPersistTimer = null;

function hydrateResolverCache() {
  try {
    if (!fs.existsSync(RESOLVER_DISK_FILE)) return;
    const saved = JSON.parse(fs.readFileSync(RESOLVER_DISK_FILE, 'utf8'));
    if (!saved || typeof saved !== 'object') return;
    const now = Date.now();
    for (const [k, entry] of Object.entries(saved)) {
      if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) continue;
      if (typeof entry.rawText !== 'string' || !entry.rawText.includes('"url"')) continue;
      const raw = Buffer.from(entry.rawText, 'utf8');
      const gz = raw.length > 512 ? zlib.gzipSync(raw, { level: 4 }) : null;
      resolverCache.set(
        k,
        { status: entry.status || 200, contentType: entry.contentType || 'application/json; charset=utf-8', raw, gz },
        entry.expiresAt - now,
      );
    }
  } catch {
    // Start cleanly if cache file is unreadable
  }
}

function schedulePersistResolverCache() {
  if (resolverPersistTimer) return;
  resolverPersistTimer = setTimeout(() => {
    resolverPersistTimer = null;
    try {
      const now = Date.now();
      const out = {};
      let count = 0;
      for (const [k, entry] of resolverCache.map.entries()) {
        if (!entry || entry.expiresAt <= now || !entry.value?.raw) continue;
        out[k] = {
          status: entry.value.status,
          contentType: entry.value.contentType,
          rawText: entry.value.raw.toString('utf8'),
          expiresAt: entry.expiresAt,
        };
        if (++count >= 300) break;
      }
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(RESOLVER_DISK_FILE, JSON.stringify(out), 'utf8');
    } catch {
      // Ignore transient disk write failures
    }
  }, 1500);
}

hydrateResolverCache();

const subsCache = new SingleflightCache({ maxEntries: 1000, defaultTtlMs: 15 * 60 * 1000 });
const staticCache = new Map(); // filePath -> { raw, gzip, mtimeMs, etag, contentType }

const limiter = new RateLimiter({ rpm: CONFIG.rateLimitRpm, burst: CONFIG.rateLimitBurst });
const telemetry = new TelemetryStore(DATA_DIR);
const userStore = new UserStore(DATA_DIR, CONFIG.sessionSecret);
const metrics = new MetricsCollector();
const synthHls = new SyntheticHlsAssets(DATA_DIR);

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return out;
}

function readBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendBuffer(req, res, status, contentType, rawBuf, gzipBuf = null, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded) return 0;
  applySecurityHeaders(res);
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const canGzip = gzipBuf && acceptEnc.includes('gzip');
  const body = canGzip ? gzipBuf : rawBuf;

  res.statusCode = status;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', body.length);
  if (canGzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.end(body);
  return body.length;
}

function sendJson(req, res, status, data, cacheControl = 'no-store', extraHeaders = {}) {
  const raw = Buffer.from(JSON.stringify(data));
  const gz = raw.length > 512 ? zlib.gzipSync(raw, { level: 4 }) : null;
  return sendBuffer(req, res, status, 'application/json; charset=utf-8', raw, gz, {
    'Cache-Control': cacheControl,
    ...extraHeaders,
  });
}

function fetchHttpsText(targetUrl, timeoutMs = 15000, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    metrics.upstreamRequests += 1;
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: 'GET',
        agent: httpsAgent,
        timeout: timeoutMs,
        headers: {
          'Accept-Encoding': 'gzip, deflate',
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
          ...headers,
        },
      },
      (pres) => {
        const chunks = [];
        pres.on('data', (c) => chunks.push(c));
        pres.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = pres.headers['content-encoding'];
          try {
            if (enc === 'gzip') buf = zlib.gunzipSync(buf);
            else if (enc === 'deflate') buf = zlib.inflateSync(buf);
          } catch {
            // Leave raw if decompression fails
          }
          resolve({ status: pres.statusCode || 502, headers: pres.headers, buf });
        });
      },
    );
    req.on('timeout', () => {
      metrics.upstreamErrors += 1;
      req.destroy(new Error('Upstream timeout'));
    });
    req.on('error', (err) => {
      metrics.upstreamErrors += 1;
      reject(err);
    });
    req.end();
  });
}

function isAllowedTmdbPath(tmdbPath) {
  if (!tmdbPath || !/^\/[a-zA-Z0-9/_-]+$/.test(tmdbPath) || tmdbPath.includes('..') || tmdbPath.includes('//')) {
    return false;
  }
  return TMDB_ALLOWED_PREFIXES.some((prefix) => tmdbPath.startsWith(prefix));
}

async function handleTmdbProxy(req, res, urlObj) {
  const tmdbPath = urlObj.pathname.slice('/api/tmdb'.length);
  if (!isAllowedTmdbPath(tmdbPath)) {
    return sendJson(req, res, 400, { error: 'Unsupported metadata endpoint' });
  }

  const params = new URLSearchParams(urlObj.searchParams);
  params.delete('api_key'); // Never trust client api_key
  if (!params.get('language')) params.set('language', 'en-US');

  // Normalize query key order for maximum cache hit ratio
  const sorted = new URLSearchParams([...params.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  const cacheKey = `${tmdbPath}?${sorted.toString()}`;

  const ttlMs =
    tmdbPath.startsWith('/search/') ||
    tmdbPath.startsWith('/trending/') ||
    tmdbPath === '/movie/now_playing' ||
    tmdbPath === '/movie/upcoming' ||
    tmdbPath === '/tv/on_the_air'
      ? 3 * 60 * 1000
      : tmdbPath.startsWith('/genre/') || tmdbPath.startsWith('/watch/providers/')
        ? 30 * 60 * 1000
        : 10 * 60 * 1000;

  try {
    const { value, cached } = await tmdbCache.getOrLoad(cacheKey, ttlMs, async () => {
      const upstream = new URLSearchParams(sorted);
      upstream.set('api_key', CONFIG.tmdbApiKey);
      const upstreamUrl = `${CONFIG.tmdbBase}${tmdbPath}?${upstream.toString()}`;
      let resp;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          resp = await fetchHttpsText(upstreamUrl, 12000, { Accept: 'application/json' });
          if (resp.status < 500 && resp.status !== 429) break;
        } catch (err) {
          if (attempt === 1) throw err;
        }
      }
      if (!resp || resp.status >= 500 || resp.status === 429) {
        throw new Error(`TMDB upstream ${resp ? resp.status : 'error'}`);
      }
      if (resp.status >= 400) {
        return { status: resp.status, raw: resp.buf, gz: null };
      }
      const gz = resp.buf.length > 512 ? zlib.gzipSync(resp.buf, { level: 4 }) : null;
      return { status: resp.status, raw: resp.buf, gz };
    });

    return sendBuffer(req, res, value.status, 'application/json; charset=utf-8', value.raw, value.gz, {
      'Cache-Control': 'public, max-age=180, stale-while-revalidate=300',
      'X-Cache': cached ? 'HIT' : 'MISS',
    });
  } catch {
    return sendJson(req, res, 502, { error: 'Metadata service temporarily unavailable' });
  }
}

async function handleResolverProxy(req, res, urlObj, prefix) {
  const upstreamBase = prefix === '/api2/' ? CONFIG.upstreamCinemaOs : CONFIG.upstreamStream;
  const params = new URLSearchParams(urlObj.searchParams);
  const type = params.get('type');
  const tmdbId = params.get('tmdb_id');

  if ((type !== 'movie' && type !== 'tv') || !/^\d{1,10}$/.test(String(tmdbId || ''))) {
    return sendJson(req, res, 400, { error: 'Invalid media parameters' });
  }

  const fresh = params.get('fresh') === '1';
  params.delete('_t');
  params.delete('fresh');
  const sorted = new URLSearchParams([...params.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  const cacheKey = `${prefix}?${sorted.toString()}`;

  if (fresh) {
    resolverCache.map.delete(cacheKey);
  } else {
    const cached = resolverCache.get(cacheKey);
    if (cached) {
      resolverCache.stats.hits += 1;
      return sendBuffer(req, res, cached.status, cached.contentType, cached.raw, cached.gz, {
        'Cache-Control': 'public, max-age=180',
        'X-Cache': 'HIT',
      });
    }
  }

  const now = Date.now();
  if (resolverCooldownUntil > now) {
    const retryAfterSec = Math.max(5, Math.ceil((resolverCooldownUntil - now) / 1000));
    return sendJson(
      req,
      res,
      429,
      { error: 'upstream_cooldown', message: 'Upstream stream resolver cooling down', retryAfterSec },
      { 'Retry-After': String(retryAfterSec) },
    );
  }

  resolverCache.stats.misses += 1;
  const upstreamUrl = `${upstreamBase}?${sorted.toString()}`;
  const u = new URL(upstreamUrl);

  return new Promise((resolve) => {
    let settled = false;
    let bytesWritten = 0;
    const done = (n) => {
      if (settled) return;
      settled = true;
      resolve(n);
    };

    metrics.upstreamRequests += 1;
    const preq = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: 'GET',
        agent: httpsAgent,
        timeout: 24000,
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
          Referer: 'https://embed.reelsdownload.online/',
          Origin: 'https://embed.reelsdownload.online',
          host: u.hostname,
        },
      },
      (pres) => {
        const status = pres.statusCode || 502;
        const contentType = pres.headers['content-type'] || 'application/json; charset=utf-8';
        const chunks = [];

        if (status === 403 || status === 429) {
          resolverCooldownUntil = Date.now() + 45 * 1000;
        }

        if (!res.headersSent && !res.writableEnded) {
          applySecurityHeaders(res);
          res.writeHead(status, {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
            'X-Cache': 'MISS',
            ...(status === 403 || status === 429 ? { 'Retry-After': '45' } : {}),
          });
        }

        pres.on('data', (chunk) => {
          chunks.push(chunk);
          bytesWritten += chunk.length;
          if (!res.writableEnded) {
            res.write(chunk);
          }
        });

        pres.on('end', () => {
          if (!res.writableEnded) res.end();
          if (status === 200 && chunks.length > 0) {
            const raw = Buffer.concat(chunks);
            if (raw.length > 32 && raw.includes('"url"')) {
              const gz = raw.length > 512 ? zlib.gzipSync(raw, { level: 4 }) : null;
              resolverCache.set(cacheKey, { status, contentType, raw, gz }, RESOLVER_TTL_MS);
              schedulePersistResolverCache();
            }
          }
          done(bytesWritten);
        });

        pres.on('error', () => {
          metrics.upstreamErrors += 1;
          if (!res.writableEnded) res.end();
          done(bytesWritten);
        });
      },
    );

    preq.on('timeout', () => {
      metrics.upstreamErrors += 1;
      preq.destroy();
      if (!res.headersSent && !res.writableEnded) {
        done(sendJson(req, res, 504, { error: 'Resolver upstream timeout' }));
      } else {
        if (!res.writableEnded) res.end();
        done(bytesWritten);
      }
    });

    preq.on('error', () => {
      metrics.upstreamErrors += 1;
      if (!res.headersSent && !res.writableEnded) {
        done(sendJson(req, res, 502, { error: 'Resolver upstream unavailable' }));
      } else {
        if (!res.writableEnded) res.end();
        done(bytesWritten);
      }
    });

    req.on('close', () => {
      if (!settled) preq.destroy();
    });

    preq.end();
  });
}

function srtToVtt(text) {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (/^WEBVTT/i.test(clean.trimStart())) return clean;
  const converted = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}`;
}

function isAllowedSubUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === CONFIG.upstreamSubsHost ||
      host.endsWith('.hakunaymatata.com') ||
      host.endsWith('.reelsdownload.online') ||
      host.includes('opensubtitles') ||
      host.includes('subdl')
    );
  } catch {
    return false;
  }
}

async function handleSubsProxy(req, res, urlObj) {
  const target = urlObj.searchParams.get('url') || '';
  if (!isAllowedSubUrl(target)) {
    return sendJson(req, res, 400, { error: 'Invalid subtitle URL' });
  }
  try {
    const { value, cached } = await subsCache.getOrLoad(target, 15 * 60 * 1000, async () => {
      const resp = await fetchHttpsText(target, 12000, { Accept: 'text/vtt, text/plain, */*' });
      if (resp.status >= 400) throw new Error(`Subs ${resp.status}`);
      const vtt = srtToVtt(resp.buf.toString('utf8'));
      const raw = Buffer.from(vtt, 'utf8');
      const gz = raw.length > 256 ? zlib.gzipSync(raw, { level: 4 }) : null;
      return { raw, gz };
    });
    return sendBuffer(req, res, 200, 'text/vtt; charset=utf-8', value.raw, value.gz, {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=900',
      'X-Cache': cached ? 'HIT' : 'MISS',
    });
  } catch {
    return sendJson(req, res, 502, { error: 'Subtitle track unavailable' });
  }
}

function getAuthUser(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const user = userStore.verifyToken(auth.slice(7).trim());
    if (user) return user;
  }
  const cookies = parseCookies(req);
  if (cookies.vm_session) {
    return userStore.verifyToken(cookies.vm_session);
  }
  return null;
}

function serveStaticFile(req, res, filePath, isHtmlFallback = false) {
  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  const cacheControl = isHtmlFallback || ext === '.html'
    ? 'no-cache'
    : isAsset
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600';

  const range = req.headers.range;
  const stat = fs.statSync(filePath);

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match && match[1] ? Number(match[1]) : 0;
    const end = match && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      applySecurityHeaders(res);
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return 0;
    }
    applySecurityHeaders(res);
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return end - start + 1;
  }

  let cached = staticCache.get(filePath);
  if (!cached || cached.mtimeMs !== stat.mtimeMs) {
    if (stat.size <= 2 * 1024 * 1024) {
      const raw = fs.readFileSync(filePath);
      const gz = COMPRESSIBLE.has(contentType) && raw.length > 512 ? zlib.gzipSync(raw, { level: 5 }) : null;
      const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      cached = { raw, gz, mtimeMs: stat.mtimeMs, etag, contentType };
      staticCache.set(filePath, cached);
    }
  }

  if (cached) {
    if (req.headers['if-none-match'] === cached.etag) {
      applySecurityHeaders(res);
      res.statusCode = 304;
      res.setHeader('ETag', cached.etag);
      res.setHeader('Cache-Control', cacheControl);
      res.end();
      return 0;
    }
    return sendBuffer(req, res, 200, cached.contentType, cached.raw, cached.gz, {
      'Cache-Control': cacheControl,
      ETag: cached.etag,
      'Accept-Ranges': 'bytes',
    });
  }

  applySecurityHeaders(res);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
  return stat.size;
}

async function handleRequest(req, res) {
  const startNs = process.hrtime.bigint();
  let bytesSent = 0;

  const finish = () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    metrics.record({ status: res.statusCode || 200, durationMs, bytes: bytesSent });
  };

  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Rate limiting (allows authorized load testing via X-Load-Test-Key when configured)
    const bypass = CONFIG.loadTestBypassKey && req.headers['x-load-test-key'] === CONFIG.loadTestBypassKey;
    if (!bypass && pathname.startsWith('/api')) {
      const rl = limiter.allow(getClientIp(req));
      if (!rl.ok) {
        bytesSent = sendJson(req, res, 429, { error: 'Rate limit exceeded' }, 'no-store', {
          'Retry-After': String(rl.retryAfterSec || 1),
        });
        finish();
        return;
      }
    }

    if (pathname === '/api/health') {
      bytesSent = sendJson(req, res, 200, {
        ok: true,
        service: 'vivek-movies',
        uptimeSec: Math.round(process.uptime()),
        timestamp: Date.now(),
      });
      finish();
      return;
    }

    if (pathname === '/api/metrics') {
      bytesSent = sendJson(req, res, 200, metrics.snapshot({
        tmdb: tmdbCache.summary(),
        resolver: resolverCache.summary(),
        subs: subsCache.summary(),
        staticEntries: staticCache.size,
      }));
      finish();
      return;
    }

    if (pathname === '/api/stats') {
      bytesSent = sendJson(req, res, 200, telemetry.getSnapshot(), 'public, max-age=2');
      finish();
      return;
    }

    if (pathname === '/api/stats/stream') {
      applySecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify(telemetry.getSnapshot())}\n\n`);
      telemetry.subscribe(res);
      const timer = setInterval(() => {
        try {
          res.write(`data: ${JSON.stringify(telemetry.getSnapshot())}\n\n`);
        } catch {
          clearInterval(timer);
          telemetry.unsubscribe(res);
        }
      }, 4000);
      req.on('close', () => {
        clearInterval(timer);
        telemetry.unsubscribe(res);
      });
      return;
    }

    if (pathname === '/api/telemetry/heartbeat' && req.method === 'POST') {
      const body = await readBody(req, 8192);
      telemetry.recordHeartbeat(body);
      bytesSent = sendJson(req, res, 200, { ok: true });
      finish();
      return;
    }

    if (pathname === '/api/telemetry/leave' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      telemetry.endSession(body?.sessionId);
      bytesSent = sendJson(req, res, 200, { ok: true });
      finish();
      return;
    }

    if (pathname === '/api/telemetry/platform' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      telemetry.recordPlatformVisit(body?.slug);
      bytesSent = sendJson(req, res, 200, { ok: true });
      finish();
      return;
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await readBody(req, 16384);
      const result = userStore.registerOrLogin(body || {});
      if (result.error) {
        bytesSent = sendJson(req, res, 400, { error: result.error });
        finish();
        return;
      }
      res.setHeader(
        'Set-Cookie',
        `vm_session=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
      );
      bytesSent = sendJson(req, res, 200, { user: result.user, token: result.token });
      finish();
      return;
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', 'vm_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
      bytesSent = sendJson(req, res, 200, { ok: true });
      finish();
      return;
    }

    if (pathname === '/api/auth/me') {
      const user = getAuthUser(req);
      if (!user) {
        bytesSent = sendJson(req, res, 200, { user: null });
      } else {
        bytesSent = sendJson(req, res, 200, { user: userStore.publicProfile(user) });
      }
      finish();
      return;
    }

    if (pathname === '/api/auth/sync' && req.method === 'POST') {
      const user = getAuthUser(req);
      if (!user) {
        bytesSent = sendJson(req, res, 401, { error: 'Authentication required' });
        finish();
        return;
      }
      const body = await readBody(req, 128 * 1024);
      const updated = userStore.syncState(user, body);
      bytesSent = sendJson(req, res, 200, { user: updated });
      finish();
      return;
    }

    if (pathname.startsWith('/api/tmdb/')) {
      bytesSent = await handleTmdbProxy(req, res, urlObj);
      finish();
      return;
    }

    if (pathname.startsWith('/api2/')) {
      bytesSent = await handleResolverProxy(req, res, urlObj, '/api2/');
      finish();
      return;
    }

    if (pathname.startsWith('/api3/')) {
      bytesSent = await handleResolverProxy(req, res, urlObj, '/api3/');
      finish();
      return;
    }

    if (pathname === '/api/subs') {
      bytesSent = await handleSubsProxy(req, res, urlObj);
      finish();
      return;
    }

    if (pathname.startsWith('/api/test-stream/')) {
      const ok = await synthHls.ensureReady();
      if (!ok) {
        bytesSent = sendJson(req, res, 503, { error: 'Synthetic stream unavailable' });
        finish();
        return;
      }
      const rel = pathname.slice('/api/test-stream/'.length);
      const target = synthHls.resolveFile(rel);
      if (!target) {
        bytesSent = sendJson(req, res, 404, { error: 'Stream asset not found' });
        finish();
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      bytesSent = serveStaticFile(req, res, target, false);
      finish();
      return;
    }

    // Static SPA serving
    const decodedPath = decodeURIComponent(pathname);
    let filePath = path.join(DIST_DIR, decodedPath);
    let isFallback = false;
    if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
      isFallback = true;
    }
    bytesSent = serveStaticFile(req, res, filePath, isFallback);
    finish();
  } catch (err) {
    const status = err?.message === 'Payload too large' ? 413 : err?.message === 'Invalid JSON body' ? 400 : 500;
    if (!res.headersSent && !res.writableEnded) {
      bytesSent = sendJson(req, res, status, { error: status === 500 ? 'Internal server error' : err.message });
    }
    finish();
  }
}

export function createServer() {
  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 30000;
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createServer();
  server.listen(CONFIG.port, CONFIG.host, () => {
    console.log(`VIVEK MOVIES server listening on http://${CONFIG.host}:${CONFIG.port}`);
  });

  const shutdown = () => {
    telemetry.close();
    userStore.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

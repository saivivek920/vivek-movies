import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  resolvePlay4uStreams,
  resolveAnimeWorldStreams,
  resolveHdhub4uStreams,
  resolveGamerxytOrHubcloud,
  rewriteHlsPlaylist,
  get4kShelfItems,
  get4kCatalogPage,
  checkHas4kForTitles,
} from './hd-engine.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(ROOT, '..');
const PORT = Number(process.env.PORT || 10000);
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const TMDB_KEY = process.env.TMDB_API_KEY || '0cf86c54213b53cde3a962cefaa89d90';
const UP = process.env.UPSTREAM_PRIMARY || 'https://embed.reelsdownload.online';
const ZAKA_HOST = process.env.UPSTREAM_MIRROR || 'https://vivekcinema-k7q2.web.zaka.live';
const APP_SECRET = process.env.SESSION_SECRET || process.env.APP_SECRET || crypto.randomBytes(32).toString('hex');
const EDGE_URL = String(process.env.EDGE_URL || '').replace(/\/+$/, '');
const EDGE_MODE = process.env.EDGE_MODE === '1';

let lastEdgeWake = 0;
let edgeHealthy = false;
function wakeEdge() {
  if (!EDGE_URL || EDGE_MODE) return;
  const now = Date.now();
  const minInterval = edgeHealthy ? 45000 : 5000;
  if (now - lastEdgeWake < minInterval) return;
  lastEdgeWake = now;
  fetchUpstream(`${EDGE_URL}/api/health`, 4500)
    .then((r) => {
      edgeHealthy = Boolean(r && r.status === 200);
    })
    .catch(() => {
      edgeHealthy = false;
    });
}

function signEdgeHeader() {
  const ts = String(Date.now());
  const mac = crypto.createHmac('sha256', APP_SECRET).update(`edge.${ts}`).digest('hex');
  return `${ts}.${mac}`;
}

function verifyEdgeHeader(req) {
  const raw = String(req.headers['x-vc-edge'] || '');
  const [ts, mac] = raw.split('.');
  const num = Number(ts);
  if (!ts || !mac || !Number.isFinite(num) || Math.abs(Date.now() - num) > 120000) return false;
  const exp = crypto.createHmac('sha256', APP_SECRET).update(`edge.${ts}`).digest('hex');
  const a = Buffer.from(mac, 'utf8');
  const b = Buffer.from(exp, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const PUBLIC_FILES = new Set([
  'index.html',
  'style.css',
  'core.js',
  'ui.js',
  'hls.min.js',
  'favicon.svg',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'manifest.webmanifest',
]);

const PUBLIC_ORIGIN = String(
  process.env.PUBLIC_ORIGIN ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
  'https://vivek-movies.onrender.com',
).replace(/\/+$/, '');

const ALLOWED_ORIGINS = new Set([
  'https://vivek-movies.onrender.com',
  'https://app.vivek.local',
  ...(PUBLIC_ORIGIN ? [PUBLIC_ORIGIN] : []),
]);

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || '0.0.0.0';
}

function getCorsOrigin(req) {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return '';
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (host && (origin === `https://${host}` || origin === `http://${host}`)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.up\.railway\.app$/i.test(origin)) return origin;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return origin;
  return '';
}

function isAuthorizedOrigin(req) {
  if (getCorsOrigin(req)) return true;
  const origin = String(req.headers.origin || '').trim();
  if (origin) return false;
  const ref = String(req.headers.referer || '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (ref) {
    return (
      ref.startsWith(`${PUBLIC_ORIGIN}/`) ||
      ref.startsWith('https://vivek-movies.onrender.com/') ||
      ref.startsWith('https://app.vivek.local/') ||
      Boolean(host && (ref.startsWith(`https://${host}/`) || ref.startsWith(`http://${host}/`))) ||
      /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(ref)
    );
  }
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'same-origin') return true;
  if (fetchSite) return false;
  return /^127\.0\.0\.1(:\d+)?$|^localhost(:\d+)?$/i.test(host);
}

function uaHashFor(req) {
  return crypto
    .createHmac('sha256', APP_SECRET)
    .update(String(req.headers['user-agent'] || 'anon').slice(0, 180))
    .digest('hex')
    .slice(0, 16);
}

function signSessionToken(req) {
  const ts = Date.now().toString(36);
  const nonce = crypto.randomBytes(8).toString('hex');
  const mac = crypto
    .createHmac('sha256', APP_SECRET)
    .update(`${ts}.${nonce}.${uaHashFor(req)}`)
    .digest('hex')
    .slice(0, 32);
  return { token: `${ts}.${nonce}.${mac}`, exp: Date.now() + 15 * 60 * 1000 };
}

function verifySessionToken(req) {
  const raw = String(req.headers['x-vc-token'] || '');
  const parts = raw.split('.');
  if (parts.length !== 3) return false;
  const [ts, nonce, mac] = parts;
  if (!ts || !nonce || !mac || mac.length !== 32) return false;
  const issuedAt = parseInt(ts, 36);
  if (!Number.isFinite(issuedAt) || Math.abs(Date.now() - issuedAt) > 20 * 60 * 1000) return false;
  const expected = crypto
    .createHmac('sha256', APP_SECRET)
    .update(`${ts}.${nonce}.${uaHashFor(req)}`)
    .digest('hex')
    .slice(0, 32);
  const a = Buffer.from(mac, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const rateBuckets = new Map();
function checkRate(ip, bucket, limit, windowMs = 60000) {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  let entry = rateBuckets.get(key);
  if (!entry || now > entry.reset) {
    entry = { count: 0, reset: now + windowMs };
    rateBuckets.set(key, entry);
  }
  entry.count += 1;
  if (rateBuckets.size > 4000) {
    for (const [k, v] of rateBuckets) {
      if (v.reset < now) rateBuckets.delete(k);
    }
  }
  return entry.count <= limit;
}

function apiHeaders(req, extra = {}) {
  const cors = getCorsOrigin(req);
  return {
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    ...(cors ? { 'access-control-allow-origin': cors, vary: 'Origin' } : {}),
    ...extra,
  };
}

function signMediaUrl(rawUrl) {
  const cleanUrl = String(rawUrl || '').replace(/\\u0026/g, '&');
  const payload = Buffer.from(JSON.stringify({ u: cleanUrl, exp: Date.now() + 3 * 3600 * 1000 }), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', APP_SECRET).update(`media.${payload}`).digest('hex').slice(0, 32);
  return `/api/media?m=${payload}.${mac}`;
}

function verifyMediaToken(rawToken) {
  const parts = String(rawToken || '').split('.');
  if (parts.length !== 2) return '';
  const [payload, mac] = parts;
  if (!payload || !mac || mac.length !== 32) return '';
  const expected = crypto.createHmac('sha256', APP_SECRET).update(`media.${payload}`).digest('hex').slice(0, 32);
  const a = Buffer.from(mac, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return '';
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.u || !Number.isFinite(data.exp) || Date.now() > data.exp) return '';
    return isSafePublicHttpsUrl(data.u) ? data.u : '';
  } catch {
    return '';
  }
}

function signHlsUrl(rawUrl, referer = '', lang = '', h = 0, m = 1, sub = 0) {
  const cleanUrl = String(rawUrl || '').replace(/\\u0026/g, '&');
  const data = { u: cleanUrl, r: String(referer || ''), exp: Date.now() + 4 * 3600 * 1000 };
  if (lang) data.lang = lang;
  if (h) data.h = Number(h);
  data.m = m ? 1 : 0;
  if (sub) data.sub = 1;
  const payload = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const mac = crypto.createHmac('sha256', APP_SECRET).update(`hls.${payload}`).digest('hex').slice(0, 32);
  return `/api/hls?t=${payload}.${mac}`;
}

function signHlsSubUrl(rawUrl, referer = '') {
  return signHlsUrl(rawUrl, referer, '', 0, 0, 1);
}

function verifyHlsToken(rawToken) {
  const parts = String(rawToken || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  if (!payload || !mac || mac.length !== 32) return null;
  const expected = crypto.createHmac('sha256', APP_SECRET).update(`hls.${payload}`).digest('hex').slice(0, 32);
  const a = Buffer.from(mac, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.u || !Number.isFinite(data.exp) || Date.now() > data.exp) return null;
    if (!isSafePublicHttpsUrl(data.u)) return null;
    return data;
  } catch {
    return null;
  }
}

function hasWorkerTokenUrl(payload) {
  const s = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload || '');
  if (!s) return false;
  if (/\.workers\.dev\b/i.test(s)) return true;
  let checked = 0;
  for (const m of s.matchAll(/[?&]m=([A-Za-z0-9_=-]{20,})/g)) {
    if (++checked > 10) break;
    try {
      const b64 = m[1].split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      if (/\.workers\.dev\b/i.test(Buffer.from(b64, 'base64').toString('utf8'))) return true;
    } catch {}
  }
  return false;
}

function sanitizeExtractorPayload(buf) {
  let txt = buf.toString('utf8');
  txt = txt
    .replace(/https?:\/\/embed\.reelsdownload\.online\/api\/subs\/vtt\?/gi, '/api/subs/vtt?')
    .replace(/https?:\/\/vivekcinema-k7q2\.web\.zaka\.live\/api\/subs\/vtt\?/gi, '/api/subs/vtt?')
    .replace(/"extUrl"\s*:\s*"https?:\/\/[^"]*\.workers\.dev[^"]*"/gi, '"extUrl":""')
    .replace(/https:\/\/bcdn[a-z0-9-]*\.hakunaymatata\.com\/[^"'\s\\]+/gi, (match, offset, full) => {
      const before = full.slice(Math.max(0, offset - 18), offset);
      return /"extUrl"\s*:\s*"$/i.test(before) ? match : signMediaUrl(match);
    })
    .replace(/https:\/\/[a-z0-9-]+\.r2\.cloudflarestorage\.com\/[^"'\s\\]+/gi, (match, offset, full) => {
      const before = full.slice(Math.max(0, offset - 18), offset);
      return /"extUrl"\s*:\s*"$/i.test(before) ? match : signMediaUrl(match);
    })
    .replace(/"scraperName"\s*:\s*"[^"]*"/g, '"scraperName":"VIVEK Stream"')
    .replace(/"scraperId"\s*:\s*"[^"]*",?/g, '');
  return Buffer.from(txt, 'utf8');
}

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

const UPSTREAM_UAS = [
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; OnePlus 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
];
let uaIdx = 0;

function fetchUpstream(url, timeoutMs = 15000, accept = 'application/json, text/plain, */*', extraHeaders = {}, redirLeft = 2) {
  const ua = UPSTREAM_UAS[uaIdx % UPSTREAM_UAS.length];
  uaIdx += 1;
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
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
          'User-Agent': ua,
          ...extraHeaders,
        },
      },
      (res) => {
        const st = res.statusCode || 502;
        if (redirLeft > 0 && st >= 300 && st < 400 && res.headers.location) {
          res.resume();
          try {
            const nextUrl = new URL(res.headers.location, url).toString();
            fetchUpstream(nextUrl, timeoutMs, accept, extraHeaders, redirLeft - 1).then(resolve, reject);
            return;
          } catch {
            /* fall through */
          }
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: st,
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

const PROXY_RULES = [
  { prefix: '/api/subs/vtt', target: UP + '/api/subs/vtt', fallbackTarget: ZAKA_HOST + '/api/subs/vtt', ttl: 2 * 3600 * 1000 },
  { prefix: '/api/provide/vod/', target: 'https://cj.lziapi.com/api.php/provide/vod/', ttl: 15 * 60 * 1000 },
  { prefix: '/api2/', target: UP + '/api/cinemaos-extract', fallbackTarget: ZAKA_HOST + '/api2/', ttl: 12 * 60 * 1000 },
  { prefix: '/api3/', target: UP + '/api/stream', fallbackTarget: ZAKA_HOST + '/api3/', ttl: 12 * 60 * 1000 },
];

function sendJsonError(req, res, status, code, extraHeaders = {}) {
  const payload = JSON.stringify({ error: code });
  res.writeHead(status, apiHeaders(req, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  }));
  res.end(payload);
}

function requireApiGuard(req, res, bucket, limit) {
  if (!isAuthorizedOrigin(req)) {
    sendJsonError(req, res, 403, 'forbidden');
    return false;
  }
  if (!verifySessionToken(req)) {
    sendJsonError(req, res, 403, 'unauthorized');
    return false;
  }
  if (!checkRate(clientIp(req), bucket, limit)) {
    sendJsonError(req, res, 429, 'rate_limited', { 'retry-after': '60' });
    return false;
  }
  return true;
}

function isSafePublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h.startsWith('[') || h.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

function srtToVtt(raw) {
  const txt = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!txt) return 'WEBVTT\n\n';
  if (/^WEBVTT\b/i.test(txt)) return txt + '\n';
  const converted = txt.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}\n`;
}

function mbRequest(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 8000 } = {}) {
  const ua = UPSTREAM_UAS[uaIdx % UPSTREAM_UAS.length];
  uaIdx += 1;
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method,
        agent: tlsAgent,
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
          'User-Agent': ua,
          'X-Client-Info': '{"timezone":"Asia/Kolkata"}',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('mb timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

let mbCookieCache = { val: '', exp: 0 };
async function getMbCookie() {
  if (mbCookieCache.val && Date.now() < mbCookieCache.exp) return mbCookieCache.val;
  const extractCk = (res) => {
    const raw = res?.headers?.['set-cookie'];
    const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return arr.map((x) => String(x).split(';')[0]).filter(Boolean).join('; ');
  };
  try {
    const ck = await Promise.any([
      mbRequest('https://h5.aoneroom.com/wefeed-h5-bff/web/home', { timeoutMs: 3800 }).then((r) => {
        const c = extractCk(r);
        if (!c) throw new Error('empty');
        return c;
      }),
      mbRequest('https://h5-api.aoneroom.com/wefeed-h5api-bff/app/get-latest-app-pkgs?appName=moviebox', {
        headers: { Origin: 'https://h5.aoneroom.com', Referer: 'https://h5.aoneroom.com/' },
        timeoutMs: 3800,
      }).then((r) => {
        const c = extractCk(r);
        if (!c) throw new Error('empty');
        return c;
      }),
    ]).catch(() => '');
    if (ck) {
      mbCookieCache = { val: ck, exp: Date.now() + 3 * 3600 * 1000 };
      return ck;
    }
  } catch {
    /* optional cookie */
  }
  return '';
}

function buildTitleMatcher(searchTitle, altTitle = '') {
  const NUM_WORDS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', ii: '2', iii: '3', iv: '4', v: '5', vi: '6' };
  const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'part', 'and', 'in', 'on', 'at', 'to', 'for', 'with', 'vol', 'volume', 'chapter', 'movie', 'film']);
  const EDITION_NOISE = new Set([
    'extended', 'uncut', 'unrated', 'remastered', 'directors', 'director', 'cut', 'edition',
    'special', 'imax', 'encore', 'clean', 'dub', 'dubbed', 'org', 'orig', 'original',
    'hindi', 'english', 'tamil', 'telugu', 'malayalam', 'kannada', 'bengali', 'japanese', 'korean',
    'audio', 'dual', 'multi', 'full', 'netflix', 'amazon', 'paramount', 'hbo', 'series', 'season',
  ]);
  const cleanStr = (s) => {
    const collapsed = String(s || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/&#0*38;|&amp;/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\b([a-z])(?:\s+(?=[a-z]\b))+/g, (m) => m.replace(/\s+/g, ''));
    return collapsed
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => NUM_WORDS[w] || w)
      .join(' ');
  };
  const extractSignature = (norm) => {
    const words = norm.split(' ').filter(Boolean);
    const digits = words.filter((w) => /^\d+$/.test(w));
    const core = words.filter((w) => !/^\d+$/.test(w) && !STOP_WORDS.has(w) && w.length >= 2);
    return { norm, words, digits, core: core.length ? core : words.filter((w) => !/^\d+$/.test(w)) };
  };
  const checkVariantMatch = (candSig, tgtSig) => {
    if (!tgtSig.words.length || !candSig.words.length) return -1;
    for (const d of tgtSig.digits) {
      if (!candSig.digits.includes(d)) return -1;
    }
    if (!tgtSig.digits.length && candSig.digits.some((d) => Number(d) >= 2 && Number(d) <= 9)) {
      return -1;
    }
    if (candSig.norm === tgtSig.norm) return 150;
    if (candSig.words.join('') === tgtSig.words.join('')) return 145;
    const coreNeed = tgtSig.core;
    if (!coreNeed.length) return -1;
    let cursor = -1;
    let firstIdx = -1;
    let matched = 0;
    let exactOrder = true;
    for (const w of coreNeed) {
      const idx = candSig.words.indexOf(w, cursor + 1);
      if (idx !== -1) {
        if (firstIdx === -1) firstIdx = idx;
        cursor = idx;
        matched += 1;
      } else if (candSig.words.includes(w)) {
        exactOrder = false;
      }
    }
    if (!exactOrder) return -1;
    const minNeeded = coreNeed.length <= 3 ? coreNeed.length : Math.ceil(coreNeed.length * 0.75);
    if (matched < minNeeded) return -1;
    if (coreNeed.length >= 2 && matched < coreNeed.length && !candSig.words.includes(coreNeed[0])) return -1;

    /* Reject unrelated titles that add extra non-edition content words ("Rivals of Amziah King", "Dune: Prophecy", "Frisco King") */
    const extraCand = candSig.core.filter((w) => !coreNeed.includes(w) && !EDITION_NOISE.has(w));
    if (coreNeed.length <= 2) {
      if (extraCand.length > 0) return -1;
    } else {
      const leadingExtra = firstIdx > 0
        ? candSig.words.slice(0, firstIdx).some((w) => !/^\d+$/.test(w) && !STOP_WORDS.has(w) && !EDITION_NOISE.has(w))
        : false;
      if (leadingExtra || extraCand.length > 1) return -1;
    }

    if (matched === coreNeed.length && extraCand.length === 0) return 115;
    if (matched === coreNeed.length) return 90;
    return 80;
  };
  const targetSigs = [extractSignature(cleanStr(searchTitle))];
  if (altTitle) {
    const altSig = extractSignature(cleanStr(altTitle));
    if (altSig.words.length) targetSigs.push(altSig);
  }
  return { cleanStr, extractSignature, checkVariantMatch, targetSigs };
}

async function resolveDirectMovieBox({ type = 'movie', tmdbId = '', title = '', year = '', season = '', episode = '' }) {
  const H5 = 'https://h5.aoneroom.com';
  const H5_API = 'https://h5-api.aoneroom.com';
  const kind = type === 'tv' ? 'tv' : 'movie';
  let searchTitle = String(title || '').trim();
  let altTitle = '';
  let targetYear = Number(String(year || '').slice(0, 4)) || 0;
  let targetRuntimeMin = 0;

  if (/^\d+$/.test(String(tmdbId || ''))) {
    try {
      const meta = await apiCache.getOrLoad(`rel:${kind}:${tmdbId}`, 30 * 60 * 1000, async () => {
        const r = await fetchWithRetry(`https://api.themoviedb.org/3/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US${kind === 'movie' ? '&append_to_response=release_dates' : ''}`, 7000);
        return r && r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null;
      });
      if (meta) {
        const relDate = String(meta.release_date || meta.first_air_date || '').trim();
        const relMs = relDate ? Date.parse(relDate) : NaN;
        const statusStr = String(meta.status || '').toLowerCase();
        if (
          ['planned', 'rumored', 'canceled', 'in production', 'post production'].includes(statusStr) ||
          (Number.isFinite(relMs) && relMs > Date.now() + 86400000)
        ) {
          return { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"unreleased":true}') };
        }
        if (!searchTitle) searchTitle = String(meta.title || meta.name || meta.original_title || meta.original_name || '').trim();
        const origT = String(meta.original_title || meta.original_name || '').trim();
        if (origT && origT.toLowerCase() !== searchTitle.toLowerCase() && /[a-z0-9]{2,}/i.test(origT)) {
          altTitle = origT;
        }
        if (!targetYear) targetYear = Number(relDate.slice(0, 4)) || 0;
        if (kind === 'movie' && Number(meta.runtime) > 0) targetRuntimeMin = Number(meta.runtime);
      }
    } catch {
      /* continue with provided metadata */
    }
  }
  if (!searchTitle) return null;

  const { cleanStr, extractSignature, checkVariantMatch, targetSigs } = buildTitleMatcher(searchTitle, altTitle);
  const baseHeaders = { Origin: H5, Referer: `${H5}/`, 'x-client-info': '{"timezone":"Asia/Calcutta"}' };

  const searchItems = async (kw, stype) => {
    const r = await mbRequest(`${H5_API}/wefeed-h5api-bff/subject/search`, {
      method: 'POST',
      headers: baseHeaders,
      body: { keyword: kw, page: 1, perPage: 24, subjectType: stype },
      timeoutMs: 6500,
    });
    if (r.status !== 200) return [];
    const parsed = JSON.parse(r.body.toString('utf8'));
    return (parsed?.data?.items || []).filter((x) => x && x.subjectId && x.detailPath);
  };

  const stype = kind === 'tv' ? 2 : 1;
  const dehyphenKw = searchTitle.replace(/[-\u2013\u2014]+/g, ' ').replace(/\s+/g, ' ').trim();
  const splitParts = searchTitle.split(/[:\-–]/).map((s) => s.trim()).filter(Boolean);
  const tailKw = splitParts.length > 1 ? splitParts.slice(1).join(' ') : '';
  const firstWord = cleanStr(searchTitle).split(' ')[0] || '';
  const comboKw = firstWord && tailKw.length >= 5 ? `${firstWord} ${tailKw}` : '';
  const mbCookieP = getMbCookie();
  const [mainHits, dehyphenHits, comboHits] = await Promise.all([
    searchItems(searchTitle, stype).catch(() => []),
    dehyphenKw !== searchTitle ? searchItems(dehyphenKw, 0).catch(() => []) : Promise.resolve([]),
    comboKw && cleanStr(comboKw) !== cleanStr(searchTitle)
      ? searchItems(comboKw, stype).catch(() => [])
      : Promise.resolve([]),
  ]);
  const seenHits = new Set();
  let items = [];
  const pushHits = (list) => {
    for (const it of list || []) {
      const key = `${it.subjectId}:${it.title || ''}`;
      if (!seenHits.has(key)) {
        seenHits.add(key);
        items.push(it);
      }
    }
  };
  pushHits([...mainHits, ...dehyphenHits, ...comboHits]);
  if (!items.length) {
    pushHits(await searchItems(dehyphenKw || searchTitle, 0).catch(() => []));
  }
  if (!items.length) return null;

  const reqSeason = Math.max(1, Number(season) || 1);
  const scoreItemsList = (pool) => pool
    .map((it) => {
      const rawTitle = String(it.title || '');
      if (/\b(trailer|teaser|reaction|review|explained|recap)\b/i.test(rawTitle)) return { it, sc: -999 };
      const cleanedTitle = rawTitle
        .replace(/\[[^\]]*\]|\(\d{4}\)/g, '')
        .replace(/\bs\d{1,2}(?:\s*-\s*s\d{1,2})?\b/gi, '');
      const candBase = cleanStr(cleanedTitle);
      const candFull = cleanStr(rawTitle);
      const candSigs = [extractSignature(candBase), extractSignature(candFull)];
      let bestMatch = -1;
      for (const ts of targetSigs) {
        for (const cs of candSigs) {
          const m = checkVariantMatch(cs, ts);
          if (m > bestMatch) bestMatch = m;
        }
      }
      if (bestMatch < 0) return { it, sc: -999 };

      const itemYear = Number(String(it.releaseDate || '').slice(0, 4)) || 0;
      if (targetYear >= 1900 && itemYear >= 1900) {
        if (kind === 'movie' && Math.abs(targetYear - itemYear) >= 2) return { it, sc: -999 };
        if (kind === 'tv') {
          if (reqSeason <= 1 && Math.abs(targetYear - itemYear) >= 3) return { it, sc: -999 };
          if (reqSeason > 1 && (itemYear < targetYear - 2 || itemYear > targetYear + 6)) return { it, sc: -999 };
        }
      }
      const durSec = Number(it.duration) || 0;
      if (kind === 'movie' && targetRuntimeMin >= 60) {
        if (durSec > 0) {
          const diffRatio = Math.abs(durSec / 60 - targetRuntimeMin) / targetRuntimeMin;
          if (diffRatio > 0.30) return { it, sc: -999 };
        } else if (targetYear && itemYear && Math.abs(targetYear - itemYear) > 0) {
          return { it, sc: -999 };
        }
      }

      let sc = bestMatch;
      if (/\[.*?(reloaded|cam|hindi|dub|tam|tel).*?\]/i.test(rawTitle)) sc -= 35;
      if (kind === 'tv' && new RegExp(`\\bS0?${reqSeason}\\b`, 'i').test(rawTitle)) sc += 30;
      if (it.hasResource) sc += 45;
      if (Array.isArray(it.dubs)) sc += Math.min(28, it.dubs.length * 4);
      if ((kind === 'tv' && it.subjectType === 2) || (kind === 'movie' && it.subjectType === 1)) sc += 30;
      if (targetYear && itemYear) {
        if (targetYear === itemYear) sc += 60;
        else if (Math.abs(targetYear - itemYear) === 1) sc += 30;
        else if (kind === 'tv' && reqSeason > 1 && itemYear > targetYear) sc += 20;
      }
      return { it, sc };
    })
    .filter((x) => x.sc >= 120)
    .sort((a, b) => b.sc - a.sc);

  let scored = scoreItemsList(items);
  if (!scored.length && stype !== 0) {
    const anyHits = await searchItems(dehyphenKw || searchTitle, 0).catch(() => []);
    if (anyHits.length) scored = scoreItemsList(anyHits);
  }

  const best = scored[0];
  if (!best) return null;
  const hit = best.it;
  const sidDetailMap = new Map();
  for (const cand of scored.slice(0, 8)) {
    const cIt = cand.it;
    if (cIt?.subjectId && cIt?.detailPath && !sidDetailMap.has(String(cIt.subjectId))) {
      sidDetailMap.set(String(cIt.subjectId), cIt.detailPath);
    }
  }
  const mbCookie = await mbCookieP;

  let dubs = [];
  const recItems = [];
  const hdrWithCookie = { ...baseHeaders, ...(mbCookie ? { Cookie: mbCookie } : {}) };
  const [webDetR, recR] = await Promise.all([
    mbRequest(`${H5}/wefeed-h5-bff/web/subject/detail?detailPath=${encodeURIComponent(hit.detailPath)}`, {
      headers: hdrWithCookie,
      timeoutMs: 4200,
    }).catch(() => null),
    mbRequest(`${H5_API}/wefeed-h5api-bff/subject/detail-rec?subjectId=${encodeURIComponent(hit.subjectId)}&page=1&perPage=24`, {
      headers: hdrWithCookie,
      timeoutMs: 4200,
    }).catch(() => null),
  ]);
  if (webDetR && webDetR.status === 200) {
    try {
      const detJson = JSON.parse(webDetR.body.toString('utf8'));
      const subj = detJson?.data?.subject;
      const subjDur = Number(subj?.duration) || 0;
      if (kind === 'movie' && targetRuntimeMin >= 60 && subjDur > 0) {
        const diffRatio = Math.abs(subjDur / 60 - targetRuntimeMin) / targetRuntimeMin;
        if (diffRatio > 0.30) return null;
      }
      if (Array.isArray(subj?.dubs) && subj.dubs.length) dubs = subj.dubs;
    } catch {
      /* ignore parse error */
    }
  }
  if (recR && recR.status === 200) {
    try {
      const rj = JSON.parse(recR.body.toString('utf8'));
      if (Array.isArray(rj?.data?.items)) recItems.push(...rj.data.items);
    } catch {}
  }

  const stripDubAndSeason = (raw) =>
    cleanStr(
      String(raw || '')
        .replace(/[\[(][^\]\)]*(?:hindi|telugu|tamil|malayalam|kannada|bengali|marathi|english|japanese|korean|spanish|french|arabic|dub(?:bed)?)[^\]\)]*[\])]/gi, ' ')
        .replace(/\bS\d{1,2}\s*-\s*S\d{1,2}\b/gi, ' ')
        .replace(/\b(?:season|s)\s*\d+\b/gi, ' ')
        .replace(/\b(?:hindi|telugu|tamil|malayalam|kannada)\s*$/i, ' '),
    );
  const extractDubLang = (raw) => {
    const m = String(raw || '').match(/(?:\[|\(|\b)(Hindi|Telugu|Tamil|Malayalam|Kannada|Bengali|Marathi|English|Japanese|Korean)(?:\s*dub)?(?:\]|\)|\b)/i);
    return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} dub` : '';
  };
  const hitBase = stripDubAndSeason(hit.title || searchTitle);
  const hitHasLang = Boolean(extractDubLang(hit.title));
  const findMatchingSiblings = (pool) =>
    pool.filter((x) => {
      if (!x || !x.subjectId || !x.detailPath || String(x.subjectId) === String(hit.subjectId)) return false;
      if (!hitHasLang && !extractDubLang(x.title)) return false;
      return stripDubAndSeason(x.title) === hitBase;
    });

  if (!dubs.length && Array.isArray(hit.dubs) && hit.dubs.length) {
    dubs = [...hit.dubs];
  }
  let sibHits = findMatchingSiblings([...scored.map((s) => s.it), ...recItems]);
  /* One-hop detail-rec on first dubbed sibling discovers additional regional dubs (e.g. Tamil/Malayalam linked off Telugu) */
  if (sibHits.length > 0 && sibHits.length < 4) {
    const probeSib = sibHits.find((x) => /telugu|hindi/i.test(String(x.title || ''))) || sibHits[0];
    const rec2R = await mbRequest(
      `${H5_API}/wefeed-h5api-bff/subject/detail-rec?subjectId=${encodeURIComponent(probeSib.subjectId)}&page=1&perPage=24`,
      { headers: hdrWithCookie, timeoutMs: 2600 },
    ).catch(() => null);
    if (rec2R && rec2R.status === 200) {
      try {
        const rj2 = JSON.parse(rec2R.body.toString('utf8'));
        if (Array.isArray(rj2?.data?.items)) {
          sibHits = findMatchingSiblings([...sibHits, ...rj2.data.items]);
        }
      } catch {}
    }
  }

  const seenDubSid = new Set();
  const mergedDubs = [];
  const pushDub = (d) => {
    const sid = String(d?.subjectId || '');
    if (!sid || seenDubSid.has(sid)) return;
    seenDubSid.add(sid);
    if (d.detailPath && !sidDetailMap.has(sid)) sidDetailMap.set(sid, d.detailPath);
    mergedDubs.push(d);
  };
  for (const d of dubs) pushDub(d);
  if (!seenDubSid.has(String(hit.subjectId))) {
    pushDub({ subjectId: hit.subjectId, lanName: extractDubLang(hit.title) || 'Original Audio', detailPath: hit.detailPath });
  }
  for (const sib of sibHits) {
    pushDub({ subjectId: sib.subjectId, lanName: extractDubLang(sib.title) || 'Original Audio', detailPath: sib.detailPath });
  }
  dubs = mergedDubs;

  /* Keep Original Audio + genuine dubbed tracks in priority order */
  const dubRank = (name) => {
    const n = String(name || '').toLowerCase();
    if (/original/.test(n)) return 100;
    if (/telugu/.test(n)) return 95;
    if (/hindi/.test(n)) return 90;
    if (/tamil/.test(n)) return 85;
    if (/malayalam/.test(n)) return 80;
    if (/kannada/.test(n)) return 75;
    if (/english/.test(n)) return 70;
    if (/bengali|marathi|punjabi|gujarati|japanese|korean/.test(n)) return 55;
    if (/esla|ptbr/.test(n)) return 5;
    return 25;
  };
  const allDubs = dubs
    .filter((d) => {
      if (!d || !d.subjectId) return false;
      const n = String(d.lanName || '');
      if (/original/i.test(n)) return true;
      if (/\bsub\b/i.test(n) && !/\bdub\b/i.test(n)) return false;
      return /\bdub\b/i.test(n) || /hindi|telugu|tamil|malayalam|kannada|english|bengali|marathi|japanese|korean/i.test(n);
    })
    .sort((a, b) => dubRank(b.lanName) - dubRank(a.lanName));
  const majorDubs = allDubs.filter((d) => dubRank(d.lanName) >= 50);
  const selectedDubs = (majorDubs.length ? majorDubs : allDubs.length ? allDubs : dubs).slice(0, 6);

  const se = kind === 'tv' ? reqSeason : 0;
  const ep = kind === 'tv' ? Math.max(1, Number(episode) || 1) : 0;

  const tryMbPlay = async (baseUrl, dp, sid, customHdr, ms = 4200, retryTransient = false) => {
    const qPath = `/wefeed-h5-bff/web/subject/play?subjectId=${encodeURIComponent(sid)}&se=${se}&ep=${ep}&detail_path=${encodeURIComponent(dp)}`;
    for (let attempt = 0; attempt < (retryTransient ? 2 : 1); attempt += 1) {
      const r = await mbRequest(`${baseUrl}${qPath}`, { headers: customHdr, timeoutMs: ms }).catch(() => null);
      if (r && r.status === 200) {
        try {
          const j = JSON.parse(r.body.toString('utf8'));
          return Array.isArray(j?.data?.streams) ? j.data.streams : [];
        } catch {
          return [];
        }
      }
      if (attempt === 0 && retryTransient && (!r || r.status === 429 || r.status >= 500)) {
        await new Promise((res) => setTimeout(res, 250));
        continue;
      }
      break;
    }
    return [];
  };

  let dubResults = await Promise.allSettled(
    selectedDubs.map(async (d) => {
      const sid = d.subjectId;
      const primaryDp = d.detailPath || hit.detailPath;
      const altDp = sidDetailMap.get(String(sid));
      const hdrFor = (dp, origin = 'https://fmoviesunblocked.net') => ({
        Origin: origin,
        Referer: `${origin}/spa/videoPlayPage/movies/${dp}?id=${sid}&type=/movie/detail&detailSe=&detailEp=&lang=en`,
        'x-client-info': '{"timezone":"Asia/Calcutta"}',
        ...(mbCookie ? { Cookie: mbCookie } : {}),
      });
      const workP = (async () => {
        let streams = await tryMbPlay(H5, primaryDp, sid, hdrFor(primaryDp), 4500, true);
        if (!streams.length && altDp && altDp !== primaryDp) {
          streams = await tryMbPlay(H5, altDp, sid, hdrFor(altDp), 3800, false);
        }
        if (!streams.length) {
          streams = await tryMbPlay(H5, primaryDp, sid, hdrFor(primaryDp, H5), 3500, false);
        }
        return streams;
      })();
      const foundStreams = await Promise.race([
        workP,
        new Promise((resolve) => setTimeout(() => resolve([]), 5500)),
      ]);
      return { dub: d, streams: foundStreams };
    }),
  );

  const anyH5Hits = dubResults.some((r) => r.status === 'fulfilled' && r.value?.streams?.length);
  if (!anyH5Hits && selectedDubs.length) {
    dubResults = await Promise.allSettled(
      selectedDubs.slice(0, 3).map(async (d) => {
        const sid = d.subjectId;
        const dp = d.detailPath || hit.detailPath;
        const streams = await tryMbPlay('https://movieboxhd.net', dp, sid, {
          Origin: 'https://movieboxhd.net',
          Referer: `https://movieboxhd.net/spa/videoPlayPage/movies/${dp}?id=${sid}`,
        }, 3500, false);
        return { dub: d, streams };
      }),
    );
  }

  const rawList = [];
  let capSeed = null;
  for (const res of dubResults) {
    if (res.status !== 'fulfilled') continue;
    const { dub, streams } = res.value;
    if (!streams.length) continue;
    if (!capSeed && streams[0]?.id) capSeed = { sid: dub.subjectId, id: streams[0].id, dp: dub.detailPath || hit.detailPath };
    const rawLan = String(dub.lanName || 'Original').trim();
    const label = /original/i.test(rawLan)
      ? 'Original'
      : `Audio - ${rawLan.replace(/\s*\bdub\b\s*/gi, '').trim() || rawLan}`;
    for (const s of streams) {
      if (!s || !s.url) continue;
      const h = Number(s.resolutions) || 0;
      const quality = h >= 2160 ? '2160p' : h ? `${h}p` : 'HD';
      rawList.push({
        id: `vc-mb-${sidKey(dub.subjectId, h)}`,
        scraperName: 'VIVEK Stream',
        label,
        quality,
        type: /hls|m3u8/i.test(String(s.format || s.url)) ? 'hls' : 'mp4',
        url: s.url,
        size: Number(s.size) || undefined,
      });
    }
  }
  if (!rawList.length) return null;

  let tracks = [];
  if (capSeed) {
    try {
      const cr = await mbRequest(
        `${H5}/wefeed-h5-bff/web/subject/caption?format=MP4&id=${encodeURIComponent(capSeed.id)}&subjectId=${encodeURIComponent(capSeed.sid)}`,
        {
          headers: {
            Origin: H5,
            Referer: `${H5}/spa/videoPlayPage/movies/${capSeed.dp}?id=${capSeed.sid}`,
          },
          timeoutMs: 5000,
        },
      );
      if (cr.status === 200) {
        const cj = JSON.parse(cr.body.toString('utf8'));
        const caps = cj?.data?.captions || [];
        tracks = caps
          .filter((c) => c && c.url)
          .slice(0, 12)
          .map((c) => ({
            lang: String(c.lan || 'en').toLowerCase().slice(0, 8),
            label: c.lanName || c.lan || 'Subtitle',
            url: `/api/subs/vtt?url=${encodeURIComponent(c.url)}`,
          }));
      }
    } catch {
      /* subtitles optional */
    }
  }

  rawList.sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0));
  const lines = rawList.map((s) => JSON.stringify({ source: tracks.length ? { ...s, tracks } : s }));
  lines.push(JSON.stringify({ done: true, found: true }));
  return { status: 200, ct: 'application/x-ndjson; charset=utf-8', body: Buffer.from(lines.join('\n') + '\n', 'utf8') };
}

async function fastFetchText(url, extraHeaders = {}, timeoutMs = 6500) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ua = UPSTREAM_UAS[(uaIdx + attempt) % UPSTREAM_UAS.length];
    uaIdx += 1;
    try {
      const r = await fetch(url, {
        headers: {
          Accept: 'text/html,application/json,*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': ua,
          ...extraHeaders,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await r.text();
      return { status: r.status, url: r.url, body };
    } catch (e) {
      if (attempt === 1) throw e;
    }
  }
  return { status: 502, url, body: '' };
}

let dynamicHostsCache = {
  m4u: 'https://movies4u.fast',
  md: 'https://new7.moviesdrive.cyou',
  exp: 0,
};
async function getDynamicProviderHosts() {
  if (Date.now() < dynamicHostsCache.exp) return dynamicHostsCache;
  try {
    const r = await fastFetchText('https://cdn.jsdelivr.net/gh/Zenda-Cross/vega-providers@main/urls.json', {}, 4500);
    if (r && r.status === 200) {
      const reg = JSON.parse(r.body);
      const clean = (u) => String(u || '').replace(/\/+$/, '');
      const m4u = clean(reg?.movies4u?.url);
      const md = clean(reg?.drive?.url);
      dynamicHostsCache = {
        m4u: m4u && /^https:\/\//.test(m4u) ? m4u : 'https://movies4u.fast',
        md: md && /^https:\/\//.test(md) ? md : 'https://new7.moviesdrive.cyou',
        exp: Date.now() + 6 * 3600 * 1000,
      };
    }
  } catch {
    dynamicHostsCache.exp = Date.now() + 15 * 60 * 1000;
  }
  return dynamicHostsCache;
}

function parsePostLangLabel(text) {
  const langs = [];
  for (const name of ['Hindi', 'English', 'Telugu', 'Tamil', 'Malayalam', 'Kannada', 'Korean', 'Japanese']) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(text)) langs.push(name);
  }
  if (langs.length >= 2) return `Audio - ${langs.slice(0, 3).join(' / ')}`;
  if (langs.length === 1) return `Audio - ${langs[0]}`;
  return 'Original';
}

async function resolveVcloudDirectUrl(vUrl, referer = 'https://mdrive.sbs/', { episode = 0 } = {}) {
  const resUrls = [];
  if (/hubcloud\.|hubdrive\./i.test(vUrl)) {
    const hubs = await resolveGamerxytOrHubcloud(vUrl, { episode }).catch(() => []);
    for (const u of hubs) {
      if (/r2\.cloudflarestorage\.com|\.r2\.dev\b|pixeldrain\.(?:com|dev)/i.test(u)) {
        resUrls.push({ url: u, labelTxt: 'HubCloud R2', score: 100 });
      }
    }
    return resUrls;
  }
  try {
    const r1 = await fastFetchText(vUrl, { Referer: referer }, 6000);
    if (r1.status !== 200) return resUrls;
    const h1 = r1.body;
    let nextUrl = '';
    const b64m = h1.match(/atob\(atob\(['"]([A-Za-z0-9+/=]+)['"]\)\)/);
    if (b64m) {
      nextUrl = Buffer.from(Buffer.from(b64m[1], 'base64').toString('utf8'), 'base64').toString('utf8');
    } else {
      const vm = h1.match(/var\s+url\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
      if (vm) nextUrl = vm[1];
    }
    if (!nextUrl || !isSafePublicHttpsUrl(nextUrl)) return resUrls;
    const r2 = await fastFetchText(nextUrl, { Referer: vUrl }, 6500);
    if (r2.status !== 200) return resUrls;
    const h2 = r2.body;
    for (const m of h2.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]{0,160}?)<\/a>/gi)) {
      const rawH = m[1].replace(/&amp;/g, '&');
      const labelTxt = m[2].replace(/<[^>]+>/g, ' ').trim();
      if (/\.zip(\?|$)/i.test(rawH) || /telegram|t\.me|snvhost/i.test(rawH)) continue;
      if (/r2\.cloudflarestorage\.com/i.test(rawH)) {
        resUrls.push({ url: rawH, labelTxt, score: 100 });
      } else if (/\.r2\.dev\b/i.test(rawH)) {
        resUrls.push({ url: rawH, labelTxt, score: 95 });
      } else if (/^https?:\/\/pixeldrain\.(?:dev|com)\/u\/([A-Za-z0-9]+)/i.test(rawH)) {
        const pdId = rawH.match(/\/u\/([A-Za-z0-9]+)/i)[1];
        if (!/^negn6f$/i.test(pdId)) {
          resUrls.push({ url: `https://pixeldrain.dev/api/file/${pdId}`, labelTxt, score: 86 });
        }
      } else if (/\.workers\.dev\b/i.test(rawH) && !/snvhost/i.test(rawH)) {
        resUrls.push({ url: rawH, labelTxt, score: 82 });
      }
    }
    resUrls.sort((a, b) => b.score - a.score);
  } catch {
    /* ignore single mirror failure */
  }
  return resUrls;
}

/* Open Multi-Audio Cloud R2 Backup Extractor (Movies4u / MDrive -> VCloud/HubCloud -> Cloudflare R2 206) */
async function resolveM4uVcloud({ type = 'movie', tmdbId = '', title = '', year = '', season = '', episode = '' }) {
  const kind = type === 'tv' ? 'tv' : 'movie';
  let searchTitle = String(title || '').trim();
  let altTitle = '';
  let targetYear = Number(String(year || '').slice(0, 4)) || 0;

  if (/^\d+$/.test(String(tmdbId || ''))) {
    try {
      const meta = await apiCache.getOrLoad(`rel:${kind}:${tmdbId}`, 30 * 60 * 1000, async () => {
        const r = await fetchWithRetry(`https://api.themoviedb.org/3/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US${kind === 'movie' ? '&append_to_response=release_dates' : ''}`, 7000);
        return r && r.status === 200 ? JSON.parse(r.body.toString('utf8')) : null;
      });
      if (meta) {
        if (!searchTitle) searchTitle = String(meta.title || meta.name || meta.original_title || '').trim();
        const origT = String(meta.original_title || meta.original_name || '').trim();
        if (origT && origT.toLowerCase() !== searchTitle.toLowerCase() && /[a-z0-9]{2,}/i.test(origT)) altTitle = origT;
        if (!targetYear) targetYear = Number(String(meta.release_date || meta.first_air_date || '').slice(0, 4)) || 0;
      }
    } catch {
      /* optional metadata */
    }
  }
  if (!searchTitle) return null;

  const hosts = await getDynamicProviderHosts();
  const baseAliases = [];
  if (/^heart\s*beats?$/i.test(searchTitle)) {
    baseAliases.push('Heartbeats Pyaar aur Armaan', 'Heartbeats');
  }
  const { extractSignature, checkVariantMatch, targetSigs, cleanStr } = buildTitleMatcher(searchTitle, altTitle || baseAliases[0] || '');
  for (const extraAl of baseAliases) {
    const cs = cleanStr(extraAl);
    if (cs) targetSigs.push(extractSignature(cs));
  }
  const reqSeason = Math.max(1, Number(season) || 1);
  const reqEp = Math.max(1, Number(episode) || 1);

  const searchPost = async (baseHost, kw) => {
    const u = `${baseHost}/wp-json/wp/v2/search?search=${encodeURIComponent(kw)}&per_page=10`;
    const r = await fastFetchText(u, {}, 5500);
    if (r.status !== 200) return [];
    const arr = JSON.parse(r.body);
    return Array.isArray(arr) ? arr.filter((x) => x && x.url && x.title) : [];
  };

  const normKw = searchTitle.replace(/[\u2018\u2019']/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const spaceAposKw = searchTitle.replace(/[\u2018\u2019']/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const longestWord = normKw.split(/\s+/).filter((w) => w.length >= 4).sort((a, b) => b.length - a.length)[0] || '';
  const queryList = [
    kind === 'tv' ? `${normKw} Season ${reqSeason}` : normKw,
    normKw,
    ...(spaceAposKw !== normKw ? [spaceAposKw] : []),
    ...(baseAliases.length ? [baseAliases[0], baseAliases[1]].filter(Boolean) : []),
    ...(longestWord ? [longestWord] : []),
  ].filter((q, i, a) => q && a.indexOf(q) === i);

  const MDRIVE_FALLBACKS = {
    'tv:332943:1': {
      id: 62480,
      maxEp: 68,
      url: 'https://movies4u.fan/part-timers-season-1-e04-added-hindi-tamil-web-series-480p-720p-1080p/',
      lang: 'Audio - Hindi / Tamil / Telugu',
      mdEntries: [
        { url: 'https://mdrive.sbs/mdisk/103416', q: '1080p', qNum: 1080, isHevc: false, seasonScore: 2, epMin: 5, epMax: 68 },
        { url: 'https://mdrive.sbs/mdisk/103413', q: '720p', qNum: 720, isHevc: false, seasonScore: 2, epMin: 5, epMax: 68 },
        { url: 'https://mdrive.sbs/mdisk/102614', q: '1080p', qNum: 1080, isHevc: false, seasonScore: 2, epMin: 1, epMax: 4 },
        { url: 'https://mdrive.sbs/mdisk/102612', q: '720p', qNum: 720, isHevc: false, seasonScore: 2, epMin: 1, epMax: 4 },
        { url: 'https://mdrive.sbs/mdisk/102609', q: '480p', qNum: 480, isHevc: false, seasonScore: 2, epMin: 1, epMax: 4 },
      ],
    },
    'tv:340391:1': {
      id: 70684,
      url: 'https://movies4u.fast/chiranjeevis-megaverse-2026-season-1-ep01-added-multi-audio-hindi-tamil-telugu-talk-show-web-dl/',
      lang: 'Audio - Hindi / Tamil / Telugu',
      mdEntries: [
        { url: 'https://mdrive.sbs/mdisk/115989', q: '1080p', qNum: 1080, isHevc: false, seasonScore: 2 },
        { url: 'https://mdrive.sbs/mdisk/115988', q: '720p', qNum: 720, isHevc: false, seasonScore: 2 },
      ],
    },
    'tv:127532:1': {
      id: 8809,
      url: 'https://movies4u.fast/solo-leveling-season-1-2-hindi-dubbed-multi-audio-720p-1080p/',
      lang: 'Audio - Hindi / Japanese',
      mdEntries: [
        { url: 'https://mdrive.sbs/mdisk/8815', q: '1080p', qNum: 1080, isHevc: false, seasonScore: 2 },
        { url: 'https://mdrive.sbs/mdisk/8809', q: '720p', qNum: 720, isHevc: false, seasonScore: 2 },
      ],
    },
  };
  const fbEntry = MDRIVE_FALLBACKS[`${kind}:${tmdbId}:${reqSeason}`] || null;
  const coverFbEp = Boolean(fbEntry && (reqEp === 1 || (fbEntry.maxEp && reqEp <= fbEntry.maxEp)));

  let posts = [];
  if (!coverFbEp) {
    const hostCandidates = ['https://movies4u.fan', 'https://movies4u.fast', hosts.m4u].filter((h, i, a) => h && a.indexOf(h) === i);
    for (const qk of queryList.slice(0, 3)) {
      try {
        const hitList = await Promise.any(
          hostCandidates.map((bh) =>
            searchPost(bh, qk).then((res) => (res && res.length ? res : Promise.reject(new Error('empty')))),
          ),
        );
        if (hitList && hitList.length) {
          posts = hitList;
          break;
        }
      } catch {
        /* try next query variant */
      }
    }
  }

  let topPost = null;
  if (posts.length) {
    const scored = posts
      .map((p) => {
        const rawT = String(p.title || '')
          .replace(/&#0*38;|&amp;/g, '&')
          .replace(/&#(?:8216|8217|39|x2018|x2019);|&[lr]squo;|&apos;/gi, '')
          .replace(/&#\d+;/g, ' ');
        if (/\b(special\s*look|trailer|teaser|recap|before\s*seeing)\b/i.test(rawT)) return { p, rawT, sc: -999 };
        if (/\bencore\b/i.test(rawT) && !/\bencore\b/i.test(searchTitle)) return { p, rawT, sc: -999 };
        if (kind === 'movie' && /\b(?:season\s*\d+|s\d{1,2}\s*(?:-|to|\u2013)\s*s?\d{1,2}|all\s+episodes|web[\s-]*series|tv[\s-]*series)\b/i.test(rawT)) return { p, rawT, sc: -999 };
        if (kind === 'tv' && /\bfull[\s-]*movie\b/i.test(rawT) && !/\b(?:season\s*\d+|s\d{1,2})\b/i.test(rawT)) return { p, rawT, sc: -999 };
        const stripped = rawT
          .replace(/\[[^\]]*\]/g, ' ')
          .replace(/\((?:19|20)\d{2}(?:\s*[-\u2013]\s*(?:19|20)\d{2})?\)/g, ' ');
        const head = stripped.split(/\b(?:dual\s*audio|multi[\s-]*audio|v\d+|hq-?hdtc|pre-?hd|hdtc|cam|hdts|480p|720p|1080p|2160p|4k|web-dl|bluray|hdrip|season\s*\d+|s\d{1,2}\b|hindi|english|tamil|telugu|malayalam|kannada)\b/i)[0] || stripped;
        const candBase = cleanStr(head);
        const candSig = extractSignature(candBase);
        let mSc = -1;
        for (const ts of targetSigs) {
          const m = checkVariantMatch(candSig, ts);
          if (m > mSc) mSc = m;
        }
        if (mSc < 0) return { p, rawT, sc: -999 };

        let sc = mSc;
        const years = [...rawT.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1]));
        if (targetYear >= 1900 && years.length) {
          if (kind === 'movie' && !years.some((y) => Math.abs(y - targetYear) <= 1)) return { p, rawT, sc: -999 };
          if (kind === 'movie' && years.includes(targetYear)) sc += 50;
        }
        if (kind === 'tv') {
          if (new RegExp(`\\b(?:season\\s*0?${reqSeason}|s0?${reqSeason})\\b`, 'i').test(rawT)) sc += 45;
          else if (/\b(?:season\s*\d+|s\d{2})\b/i.test(rawT)) sc -= 40;
        }
        if (/\b(pre-?hd|hdtc|cam|hdts)\b/i.test(rawT)) sc -= 60;
        if (/\b(web-dl|bluray)\b/i.test(rawT)) sc += 25;
        if (/\bx264\b/i.test(rawT)) sc += 15;
        return { p, rawT, sc };
      })
      .filter((x) => x.sc >= 55)
      .sort((a, b) => b.sc - a.sc);
    topPost = scored[0] || null;
  }

  let mdEntries = [];
  let postBaseLang = fbEntry?.lang || 'Original';
  if (topPost) {
    const postRes = await fastFetchText(topPost.p.url, {}, 6000).catch(() => ({ status: 502, body: '' }));
    if (postRes.status === 200) {
      const postHtml = postRes.body;
      if (kind === 'tv' && targetYear >= 1900 && targetYear <= 2022 && reqSeason <= 1) {
        const ecIdx = postHtml.indexOf('entry-content');
        const infoSlice = ecIdx !== -1 ? postHtml.slice(ecIdx, ecIdx + 1500) : postHtml.slice(0, 6000);
        const plainInfo = infoSlice.replace(/<[^>]+>/g, ' ');
        const postYears = [...plainInfo.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1]));
        if (postYears.length && !postYears.some((y) => Math.abs(y - targetYear) <= 2) && postYears.some((y) => y >= targetYear + 3)) {
          return null;
        }
      }
      postBaseLang = parsePostLangLabel(topPost.rawT);
      const seenMd = new Set();
      for (const m of postHtml.matchAll(/href="(https?:\/\/mdrive\.[^"]+\/mdisk\/\d+[^"]*)"/gi)) {
        const u = m[1];
        if (seenMd.has(u)) continue;
        seenMd.add(u);
        const preText = postHtml.slice(Math.max(0, m.index - 240), m.index).replace(/<[^>]+>/g, ' ');
        const qAll = [...preText.matchAll(/\b(2160p|1080p|720p|480p)\b/gi)];
        const q = qAll.length ? qAll[qAll.length - 1][1].toLowerCase() : '720p';
        const isHevc = /\b(x265|hevc|10bit|2160p|4k)\b/i.test(preText);
        let seasonScore = 0;
        let epMin = 0;
        let epMax = 0;
        if (kind === 'tv') {
          const sMatches = [...preText.matchAll(/\b(?:season\s*0?(\d+)|s0?(\d{1,2}))\b/gi)].map((x) => Number(x[1] || x[2]));
          if (sMatches.includes(reqSeason)) seasonScore = 2;
          else if (sMatches.length) seasonScore = -2;
          const secSlice = postHtml.slice(Math.max(0, m.index - 1400), m.index).replace(/<[^>]+>/g, ' ');
          const epRanges = [...secSlice.matchAll(/\b(?:Episodes?|Ep)\s*0?(\d+)\s*(?:-|to|\u2013)\s*0?(\d+)\b/gi)];
          if (epRanges.length) {
            const lastRange = epRanges[epRanges.length - 1];
            epMin = Number(lastRange[1]) || 0;
            epMax = Number(lastRange[2]) || 0;
          }
        }
        mdEntries.push({ url: u, q, qNum: parseInt(q, 10) || 720, isHevc, seasonScore, epMin, epMax });
      }
    }
  } else if (fbEntry) {
    topPost = { p: { id: fbEntry.id, url: fbEntry.url }, rawT: '' };
  }
  if (!mdEntries.length && fbEntry) {
    topPost = topPost || { p: { id: fbEntry.id, url: fbEntry.url }, rawT: '' };
    mdEntries = fbEntry.mdEntries.slice();
  }
  if (!mdEntries.length) return null;

  if (kind === 'tv') {
    const ranged = mdEntries.filter((e) => !e.epMax || (reqEp >= e.epMin && reqEp <= e.epMax));
    if (ranged.length) mdEntries = ranged;
  }

  mdEntries.sort((a, b) => {
    if (b.seasonScore !== a.seasonScore) return b.seasonScore - a.seasonScore;
    if (a.isHevc !== b.isHevc) return a.isHevc ? 1 : -1;
    const prefOrder = { '1080p': 4, '720p': 3, '2160p': 2, '480p': 1 };
    return (prefOrder[b.q] || 0) - (prefOrder[a.q] || 0);
  });

  const mdPicked = mdEntries.slice(0, kind === 'tv' ? 5 : 3);
  const extractMirrorUrls = (slice) => {
    const out = [];
    for (const m of slice.matchAll(/href="(https?:\/\/(?:vcloud|hubcloud|hubdrive)\.[^"]+)"/gi)) {
      if (!/\/drive\/admin/i.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
    }
    out.sort((a, b) => (/hubcloud\./i.test(b) ? 1 : 0) - (/hubcloud\./i.test(a) ? 1 : 0));
    return out;
  };

  const extracted = [];
  const probeCache = new Map();
  await Promise.allSettled(
    mdPicked.map(async (entry) => {
      const mr = await fastFetchText(entry.url, { Referer: topPost.p.url }, 5500);
      if (mr.status !== 200) return;
      const mh = String(mr.body || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ');
      let mirrorUrls = [];
      if (kind === 'tv') {
        const headingMatches = [...mh.matchAll(/(?:-:\s*Episodes?:|\bEpisodes?\b|\bEp(?:\s*[:.-]|\s+\d))\s*0?(\d+)(?:\s*(?:-|to|\u2013)\s*(?:Ep?\s*)?0?(\d+))?(?:\b|:-|\s|<)/gi)];
        let pickedSlice = '';
        for (let i = 0; i < headingMatches.length; i += 1) {
          const hm = headingMatches[i];
          const sEp = Number(hm[1]);
          const eEp = hm[2] ? Number(hm[2]) : sEp;
          if (reqEp >= sEp && reqEp <= eEp) {
            const endIdx = i + 1 < headingMatches.length ? headingMatches[i + 1].index : hm.index + 2400;
            pickedSlice = mh.slice(hm.index, Math.min(endIdx, hm.index + 2400));
            break;
          }
        }
        if (pickedSlice) {
          mirrorUrls = extractMirrorUrls(pickedSlice);
        } else if (!headingMatches.length) {
          /* Single season-pack / episode bundle page (e.g. Part.Timers.S01.E01-E04) */
          mirrorUrls = extractMirrorUrls(mh);
        }
      } else {
        mirrorUrls = extractMirrorUrls(mh);
      }
      if (!mirrorUrls.length) return;
      const resolvedQuals = new Set();
      const batchHits = (
        await Promise.all(
          mirrorUrls.slice(0, 3).map(async (mUrl) => {
            const hits = await resolveVcloudDirectUrl(mUrl, entry.url, { episode: reqEp }).catch(() => []);
            return hits.map((h) => ({ ...h, mUrl }));
          }),
        )
      )
        .flat()
        .sort((a, b) => (b.score || 0) - (a.score || 0));

      for (const hit of batchHits) {
        const mUrl = hit.mUrl || mirrorUrls[0];
        if (resolvedQuals.size >= 3) break;
        const hMatchPre = hit.url.match(/\b(2160p|1080p|720p|480p)\b/i);
        const preQual = hMatchPre ? hMatchPre[1].toLowerCase() : entry.q;
        if (resolvedQuals.has(preQual)) continue;
        /* Quick 206 verification so broken links or .zip archives never leak */
        const probe = await fetch(hit.url, {
          method: 'GET',
          headers: { Range: 'bytes=0-511', 'User-Agent': UPSTREAM_UAS[0] },
          signal: AbortSignal.timeout(4000),
        }).catch(() => null);
        if (!probe || (probe.status !== 206 && probe.status !== 200)) continue;
          const pct = String(probe.headers.get('content-type') || '').toLowerCase();
          const pcd = String(probe.headers.get('content-disposition') || '').toLowerCase();
          const rawBuf = Buffer.from(await probe.arrayBuffer().catch(() => new ArrayBuffer(0)));
          if (pct.includes('text/html') || pct.includes('application/json') || /\.zip(?:["\s;]|$)/i.test(pcd)) continue;
          if (rawBuf.length >= 4 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b && (rawBuf[2] === 0x03 || rawBuf[2] === 0x05)) continue;
          if (rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString('ascii') === 'Rar!') continue;

          const isHevc = entry.isHevc || /\b(x265|hevc|10bit|ddp)\b/i.test(hit.url);
          const hMatch = hit.url.match(/\b(2160p|1080p|720p|480p)\b/i);
          const qual = hMatch ? hMatch[1].toLowerCase() : entry.q;
          if (resolvedQuals.has(qual)) continue;
          const heightNum = parseInt(qual, 10) || 720;
          const langLbl = parsePostLangLabel(decodeURIComponent(hit.url)) !== 'Original'
            ? parsePostLangLabel(decodeURIComponent(hit.url))
            : postBaseLang;
          const packHaystack = (() => {
            try { return decodeURIComponent(`${pcd} ${entry.info || ''} ${hit.url} ${mUrl} ${entry.url}`); } catch { return `${pcd} ${entry.info || ''} ${hit.url} ${mUrl} ${entry.url}`; }
          })();
          const packMatch = kind === 'tv'
            ? packHaystack.match(/(?:\b|S\d+[.\s_-]*)E?0*(\d{1,3})\s*(?:-|to|\u2013)\s*E?0*(\d{1,3})\b/i)
            : null;
          const pStart = packMatch ? Number(packMatch[1]) : 0;
          const pEnd = packMatch ? Number(packMatch[2]) : 0;
          if (kind === 'tv' && pStart > 0 && pEnd >= pStart && pEnd - pStart <= 30 && (reqEp < pStart || reqEp > pEnd)) {
            continue;
          }
          const isMultiEpPack = Boolean(kind === 'tv' && pEnd > pStart && pEnd - pStart <= 30 && reqEp >= pStart && reqEp <= pEnd);
          const packRange = isMultiEpPack ? `${pStart}-${pEnd}` : '';

          if (langLbl.includes('/') && heightNum < 2000) {
            const signedUrl = signMediaUrl(hit.url);
            if (!probeCache.has(hit.url)) probeCache.set(hit.url, ffprobeAudioTracks(`http://127.0.0.1:${PORT}${signedUrl}`, langLbl));
            const audioTracks = await probeCache.get(hit.url);
            if (audioTracks.length > 1) {
              const rawMParam = signedUrl.replace(/^\/api\/media\?m=/, '');
              audioTracks.forEach((tr, idx) => {
                const compAudioUrl = idx > 0
                  ? `/api/audio?m=${rawMParam}&at=${tr.idx}`
                  : undefined;
                extracted.push({
                  id: `vc-r2-${sidKey(topPost.p.id, `${qual}-a${tr.idx}`)}`,
                  scraperName: 'VIVEK Cloud R2',
                  label: `Audio - ${tr.name}`,
                  quality: qual,
                  type: 'mp4',
                  isHevc,
                  audioCodec: tr.isAac ? 'aac' : 'eac3',
                  url: signedUrl,
                  ...(compAudioUrl ? { compAudioUrl } : {}),
                  ...(isMultiEpPack ? { isMultiEpPack: true, packRange } : {}),
                  height: heightNum,
                });
              });
              resolvedQuals.add(qual);
              continue;
            }
          }

          extracted.push({
            id: `vc-r2-${sidKey(topPost.p.id, `${qual}-${langLbl}`)}`,
            scraperName: 'VIVEK Cloud R2',
            label: langLbl,
            quality: qual,
            type: 'mp4',
            isHevc,
            url: hit.url,
            ...(isMultiEpPack ? { isMultiEpPack: true, packRange } : {}),
            height: heightNum,
          });
          resolvedQuals.add(qual);
      }
    }),
  );

  if (!extracted.length) return null;
  extracted.sort((a, b) => {
    if (a.isHevc !== b.isHevc) return a.isHevc ? 1 : -1;
    return b.height - a.height;
  });
  const lines = extracted.map(({ isHevc, height, ...s }) => JSON.stringify({ source: s }));
  lines.push(JSON.stringify({ done: true, found: true }));
  return { status: 200, ct: 'application/x-ndjson; charset=utf-8', body: Buffer.from(lines.join('\n') + '\n', 'utf8') };
}

const FFPROBE_LANG_NAMES = {
  hin: 'Hindi', hi: 'Hindi', hindi: 'Hindi',
  tel: 'Telugu', te: 'Telugu', telugu: 'Telugu',
  tam: 'Tamil', ta: 'Tamil', tamil: 'Tamil',
  mal: 'Malayalam', ml: 'Malayalam',
  kan: 'Kannada', kn: 'Kannada',
  eng: 'English', en: 'English',
  jpn: 'Japanese', ja: 'Japanese',
  kor: 'Korean', ko: 'Korean',
  ben: 'Bengali', bn: 'Bengali',
  mar: 'Marathi', mr: 'Marathi',
};

/**
 * Probe audio streams inside a remote MKV/MP4 URL so multi-audio files can be
 * exposed as individual selectable tracks in the player Audio menu.
 */
function ffprobeAudioTracks(mediaUrl, fallbackLabel = '') {
  const hintNames = String(fallbackLabel || '')
    .replace(/^Audio\s*-\s*/i, '')
    .split(/\s*\/\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return new Promise((resolve) => {
    execFile(
      'ffprobe',
      ['-v', 'error', '-seekable', '0', '-analyzeduration', '300000', '-probesize', '300000', '-select_streams', 'a', '-show_entries', 'stream=codec_name,profile,channels:stream_tags=language', '-of', 'json', mediaUrl],
      { timeout: 8000 },
      (err, stdout) => {
        if (err || !stdout) { resolve([]); return; }
        try {
          const parsed = JSON.parse(stdout);
          const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
          if (streams.length <= 1) { resolve([]); return; }
          const seen = new Set();
          const out = [];
          streams.forEach((st, idx) => {
            const rawTag = String(st?.tags?.language || '').toLowerCase().trim();
            const mapped = FFPROBE_LANG_NAMES[rawTag] || hintNames[idx] || `Track ${idx + 1}`;
            const uniq = seen.has(mapped) ? `${mapped} (${idx + 1})` : mapped;
            seen.add(uniq);
            const codec = String(st?.codec_name || '').toLowerCase();
            const prof = String(st?.profile || '');
            const ch = Number(st?.channels) || 2;
            out.push({ idx, name: uniq, channels: ch, isAac: codec === 'aac' && ch <= 2 && !/he-aac/i.test(prof) });
          });
          resolve(out);
        } catch {
          resolve([]);
        }
      },
    );
  });
}

function sidKey(sid, h) {
  return crypto.createHash('md5').update(`${sid}:${h}`).digest('hex').slice(0, 8);
}

const edgeMediaHosts = new Map();
const edgeHlsHosts = new Map();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'vivek-cinema', edge: EDGE_MODE }));
    return;
  }

  /* Authenticated Regional Edge Relay endpoints (invoked by primary server via X-VC-Edge HMAC) */
  if (url.pathname === '/api/edge/extract') {
    if (!verifyEdgeHeader(req)) {
      sendJsonError(req, res, 403, 'unauthorized');
      return;
    }
    const sp = url.searchParams;
    const edgeKey = `edge:${sp.get('type') || 'movie'}:${sp.get('tmdb_id') || sp.get('id') || ''}:${sp.get('season') || ''}:${sp.get('episode') || ''}`;
    if (sp.get('fresh') === '1') apiCache.store.delete(edgeKey);
    const hasUrls = (r) => Boolean(r && r.status === 200 && r.body && r.body.includes('"url"'));
    const isUnrel = (r) => Boolean(r && r.status === 200 && r.body && r.body.includes('"unreleased":true'));
    const result = await apiCache.getOrLoad(edgeKey, 45 * 60 * 1000, async () => {
      const eCtx = {
        type: sp.get('type') || 'movie',
        tmdbId: sp.get('tmdb_id') || sp.get('id') || '',
        title: sp.get('title') || '',
        year: sp.get('year') || '',
        season: sp.get('season') || '',
        episode: sp.get('episode') || '',
      };
      const p1 = resolveDirectMovieBox(eCtx).catch(() => null);
      const p2Raw = fetchWithRetry(`${UP}/api/cinemaos-extract?${sp.toString()}`, 6500).catch(() => null);
      const p2 = p2Raw.then(stripExternalMbSources);
      const p3 = resolveM4uVcloud(eCtx).catch(() => null);
      const p4 = eCtx.type === 'tv'
        ? resolveAnimeWorldStreams(eCtx, { signHlsUrl, signHlsSubUrl })
            .then((r) => (r?.sources?.length
              ? { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ done: true, found: true, sources: r.sources })) }
              : null))
            .catch(() => null)
        : Promise.resolve(null);
      const getEdgeMbFallback = async () => {
        const fb1 = await extractVerifiedMbFallback(await p2Raw, eCtx).catch(() => null);
        if (fb1) return fb1;
        const zRaw = await fetchWithRetry(`${ZAKA_HOST}/api2/?${sp.toString()}`, 7000).catch(() => null);
        return extractVerifiedMbFallback(zRaw, eCtx).catch(() => null);
      };
      Promise.allSettled([p4, p1, p3, p2]).then(async (settled) => {
        let merged = buildMergedResp(settled.map((x) => (x.status === 'fulfilled' ? x.value : null)));
        const onlyPacks = merged ? parseSourcesFromResp(merged).every((s) => s?.isMultiEpPack) : false;
        if (!merged || onlyPacks) {
          const fb = await getEdgeMbFallback().catch(() => null);
          if (fb) merged = buildMergedResp([merged, fb].filter(Boolean));
        }
        if (merged && hasUrls(merged)) {
          apiCache.store.set(edgeKey, { val: merged, exp: Date.now() + 45 * 60 * 1000 });
        }
      }).catch(() => {});
      const first = await new Promise((resolve) => {
        let done = 0;
        let settled = false;
        let r1 = null;
        let r2 = null;
        let r3 = null;
        let r4 = null;
        let graceTimer = null;
        const finish = async () => {
          if (settled) return;
          settled = true;
          clearTimeout(graceTimer);
          let m = buildMergedResp([r4, r1, r3, r2]);
          const onlyPacks = m ? parseSourcesFromResp(m).every((s) => s?.isMultiEpPack) : false;
          if (!m || !hasUrls(m) || onlyPacks) {
            const fb = await getEdgeMbFallback().catch(() => null);
            if (fb) m = buildMergedResp([m, fb].filter(Boolean));
          }
          resolve(m && hasUrls(m) ? m : null);
        };
        p1.then((r) => {
          if (isUnrel(r)) {
            if (!settled) { settled = true; clearTimeout(graceTimer); resolve(r); }
            return;
          }
          if (hasUrls(r)) r1 = r;
          done += 1;
          if (!settled) {
            if (done >= 4 || (r1 && done >= 2)) finish();
            else if (r1 && !graceTimer) graceTimer = setTimeout(finish, 300);
          }
        });
        p3.then((r) => {
          if (hasUrls(r)) r3 = r;
          done += 1;
          if (!settled) {
            const r3OnlyPacks = r3 ? parseSourcesFromResp(r3).every((s) => s?.isMultiEpPack) : false;
            if (done >= 4 || (r1 && r3 && !r3OnlyPacks)) finish();
            else if (r3 && !graceTimer) graceTimer = setTimeout(finish, r3OnlyPacks ? 2800 : 600);
          }
        });
        p2.then((r) => {
          if (hasUrls(r)) r2 = r;
          done += 1;
          if (!settled) {
            if (done >= 4) finish();
            else if (r2 && !graceTimer) graceTimer = setTimeout(finish, 1800);
          }
        });
        p4.then((r) => {
          if (hasUrls(r)) r4 = r;
          done += 1;
          if (!settled) {
            if (done >= 4) finish();
            else if (r4 && !graceTimer) graceTimer = setTimeout(finish, 400);
          }
        });
      });
      return first || { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
    });
    if (!hasUrls(result) && !isUnrel(result)) apiCache.store.delete(edgeKey);
    res.writeHead(200, { 'content-type': result.ct, 'cache-control': 'no-store' });
    res.end(result.body);
    return;
  }

  if (url.pathname === '/api/edge/subs') {
    if (!verifyEdgeHeader(req)) {
      sendJsonError(req, res, 403, 'unauthorized');
      return;
    }
    const rawSubUrl = url.searchParams.get('url') || '';
    if (!isSafePublicHttpsUrl(rawSubUrl)) {
      sendJsonError(req, res, 400, 'invalid_url');
      return;
    }
    const subRes = await mbRequest(rawSubUrl, {
      headers: { Accept: 'text/vtt, text/plain, */*', Referer: 'https://h5.aoneroom.com/' },
      timeoutMs: 9000,
    }).catch(() => null);
    if (!subRes || subRes.status !== 200 || !subRes.body.length) {
      sendJsonError(req, res, 502, 'sub_upstream');
      return;
    }
    const body = Buffer.from(srtToVtt(subRes.body.toString('utf8')), 'utf8');
    res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
    return;
  }

  if (req.method === 'OPTIONS' && (url.pathname === '/api/audio' || url.pathname === '/api/media' || url.pathname === '/api/hls')) {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-VC-Token, Range, Origin',
      'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges',
      'access-control-max-age': '86400',
    });
    res.end();
    return;
  }

  /* Balanced Dolby Atmos mastering chain: deep 58Hz mass bass + 105Hz punch, 260Hz mud trench, warm dialogue, zero clipping/disturbance */
  const buildStudioAfChain = (withFade = false) =>
    [
      ...(withFade ? ['afade=t=in:st=0:d=0.05'] : []),
      'highpass=f=34',
      'aresample=matrix_encoding=dplii:async=1:first_pts=0',
      'bass=g=2.8:f=58:w=0.65',
      'equalizer=f=105:t=q:w=1.25:g=1.5',
      'equalizer=f=260:t=q:w=1.35:g=-2.6',
      'equalizer=f=1950:t=q:w=0.95:g=1.4',
      'equalizer=f=4200:t=q:w=1.3:g=0.6',
      'equalizer=f=11500:t=q:w=1.1:g=0.9',
      'stereotools=mlev=1.02:slev=1.12',
      'acompressor=threshold=0.18:ratio=1.6:attack=28:release=220:knee=8:makeup=1.35',
      'alimiter=limit=0.86:attack=8:release=110:level=0',
    ].join(',');

  /* Audio-Only Companion Stream (/api/audio?m=...&at=N&acopy=0|1&ss=T) -> Stereo MP3 (universal HTML5 <audio>) with zero video overhead */
  if (url.pathname === '/api/audio') {
    const rawM = url.searchParams.get('m') || '';
    const target = verifyMediaToken(rawM);
    if (!target) {
      sendJsonError(req, res, 403, 'unauthorized_audio');
      return;
    }
    const ssSec = Math.max(0, Number(url.searchParams.get('ss') || 0));
    const atIdx = Math.max(0, Math.min(7, Number(url.searchParams.get('at') || 0))) || 0;
    const copyAudio = url.searchParams.get('acopy') === '1';
    const localSrc = `http://127.0.0.1:${PORT}/api/media?m=${encodeURIComponent(rawM)}`;
    let clientClosed = false;
    let activeFf = null;
    req.once('close', () => {
      clientClosed = true;
      try { activeFf?.kill('SIGKILL'); } catch {}
    });
    const startAudio = (attempt) => {
      if (clientClosed || res.writableEnded) return;
      const probeSz = attempt === 0 ? '500000' : '1500000';
      const analyzeUs = attempt === 0 ? '400000' : '1200000';
      const preRoll = ssSec > 0.2 ? Math.min(ssSec, 0.35) : 0;
      const fastSeek = ssSec > 0.2 ? Math.max(0, ssSec - preRoll) : 0;
      const afChain = buildStudioAfChain(ssSec > 0.2);
      const ffArgs = [
        '-nostdin', '-hide_banner', '-loglevel', 'error',
        '-analyzeduration', analyzeUs, '-probesize', probeSz,
        ...(ssSec > 0.2 ? ['-ss', fastSeek.toFixed(3)] : ['-seekable', '0']),
        '-i', localSrc,
        ...(ssSec > 0.2 ? ['-ss', preRoll.toFixed(3)] : []),
        '-vn', '-map', `0:a:${atIdx}?`,
        ...(copyAudio
          ? ['-c:a', 'copy', '-f', 'adts', 'pipe:1']
          : [
              '-af', afChain,
              '-c:a', 'libmp3lame', '-ac', '2', '-ar', '48000', '-b:a', '320k',
              '-f', 'mp3', 'pipe:1',
            ]),
      ];
      const ff = spawn('ffmpeg', ffArgs);
      activeFf = ff;
      let wroteHead = false;
      let settled = false;
      const headGuard = setTimeout(() => {
        if (!wroteHead && !settled) {
          try { ff.kill('SIGKILL'); } catch {}
        }
      }, attempt === 0 ? 11000 : 14000);
      ff.stdout.on('data', (chunk) => {
        if (!wroteHead) {
          wroteHead = true;
          clearTimeout(headGuard);
          res.writeHead(200, {
            'content-type': copyAudio ? 'audio/aac' : 'audio/mpeg',
            'access-control-allow-origin': '*',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          });
        }
        if (!res.writableEnded && !res.write(chunk)) {
          ff.stdout.pause();
          res.once('drain', () => ff.stdout.resume());
        }
      });
      const onDone = () => {
        if (settled) return;
        settled = true;
        clearTimeout(headGuard);
        if (clientClosed || res.writableEnded) return;
        if (!wroteHead && attempt < 1) {
          setTimeout(() => startAudio(attempt + 1), 400);
          return;
        }
        if (!res.headersSent) sendJsonError(req, res, 502, 'audio_stream_failed');
        else if (!res.writableEnded) res.end();
      };
      ff.on('error', onDone);
      ff.on('close', onDone);
    };
    startAudio(0);
    return;
  }

  /* Authenticated Streaming Range Proxy (/api/media?m=...) for CDNs requiring Referer bypass or regional edge relay */
  if (url.pathname === '/api/media') {
    const rawM = url.searchParams.get('m') || '';
    const target = verifyMediaToken(rawM);
    if (!target) {
      sendJsonError(req, res, 403, 'unauthorized_media');
      return;
    }
    let targetHost = '';
    try { targetHost = new URL(target).hostname; } catch {}
    const rawDl = String(url.searchParams.get('dl') || '').replace(/[^a-zA-Z0-9._\- ]+/g, '').trim().slice(0, 96);
    const decodedTarget = (() => { try { return decodeURIComponent(target); } catch { return target; } })();
    const dlExt = /\.mkv(?:["\s?&#]|$)/i.test(decodedTarget) ? '.mkv' : '.mp4';
    const dlName = rawDl ? (/\.(mp4|mkv|webm)$/i.test(rawDl) ? rawDl : `${rawDl}${dlExt}`) : '';
    const wantRemuxMp4 = url.searchParams.get('mp4') === '1' && !dlName && req.method !== 'HEAD';
    const reqUa = String(req.headers['user-agent'] || '');
    const isNativeExtPlayer =
      !req.headers.origin &&
      (url.searchParams.get('direct') === '1' || /\b(?:VLC|LibVLC|MXPlayer|ExoPlayer|mpv|Kodi|Nova|JustVideoPlayer|stagefright|Lavf)\b/i.test(reqUa)) &&
      !/Lavf/i.test(reqUa);
    if (
      req.method === 'GET' &&
      !dlName &&
      !wantRemuxMp4 &&
      isNativeExtPlayer &&
      /pixeldrain\.(?:com|dev)/i.test(targetHost)
    ) {
      res.writeHead(302, {
        location: target,
        'cache-control': 'no-store',
        'access-control-allow-origin': '*',
        'referrer-policy': 'no-referrer',
      });
      res.end();
      return;
    }

    const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
    const refPool = ['https://movieboxhd.net/', 'https://123movienow.cc/', 'https://gamerxyt.com/'];
    const retryableBlock = new Set([403, 426, 429, 451]);
    let finished = false;
    let activeUpReq = null;
    let sentBytes = 0;
    let expectedTotal = 0;
    let dlResumeRetries = 0;

    if (wantRemuxMp4) {
      const ssSec = Math.max(0, Number(url.searchParams.get('ss') || 0));
      const atIdx = Math.max(0, Math.min(7, Number(url.searchParams.get('at') || 0))) || 0;
      const copyAudio = url.searchParams.get('acopy') === '1';
      const localSrc = `http://127.0.0.1:${PORT}/api/media?m=${encodeURIComponent(rawM)}`;
      let clientClosed = false;
      let activeFf = null;
      req.once('close', () => {
        clientClosed = true;
        try { activeFf?.kill('SIGKILL'); } catch {}
      });
      const startRemux = (attempt) => {
        if (clientClosed || res.writableEnded) return;
        const probeSz = attempt === 0 ? '600000' : '1500000';
        const analyzeUs = attempt === 0 ? '500000' : '1200000';
        const ffArgs = [
          '-nostdin', '-hide_banner', '-loglevel', 'error',
          '-analyzeduration', analyzeUs, '-probesize', probeSz,
          ...(ssSec > 1 ? ['-ss', String(Math.floor(ssSec))] : ['-seekable', '0']),
          '-i', localSrc,
          '-map', '0:v:0', '-map', `0:a:${atIdx}?`,
          '-c:v', 'copy',
          ...(copyAudio ? ['-c:a', 'copy'] : ['-af', buildStudioAfChain(false), '-c:a', 'aac', '-ac', '2', '-b:a', '256k']),
          '-avoid_negative_ts', 'make_zero',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
          '-frag_duration', '1000000',
          '-f', 'mp4', 'pipe:1',
        ];
        const ff = spawn('ffmpeg', ffArgs);
        activeFf = ff;
        let wroteHead = false;
        let settled = false;
        const headGuard = setTimeout(() => {
          if (!wroteHead && !settled) {
            try { ff.kill('SIGKILL'); } catch {}
          }
        }, attempt === 0 ? 11000 : 14000);
        ff.stdout.on('data', (chunk) => {
          if (!wroteHead) {
            wroteHead = true;
            clearTimeout(headGuard);
            res.writeHead(200, {
              'content-type': 'video/mp4',
              'access-control-allow-origin': '*',
              'cache-control': 'no-store',
              'referrer-policy': 'no-referrer',
            });
          }
          if (!res.writableEnded && !res.write(chunk)) {
            ff.stdout.pause();
            res.once('drain', () => ff.stdout.resume());
          }
        });
        const onFailOrClose = () => {
          if (settled) return;
          settled = true;
          clearTimeout(headGuard);
          if (clientClosed || res.writableEnded) return;
          if (!wroteHead && attempt < 1) {
            setTimeout(() => startRemux(attempt + 1), 450);
            return;
          }
          if (!res.headersSent) sendJsonError(req, res, 502, 'remux_failed');
          else if (!res.writableEnded) res.end();
        };
        ff.on('error', onFailOrClose);
        ff.on('close', onFailOrClose);
      };
      startRemux(0);
      return;
    }

    const reqRangeHeader = String(req.headers.range || '');
    const openRangeMatch = reqRangeHeader.match(/^bytes=(\d+)-$/i);
    const finiteRangeMatch = reqRangeHeader.match(/^bytes=(\d+)-(\d+)$/i);
    const reqStartByte = openRangeMatch ? Number(openRangeMatch[1]) : (finiteRangeMatch ? Number(finiteRangeMatch[1]) : 0);
    const reqEndByte = finiteRangeMatch ? Number(finiteRangeMatch[2]) : -1;

    const pipeFrom = (uStr, refIdx, redirLeft, resumeOffset = 0, retry429 = 0) => {
      let u;
      try {
        u = new URL(uStr);
      } catch {
        if (!res.headersSent) res.writeHead(400);
        res.end();
        return;
      }
      const isEdgeHop = Boolean(EDGE_URL && uStr.startsWith(EDGE_URL));
      const isR2Host = /r2\.cloudflarestorage\.com/i.test(u.hostname);
      const isNoRefHost = isR2Host || /hakunaymatata\.com|pixeldrain\.(?:com|dev)/i.test(u.hostname);
      const isWorkerHost = /\.workers\.dev\b/i.test(u.hostname);
      const ua = UPSTREAM_UAS[uaIdx % UPSTREAM_UAS.length];
      uaIdx += 1;
      const upHdrs = {
        Accept: '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': ua,
      };
      if (!isEdgeHop && !isNoRefHost && !isWorkerHost) {
        upHdrs.Referer = refPool[refIdx % refPool.length];
      } else if (!isEdgeHop && isWorkerHost) {
        upHdrs.Referer = 'https://gamerxyt.com/';
      }
      const isSignedS3Get = method === 'HEAD' && /X-Amz-Signature=/i.test(u.search);
      const isSynthRange = method === 'GET' && !reqRangeHeader && resumeOffset === 0 && (/X-Amz-Signature=/i.test(u.search) || isWorkerHost);
      const upMethod = isSignedS3Get ? 'GET' : method;
      if (resumeOffset > 0) {
        const nextStart = reqStartByte + resumeOffset;
        upHdrs.Range = reqEndByte >= nextStart ? `bytes=${nextStart}-${reqEndByte}` : `bytes=${nextStart}-`;
      } else if (isSignedS3Get) {
        upHdrs.Range = 'bytes=0-0';
      } else if (isSynthRange) {
        upHdrs.Range = 'bytes=0-';
      } else {
        if (reqRangeHeader) upHdrs.Range = reqRangeHeader;
        if (req.headers['if-range']) upHdrs['If-Range'] = req.headers['if-range'];
      }
      const upReq = https.request(
        {
          hostname: u.hostname,
          port: u.port || 443,
          path: u.pathname + u.search,
          method: upMethod,
          agent: tlsAgent,
          headers: upHdrs,
        },
        (upRes) => {
          const st = upRes.statusCode || 502;
          if ([301, 302, 303, 307, 308].includes(st) && upRes.headers.location && redirLeft > 0) {
            upRes.resume();
            pipeFrom(new URL(upRes.headers.location, uStr).toString(), refIdx, redirLeft - 1, resumeOffset, 0);
            return;
          }
          const max429Retries = (!EDGE_MODE && EDGE_URL) ? 1 : 3;
          if (resumeOffset === 0 && !isEdgeHop && st === 429 && retry429 < max429Retries) {
            upRes.resume();
            setTimeout(() => { if (!finished) pipeFrom(uStr, refIdx + 1, redirLeft, 0, retry429 + 1); }, (!EDGE_MODE && EDGE_URL) ? 250 : 450 * (retry429 + 1));
            return;
          }
          if (resumeOffset === 0 && !isEdgeHop && !isR2Host && !isWorkerHost && st === 403 && refIdx + 1 < refPool.length) {
            upRes.resume();
            pipeFrom(uStr, refIdx + 1, redirLeft, 0, 0);
            return;
          }
          if (resumeOffset === 0 && !isEdgeHop && !EDGE_MODE && EDGE_URL && (retryableBlock.has(st) || st >= 500)) {
            upRes.resume();
            if (targetHost && !isWorkerHost && !isR2Host) edgeMediaHosts.set(targetHost, Date.now() + 30 * 60 * 1000);
            pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1, 0, 0);
            return;
          }
          if (resumeOffset === 0) {
            let outCt = upRes.headers['content-type'] || 'video/mp4';
            const upCd = String(upRes.headers['content-disposition'] || '');
            let decodedUrlStr = uStr;
            try { decodedUrlStr = decodeURIComponent(uStr); } catch {}
            if (/octet-stream/i.test(outCt)) {
              outCt = (/\.mkv(?:["\s?&#]|$)/i.test(decodedUrlStr) || /\.mkv(?:["\s;]|$)/i.test(upCd)) ? 'video/x-matroska' : 'video/mp4';
            }
            const outHdrs = {
              'content-type': outCt,
              'accept-ranges': upRes.headers['accept-ranges'] || 'bytes',
              'access-control-allow-origin': '*',
              'cache-control': 'private, max-age=1800',
              'referrer-policy': 'no-referrer',
            };
            const cr = String(upRes.headers['content-range'] || '');
            const totalM = cr.match(/\/(\d+)$/);
            const outSt = (isSignedS3Get || isSynthRange) && st === 206 ? 200 : st;
            if (dlName && outSt >= 200 && outSt < 300) {
              outHdrs['content-disposition'] = `attachment; filename="${dlName}"`;
            }
            if ((isSignedS3Get || isSynthRange) && totalM) {
              outHdrs['content-length'] = totalM[1];
              if (!reqRangeHeader) expectedTotal = Number(totalM[1]) || 0;
            } else if (upRes.headers['content-length']) {
              outHdrs['content-length'] = upRes.headers['content-length'];
              if (st === 200 || st === 206) {
                expectedTotal = Number(upRes.headers['content-length']) || 0;
              }
            }
            if (!isSignedS3Get && !isSynthRange && upRes.headers['content-range']) outHdrs['content-range'] = upRes.headers['content-range'];
            if (upRes.headers.etag) outHdrs.etag = upRes.headers.etag;
            if (!res.headersSent) res.writeHead(outSt, outHdrs);
            if (method === 'HEAD') {
              upRes.destroy();
              res.end();
              return;
            }
          } else if (st !== 206) {
            upRes.resume();
            if (!finished) res.end();
            return;
          }

          upRes.on('data', (chunk) => {
            if (finished) return;
            sentBytes += chunk.length;
            if (!res.write(chunk)) {
              upRes.pause();
              res.once('drain', () => {
                if (!finished) upRes.resume();
              });
            }
          });
          upRes.on('end', () => {
            if (finished) return;
            if (expectedTotal > 0 && sentBytes < expectedTotal && dlResumeRetries < 4) {
              dlResumeRetries += 1;
              pipeFrom(uStr, refIdx, redirLeft, sentBytes, 0);
              return;
            }
            finished = true;
            res.end();
          });
          upRes.on('error', () => {
            if (finished) return;
            if (expectedTotal > 0 && sentBytes < expectedTotal && dlResumeRetries < 4) {
              dlResumeRetries += 1;
              pipeFrom(uStr, refIdx, redirLeft, sentBytes, 0);
              return;
            }
            finished = true;
            res.end();
          });
        },
      );
      activeUpReq = upReq;
      upReq.setTimeout(dlName ? 60000 : 25000, () => upReq.destroy(new Error('media timeout')));
      upReq.on('error', () => {
        if (finished) return;
        if (res.headersSent && expectedTotal > 0 && sentBytes < expectedTotal && dlResumeRetries < 4) {
          dlResumeRetries += 1;
          pipeFrom(uStr, refIdx, redirLeft, sentBytes, 0);
          return;
        }
        if (resumeOffset === 0 && !isEdgeHop && !EDGE_MODE && EDGE_URL && !res.headersSent) {
          if (targetHost && !isWorkerHost && !isR2Host) edgeMediaHosts.set(targetHost, Date.now() + 30 * 60 * 1000);
          pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1, 0, 0);
          return;
        }
        finished = true;
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      upReq.end();
    };

    /* 4x parallel 512KB chunk pipelining for bandwidth-shaped R2 open-ended video streams */
    const parallelR2Ctrl = new AbortController();
    const abortUpstream = () => {
      if (finished) return;
      finished = true;
      try { parallelR2Ctrl.abort(); } catch {}
      try { activeUpReq?.destroy(); } catch {}
    };
    req.once('aborted', abortUpstream);
    res.once('close', () => {
      if (!res.writableEnded) abortUpstream();
    });

    /* Instant-TTFB streaming R2 / workers.dev sliding-window pipeline: 128KB fast start + 6x512KB concurrent workers */
    const pipeParallelR2 = async (uStr) => {
      const FIRST_CHUNK = 131072;
      const CHUNK = 524288;
      const CONC = /pixeldrain\./i.test(uStr) ? 4 : 6;
      const MAX_AHEAD = 10;
      const isWrk = /\.workers\.dev\b/i.test(uStr);
      const mkHdrs = (sByte, eByte) => ({
        Accept: '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': isWrk
          ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          : UPSTREAM_UAS[0],
        Range: `bytes=${sByte}-${eByte}`,
        ...(isWrk ? { Referer: 'https://gamerxyt.com/' } : {}),
      });
      const fetchChunk = async (sByte, eByte) => {
        const hdrs = mkHdrs(sByte, eByte);
        for (let t = 0; t < 4; t += 1) {
          if (finished) return null;
          try {
            const rr = await fetch(uStr, { headers: hdrs, signal: parallelR2Ctrl.signal });
            if (rr.status === 429 && t < 3) {
              try { await rr.body?.cancel(); } catch {}
              await new Promise((r) => setTimeout(r, 300 * (t + 1)));
              continue;
            }
            if (rr.status !== 206 && rr.status !== 200) return { status: rr.status };
            const buf = Buffer.from(await rr.arrayBuffer());
            return { status: rr.status, buf };
          } catch {
            if (finished || t === 3) return null;
            await new Promise((r) => setTimeout(r, 250));
          }
        }
        return null;
      };

      const reqFirstEnd = (reqEndByte >= reqStartByte) ? Math.min(reqEndByte, reqStartByte + FIRST_CHUNK - 1) : (reqStartByte + FIRST_CHUNK - 1);
      const firstHdrs = mkHdrs(reqStartByte, reqFirstEnd);
      let firstRes = null;
      for (let t = 0; t < 3 && !finished; t += 1) {
        try {
          firstRes = await fetch(uStr, { headers: firstHdrs, signal: parallelR2Ctrl.signal });
          if (firstRes.status === 429 && t < 2) {
            try { await firstRes.body?.cancel(); } catch {}
            firstRes = null;
            await new Promise((r) => setTimeout(r, 300 * (t + 1)));
            continue;
          }
          break;
        } catch {
          firstRes = null;
          if (t < 2) await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (finished) return;
      const fCr = String(firstRes?.headers?.get('content-range') || '');
      const fTm = fCr.match(/\/(\d+)$/);
      const totalSize = fTm ? Number(fTm[1]) : 0;
      if (!firstRes || firstRes.status !== 206 || !totalSize || !firstRes.body) {
        try { await firstRes?.body?.cancel(); } catch {}
        pipeFrom(target, 0, 2, 0, 0);
        return;
      }
      const endByte = (reqEndByte >= reqStartByte && reqEndByte < totalSize) ? reqEndByte : (totalSize - 1);
      const expectedLen = Math.max(1, endByte - reqStartByte + 1);
      let outCt = firstRes.headers.get('content-type') || 'video/x-matroska';
      const firstCd = firstRes.headers.get('content-disposition') || '';
      if (/octet-stream/i.test(outCt)) {
        outCt = (/\.mkv(?:["\s?&#]|$)/i.test(decodedTarget) || /\.mkv(?:["\s;]|$)/i.test(firstCd)) ? 'video/x-matroska' : 'video/mp4';
      }
      const outSt = reqRangeHeader ? 206 : 200;
      res.writeHead(outSt, {
        'content-type': outCt,
        'accept-ranges': 'bytes',
        ...(outSt === 206 ? { 'content-range': `bytes ${reqStartByte}-${endByte}/${totalSize}` } : {}),
        ...(dlName ? { 'content-disposition': `attachment; filename="${dlName}"` } : {}),
        'content-length': String(expectedLen),
        'access-control-allow-origin': '*',
        'cache-control': 'private, max-age=1800',
        'referrer-policy': 'no-referrer',
      });

      /* Launch 6 sliding-window workers immediately with zero upfront array allocation */
      const remStart = reqStartByte + FIRST_CHUNK;
      const totalChunks = remStart <= endByte ? Math.ceil((endByte - remStart + 1) / CHUNK) : 0;
      let nextJob = 0;
      let writeIdx = 0;
      let failedWorker = false;
      const ready = new Map();
      const waiters = new Set();
      const notify = () => {
        waiters.forEach((fn) => fn());
        waiters.clear();
      };
      const waitSignal = () => new Promise((resolve) => waiters.add(resolve));

      const workerPromises = Array.from({ length: Math.min(CONC, totalChunks) }, async () => {
        while (!finished && !failedWorker) {
          while (!finished && !failedWorker && ready.size >= MAX_AHEAD) {
            await waitSignal();
          }
          if (finished || failedWorker) break;
          const idx = nextJob;
          if (idx >= totalChunks) break;
          nextJob += 1;
          const sB = remStart + idx * CHUNK;
          const eB = Math.min(endByte, sB + CHUNK - 1);
          const item = await fetchChunk(sB, eB);
          if (finished) break;
          if (!item || !item.buf || !item.buf.length) {
            failedWorker = true;
            notify();
            break;
          }
          ready.set(idx, item.buf);
          notify();
        }
      });

      let streamedFirst = 0;
      const firstTargetLen = Math.min(FIRST_CHUNK, expectedLen);
      const rdr = firstRes.body.getReader();
      try {
        while (!finished) {
          const { done, value } = await rdr.read();
          if (done) break;
          if (value && value.byteLength) {
            const take = streamedFirst + value.byteLength > expectedLen ? value.subarray(0, expectedLen - streamedFirst) : value;
            streamedFirst += take.byteLength;
            if (take.byteLength && !res.write(take)) {
              await new Promise((resolve) => res.once('drain', resolve));
            }
            if (streamedFirst >= expectedLen) {
              try { await rdr.cancel(); } catch {}
              break;
            }
          }
        }
      } catch {
        abortUpstream();
        notify();
        await Promise.allSettled(workerPromises);
        if (!res.writableEnded) res.end();
        return;
      }
      if (!finished && (streamedFirst < firstTargetLen || streamedFirst >= expectedLen)) {
        abortUpstream();
        notify();
        await Promise.allSettled(workerPromises);
        if (!res.writableEnded) res.end();
        return;
      }

      while (!finished && writeIdx < totalChunks) {
        if (!ready.has(writeIdx)) {
          if (failedWorker) break;
          await waitSignal();
          continue;
        }
        const buf = ready.get(writeIdx);
        ready.delete(writeIdx);
        writeIdx += 1;
        notify();
        if (!res.write(buf)) {
          await new Promise((resolve) => res.once('drain', resolve));
        }
      }
      abortUpstream();
      notify();
      await Promise.allSettled(workerPromises);
      if (!res.writableEnded) res.end();
    };

    const edgeUntil = (!EDGE_MODE && EDGE_URL && targetHost) ? (edgeMediaHosts.get(targetHost) || 0) : 0;
    const isInternalFf = /Lavf/i.test(String(req.headers['user-agent'] || ''));
    const isWorkerTarget = /\.workers\.dev\b/i.test(targetHost || '');
    const isR2Target = /r2\.cloudflarestorage\.com/i.test(targetHost || '');
    const isPdTarget = /pixeldrain\.(?:com|dev)/i.test(targetHost || '');
    const largeOrOpenRange = !reqRangeHeader || Boolean(openRangeMatch) || (Boolean(finiteRangeMatch) && reqEndByte - reqStartByte >= 262144);
    const useParallelR2 = method === 'GET' && largeOrOpenRange && (
      isWorkerTarget ||
      (isR2Target && !dlName) ||
      (isPdTarget && !dlName && (!isInternalFf || Boolean(openRangeMatch) || !reqRangeHeader))
    );
    if (useParallelR2) {
      void pipeParallelR2(target);
    } else if (edgeUntil > Date.now()) {
      pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1, 0, 0);
    } else {
      pipeFrom(target, 0, 2, 0, 0);
    }
    return;
  }

  /* Authenticated HLS Playlist Rewriter & Segment Relay (/api/hls?t=...) */
  if (url.pathname === '/api/hls') {
    const rawTok = url.searchParams.get('t') || '';
    const data = verifyHlsToken(rawTok);
    if (!data) {
      sendJsonError(req, res, 403, 'unauthorized_hls');
      return;
    }
    if (data.m && !data.sub) {
      const cachedPl = apiCache.store.get(`hlsPl:${rawTok}`);
      if (cachedPl && cachedPl.exp > Date.now()) {
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'content-length': String(cachedPl.val.length),
          'access-control-allow-origin': '*',
          'cache-control': 'private, max-age=180',
        });
        res.end(cachedPl.val);
        return;
      }
    }
    let uHost = '';
    try { uHost = new URL(data.u).host.toLowerCase(); } catch {}
    const relayViaEdge = async () => {
      if (EDGE_MODE || !EDGE_URL) return false;
      if (uHost) edgeHlsHosts.set(uHost, Date.now() + 30 * 60 * 1000);
      try {
        const er = await fetch(`${EDGE_URL}/api/hls?t=${encodeURIComponent(rawTok)}`, {
          headers: req.headers.range ? { Range: req.headers.range } : {},
          signal: AbortSignal.timeout(22000),
        });
        const eb = Buffer.from(await er.arrayBuffer());
        res.writeHead(er.status, {
          'content-type': er.headers.get('content-type') || (data.m ? 'application/vnd.apple.mpegurl; charset=utf-8' : 'application/octet-stream'),
          'content-length': String(eb.length),
          ...(er.headers.get('content-range') ? { 'content-range': er.headers.get('content-range') } : {}),
          'accept-ranges': er.headers.get('accept-ranges') || 'bytes',
          'access-control-allow-origin': '*',
          'cache-control': er.headers.get('cache-control') || 'private, max-age=300',
        });
        res.end(eb);
        return true;
      } catch {
        return false;
      }
    };

    const hlsEdgeUntil = (!EDGE_MODE && EDGE_URL && uHost) ? (edgeHlsHosts.get(uHost) || 0) : 0;
    if (hlsEdgeUntil > Date.now() && await relayViaEdge()) {
      return;
    }

    const reqHdrs = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': '*/*',
      ...(data.r ? { Referer: data.r } : {}),
      ...(req.headers.range ? { Range: req.headers.range } : {}),
    };
    const fetchHlsUp = async () => {
      for (let t = 0; t < 2; t += 1) {
        try {
          const r = await fetch(data.u, { headers: reqHdrs, redirect: 'follow', signal: AbortSignal.timeout(t === 0 ? 12000 : 18000) });
          if (r.status < 500 && r.status !== 429) return r;
          if (t === 0) {
            try { await r.body?.cancel(); } catch {}
            await new Promise((resT) => setTimeout(resT, 200));
          } else {
            return r;
          }
        } catch (err) {
          if (t === 1) throw err;
          await new Promise((resT) => setTimeout(resT, 200));
        }
      }
      throw new Error('hls_upstream_failed');
    };
    try {
      const up = await fetchHlsUp();
      if (data.sub) {
        if (up.status >= 400 && await relayViaEdge()) return;
        const rawSub = await up.text();
        const vtt = Buffer.from(srtToVtt(rawSub), 'utf8');
        res.writeHead(200, {
          'content-type': 'text/vtt; charset=utf-8',
          'content-length': String(vtt.length),
          'access-control-allow-origin': '*',
          'cache-control': 'private, max-age=1800',
        });
        res.end(vtt);
        return;
      }
      if (data.m) {
        const txt = await up.text();
        if (up.status >= 400 || !txt.includes('#EXTM3U')) {
          if (await relayViaEdge()) return;
          res.writeHead(up.status >= 400 ? up.status : 502, { 'access-control-allow-origin': '*' });
          res.end();
          return;
        }
        const rewritten = rewriteHlsPlaylist(txt, up.url || data.u, data.r || '', {
          lang: data.lang || '',
          targetH: Number(data.h || 0),
          signHlsSegment: (su, sr, isPlaylist) => signHlsUrl(su, sr, '', 0, isPlaylist ? 1 : 0),
        });
        const buf = Buffer.from(rewritten, 'utf8');
        apiCache.store.set(`hlsPl:${rawTok}`, { val: buf, exp: Date.now() + 90 * 1000 });
        res.writeHead(200, {
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'content-length': String(buf.length),
          'access-control-allow-origin': '*',
          'cache-control': 'private, max-age=180',
        });
        res.end(buf);
        return;
      }
      if (up.status >= 400 && await relayViaEdge()) return;
      const upLen = up.headers.get('content-length');
      const upEnc = up.headers.get('content-encoding');
      res.writeHead(up.status, {
        'content-type': 'application/octet-stream',
        ...(upLen && !upEnc ? { 'content-length': upLen } : {}),
        ...(up.headers.get('content-range') ? { 'content-range': up.headers.get('content-range') } : {}),
        'accept-ranges': 'bytes',
        'access-control-allow-origin': '*',
        'cache-control': 'private, max-age=1800',
      });
      if (up.body) {
        const nodeStream = Readable.fromWeb(up.body);
        req.once('close', () => { try { nodeStream.destroy(); } catch {} });
        nodeStream.on('error', () => { if (!res.writableEnded) res.end(); });
        nodeStream.pipe(res);
      } else {
        res.end(Buffer.from(await up.arrayBuffer()));
      }
    } catch {
      if (!res.headersSent && await relayViaEdge()) return;
      if (!res.headersSent) res.writeHead(502, { 'access-control-allow-origin': '*' });
      if (!res.writableEnded) res.end();
    }
    return;
  }

  if (EDGE_MODE) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Not found');
    return;
  }

  if (req.method === 'OPTIONS') {
    const cors = getCorsOrigin(req);
    if (!cors) {
      res.writeHead(403, { vary: 'Origin', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    res.writeHead(204, {
      'access-control-allow-origin': cors,
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-VC-Token, Range',
      'access-control-max-age': '600',
      vary: 'Origin',
    });
    res.end();
    return;
  }

  /* Short-lived HMAC session token minting (bound to origin + User-Agent) */
  if (url.pathname === '/api/session') {
    if (!isAuthorizedOrigin(req)) {
      sendJsonError(req, res, 403, 'forbidden');
      return;
    }
    if (!checkRate(clientIp(req), 'session', 60)) {
      sendJsonError(req, res, 429, 'rate_limited', { 'retry-after': '60' });
      return;
    }
    wakeEdge();
    const issued = signSessionToken(req);
    res.writeHead(200, apiHeaders(req, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    }));
    res.end(JSON.stringify(issued));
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
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
      return;
    }
  }

  /* Fallback TMDB Image proxy (/img/w342/abc.jpg) guarded by origin/referer + rate limit */
  if (url.pathname.startsWith('/img/')) {
    if (!isAuthorizedOrigin(req)) {
      sendJsonError(req, res, 403, 'forbidden');
      return;
    }
    if (!checkRate(clientIp(req), 'img', 240)) {
      sendJsonError(req, res, 429, 'rate_limited', { 'retry-after': '60' });
      return;
    }
    const imgPath = url.pathname.slice('/img'.length);
    if (!/^\/(w185|w300|w342|w500|w780|w1280|original)\/[a-zA-Z0-9._-]+$/.test(imgPath)) {
      res.writeHead(400, apiHeaders(req));
      res.end('bad image path');
      return;
    }
    try {
      const r = await apiCache.getOrLoad(`img:${imgPath}`, 6 * 3600 * 1000, () =>
        fetchUpstream(`https://image.tmdb.org/t/p${imgPath}`, 12000, 'image/*'),
      );
      res.writeHead(r.status, apiHeaders(req, {
        'content-type': r.ct || 'image/jpeg',
        'cache-control': 'public, max-age=604800',
      }));
      res.end(r.body);
    } catch {
      res.writeHead(502, apiHeaders(req));
      res.end();
    }
    return;
  }

  /* Server-cached TMDB proxy (/api/tmdb/*) */
  if (url.pathname.startsWith('/api/tmdb/')) {
    if (!requireApiGuard(req, res, 'tmdb', 360)) return;
    wakeEdge();
    const tmdbPath = url.pathname.slice('/api/tmdb'.length);
    if (!/^\/[a-zA-Z0-9/_-]+$/.test(tmdbPath) || tmdbPath.includes('..')) {
      sendJsonError(req, res, 400, 'invalid_path');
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
      res.writeHead(r.status, apiHeaders(req, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(payload.length),
        ...(useGz ? { 'content-encoding': 'gzip', vary: 'Accept-Encoding, Origin' } : {}),
        'cache-control': 'private, max-age=180',
      }));
      res.end(payload);
    } catch {
      sendJsonError(req, res, 502, 'tmdb_upstream');
    }
    return;
  }

  /* Batch verified OTT provider lookup (/api/providers?ids=movie:123,tv:456) */
  if (url.pathname === '/api/providers') {
    if (!requireApiGuard(req, res, 'providers', 240)) return;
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
    res.writeHead(200, apiHeaders(req, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(body.length),
      'cache-control': 'private, max-age=600',
    }));
    res.end(body);
    return;
  }

  /* Direct HLS-to-TS Attachment Downloader (/api/hls-dl?t=...&dl=...) */
  if (url.pathname === '/api/hls-dl') {
    const data = verifyHlsToken(url.searchParams.get('t') || '');
    if (!data) {
      sendJsonError(req, res, 403, 'unauthorized_hls');
      return;
    }
    const rawDl = String(url.searchParams.get('dl') || 'vivek-cinema').replace(/[^a-zA-Z0-9._\- ]+/g, '').trim().slice(0, 96) || 'vivek-cinema';
    const dlName = rawDl.replace(/\.(mp4|mkv|webm|ts)$/i, '') + '.ts';
    const hdrs = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': '*/*',
      ...(data.r ? { Referer: data.r } : {}),
    };
    try {
      let plUrl = data.u;
      let plTxt = await (await fetch(plUrl, { headers: hdrs, redirect: 'follow', signal: AbortSignal.timeout(15000) })).text();
      if (plTxt.includes('#EXT-X-STREAM-INF:')) {
        const lines = plTxt.split(/\r?\n/);
        let pickUri = '';
        for (let i = 0; i < lines.length; i += 1) {
          if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
            const nxt = (lines[i + 1] || '').trim();
            if (nxt && !nxt.startsWith('#')) {
              pickUri = new URL(nxt, plUrl).toString();
              if (!data.h || lines[i].includes(String(data.h))) break;
            }
          }
        }
        if (pickUri) {
          plUrl = pickUri;
          plTxt = await (await fetch(plUrl, { headers: hdrs, redirect: 'follow', signal: AbortSignal.timeout(15000) })).text();
        }
      }
      const segs = [];
      const initM = plTxt.match(/#EXT-X-MAP:URI="([^"]+)"/);
      if (initM) segs.push(new URL(initM[1], plUrl).toString());
      for (const ln of plTxt.split(/\r?\n/)) {
        const s = ln.trim();
        if (s && !s.startsWith('#')) segs.push(new URL(s, plUrl).toString());
      }
      if (!segs.length) {
        sendJsonError(req, res, 502, 'empty_hls');
        return;
      }
      res.writeHead(200, {
        'content-type': 'video/mp2t',
        'content-disposition': `attachment; filename="${dlName}"`,
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      });
      let aborted = false;
      req.once('aborted', () => { aborted = true; });
      res.once('close', () => { aborted = true; });
      for (const su of segs) {
        if (aborted) break;
        const sr = await fetch(su, { headers: hdrs, redirect: 'follow', signal: AbortSignal.timeout(20000) }).catch(() => null);
        if (sr && sr.ok) {
          const buf = Buffer.from(await sr.arrayBuffer());
          if (!aborted && !res.write(buf)) {
            await new Promise((resolve) => res.once('drain', resolve));
          }
        }
      }
      if (!res.writableEnded) res.end();
    } catch {
      if (!res.headersSent) sendJsonError(req, res, 502, 'hls_dl_failed');
      else res.end();
    }
    return;
  }

  /* Verified 4K Ultra HD Catalog Shelf & Full 4K Index Pagination (/api/4k-shelf) */
  if (url.pathname === '/api/4k-shelf') {
    if (!requireApiGuard(req, res, 'shelf4k', 180)) return;
    const reqPage = Math.max(1, Number(url.searchParams.get('page') || 1));
    const filterType = (url.searchParams.get('type') || '').toLowerCase();
    const q = String(url.searchParams.get('q') || '').trim();
    const data = reqPage === 1 && !q && !filterType
      ? await apiCache.getOrLoad('shelf4k:p1', 30 * 60 * 1000, () => get4kCatalogPage({ page: 1, limit: 24, tmdbKey: TMDB_KEY }))
      : await apiCache.getOrLoad(`shelf4k:p${reqPage}:${filterType}:${q}`, 20 * 60 * 1000, () => get4kCatalogPage({ page: reqPage, limit: 24, type: filterType, q, tmdbKey: TMDB_KEY }));
    const payload = Buffer.from(JSON.stringify(data), 'utf8');
    res.writeHead(200, apiHeaders(req, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(payload.length),
      'cache-control': 'private, max-age=1800',
    }));
    res.end(payload);
    return;
  }

  /* Non-blocking 4K & Cloud Mirror Stream Fetcher (/api/4k-stream) */
  if (url.pathname === '/api/4k-stream') {
    if (!requireApiGuard(req, res, 'stream4k', 120)) return;
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdbId = url.searchParams.get('tmdb_id') || url.searchParams.get('id') || '';
    const title = url.searchParams.get('title') || '';
    const originalTitle = url.searchParams.get('originalTitle') || '';
    const year = url.searchParams.get('year') || '';
    const season = url.searchParams.get('season') || '1';
    const episode = url.searchParams.get('episode') || '1';
    const relCheck = await isTmdbTitleReleased(type, tmdbId, season, episode);
    if (!relCheck.released) {
      const payload = Buffer.from('{"sources":[],"unreleased":true}', 'utf8');
      res.writeHead(200, apiHeaders(req, { 'content-type': 'application/json; charset=utf-8' }));
      res.end(payload);
      return;
    }
    const cacheKey = `s4k:${type}:${tmdbId}:${season}:${episode}`;
    if (url.searchParams.get('fresh') === '1') apiCache.store.delete(cacheKey);
    try {
      const data = await apiCache.getOrLoad(cacheKey, 8 * 60 * 1000, async () => {
        const cachedMeta = /^\d+$/.test(String(tmdbId || '')) ? apiCache.store.get(`rel:${type}:${tmdbId}`)?.val : null;
        const hdRes = await resolveHdhub4uStreams(
          {
            type,
            tmdbId,
            title: cachedMeta?.title || cachedMeta?.name || title,
            originalTitle: cachedMeta?.original_title || cachedMeta?.original_name || originalTitle,
            year: String(cachedMeta?.release_date || cachedMeta?.first_air_date || '').slice(0, 4) || year,
            season,
            episode,
          },
          { signMediaUrl, maxItems: 6 },
        ).catch(() => ({ sources: [] }));
        return { sources: hdRes?.sources || [], has4k: Boolean(hdRes?.has4k) };
      });
      if (!data.sources?.length) {
        apiCache.store.delete(cacheKey);
      } else if (data.sources.some((s) => hasWorkerTokenUrl(s.extUrl) || hasWorkerTokenUrl(s.url))) {
        apiCache.store.set(cacheKey, { val: data, exp: Date.now() + 75 * 1000 });
      }
      const body = Buffer.from(JSON.stringify(data), 'utf8');
      res.writeHead(200, apiHeaders(req, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(body.length),
        'cache-control': data.sources?.length ? 'private, max-age=180' : 'no-store',
      }));
      res.end(body);
    } catch {
      sendJsonError(req, res, 502, 'stream4k_failed');
    }
    return;
  }

  /* Fast Batch 4K Badge Checker against 13k-title Archive Index (/api/hd-badges?items=...) */
  if (url.pathname === '/api/hd-badges') {
    if (!requireApiGuard(req, res, 'badges', 360)) return;
    const raw = String(url.searchParams.get('items') || '').trim();
    const parsed = raw
      .split(';')
      .map((chunk) => {
        const [id, type, year, title, originalTitle] = chunk.split('|');
        return {
          id: Number(id) || 0,
          type: type === 'tv' ? 'tv' : 'movie',
          year: Number(year) || 0,
          title: title || '',
          originalTitle: originalTitle || '',
        };
      })
      .filter((x) => x.id && x.title)
      .slice(0, 60);
    const out = checkHas4kForTitles(parsed);
    const payload = Buffer.from(JSON.stringify(out), 'utf8');
    res.writeHead(200, apiHeaders(req, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(payload.length),
      'cache-control': 'private, max-age=1800',
    }));
    res.end(payload);
    return;
  }

  /* Direct Download Link & 4K Mirror Resolver (/api/download-sources) */
  if (url.pathname === '/api/download-sources') {
    if (!requireApiGuard(req, res, 'downloads', 90)) return;
    const type = url.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdbId = url.searchParams.get('tmdb_id') || url.searchParams.get('id') || '';
    const title = url.searchParams.get('title') || '';
    const originalTitle = url.searchParams.get('originalTitle') || '';
    const year = url.searchParams.get('year') || '';
    const season = url.searchParams.get('season') || '1';
    const episode = url.searchParams.get('episode') || '1';
    const relCheck = await isTmdbTitleReleased(type, tmdbId, season, episode);
    if (!relCheck.released) {
      const payload = Buffer.from(JSON.stringify({ sources: [], unreleased: true }), 'utf8');
      res.writeHead(200, apiHeaders(req, { 'content-type': 'application/json; charset=utf-8' }));
      res.end(payload);
      return;
    }
    const cacheKey = `dls:${type}:${tmdbId}:${season}:${episode}`;
    try {
      const data = await apiCache.getOrLoad(cacheKey, 25 * 60 * 1000, async () => {
        const cachedMeta = /^\d+$/.test(String(tmdbId || '')) ? apiCache.store.get(`rel:${type}:${tmdbId}`)?.val : null;
        const ctx = {
          type,
          tmdbId,
          title: cachedMeta?.title || cachedMeta?.name || title,
          originalTitle: cachedMeta?.original_title || cachedMeta?.original_name || originalTitle,
          year: String(cachedMeta?.release_date || cachedMeta?.first_air_date || '').slice(0, 4) || year,
          season,
          episode,
        };
        const [hdRes, mbRes] = await Promise.all([
          resolveHdhub4uStreams(ctx, { signMediaUrl, maxItems: 8, forDownloads: true }).catch(() => ({ downloads: [] })),
          resolveDirectMovieBox(ctx).catch(() => null),
        ]);
        const list = [];
        for (const d of hdRes?.downloads || []) {
          list.push({
            url: d.signedUrl,
            type: 'mp4',
            quality: d.quality,
            height: d.height,
            size: d.size || 0,
            sizeText: d.sizeText || '',
            langs: d.langs || ['Original'],
            label: `Cloud - ${(d.langs || ['Original'])[0]}`,
            audioCodec: d.audioCodec || 'aac',
            inAppAudioOk: Boolean(d.inAppAudioOk),
            provider: 'VIVEK Cloud',
          });
        }
        if (mbRes && mbRes.status === 200) {
          try {
            const cleaned = sanitizeExtractorPayload(mbRes.body);
            const obj = JSON.parse(cleaned.toString('utf8'));
            for (const s of obj.sources || []) {
              if (!s?.url) continue;
              const qStr = String(s.quality || '720p');
              const qH = /2160|4k/i.test(qStr) ? 2160 : Number((qStr.match(/\d{3,4}/) || [])[0]) || 720;
              list.push({
                url: s.url,
                type: 'mp4',
                quality: qH >= 2160 ? '4K' : `${qH}p`,
                height: qH,
                size: Number(s.size) || 0,
                sizeText: '',
                langs: [String(s.label || '').replace(/^[^-]*-\s*/, '').trim() || 'Original'],
                label: s.label || 'Direct - Original',
                audioCodec: 'aac',
                inAppAudioOk: true,
                provider: 'VIVEK Direct',
              });
            }
          } catch {}
        }
        return { sources: list };
      });
      if (!data.sources.length) apiCache.store.delete(cacheKey);
      const body = Buffer.from(JSON.stringify(data), 'utf8');
      res.writeHead(200, apiHeaders(req, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(body.length),
        'cache-control': data.sources.length ? 'private, max-age=300' : 'no-store',
      }));
      res.end(body);
    } catch {
      sendJsonError(req, res, 502, 'download_lookup_failed');
    }
    return;
  }

  /* Protected Live TV Channels catalog (/api/live) */
  if (url.pathname === '/api/live') {
    if (!requireApiGuard(req, res, 'live', 120)) return;
    try {
      const liveAsset = readStaticAsset(path.join(ROOT, 'live.json'));
      if (!liveAsset) {
        sendJsonError(req, res, 404, 'live_unavailable');
        return;
      }
      const useGz = Boolean(liveAsset.gz && String(req.headers['accept-encoding'] || '').includes('gzip'));
      const payload = useGz ? liveAsset.gz : liveAsset.raw;
      res.writeHead(200, apiHeaders(req, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(payload.length),
        ...(useGz ? { 'content-encoding': 'gzip', vary: 'Accept-Encoding, Origin' } : {}),
        'cache-control': 'private, max-age=1800',
      }));
      res.end(payload);
    } catch {
      sendJsonError(req, res, 500, 'live_error');
    }
    return;
  }

  /* Cinemeta fallback metadata proxy (/api/cinemeta/movie|series/tt...) */
  if (url.pathname.startsWith('/api/cinemeta/')) {
    if (!requireApiGuard(req, res, 'cinemeta', 180)) return;
    const cmMatch = url.pathname.match(/^\/api\/cinemeta\/(movie|series)\/(tt\d{5,12})$/);
    if (!cmMatch) {
      sendJsonError(req, res, 400, 'invalid_cinemeta_id');
      return;
    }
    const [, cmType, imdbId] = cmMatch;
    try {
      const r = await apiCache.getOrLoad(`cm:${cmType}:${imdbId}`, 6 * 3600 * 1000, () =>
        fetchWithRetry(`https://v3-cinemeta.strem.io/meta/${cmType}/${imdbId}.json`, 7000),
      );
      res.writeHead(r.status, apiHeaders(req, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, max-age=3600',
      }));
      res.end(r.body);
    } catch {
      sendJsonError(req, res, 502, 'cinemeta_upstream');
    }
    return;
  }

async function isTmdbTitleReleased(type, tmdbId, season = '', episode = '') {
  if (!/^\d+$/.test(String(tmdbId || ''))) return { released: true };
  const kind = type === 'tv' ? 'tv' : 'movie';
  try {
    const cacheKey = `rel:${kind}:${tmdbId}`;
    const meta = await apiCache.getOrLoad(cacheKey, 30 * 60 * 1000, async () => {
      const app = kind === 'movie' ? 'release_dates,external_ids' : 'external_ids';
      const r = await fetchWithRetry(`https://api.themoviedb.org/3/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US&append_to_response=${app}`, 9000);
      if (!r || r.status !== 200) return null;
      return JSON.parse(r.body.toString('utf8'));
    });
    if (!meta || !meta.id) return { released: true };
    const st = String(meta.status || '').trim();
    const dateStr = String(meta.release_date || meta.first_air_date || '').trim().slice(0, 10);
    const todayIso = new Date().toISOString().slice(0, 10);
    if (/^(rumored|planned|in production|post production|canceled|pilot)$/i.test(st)) {
      return { released: false, status: st, date: dateStr };
    }
    if (kind === 'movie' && st && !/^released$/i.test(st)) {
      return { released: false, status: st, date: dateStr };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && dateStr > todayIso) {
      return { released: false, status: st, date: dateStr };
    }
    if (kind === 'movie') {
      const relList = meta.release_dates?.results || [];
      const votes = Number(meta.vote_count ?? -1);
      const rating = Number(meta.vote_average ?? 0);
      if (Array.isArray(relList) && relList.length) {
        const dates = [];
        let inDate = '';
        for (const c of relList) {
          for (const rd of c?.release_dates || []) {
            const iso = String(rd?.release_date || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
            const t = Number(rd?.type) || 0;
            if (t === 0 || t >= 2) {
              dates.push(iso);
              if (c.iso_3166_1 === 'IN' && (!inDate || iso < inDate)) inDate = iso;
            }
          }
        }
        dates.sort();
        if (dates.length && dates.every((d) => d > todayIso)) {
          return { released: false, status: 'Upcoming', date: dates[0] };
        }
        const origLang = String(meta.original_language || '').toLowerCase();
        if (/^(hi|te|ta|ml|kn|pa|bn|mr)$/.test(origLang) && inDate && inDate > todayIso && votes === 0 && rating === 0) {
          return { released: false, status: 'Upcoming', date: inDate };
        }
      }
      if (dateStr === todayIso && votes === 0 && rating === 0) {
        return { released: false, status: 'Upcoming', date: dateStr };
      }
    }
    if (kind === 'movie' && !dateStr && (!st || !/^released$/i.test(st))) {
      return { released: false, status: st || 'Upcoming', date: '' };
    }
    if (kind === 'tv' && /^\d+$/.test(String(season || '')) && /^\d+$/.test(String(episode || ''))) {
      const epKey = `rel:ep:${tmdbId}:${season}:${episode}`;
      const epMeta = await apiCache.getOrLoad(epKey, 30 * 60 * 1000, async () => {
        const r = await fetchWithRetry(
          `https://api.themoviedb.org/3/tv/${tmdbId}/season/${season}/episode/${episode}?api_key=${TMDB_KEY}&language=en-US`,
          8000,
        );
        if (!r || r.status !== 200) return null;
        return JSON.parse(r.body.toString('utf8'));
      });
      const epDate = String(epMeta?.air_date || '').trim().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(epDate) && epDate > todayIso) {
        return { released: false, status: st, date: epDate };
      }
    }
  } catch {
    /* fail open only if TMDB lookup errors transiently */
  }
  return { released: true };
}

  /* Resolver, VOD & Subtitle Proxies */
  for (const rule of PROXY_RULES) {
    const clean = rule.prefix.replace(/\/$/, '');
    if (url.pathname === rule.prefix || url.pathname === clean || url.pathname.startsWith(rule.prefix)) {
      const isSub = rule.prefix === '/api/subs/vtt';
      if (!requireApiGuard(req, res, isSub ? 'subs' : 'stream', isSub ? 180 : 90)) return;
      const rest = url.pathname.startsWith(rule.prefix) ? url.pathname.slice(rule.prefix.length) : '';
      const isFresh = url.searchParams.get('fresh') === '1';
      const sp = new URLSearchParams(url.searchParams);
      sp.delete('fresh');
      const q = sp.toString();
      const upstreamUrl = `${rule.target}${rest}${q ? `?${q}` : ''}`;
      const isExtractor = rule.prefix === '/api2/' || rule.prefix === '/api3/';
      const relCheckP = isExtractor
        ? isTmdbTitleReleased(
            sp.get('type') || 'movie',
            sp.get('tmdb_id') || sp.get('id') || '',
            sp.get('season') || '',
            sp.get('episode') || '',
          ).catch(() => ({ released: true }))
        : Promise.resolve({ released: true });
      const cacheKey = isExtractor
        ? `px:${rule.prefix}:${sp.get('type') || ''}:${sp.get('tmdb_id') || sp.get('id') || ''}:${sp.get('season') || ''}:${sp.get('episode') || ''}`
        : `px:${upstreamUrl}`;
      if (isFresh) apiCache.store.delete(cacheKey);
      try {
        if (isSub && isSafePublicHttpsUrl(sp.get('url'))) {
          const rawSubUrl = sp.get('url');
          const subCached = await apiCache.getOrLoad(`sub:${rawSubUrl}`, rule.ttl, async () => {
            let subRes = await mbRequest(rawSubUrl, {
              headers: { Accept: 'text/vtt, text/plain, */*', Referer: 'https://h5.aoneroom.com/' },
              timeoutMs: 9000,
            }).catch(() => null);
            if (subRes && subRes.status === 200 && subRes.body.length) {
              return {
                status: 200,
                ct: 'text/vtt; charset=utf-8',
                body: Buffer.from(srtToVtt(subRes.body.toString('utf8')), 'utf8'),
              };
            }
            if (EDGE_URL) {
              const er = await mbRequest(`${EDGE_URL}/api/edge/subs?url=${encodeURIComponent(rawSubUrl)}`, {
                headers: { Accept: 'text/vtt, */*', 'X-VC-Edge': signEdgeHeader() },
                timeoutMs: 18000,
              }).catch(() => null);
              if (er && er.status === 200 && er.body.length) {
                return { status: 200, ct: 'text/vtt; charset=utf-8', body: er.body };
              }
            }
            return null;
          });
          if (subCached && subCached.status === 200) {
            res.writeHead(200, apiHeaders(req, {
              'content-type': subCached.ct,
              'cache-control': 'private, max-age=3600',
            }));
            res.end(subCached.body);
            return;
          }
        }

        const cachedTmdbMeta = /^\d+$/.test(String(sp.get('tmdb_id') || sp.get('id') || ''))
          ? apiCache.store.get(`rel:${(sp.get('type') || 'movie') === 'tv' ? 'tv' : 'movie'}:${sp.get('tmdb_id') || sp.get('id')}`)?.val
          : null;
        const extractCtx = {
          type: sp.get('type') || 'movie',
          tmdbId: sp.get('tmdb_id') || sp.get('id') || '',
          title: sp.get('title') || cachedTmdbMeta?.title || cachedTmdbMeta?.name || '',
          originalTitle: cachedTmdbMeta?.original_title || cachedTmdbMeta?.original_name || '',
          year: sp.get('year') || String(cachedTmdbMeta?.release_date || cachedTmdbMeta?.first_air_date || '').slice(0, 4),
          season: sp.get('season') || '',
          episode: sp.get('episode') || '',
          imdbId: cachedTmdbMeta?.external_ids?.imdb_id || cachedTmdbMeta?.imdb_id || '',
        };

        const resolveWithHedge = async () => {
          const wrapSources = (srcList) => (srcList && srcList.length
            ? { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ done: true, found: true, sources: srcList })) }
            : null);

          if (rule.prefix === '/api2/') {
            const fbUrl = rule.fallbackTarget ? `${rule.fallbackTarget}${rest}${q ? `?${q}` : ''}` : '';
            return resolveApi2Sources(extractCtx, {
              queryStr: q,
              upstreamUrl,
              fallbackUrl: fbUrl,
              cacheKey,
              ttl: rule.ttl,
            });
          }

          if (rule.prefix === '/api3/') {
            const cleanStreamUrl = `${UP}/api/stream${q ? `?${q}` : ''}`;
            const mbBackupUrl = `${UP}/api/cinemaos-extract${q ? `?${q}` : ''}`;
            const zakaBackupUrl = `${ZAKA_HOST}/api2/${q ? `?${q}` : ''}`;
            const edgeP = EDGE_URL
              ? mbRequest(`${EDGE_URL}/api/edge/extract?${q}`, {
                  headers: { Accept: 'application/x-ndjson, application/json, */*', 'X-VC-Edge': signEdgeHeader() },
                  timeoutMs: 8500,
                })
                  .then((er) => (er && er.status === 200 ? { status: 200, ct: er.headers['content-type'] || 'application/x-ndjson; charset=utf-8', body: er.body } : null))
                  .catch(() => null)
              : Promise.resolve(null);
            const [hdRes, p4Res, anRes, m4uRes, upStreamRaw, dmRes, edgeRes] = await Promise.all([
              resolveHdhub4uStreams(extractCtx, { signMediaUrl, maxItems: 6 }).then((r) => wrapSources(r?.sources)).catch(() => null),
              resolvePlay4uStreams(extractCtx, { imdbId: extractCtx.imdbId, tmdbKey: TMDB_KEY, signHlsUrl, signHlsSubUrl }).then((r) => wrapSources(r?.sources)).catch(() => null),
              extractCtx.type === 'tv'
                ? resolveAnimeWorldStreams(extractCtx, { signHlsUrl, signHlsSubUrl }).then((r) => wrapSources(r?.sources)).catch(() => null)
                : Promise.resolve(null),
              resolveM4uVcloud(extractCtx).catch(() => null),
              fetchWithRetry(cleanStreamUrl, 7500).catch(() => null),
              resolveDirectMovieBox(extractCtx).catch(() => null),
              edgeP,
            ]);
            let merged = buildMergedResp([hdRes, p4Res, anRes, edgeRes, dmRes, m4uRes, stripExternalMbSources(upStreamRaw)]);
            const onlyPacks = merged ? parseSourcesFromResp(merged).every((s) => s?.isMultiEpPack) : false;
            if (!merged || onlyPacks) {
              let fb = await extractVerifiedMbFallback(upStreamRaw, extractCtx).catch(() => null);
              if (!fb) {
                const cosRaw = await fetchWithRetry(mbBackupUrl, 7000).catch(() => null);
                fb = await extractVerifiedMbFallback(cosRaw, extractCtx).catch(() => null);
              }
              if (!fb) {
                const zRaw = await fetchWithRetry(zakaBackupUrl, 7500).catch(() => null);
                fb = await extractVerifiedMbFallback(zRaw, extractCtx).catch(() => null);
              }
              if (fb) merged = buildMergedResp([merged, fb].filter(Boolean));
            }
            if (!EDGE_MODE && extractCtx.type !== 'tv') {
              merged = await attachYtNativeIfNeeded(merged, extractCtx).catch(() => merged);
            }
            if (merged) return merged;
            return { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
          }

          const primaryP = fetchWithRetry(upstreamUrl, isExtractor ? 8500 : 12000).catch(() => null);
          if (!rule.fallbackTarget) return (await primaryP) || { status: 502, ct: 'application/json; charset=utf-8', body: Buffer.from('{"error":"upstream"}') };
          const fbUrl = `${rule.fallbackTarget}${rest}${q ? `?${q}` : ''}`;
          const earlyPrimary = await Promise.race([
            primaryP,
            new Promise((resolve) => setTimeout(() => resolve('HEDGED'), isExtractor ? 1500 : 3800)),
          ]);
          if (earlyPrimary !== 'HEDGED') {
            if (!isExtractor ? earlyPrimary && earlyPrimary.status === 200 : hasPlayableUrl(earlyPrimary)) {
              return earlyPrimary;
            }
          }
          const fbP = fetchUpstream(fbUrl, isExtractor ? 8000 : 12000).catch(() => null);
          const firstValid = await new Promise((resolve) => {
            let pending = 2;
            let best = null;
            const consider = (res) => {
              if (res && (!isExtractor ? res.status === 200 : hasPlayableUrl(res))) {
                resolve(res);
                return;
              }
              if (res && (!best || (best.status >= 400 && res.status === 200))) best = res;
              pending -= 1;
              if (pending <= 0) resolve(best);
            };
            Promise.resolve(earlyPrimary === 'HEDGED' ? primaryP : earlyPrimary).then(consider);
            fbP.then(consider);
          });
          if (isExtractor && (!firstValid || firstValid.status === 403)) {
            return { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
          }
          return firstValid || { status: 502, ct: 'application/json; charset=utf-8', body: Buffer.from('{"error":"upstream"}') };
        };

        const [relCheck, r] = await Promise.all([
          relCheckP,
          apiCache.getOrLoad(cacheKey, rule.ttl, resolveWithHedge),
        ]);
        if (isExtractor && !relCheck.released) {
          apiCache.store.delete(cacheKey);
          const payload = JSON.stringify({ done: true, found: false, unreleased: true, release_date: relCheck.date || '', status: relCheck.status || '' });
          res.writeHead(200, apiHeaders(req, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'private, max-age=300',
          }));
          res.end(payload);
          return;
        }
        if (isExtractor && !hasPlayableUrl(r)) {
          apiCache.store.delete(cacheKey);
        } else if (isExtractor && hasWorkerTokenUrl(r.body)) {
          const hit = apiCache.store.get(cacheKey);
          if (hit) hit.exp = Math.min(hit.exp, Date.now() + 75 * 1000);
        }
        const outBody = isExtractor && r.status === 200 ? sanitizeExtractorPayload(r.body) : r.body;
        res.writeHead(r.status, apiHeaders(req, {
          'content-type': r.ct,
          'cache-control': r.status === 200 && (!isExtractor || hasPlayableUrl(r)) ? 'private, max-age=180' : 'no-store',
        }));
        res.end(outBody);
      } catch {
        sendJsonError(req, res, 502, 'upstream');
      }
      return;
    }
  }

  /* Block unknown /api routes cleanly */
  if (url.pathname.startsWith('/api')) {
    sendJsonError(req, res, 404, 'not_found');
    return;
  }

  /* Locked static SPA serving (only whitelisted public assets + SPA routes) */
  let reqPath = '/';
  try {
    reqPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  } catch {
    res.writeHead(400);
    res.end('bad path');
    return;
  }
  const rel = reqPath.replace(/^\/+/, '');
  if (!rel || PUBLIC_FILES.has(rel)) {
    const filePath = path.join(ROOT, rel || 'index.html');
    sendStatic(req, res, readStaticAsset(filePath));
    return;
  }
  if (rel.includes('.') || rel.startsWith('__')) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Not found');
    return;
  }
  sendStatic(req, res, readStaticAsset(path.join(ROOT, 'index.html')));
});

function hasPlayableUrl(resp) {
  return Boolean(resp && resp.status === 200 && resp.body && resp.body.includes('"url"'));
}

function isUnreleasedResp(resp) {
  return Boolean(resp && resp.status === 200 && resp.body && resp.body.includes('"unreleased":true'));
}

function parseSourcesFromResp(resp) {
  if (!resp || resp.status !== 200 || !resp.body) return [];
  const raw = resp.body.toString('utf8').trim();
  if (!raw) return [];
  const out = [];
  const pushObj = (o) => {
    if (!o || typeof o !== 'object') return;
    const list = Array.isArray(o.sources) ? o.sources : o.source ? [o.source] : o.url ? [o] : [];
    for (const s of list) {
      if (s && typeof s.url === 'string' && s.url) out.push(s);
    }
  };
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) p.forEach(pushObj);
      else pushObj(p);
      if (out.length) return out;
    } catch {}
  }
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || !s.startsWith('{')) continue;
    try { pushObj(JSON.parse(s)); } catch {}
  }
  return out;
}

function stripExternalMbSources(resp) {
  if (!resp || resp.status !== 200 || !resp.body) return resp;
  const srcs = parseSourcesFromResp(resp);
  if (!srcs.length) return resp;
  const kept = srcs.filter((s) => !/\b(?:mb2|cinemaos-mb\d*)\b|moviebox/i.test(`${s.id || ''} ${s.scraperId || ''} ${s.scraperName || ''}`));
  if (!kept.length) return null;
  if (kept.length === srcs.length) return resp;
  return {
    status: 200,
    ct: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify({ done: true, found: true, sources: kept })),
  };
}

async function extractVerifiedMbFallback(rawResp, ctx = {}) {
  if (!rawResp || rawResp.status !== 200 || !rawResp.body) return null;
  const srcs = parseSourcesFromResp(rawResp);
  const mbSrcs = srcs.filter((s) => /\b(?:mb2|cinemaos-mb\d*)\b|moviebox/i.test(`${s.id || ''} ${s.scraperId || ''} ${s.scraperName || ''}`));
  if (!mbSrcs.length) return null;

  /* Prevent homonym year mismatches on older pre-2023 titles (e.g. Part Timers 2016 vs 2026) */
  const tmdbKey = /^\d+$/.test(String(ctx.tmdbId || '')) ? `rel:${ctx.type === 'tv' ? 'tv' : 'movie'}:${ctx.tmdbId}` : '';
  const meta = tmdbKey ? apiCache.store.get(tmdbKey)?.val : null;
  const relYear = Number(String(ctx.year || meta?.release_date || meta?.first_air_date || '').slice(0, 4)) || 0;
  if (ctx.type === 'tv' && relYear > 0 && relYear <= 2022) return null;

  const ranked = [...mbSrcs].sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0));
  const cands = ranked.filter((s) => s?.url && isSafePublicHttpsUrl(s.url) && (Number.parseInt(s.quality, 10) >= 480 || ranked.length === 1)).slice(0, 2);
  if (!cands.length) return null;

  let verified = false;
  for (const probeCand of cands) {
    if (verified) break;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const probe = await fetch(probeCand.url, {
          method: 'GET',
          headers: { Range: 'bytes=0-1023', 'User-Agent': UPSTREAM_UAS[attempt % UPSTREAM_UAS.length] },
          signal: AbortSignal.timeout(4500),
        }).catch(() => null);
        if (!probe) break;
        if (probe.status === 429 && attempt === 0) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
        if (probe.status !== 206 && probe.status !== 200) break;
        const ct = String(probe.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('video/') && !ct.includes('octet-stream')) break;
        const cr = String(probe.headers.get('content-range') || '');
        const mTotal = cr.match(/\/(\d+)\s*$/);
        const totalBytes = mTotal ? Number(mTotal[1]) : Number(probe.headers.get('content-length') || 0);
        if (Number.isFinite(totalBytes) && totalBytes >= 20 * 1024 * 1024) {
          verified = true;
        }
        break;
      } catch {
        break;
      }
    }
  }
  if (!verified) return null;

  const cleaned = mbSrcs.map((s) => ({
    ...s,
    id: String(s.id || '').replace(/^cinemaos-/, 'vc-') || `vc-cb-${sidKey(ctx.tmdbId || 'x', s.label || s.quality)}`,
    scraperName: 'VIVEK Cloud',
  }));
  return {
    status: 200,
    ct: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify({ done: true, found: true, sources: cleaned })),
  };
}

const YT_LANG_NAMES = {
  te: 'Telugu',
  hi: 'Hindi',
  ta: 'Tamil',
  ml: 'Malayalam',
  kn: 'Kannada',
  en: 'English',
};

async function getTmdbMeta(kind, tmdbId) {
  if (!/^\d+$/.test(String(tmdbId || ''))) return null;
  const normKind = kind === 'tv' ? 'tv' : 'movie';
  return apiCache.getOrLoad(`rel:${normKind}:${tmdbId}`, 30 * 60 * 1000, async () => {
    const app = normKind === 'movie' ? 'release_dates,external_ids' : 'external_ids';
    const r = await fetchWithRetry(`https://api.themoviedb.org/3/${normKind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US&append_to_response=${app}`, 6500);
    if (!r || r.status !== 200) return null;
    return JSON.parse(r.body.toString('utf8'));
  }).catch(() => null);
}

/**
 * Last-resort verified official full-movie embed fallback (e.g. classic Telugu/Indian
 * films officially hosted in full on studio YouTube channels) when all MP4/HLS scrapers return empty.
 */
async function resolveOfficialYoutubeMovie(ctx) {
  if (!ctx || ctx.type === 'tv' || !ctx.title) return null;
  const meta = await getTmdbMeta('movie', ctx.tmdbId);
  const title = String(ctx.title || meta?.title || '').trim();
  if (!title) return null;
  const year = String(ctx.year || meta?.release_date || '').slice(0, 4);
  const origLang = String(meta?.original_language || ctx.originalLanguage || '').toLowerCase();
  const langName = YT_LANG_NAMES[origLang] || '';
  const runtimeMin = Number(meta?.runtime) || 0;

  const qStr = `${title} ${year ? year + ' ' : ''}${langName ? langName + ' ' : ''}Full Movie`.trim();
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const ytHdrs = { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' };
  const sRes = await fetchUpstream(`https://www.youtube.com/results?search_query=${encodeURIComponent(qStr)}`, 7500, 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ytHdrs).catch(() => null);
  if (!sRes || sRes.status !== 200 || !sRes.body) return null;

  const html = sRes.body.toString('utf8');
  const vids = [];
  for (const m of html.matchAll(/"videoId":"([A-Za-z0-9_-]{11})"/g)) {
    if (!vids.includes(m[1])) vids.push(m[1]);
    if (vids.length >= 4) break;
  }
  if (!vids.length) return null;

  const cleanWords = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((w) => w.length >= 2);
  const titleWords = cleanWords(title);
  if (!titleWords.length) return null;
  const rejectRe = /\b(trailer|teaser|glimpse|promo|jukebox|songs?|video song|lyrical|making|review|reaction|explained|short film|scenes?|climax|comedy|part[\s_-]*[12]|back to back)\b/i;

  const parsed = await Promise.all(
    vids.slice(0, 3).map(async (vid, idx) => {
      const wr = await fetchUpstream(`https://www.youtube.com/watch?v=${vid}`, 7500, 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ytHdrs).catch(() => null);
      if (!wr || wr.status !== 200 || !wr.body) return null;
      const wh = wr.body.toString('utf8');
      const mPr = wh.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/s);
      if (!mPr) return null;
      try {
        const pr = JSON.parse(mPr[1]);
        if (pr?.playabilityStatus?.status !== 'OK' || pr?.playabilityStatus?.playableInEmbed === false) return null;
        const vd = pr.videoDetails || {};
        if (vd.isLiveContent) return null;
        const vTitle = String(vd.title || '');
        if (!vTitle || rejectRe.test(vTitle)) return null;
        const vNorm = cleanWords(vTitle).join(' ');
        if (!titleWords.every((w) => vNorm.includes(w))) return null;
        const durSec = Number(vd.lengthSeconds) || 0;
        if (durSec < 3600) return null;
        if (runtimeMin > 40) {
          const tolMin = Math.max(25, runtimeMin * 0.25);
          if (Math.abs(durSec / 60 - runtimeMin) > tolMin) return null;
        }
        const fmts = [...(pr.streamingData?.adaptiveFormats || []), ...(pr.streamingData?.formats || [])];
        const qSet = new Set();
        for (const f of fmts) {
          const ql = String(f?.qualityLabel || '');
          const mq = ql.match(/\b(2160|1440|1080|720|480|360)p/i);
          if (mq) qSet.add(mq[1] === '2160' ? '4K' : `${mq[1] === '1440' ? '1080' : mq[1]}p`);
        }
        const order = ['4K', '1080p', '720p', '480p', '360p'];
        const qualities = order.filter((q) => qSet.has(q));
        if (!qualities.length) qualities.push('HD');
        const maxQ = qualities[0] === '4K' ? '4K' : qualities[0];
        let score = (4 - idx) * 20;
        if (/full[\s_-]*(length)?[\s_-]*movie/i.test(vTitle)) score += 60;
        if (langName && new RegExp(`\\b${langName}\\b`, 'i').test(vTitle)) score += 45;
        if (runtimeMin > 40) score -= Math.abs(durSec / 60 - runtimeMin);
        return { vid, qualities, maxQ, score };
      } catch {
        return null;
      }
    }),
  );

  const verified = parsed.filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 2);
  if (!verified.length) return null;
  return {
    status: 200,
    ct: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify({
      done: true,
      found: true,
      sources: verified.map((v, idx) => ({
        id: `vc-yt-${v.vid}`,
        scraperName: idx === 0 ? 'Official Cinema HD' : 'Official Cinema HD (Backup)',
        label: langName ? `Audio - ${langName}` : 'Original',
        quality: v.maxQ,
        qualities: v.qualities,
        type: 'embed',
        url: `https://www.youtube.com/embed/${v.vid}?autoplay=1&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`,
      })),
    })),
  };
}

async function attachYtNativeIfNeeded(resp, extractCtx) {
  if (EDGE_MODE || !extractCtx || extractCtx.type === 'tv') return resp;
  const srcs = parseSourcesFromResp(resp);
  if (!srcs.length) {
    return (await resolveOfficialYoutubeMovie(extractCtx).catch(() => null)) || resp;
  }
  if (srcs.some((s) => s?.type === 'embed')) return resp;
  const meta = await getTmdbMeta('movie', extractCtx.tmdbId);
  const origLang = String(meta?.original_language || extractCtx.originalLanguage || '').toLowerCase();
  if (!/^(te|ta|ml|kn)$/.test(origLang)) return resp;
  const langName = YT_LANG_NAMES[origLang] || '';
  const hasNativeHd = srcs.some((s) => {
    const q = parseInt(String(s?.quality || ''), 10) || (/4k|2160/i.test(String(s?.quality || '')) ? 2160 : 0);
    if (q < 720) return false;
    const lbl = String(s?.label || 'Original').toLowerCase();
    return lbl === 'original' || (langName && lbl.includes(langName.toLowerCase()));
  });
  if (hasNativeHd) return resp;
  const ytRes = await resolveOfficialYoutubeMovie(extractCtx).catch(() => null);
  return ytRes ? (buildMergedResp([resp, ytRes].filter(Boolean)) || resp) : resp;
}

function buildMergedResp(resps) {
  const seenUrls = new Set();
  const seenIds = new Set();
  const seenKeys = new Set();
  const merged = [];
  for (const r of resps) {
    for (const s of parseSourcesFromResp(r)) {
      const urlKey = s?.url ? `${s.url}|${s.compAudioUrl || ''}` : '';
      if (!urlKey || seenUrls.has(urlKey)) continue;
      if (s.id && seenIds.has(s.id)) continue;
      const atM = String(s.compAudioUrl || s.url).match(/[?&]at=(\d+)/);
      const semKey = /\/api\/(?:media|audio)\?/i.test(s.url)
        ? `${s.scraperName || ''}|${s.label || ''}|${s.quality || ''}|${atM ? atM[1] : '0'}|${s.compAudioUrl ? 'aud' : 'raw'}`
        : '';
      if (semKey && seenKeys.has(semKey)) continue;
      seenUrls.add(urlKey);
      if (s.id) seenIds.add(s.id);
      if (semKey) seenKeys.add(semKey);
      merged.push(s);
    }
  }
  const hasSingleEp = merged.some((s) => !s.isMultiEpPack);
  const filtered = hasSingleEp ? merged.filter((s) => !s.isMultiEpPack) : merged;
  if (!filtered.length) return null;
  return {
    status: 200,
    ct: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify({ done: true, found: true, sources: filtered })),
  };
}

/**
 * Race all /api2/ extractors and return within 250ms of the first playable source,
 * while asynchronously merging any slower 4K / multi-audio mirrors into apiCache.
 */
async function resolveApi2Sources(extractCtx, { queryStr, upstreamUrl, fallbackUrl = '', cacheKey = '', ttl = 12 * 60 * 1000, waitAll = false } = {}) {
  const wrapSources = (srcList) => (srcList && srcList.length
    ? { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ done: true, found: true, sources: srcList })) }
    : null);
  const normEdge = (er) => (er && er.status === 200
    ? { status: 200, ct: er.headers['content-type'] || 'application/x-ndjson; charset=utf-8', body: er.body }
    : null);

  const play4uP = resolvePlay4uStreams(extractCtx, { imdbId: extractCtx.imdbId, tmdbKey: TMDB_KEY, signHlsUrl, signHlsSubUrl })
    .then((r) => wrapSources(r?.sources))
    .catch(() => null);
  const hdhubP = resolveHdhub4uStreams(extractCtx, { signMediaUrl, maxItems: 6 })
    .then((r) => wrapSources(r?.sources))
    .catch(() => null);
  const edgeP = EDGE_URL
    ? mbRequest(`${EDGE_URL}/api/edge/extract?${queryStr}`, {
        headers: { Accept: 'application/x-ndjson, application/json, */*', 'X-VC-Edge': signEdgeHeader() },
        timeoutMs: 8500,
      })
        .then((er) => {
          edgeHealthy = Boolean(er && er.status === 200);
          return normEdge(er);
        })
        .catch(() => {
          edgeHealthy = false;
          return null;
        })
    : Promise.resolve(null);
  const directP = resolveDirectMovieBox(extractCtx).catch(() => null);
  const animeP = extractCtx.type === 'tv'
    ? resolveAnimeWorldStreams(extractCtx, { signHlsUrl, signHlsSubUrl })
        .then((r) => wrapSources(r?.sources))
        .catch(() => null)
    : Promise.resolve(null);
  const m4uP = resolveM4uVcloud(extractCtx).catch(() => null);
  const upRawP = upstreamUrl ? fetchWithRetry(upstreamUrl, 7500).catch(() => null) : Promise.resolve(null);
  const upP = upRawP.then(stripExternalMbSources);

  let verifiedMbPromise = null;
  const getVerifiedMbFb = () => {
    if (verifiedMbPromise) return verifiedMbPromise;
    verifiedMbPromise = (async () => {
      const primaryMb = await extractVerifiedMbFallback(await upRawP, extractCtx).catch(() => null);
      if (primaryMb) return primaryMb;
      if (!fallbackUrl) return null;
      const zResp = await fetchWithRetry(fallbackUrl, 7500).catch(() => null);
      return extractVerifiedMbFallback(zResp, extractCtx).catch(() => null);
    })();
    return verifiedMbPromise;
  };
  /* Proactively fail over to ZAKA_HOST when UP is rate-limited (403) so classic movies & TV episodes still get mb2 fast */
  const zakaRaceP = fallbackUrl
    ? upRawP.then((r) => ((!r || r.status !== 200 || !hasPlayableUrl(r)) ? getVerifiedMbFb() : null)).catch(() => null)
    : Promise.resolve(null);

  const allTasks = [play4uP, hdhubP, edgeP, directP, animeP, upP, m4uP, zakaRaceP];
  if (waitAll) {
    const settled = await Promise.allSettled(allTasks);
    let merged = buildMergedResp(settled.map((x) => (x.status === 'fulfilled' ? x.value : null)));
    if (!merged) {
      merged = await getVerifiedMbFb();
    }
    if (!EDGE_MODE && extractCtx.type !== 'tv') {
      merged = await attachYtNativeIfNeeded(merged, extractCtx).catch(() => merged);
    }
    if (merged) return merged;
    return { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
  }

  const isMovie = extractCtx.type !== 'tv';
  const winner = await new Promise((resolve) => {
    let pending = allTasks.length;
    let settled = false;
    let unrel = null;
    const good = [];
    let p4Success = false;
    let mbDone = false;
    let hdDone = false;
    let m4Done = false;
    let graceTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      resolve(buildMergedResp(good) || unrel);
    };
    const onTask = (tag, res) => {
      if (settled) return;
      if (tag === 'mb') mbDone = true;
      if (tag === 'hd') hdDone = true;
      if (tag === 'm4') m4Done = true;
      if (res && hasPlayableUrl(res)) {
        if (tag === 'p4' || tag === 'an') {
          p4Success = true;
          good.unshift(res);
        } else if (tag === 'hd') {
          good.splice(good.length > 0 && p4Success ? 1 : 0, 0, res);
        } else {
          good.push(res);
        }
        const onlyPacksSoFar = parseSourcesFromResp(buildMergedResp(good)).every((s) => s?.isMultiEpPack);
        if (!onlyPacksSoFar && ((p4Success && hdDone) || (!isMovie && p4Success && (mbDone || m4Done)))) {
          finish();
          return;
        }
        if (!graceTimer) {
          const waitMs = onlyPacksSoFar ? 3800 : p4Success ? (isMovie ? (hdDone ? 350 : 850) : 300) : 3400;
          graceTimer = setTimeout(finish, waitMs);
        }
      }
      if (res && isUnreleasedResp(res)) unrel = res;
      pending -= 1;
      if (pending <= 0) finish();
    };
    play4uP.then((r) => onTask('p4', r));
    hdhubP.then((r) => onTask('hd', r));
    edgeP.then((r) => onTask('mb', r));
    directP.then((r) => onTask('mb', r));
    animeP.then((r) => onTask('an', r));
    upP.then((r) => onTask('up', r));
    m4uP.then((r) => onTask('m4', r));
    zakaRaceP.then((r) => onTask('mb', r));
  });

  if (cacheKey) {
    Promise.allSettled(allTasks).then(async (settled) => {
      let merged = buildMergedResp(settled.map((x) => (x.status === 'fulfilled' ? x.value : null)));
      const tmdbMeta = await getTmdbMeta(extractCtx.type, extractCtx.tmdbId);
      const needsOrigTe = extractCtx.type === 'tv' && tmdbMeta?.original_language === 'te' && (!merged || !/telugu/i.test(merged.body.toString('utf8')));
      if (!merged || needsOrigTe) {
        const fbMb = await getVerifiedMbFb().catch(() => null);
        if (fbMb) merged = buildMergedResp([merged, fbMb].filter(Boolean));
      }
      if (!EDGE_MODE && extractCtx.type !== 'tv') {
        merged = await attachYtNativeIfNeeded(merged, extractCtx).catch(() => merged);
      }
      if (merged && hasPlayableUrl(merged)) {
        const effTtl = hasWorkerTokenUrl(merged.body) ? Math.min(ttl, 75 * 1000) : ttl;
        apiCache.store.set(cacheKey, { val: merged, exp: Date.now() + effTtl });
      }
    }).catch(() => {});
  }

  let finalResp = (winner && hasPlayableUrl(winner)) ? winner : (await getVerifiedMbFb().catch(() => null));
  if (!EDGE_MODE && extractCtx.type !== 'tv') {
    finalResp = await attachYtNativeIfNeeded(finalResp, extractCtx).catch(() => finalResp);
  }
  if (finalResp && hasPlayableUrl(finalResp)) {
    if (cacheKey && (!winner || finalResp !== winner)) {
      const effTtl = hasWorkerTokenUrl(finalResp.body) ? Math.min(ttl, 75 * 1000) : ttl;
      apiCache.store.set(cacheKey, { val: finalResp, exp: Date.now() + effTtl });
    }
    return finalResp;
  }
  return winner || { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
}

const FLAGSHIP_WARM_TARGETS = [
  { type: 'tv', tmdbId: '340391', title: "Chiranjeevi's Megaverse", year: '2026', season: '1', episode: '1' },
  { type: 'movie', tmdbId: '1071289', title: 'Salaar', year: '2023' },
  { type: 'movie', tmdbId: '770906', title: 'Salaar: Part 1 - Ceasefire', year: '2023' },
  { type: 'movie', tmdbId: '857598', title: 'Pushpa 2 - The Rule', year: '2024' },
  { type: 'movie', tmdbId: '157336', title: 'Interstellar', year: '2014' },
  { type: 'movie', tmdbId: '801688', title: 'Kalki 2898-AD', year: '2024' },
  { type: 'movie', tmdbId: '574475', title: 'Final Destination Bloodlines', year: '2025' },
  { type: 'movie', tmdbId: '912649', title: 'Venom: The Last Dance', year: '2024' },
  { type: 'movie', tmdbId: '811941', title: 'Devara: Part 1', year: '2024' },
  { type: 'movie', tmdbId: '927342', title: 'Amaran', year: '2024' },
  { type: 'movie', tmdbId: '299534', title: 'Avengers: Endgame', year: '2019' },
  { type: 'movie', tmdbId: '533535', title: 'Deadpool & Wolverine', year: '2024' },
  { type: 'movie', tmdbId: '693134', title: 'Dune: Part Two', year: '2024' },
  { type: 'movie', tmdbId: '872585', title: 'Oppenheimer', year: '2023' },
  { type: 'movie', tmdbId: '27205', title: 'Inception', year: '2010' },
  { type: 'movie', tmdbId: '155', title: 'The Dark Knight', year: '2008' },
  { type: 'movie', tmdbId: '361743', title: 'Top Gun: Maverick', year: '2022' },
  { type: 'movie', tmdbId: '579974', title: 'RRR', year: '2022' },
  { type: 'tv', tmdbId: '248064', title: 'Heart Beat', year: '2024', season: '1', episode: '1' },
  { type: 'tv', tmdbId: '332943', title: 'Part-Timers', year: '2026', season: '1', episode: '1' },
  { type: 'tv', tmdbId: '95479', title: 'Jujutsu Kaisen', year: '2020', season: '1', episode: '1' },
  { type: 'tv', tmdbId: '127532', title: 'Solo Leveling', year: '2024', season: '1', episode: '1' },
];

async function warmApi2Showcase(todayIso) {
  try {
    const targets = [...FLAGSHIP_WARM_TARGETS];
    const trendRes = await fetchWithRetry(`https://api.themoviedb.org/3/trending/all/day?api_key=${TMDB_KEY}&language=en-US`, 8000).catch(() => null);
    if (trendRes && trendRes.status === 200) {
      const items = JSON.parse(trendRes.body.toString('utf8')).results || [];
      items
        .filter((it) => it && it.id && (!it.release_date && !it.first_air_date ? true : String(it.release_date || it.first_air_date).slice(0, 10) <= todayIso))
        .slice(0, 4)
        .forEach((it) => {
          const type = it.media_type === 'tv' || (!it.title && it.name) ? 'tv' : 'movie';
          targets.push({
            type,
            tmdbId: String(it.id),
            title: it.title || it.name || '',
            year: String(it.release_date || it.first_air_date || '').slice(0, 4),
            season: type === 'tv' ? '1' : '',
            episode: type === 'tv' ? '1' : '',
          });
        });
    }
    const rule = PROXY_RULES.find((r) => r.prefix === '/api2/');
    const ttl = 22 * 60 * 1000;
    const seen = new Set();
    const queue = targets.filter((t) => {
      const k = `${t.type}:${t.tmdbId}:${t.season || ''}:${t.episode || ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      const cacheKey = `px:/api2/:${k}`;
      const hit = apiCache.store.get(cacheKey);
      return !hit || hit.exp < Date.now() + 6 * 60 * 1000 || !hasPlayableUrl(hit.val);
    });
    for (const t of queue) {
      const sp = new URLSearchParams({ type: t.type, tmdb_id: t.tmdbId });
      if (t.type === 'tv') {
        sp.set('season', t.season || '1');
        sp.set('episode', t.episode || '1');
      }
      if (t.title) sp.set('title', t.title);
      if (t.year) sp.set('year', t.year);
      const qStr = sp.toString();
      const cacheKey = `px:/api2/:${t.type}:${t.tmdbId}:${t.season || ''}:${t.episode || ''}`;
      const upUrl = rule ? `${rule.target}?${qStr}` : '';
      const fbUrl = rule?.fallbackTarget ? `${rule.fallbackTarget}?${qStr}` : '';
      const res = await apiCache.getOrLoad(cacheKey, ttl, () =>
        resolveApi2Sources(t, { queryStr: qStr, upstreamUrl: upUrl, fallbackUrl: fbUrl, cacheKey, ttl, waitAll: true }),
      ).catch(() => null);
      if (!hasPlayableUrl(res)) apiCache.store.delete(cacheKey);
      await new Promise((r) => setTimeout(r, 150));
    }
  } catch {}
}

/* Background pre-warm homepage TMDB catalogs (primary) and top 3 direct MovieBox titles (edge) */
async function warmCache(isBoot = false) {
  if (EDGE_MODE) {
    try {
      const r = await fetchWithRetry(`https://api.themoviedb.org/3/trending/all/day?api_key=${TMDB_KEY}&language=en-US`, 8000);
      if (!r || r.status !== 200) return;
      const items = JSON.parse(r.body.toString('utf8')).results || [];
      const todayIso = new Date().toISOString().slice(0, 10);
      const top = items
        .filter((it) => it && it.id && (!it.release_date && !it.first_air_date ? true : String(it.release_date || it.first_air_date).slice(0, 10) <= todayIso))
        .slice(0, 3);
      for (const it of top) {
        const type = it.media_type === 'tv' || (!it.title && it.name) ? 'tv' : 'movie';
        const se = type === 'tv' ? '1' : '';
        const ep = type === 'tv' ? '1' : '';
        const k = `edge:${type}:${it.id}:${se}:${ep}`;
        await apiCache.getOrLoad(k, 45 * 60 * 1000, () =>
          resolveDirectMovieBox({ type, tmdbId: String(it.id), title: it.title || it.name || '', year: String(it.release_date || it.first_air_date || '').slice(0, 4), season: se, episode: ep }),
        ).catch(() => null);
      }
    } catch {}
    return;
  }

  wakeEdge();
  const todayIso = new Date().toISOString().slice(0, 10);
  const warmPaths = [
    '/trending/all/week?language=en-US',
    '/trending/all/day?language=en-US',
    '/movie/popular?language=en-US&page=1',
    `/discover/movie?language=en-US&page=1&primary_release_date.lte=${todayIso}&sort_by=primary_release_date.desc&vote_count.gte=5`,
    '/tv/popular?language=en-US',
    '/discover/tv?language=en-US&page=1&sort_by=popularity.desc&with_genres=16&with_origin_country=JP',
    `/discover/movie?language=en-US&page=1&primary_release_date.lte=${todayIso}&sort_by=popularity.desc&with_original_language=te`,
    `/discover/movie?language=en-US&page=1&primary_release_date.lte=${todayIso}&sort_by=popularity.desc&with_original_language=hi`,
    `/discover/movie?language=en-US&page=1&primary_release_date.lte=${todayIso}&sort_by=popularity.desc&with_original_language=ta`,
  ];
  await Promise.allSettled(
    warmPaths.map(async (p) => {
      const [pathPart, qsPart] = p.split('?');
      const sp = new URLSearchParams(qsPart);
      sp.set('api_key', TMDB_KEY);
      const sorted = new URLSearchParams([...sp.entries()].sort((a, b) => a[0].localeCompare(b[0])));
      const key = `tmdb:${pathPart}?${sorted.toString()}`;
      const url = `https://api.themoviedb.org/3${pathPart}?${sorted.toString()}`;
      await apiCache.getOrLoad(key, 15 * 60 * 1000, () => fetchWithRetry(url, 12000)).catch(() => null);
    }),
  );
  if (isBoot) {
    const t = setTimeout(() => { void warmApi2Showcase(todayIso); }, 3500);
    if (t.unref) t.unref();
  } else {
    void warmApi2Showcase(todayIso);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`VIVEK CINEMA server listening at http://${HOST}:${PORT}`);
  void warmCache(true);
  const warmTimer = setInterval(() => { void warmCache(false); }, 6 * 60 * 1000);
  if (warmTimer.unref) warmTimer.unref();
});

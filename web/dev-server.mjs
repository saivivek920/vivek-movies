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

const ALLOWED_ORIGINS = new Set([
  'https://vivek-movies.onrender.com',
  'https://app.vivek.local',
]);

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || '0.0.0.0';
}

function getCorsOrigin(req) {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return '';
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return origin;
  return '';
}

function isAuthorizedOrigin(req) {
  if (getCorsOrigin(req)) return true;
  const origin = String(req.headers.origin || '').trim();
  if (origin) return false;
  const ref = String(req.headers.referer || '');
  if (ref) {
    return (
      ref.startsWith('https://vivek-movies.onrender.com/') ||
      ref.startsWith('https://app.vivek.local/') ||
      /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(ref)
    );
  }
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'same-origin') return true;
  if (fetchSite) return false;
  const host = String(req.headers.host || '');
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

function sanitizeExtractorPayload(buf) {
  let txt = buf.toString('utf8');
  txt = txt
    .replace(/https?:\/\/embed\.reelsdownload\.online\/api\/subs\/vtt\?/gi, '/api/subs/vtt?')
    .replace(/https?:\/\/vivekcinema-k7q2\.web\.zaka\.live\/api\/subs\/vtt\?/gi, '/api/subs/vtt?')
    .replace(/https:\/\/bcdnxw\.hakunaymatata\.com\/[^"'\s\\]+/gi, (match) => signMediaUrl(match))
    .replace(/https:\/\/[a-z0-9-]+\.r2\.cloudflarestorage\.com\/[^"'\s\\]+/gi, (match) => signMediaUrl(match))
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
  { prefix: '/api2/', target: UP + '/api/cinemaos-extract', fallbackTarget: ZAKA_HOST + '/api2/', ttl: 45 * 60 * 1000 },
  { prefix: '/api3/', target: UP + '/api/stream', fallbackTarget: ZAKA_HOST + '/api3/', ttl: 45 * 60 * 1000 },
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
    const r = await mbRequest('https://h5.aoneroom.com/wefeed-h5-bff/web/home', { timeoutMs: 4500 });
    let ck = extractCk(r);
    if (!ck) {
      const r2 = await mbRequest('https://h5.aoneroom.com/wefeed-h5-bff/app/get-latest-app-pkgs?appName=moviebox', {
        headers: { Origin: 'https://h5.aoneroom.com', Referer: 'https://h5.aoneroom.com/' },
        timeoutMs: 4500,
      }).catch(() => null);
      ck = extractCk(r2);
    }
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
    const coreNeed = tgtSig.core;
    if (!coreNeed.length) return candSig.norm === tgtSig.norm ? 140 : -1;
    let cursor = -1;
    let matched = 0;
    let exactOrder = true;
    for (const w of coreNeed) {
      const idx = candSig.words.indexOf(w, cursor + 1);
      if (idx !== -1) {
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
    if (candSig.norm === tgtSig.norm) return 150;
    if (candSig.words.join('') === tgtSig.words.join('')) return 145;
    if (matched === coreNeed.length) return 115;
    return 85;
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
  const splitParts = searchTitle.split(/[:\-–]/).map((s) => s.trim()).filter(Boolean);
  const tailKw = splitParts.length > 1 ? splitParts.slice(1).join(' ') : '';
  const firstWord = cleanStr(searchTitle).split(' ')[0] || '';
  const comboKw = firstWord && tailKw.length >= 5 ? `${firstWord} ${tailKw}` : '';
  const mbCookieP = getMbCookie();
  const [mainHits, comboHits] = await Promise.all([
    searchItems(searchTitle, stype).catch(() => []),
    comboKw && cleanStr(comboKw) !== cleanStr(searchTitle)
      ? searchItems(comboKw, stype).catch(() => [])
      : Promise.resolve([]),
  ]);
  const seenHits = new Set();
  let items = [];
  for (const it of [...mainHits, ...comboHits]) {
    const key = `${it.subjectId}:${it.title || ''}`;
    if (!seenHits.has(key)) {
      seenHits.add(key);
      items.push(it);
    }
  }
  if (!items.length) {
    items = await searchItems(searchTitle, 0).catch(() => []);
  }
  if (!items.length) return null;

  const reqSeason = Math.max(1, Number(season) || 1);
  const scored = items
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
        if (kind === 'tv' && itemYear < targetYear - 2) return { it, sc: -999 };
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
        else if (kind === 'tv' && itemYear > targetYear) sc += 20;
      }
      return { it, sc };
    })
    .filter((x) => x.sc >= 120)
    .sort((a, b) => b.sc - a.sc);

  const best = scored[0];
  if (!best) return null;
  const hit = best.it;
  const mbCookie = await mbCookieP;

  let dubs = [];
  try {
    const detRes = await mbRequest(`${H5_API}/wefeed-h5api-bff/detail?detailPath=${encodeURIComponent(hit.detailPath)}`, {
      headers: baseHeaders,
      timeoutMs: 6500,
    });
    if (detRes.status === 200) {
      const detJson = JSON.parse(detRes.body.toString('utf8'));
      const subj = detJson?.data?.subject;
      const subjDur = Number(subj?.duration) || 0;
      if (kind === 'movie' && targetRuntimeMin >= 60 && subjDur > 0) {
        const diffRatio = Math.abs(subjDur / 60 - targetRuntimeMin) / targetRuntimeMin;
        if (diffRatio > 0.30) return null;
      }
      dubs = subj?.dubs || [];
    }
  } catch {
    /* fall back to primary hit */
  }
  if (!Array.isArray(dubs) || !dubs.length) {
    dubs = [{ subjectId: hit.subjectId, lanName: 'Original Audio', detailPath: hit.detailPath }];
  }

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
  const selectedDubs = (majorDubs.length ? majorDubs : allDubs.length ? allDubs : dubs).slice(0, 5);

  const se = kind === 'tv' ? reqSeason : 0;
  const ep = kind === 'tv' ? Math.max(1, Number(episode) || 1) : 0;

  const dubResults = await Promise.allSettled(
    selectedDubs.map(async (d) => {
      const sid = d.subjectId;
      const dp = d.detailPath || hit.detailPath;
      const qPath = `/wefeed-h5-bff/web/subject/play?subjectId=${encodeURIComponent(sid)}&se=${se}&ep=${ep}&detail_path=${encodeURIComponent(dp)}`;
      const hdr = { Origin: H5, Referer: `${H5}/spa/videoPlayPage/movies/${dp}?id=${sid}&type=/movie/detail`, ...(mbCookie ? { Cookie: mbCookie } : {}) };
      let r = await mbRequest(`${H5}${qPath}`, { headers: hdr, timeoutMs: 7000 });
      let j = r.status === 200 ? (() => { try { return JSON.parse(r.body.toString('utf8')); } catch { return null; } })() : null;
      if (!j?.data?.streams?.length) {
        const r2 = await mbRequest(`https://movieboxhd.net${qPath}`, { headers: { Origin: 'https://movieboxhd.net', Referer: `https://movieboxhd.net/spa/videoPlayPage/movies/${dp}?id=${sid}` }, timeoutMs: 7000 }).catch(() => null);
        if (r2 && r2.status === 200) {
          try {
            const j2 = JSON.parse(r2.body.toString('utf8'));
            if (j2?.data?.streams?.length) j = j2;
          } catch {}
        }
      }
      return { dub: d, streams: j?.data?.streams || [] };
    }),
  );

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

async function resolveVcloudDirectUrl(vUrl, referer = 'https://mdrive.sbs/') {
  const resUrls = [];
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
      }
    }
  } catch {
    /* ignore single mirror failure */
  }
  return resUrls;
}

/* Open Multi-Audio Cloud R2 Backup Extractor (Movies4u / MDrive -> VCloud -> Cloudflare R2 206) */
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
  const { extractSignature, checkVariantMatch, targetSigs, cleanStr } = buildTitleMatcher(searchTitle, altTitle);
  const reqSeason = Math.max(1, Number(season) || 1);
  const reqEp = Math.max(1, Number(episode) || 1);

  const searchPost = async (baseHost, kw) => {
    const u = `${baseHost}/wp-json/wp/v2/search?search=${encodeURIComponent(kw)}&per_page=8`;
    const r = await fastFetchText(u, {}, 5500);
    if (r.status !== 200) return [];
    const arr = JSON.parse(r.body);
    return Array.isArray(arr) ? arr.filter((x) => x && x.url && x.title) : [];
  };

  const kw = kind === 'tv' ? `${searchTitle} Season ${reqSeason}` : searchTitle;
  let posts = await searchPost(hosts.m4u, kw).catch(() => []);
  if (!posts.length && kind === 'tv') posts = await searchPost(hosts.m4u, searchTitle).catch(() => []);
  if (!posts.length && hosts.m4u !== 'https://movies4u.fast') {
    posts = await searchPost('https://movies4u.fast', kw).catch(() => []);
  }
  if (!posts.length) return null;

  const scored = posts
    .map((p) => {
      const rawT = String(p.title || '').replace(/&#0*38;|&amp;/g, '&').replace(/&#\d+;/g, ' ');
      if (/\b(special\s*look|trailer|teaser|recap|before\s*seeing)\b/i.test(rawT)) return { p, rawT, sc: -999 };
      if (/\bencore\b/i.test(rawT) && !/\bencore\b/i.test(searchTitle)) return { p, rawT, sc: -999 };
      const stripped = rawT
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\((?:19|20)\d{2}(?:\s*[-–]\s*(?:19|20)\d{2})?\)/g, ' ');
      const head = stripped.split(/\b(?:dual\s*audio|multi[\s-]*audio|v\d+|hq-?hdtc|pre-?hd|hdtc|cam|hdts|480p|720p|1080p|2160p|4k|web-dl|bluray|hdrip|season\s*\d+|hindi|english|tamil|telugu|malayalam|kannada)\b/i)[0] || stripped;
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
        if (new RegExp(`\\bseason\\s*0?${reqSeason}\\b`, 'i').test(rawT)) sc += 45;
        else if (/\bseason\s*\d+\b/i.test(rawT)) sc -= 80;
      }
      if (/\b(pre-?hd|hdtc|cam|hdts)\b/i.test(rawT)) sc -= 60;
      if (/\b(web-dl|bluray)\b/i.test(rawT)) sc += 25;
      if (/\bx264\b/i.test(rawT)) sc += 15;
      return { p, rawT, sc };
    })
    .filter((x) => x.sc >= 55)
    .sort((a, b) => b.sc - a.sc);

  const topPost = scored[0];
  if (!topPost) return null;

  const postRes = await fastFetchText(topPost.p.url, {}, 6000);
  if (postRes.status !== 200) return null;
  const postHtml = postRes.body;
  const postBaseLang = parsePostLangLabel(topPost.rawT);

  const mdEntries = [];
  const seenMd = new Set();
  for (const m of postHtml.matchAll(/href="(https?:\/\/mdrive\.[^"]+\/mdisk\/\d+[^"]*)"/gi)) {
    const u = m[1];
    if (seenMd.has(u)) continue;
    seenMd.add(u);
    const ctxSlice = postHtml.slice(Math.max(0, m.index - 220), m.index + 80).replace(/<[^>]+>/g, ' ');
    const qMatch = ctxSlice.match(/\b(2160p|1080p|720p|480p)\b/i);
    const q = qMatch ? qMatch[1].toLowerCase() : '720p';
    const isHevc = /\b(x265|hevc|10bit|2160p|4k)\b/i.test(ctxSlice);
    mdEntries.push({ url: u, q, qNum: parseInt(q, 10) || 720, isHevc });
  }
  if (!mdEntries.length) return null;

  mdEntries.sort((a, b) => {
    if (a.isHevc !== b.isHevc) return a.isHevc ? 1 : -1;
    const prefOrder = { '720p': 4, '480p': 3, '1080p': 2, '2160p': 1 };
    return (prefOrder[b.q] || 0) - (prefOrder[a.q] || 0);
  });

  const mdPicked = mdEntries.slice(0, 3);
  const extracted = [];
  await Promise.allSettled(
    mdPicked.map(async (entry) => {
      const mr = await fastFetchText(entry.url, { Referer: topPost.p.url }, 5500);
      if (mr.status !== 200) return;
      const mh = mr.body;
      let vcloudUrls = [];
      if (kind === 'tv') {
        const epRegex = new RegExp(`(?:-:Episodes?:|Episode|Ep)\\s*0?${reqEp}(?:\\b|:-)`, 'i');
        const epMatch = epRegex.exec(mh);
        if (epMatch) {
          const epSlice = mh.slice(epMatch.index, epMatch.index + 1600);
          vcloudUrls = [...epSlice.matchAll(/href="(https?:\/\/vcloud\.[^"]+)"/gi)].map((x) => x[1]);
        }
      } else {
        vcloudUrls = [...mh.matchAll(/href="(https?:\/\/vcloud\.[^"]+)"/gi)].map((x) => x[1]);
      }
      if (!vcloudUrls.length) return;
      const r2Hits = await resolveVcloudDirectUrl(vcloudUrls[0], entry.url);
      for (const hit of r2Hits) {
        const lowerName = `${entry.url} ${hit.url}`.toLowerCase();
        const isHevc = entry.isHevc || /\b(x265|hevc|10bit|ddp)\b/i.test(hit.url);
        const hMatch = hit.url.match(/\b(2160p|1080p|720p|480p)\b/i);
        const qual = hMatch ? hMatch[1].toLowerCase() : entry.q;
        const langLbl = parsePostLangLabel(decodeURIComponent(hit.url)) !== 'Original'
          ? parsePostLangLabel(decodeURIComponent(hit.url))
          : postBaseLang;
        extracted.push({
          id: `vc-r2-${sidKey(topPost.p.id, `${qual}-${isHevc ? 1 : 0}`)}`,
          scraperName: 'VIVEK Cloud R2',
          label: langLbl,
          quality: qual,
          type: 'mp4',
          isHevc,
          url: hit.url,
          height: parseInt(qual, 10) || 720,
        });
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

function sidKey(sid, h) {
  return crypto.createHash('md5').update(`${sid}:${h}`).digest('hex').slice(0, 8);
}

const edgeMediaHosts = new Map([
  ['bcdnxw.hakunaymatata.com', Date.now() + 24 * 3600 * 1000],
]);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'vivek-cinema', edge: EDGE_MODE }));
    return;
  }

  /* Authenticated Regional Edge Relay endpoints (invoked by primary Render server via X-VC-Edge HMAC) */
  if (url.pathname === '/api/edge/extract') {
    if (!verifyEdgeHeader(req)) {
      sendJsonError(req, res, 403, 'unauthorized');
      return;
    }
    const sp = url.searchParams;
    const edgeKey = `edge:${sp.get('type') || 'movie'}:${sp.get('tmdb_id') || sp.get('id') || ''}:${sp.get('season') || ''}:${sp.get('episode') || ''}`;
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
      const p2 = fetchWithRetry(`${UP}/api/cinemaos-extract?${sp.toString()}`, 6500).catch(() => null);
      const p3 = resolveM4uVcloud(eCtx).catch(() => null);
      const first = await new Promise((resolve) => {
        let done = 0;
        let settled = false;
        let fallbackDirect = null;
        let r2Backup = null;
        let graceTimer = null;
        const finish = (r) => {
          settled = true;
          clearTimeout(graceTimer);
          resolve(r);
        };
        p2.then((r) => {
          if (hasUrls(r)) {
            if (!settled) finish(r);
            else apiCache.set(edgeKey, r, 45 * 60 * 1000);
            return;
          }
          done += 1;
          if (!settled) {
            if (fallbackDirect) finish(fallbackDirect);
            else if (done >= 3) finish(r2Backup || null);
          }
        });
        p1.then((r) => {
          if (isUnrel(r)) {
            if (!settled) finish(r);
            return;
          }
          if (hasUrls(r)) {
            fallbackDirect = r;
            done += 1;
            if (!settled) {
              if (done >= 3) finish(r);
              else graceTimer = setTimeout(() => finish(fallbackDirect), 350);
            }
            return;
          }
          done += 1;
          if (!settled && done >= 3) finish(fallbackDirect || r2Backup || null);
        });
        p3.then((r) => {
          if (hasUrls(r)) r2Backup = r;
          done += 1;
          if (!settled && done >= 3) finish(fallbackDirect || r2Backup || null);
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
    const dlExt = /\.mkv(\?|$)/i.test(target) ? '.mkv' : '.mp4';
    const dlName = rawDl ? (/\.(mp4|mkv|webm)$/i.test(rawDl) ? rawDl : `${rawDl}${dlExt}`) : '';
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
    const refPool = ['https://movieboxhd.net/', 'https://123movienow.cc/'];
    const retryableBlock = new Set([403, 426, 429, 451]);
    let finished = false;
    const pipeFrom = (uStr, refIdx, redirLeft) => {
      let u;
      try {
        u = new URL(uStr);
      } catch {
        if (!res.headersSent) res.writeHead(400);
        res.end();
        return;
      }
      const isEdgeHop = Boolean(EDGE_URL && uStr.startsWith(EDGE_URL));
      const ua = UPSTREAM_UAS[uaIdx % UPSTREAM_UAS.length];
      uaIdx += 1;
      const upHdrs = {
        Accept: '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': ua,
      };
      if (!isEdgeHop) upHdrs.Referer = refPool[refIdx % refPool.length];
      if (req.headers.range) upHdrs.Range = req.headers.range;
      if (req.headers['if-range']) upHdrs['If-Range'] = req.headers['if-range'];
      const upReq = https.request(
        {
          hostname: u.hostname,
          port: u.port || 443,
          path: u.pathname + u.search,
          method,
          agent: tlsAgent,
          headers: upHdrs,
        },
        (upRes) => {
          const st = upRes.statusCode || 502;
          if ([301, 302, 303, 307, 308].includes(st) && upRes.headers.location && redirLeft > 0) {
            upRes.resume();
            pipeFrom(new URL(upRes.headers.location, uStr).toString(), refIdx, redirLeft - 1);
            return;
          }
          if (!isEdgeHop && (st === 429 || st === 403) && refIdx + 1 < refPool.length) {
            upRes.resume();
            pipeFrom(uStr, refIdx + 1, redirLeft);
            return;
          }
          if (!isEdgeHop && !EDGE_MODE && EDGE_URL && (retryableBlock.has(st) || st >= 500)) {
            upRes.resume();
            if (targetHost) edgeMediaHosts.set(targetHost, Date.now() + 30 * 60 * 1000);
            pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1);
            return;
          }
          let outCt = upRes.headers['content-type'] || 'video/mp4';
          if (/octet-stream/i.test(outCt)) {
            outCt = /\.mkv(\?|$)/i.test(uStr) ? 'video/x-matroska' : 'video/mp4';
          }
          const outHdrs = {
            'content-type': outCt,
            'accept-ranges': upRes.headers['accept-ranges'] || 'bytes',
            'access-control-allow-origin': '*',
            'cache-control': 'private, max-age=1800',
            'referrer-policy': 'no-referrer',
          };
          if (dlName && st >= 200 && st < 300) {
            outHdrs['content-disposition'] = `attachment; filename="${dlName}"`;
          }
          if (upRes.headers['content-length']) outHdrs['content-length'] = upRes.headers['content-length'];
          if (upRes.headers['content-range']) outHdrs['content-range'] = upRes.headers['content-range'];
          if (upRes.headers.etag) outHdrs.etag = upRes.headers.etag;
          if (!res.headersSent) res.writeHead(st, outHdrs);
          if (method === 'HEAD') {
            upRes.resume();
            res.end();
            return;
          }
          upRes.pipe(res);
        },
      );
      upReq.setTimeout(25000, () => upReq.destroy(new Error('media timeout')));
      upReq.on('error', () => {
        if (finished) return;
        if (!isEdgeHop && !EDGE_MODE && EDGE_URL && !res.headersSent) {
          if (targetHost) edgeMediaHosts.set(targetHost, Date.now() + 30 * 60 * 1000);
          pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1);
          return;
        }
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      const abortUpstream = () => {
        if (finished) return;
        finished = true;
        try { upReq.destroy(); } catch {}
      };
      req.once('aborted', abortUpstream);
      res.once('close', () => {
        if (!res.writableEnded) abortUpstream();
      });
      upReq.end();
    };
    const edgeUntil = (!EDGE_MODE && EDGE_URL && targetHost) ? (edgeMediaHosts.get(targetHost) || 0) : 0;
    if (edgeUntil > Date.now()) {
      pipeFrom(`${EDGE_URL}/api/media?m=${encodeURIComponent(rawM)}`, 0, 1);
    } else {
      pipeFrom(target, 0, 2);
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
      'access-control-allow-headers': 'Content-Type, X-VC-Token',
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
      const r = await fetchWithRetry(`https://api.themoviedb.org/3/${kind}/${tmdbId}?api_key=${TMDB_KEY}&language=en-US${kind === 'movie' ? '&append_to_response=release_dates' : ''}`, 9000);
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
      if (isExtractor) {
        const relCheck = await isTmdbTitleReleased(
          sp.get('type') || 'movie',
          sp.get('tmdb_id') || sp.get('id') || '',
          sp.get('season') || '',
          sp.get('episode') || '',
        );
        if (!relCheck.released) {
          const payload = JSON.stringify({ done: true, found: false, unreleased: true, release_date: relCheck.date || '', status: relCheck.status || '' });
          res.writeHead(200, apiHeaders(req, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'private, max-age=300',
          }));
          res.end(payload);
          return;
        }
      }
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

        const hasPlayableUrl = (resp) => Boolean(resp && resp.status === 200 && resp.body && resp.body.includes('"url"'));
        const isUnreleasedResp = (resp) => Boolean(resp && resp.status === 200 && resp.body && resp.body.includes('"unreleased":true'));
        const extractCtx = {
          type: sp.get('type') || 'movie',
          tmdbId: sp.get('tmdb_id') || sp.get('id') || '',
          title: sp.get('title') || '',
          year: sp.get('year') || '',
          season: sp.get('season') || '',
          episode: sp.get('episode') || '',
        };
        const resolveWithHedge = async () => {
          if (rule.prefix === '/api2/') {
            const normEdge = (er) => {
              if (!er || er.status !== 200) return null;
              return { status: 200, ct: er.headers['content-type'] || 'application/x-ndjson; charset=utf-8', body: er.body };
            };
            const edgeP = EDGE_URL
              ? mbRequest(`${EDGE_URL}/api/edge/extract?${q}`, {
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

            if (EDGE_URL && edgeHealthy) {
              const fastEdge = await Promise.race([
                edgeP,
                new Promise((resolve) => setTimeout(() => resolve('HEDGE'), 1800)),
              ]);
              if (fastEdge !== 'HEDGE' && fastEdge && (hasPlayableUrl(fastEdge) || isUnreleasedResp(fastEdge))) {
                return fastEdge;
              }
            }

            const directP = resolveDirectMovieBox(extractCtx).catch(() => null);
            const m4uP = resolveM4uVcloud(extractCtx).catch(() => null);
            const upP = fetchWithRetry(upstreamUrl, 7500).catch(() => null);
            const fbP = rule.fallbackTarget
              ? fetchUpstream(`${rule.fallbackTarget}${rest}${q ? `?${q}` : ''}`, 6500).catch(() => null)
              : Promise.resolve(null);

            const winner = await new Promise((resolve) => {
              const tasks = [edgeP, upP, directP, m4uP, fbP];
              let pending = tasks.length;
              let settled = false;
              let unrel = null;
              let r2Backup = null;
              let r2Timer = null;
              const finish = (res) => {
                if (settled) return;
                settled = true;
                clearTimeout(r2Timer);
                resolve(res);
              };
              const check = (res, isR2 = false) => {
                if (settled) return;
                if (res && hasPlayableUrl(res)) {
                  if (isR2) {
                    r2Backup = res;
                    if (!r2Timer) r2Timer = setTimeout(() => finish(r2Backup), 650);
                  } else {
                    finish(res);
                    return;
                  }
                }
                if (res && isUnreleasedResp(res)) unrel = res;
                pending -= 1;
                if (pending <= 0) {
                  finish(r2Backup || unrel);
                }
              };
              edgeP.then((r) => check(r, false));
              upP.then((r) => check(r, false));
              directP.then((r) => check(r, false));
              fbP.then((r) => check(r, false));
              m4uP.then((r) => check(r, true));
            });
            if (winner) return winner;
            return { status: 200, ct: 'application/json; charset=utf-8', body: Buffer.from('{"done":true,"found":false}') };
          }

          if (rule.prefix === '/api3/') {
            const cleanStreamUrl = `${UP}/api/stream${q ? `?${q}` : ''}`;
            const [m4uRes, upStreamRes] = await Promise.all([
              resolveM4uVcloud(extractCtx).catch(() => null),
              fetchWithRetry(cleanStreamUrl, 7500).catch(() => null),
            ]);
            if (hasPlayableUrl(m4uRes)) return m4uRes;
            if (hasPlayableUrl(upStreamRes)) return upStreamRes;
            const dm = await resolveDirectMovieBox(extractCtx).catch(() => null);
            if (hasPlayableUrl(dm)) return dm;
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

        const r = await apiCache.getOrLoad(cacheKey, rule.ttl, resolveWithHedge);
        if (isExtractor && !hasPlayableUrl(r)) {
          apiCache.store.delete(cacheKey);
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

/* Background pre-warm homepage TMDB catalogs (primary) and top 3 direct MovieBox titles (edge) */
async function warmCache() {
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
}

server.listen(PORT, HOST, () => {
  console.log(`VIVEK CINEMA server listening at http://${HOST}:${PORT}`);
  void warmCache();
  const warmTimer = setInterval(() => { void warmCache(); }, 14 * 60 * 1000);
  if (warmTimer.unref) warmTimer.unref();
});

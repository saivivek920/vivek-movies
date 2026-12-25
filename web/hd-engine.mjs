import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HDHUB_ORIGIN = 'https://new19.hdhub4u.cl';
const PLAY4U_ORIGIN = 'https://play4u.org';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const webcrypto = crypto.webcrypto;

const LANG_NAME_BY_CODE = {
  en: 'English', eng: 'English',
  hi: 'Hindi', hin: 'Hindi',
  te: 'Telugu', tel: 'Telugu',
  ta: 'Tamil', tam: 'Tamil',
  ml: 'Malayalam', mal: 'Malayalam',
  kn: 'Kannada', kan: 'Kannada',
  bn: 'Bengali', ben: 'Bengali',
  mr: 'Marathi', mar: 'Marathi',
  pa: 'Punjabi', pan: 'Punjabi',
  gu: 'Gujarati', guj: 'Gujarati',
  ur: 'Urdu', urd: 'Urdu',
  ja: 'Japanese', jpn: 'Japanese',
  ko: 'Korean', kor: 'Korean',
  es: 'Spanish', fr: 'French', de: 'German',
  it: 'Italian', pt: 'Portuguese', zh: 'Chinese',
};

function normLangCode(raw = '') {
  const s = String(raw || '').toLowerCase().replace(/\([^)]*\)/g, '').trim();
  const map = {
    english: 'en', eng: 'en', en: 'en',
    hindi: 'hi', hin: 'hi', hi: 'hi',
    telugu: 'te', tel: 'te', te: 'te',
    tamil: 'ta', tam: 'ta', ta: 'ta',
    malayalam: 'ml', mal: 'ml', ml: 'ml',
    kannada: 'kn', kan: 'kn', kn: 'kn',
    bengali: 'bn', ben: 'bn', bn: 'bn',
    marathi: 'mr', mar: 'mr', mr: 'mr',
    punjabi: 'pa', pan: 'pa', pa: 'pa',
    gujarati: 'gu', guj: 'gu', gu: 'gu',
    japanese: 'ja', jpn: 'ja', ja: 'ja',
    korean: 'ko', kor: 'ko', ko: 'ko',
  };
  return map[s] || s.slice(0, 2);
}

function normTitleTokens(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u2018\u2019']s\b/g, 's')
    .replace(/\bcease\s*fire\b/g, 'ceasefire')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanHdIndexTitle(raw = '') {
  return String(raw || '')
    .replace(/&#\d+;|&amp;/g, ' ')
    .replace(/\((?:19|20)\d{2}[^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\|.*$/, ' ')
    .split(/\b(?:ds4k|4k|2160p|1080p|720p|480p|360p|web-?dl|webrip|bluray|blu-ray|hdrip|hdtc|imax|reloaded|uncut|dual\s*audio|multi[\s-]*audio|hindi|english|telugu|tamil|malayalam|kannada|punjabi|marathi|season\s*\d+|all\s*episodes|full\s*movie|x264|x265|hevc|10bit|dd5\.1|ddp5\.1|dd2\.0|org)\b/i)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

/* Load compact 13,071-title index into memory once */
let hdCatalogRows = [];
let hdExactMap = new Map();
let hd4kExactMap = new Map();
let hd4kShelfCache = null;
const tmdbMeta4kCache = new Map();

function loadCatalogIndex() {
  if (hdCatalogRows.length) return;
  try {
    const gzPath = path.join(ROOT, 'hd-index.json.gz');
    if (!fs.existsSync(gzPath)) return;
    const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8'));
    if (!Array.isArray(raw)) return;
    hdCatalogRows = raw.map((row) => {
      const slug = String(row[0] || '');
      const fullTitle = String(row[1] || '');
      const year = Number(row[2]) || 0;
      const has4k = Number(row[3]) === 1;
      const base = normTitleTokens(cleanHdIndexTitle(fullTitle));
      const isTv = /\b(?:season|episode|series|s0?\d+)\b/i.test(fullTitle);
      const seasonM = fullTitle.match(/\bseason\s*[-_. ]?(\d+)/i);
      const season = seasonM ? Number(seasonM[1]) : 0;
      const entry = { slug, fullTitle, year, has4k, base, isTv, season, tokens: base ? base.split(' ') : [] };
      if (base) {
        const list = hdExactMap.get(base) || [];
        list.push(entry);
        hdExactMap.set(base, list);
        if (has4k) {
          const l4 = hd4kExactMap.get(base) || [];
          l4.push(entry);
          hd4kExactMap.set(base, l4);
        }
      }
      return entry;
    });
  } catch {
    hdCatalogRows = [];
  }
}

loadCatalogIndex();

export function get4kShelfItems() {
  if (hd4kShelfCache) return hd4kShelfCache;
  try {
    const p = path.join(ROOT, 'hd-4k-shelf.json.gz');
    if (!fs.existsSync(p)) return [];
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
    hd4kShelfCache = Array.isArray(data) ? data : [];
    return hd4kShelfCache;
  } catch {
    return [];
  }
}

export async function get4kCatalogPage({ page = 1, limit = 24, type = '', q = '', tmdbKey = '' } = {}) {
  loadCatalogIndex();
  const flagship = get4kShelfItems();
  const reqPage = Math.max(1, Number(page) || 1);
  const perPage = Math.min(36, Math.max(12, Number(limit) || 24));
  const filterType = type === 'tv' || type === 'movie' ? type : '';
  const queryNorm = normTitleTokens(q);

  /* Deduplicated master list of all 4K entries from uploaded hdhub4u-source */
  const all4kRaw = hdCatalogRows.filter((r) => r.has4k && r.base && (!filterType || (filterType === 'tv' ? r.isTv : !r.isTv)));
  const seenBase = new Set();
  const all4kUnique = [];
  for (const r of all4kRaw) {
    const k = `${r.isTv ? 'tv' : 'mv'}:${r.base}:${r.year || 0}`;
    if (seenBase.has(k)) continue;
    seenBase.add(k);
    all4kUnique.push(r);
  }
  const filteredRaw = queryNorm
    ? all4kUnique.filter((r) => r.base.includes(queryNorm) || r.fullTitle.toLowerCase().includes(queryNorm))
    : all4kUnique;

  const total4k = filteredRaw.length || flagship.length;
  const totalPages = Math.max(1, Math.ceil(total4k / perPage));

  if (reqPage === 1 && !queryNorm && flagship.length) {
    const list = filterType ? flagship.filter((x) => x.type === filterType) : flagship;
    return {
      results: list,
      page: 1,
      totalPages,
      total4k: all4kRaw.length,
      flagshipCount: flagship.length,
    };
  }

  /* For page 2+ or search queries, resolve TMDB cards dynamically for any entry in the 1,754-title 4K index */
  const start = (reqPage - 1) * perPage;
  const slice = filteredRaw.slice(start, start + perPage);
  if (!tmdbKey || !slice.length) {
    return { results: [], page: reqPage, totalPages, total4k: all4kRaw.length, flagshipCount: flagship.length };
  }

  const flagshipByTitle = new Map(flagship.map((f) => [`${f.type}:${normTitleTokens(f.title)}`, f]));
  const cards = await Promise.all(
    slice.map(async (entry) => {
      const kind = entry.isTv ? 'tv' : 'movie';
      const fHit = flagshipByTitle.get(`${kind}:${entry.base}`);
      if (fHit) return fHit;
      const cKey = `${kind}:${entry.base}:${entry.year || 0}`;
      if (tmdbMeta4kCache.has(cKey)) return tmdbMeta4kCache.get(cKey);
      const qTitle = cleanHdIndexTitle(entry.fullTitle);
      if (!qTitle) return null;
      const qs = new URLSearchParams({ api_key: tmdbKey, query: qTitle, language: 'en-US' });
      if (entry.year >= 1900) qs.set(kind === 'tv' ? 'first_air_date_year' : 'year', String(entry.year));
      const r = await fetchText(`https://api.themoviedb.org/3/search/${kind}?${qs.toString()}`, { timeoutMs: 4500 }).catch(() => null);
      if (!r || r.status !== 200) return null;
      try {
        const parsed = JSON.parse(r.text);
        const hit = (parsed?.results || []).find((x) => x && x.poster_path);
        if (!hit) return null;
        const card = {
          id: hit.id,
          type: kind,
          title: hit.title || hit.name || qTitle,
          originalTitle: hit.original_title || hit.original_name || '',
          year: Number(String(hit.release_date || hit.first_air_date || entry.year || '').slice(0, 4)) || entry.year || 0,
          poster: hit.poster_path,
          backdrop: hit.backdrop_path || '',
          rating: Number(hit.vote_average || 0),
          quality: '4K',
          slug: entry.slug,
        };
        tmdbMeta4kCache.set(cKey, card);
        return card;
      } catch {
        return null;
      }
    }),
  );

  return {
    results: cards.filter(Boolean),
    page: reqPage,
    totalPages,
    total4k: all4kRaw.length,
    flagshipCount: flagship.length,
  };
}

const HD_NOISE_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'in', 'on', 'at', 'to', 'for', 'with',
  'part', 'vol', 'volume', 'chapter', 'edition', 'extended', 'uncut',
  'unrated', 'remastered', 'directors', 'director', 'cut', 'imax',
  'special', 'encore', 're', 'release', 'full', 'movie', 'film', 'series',
]);

function buildHdTargets(title = '', altTitle = '') {
  const raw = String(title || '').trim();
  const colonIdx = raw.indexOf(':');
  let mainSub = '';
  if (colonIdx > 0) {
    const afterColon = raw.slice(colonIdx + 1).trim();
    /* Never collapse numbered/part/chapter/season sequels (e.g., "Dune: Part Three" -> "Dune") */
    if (!/\b(?:part|vol(?:ume)?|chapter|season|book|act|episode|s\d+)\b|\b(?:\d+|i{1,3}|iv|v|vi)\b/i.test(afterColon)) {
      mainSub = raw.slice(0, colonIdx).trim();
    }
  }
  const extraAliases = [];
  if (/^heart\s*beats?$/i.test(raw)) {
    extraAliases.push('heartbeats pyaar aur armaan', 'heartbeats');
  }
  return [normTitleTokens(raw), normTitleTokens(altTitle), normTitleTokens(mainSub), ...extraAliases]
    .filter((x, i, a) => x.length >= 2 && a.indexOf(x) === i);
}

function scoreHdTitleAgainstTarget(entryBase, targetBase, { fullTitle = '', entryYear = 0, reqYear = 0, isPrimary = true } = {}) {
  if (!entryBase || !targetBase) return -1;
  if (entryBase === targetBase) return isPrimary ? 110 : 100;
  const eWords = entryBase.split(' ').filter(Boolean);
  const tWords = targetBase.split(' ').filter(Boolean);
  const eDigits = eWords.filter((w) => /^\d+$/.test(w));
  const tDigits = tWords.filter((w) => /^\d+$/.test(w));
  for (const d of tDigits) {
    if (!eDigits.includes(d)) return -1;
  }
  if (!tDigits.length && eDigits.some((d) => Number(d) >= 2 && Number(d) <= 9)) return -1;
  const eCore = eWords.filter((w) => !HD_NOISE_WORDS.has(w) && !/^\d+$/.test(w) && w.length >= 2);
  const tCore = tWords.filter((w) => !HD_NOISE_WORDS.has(w) && !/^\d+$/.test(w) && w.length >= 2);
  if (!eCore.length || !tCore.length) return -1;

  let cursor = -1;
  for (const w of tCore) {
    const idx = eCore.indexOf(w, cursor + 1);
    if (idx === -1) return -1;
    cursor = idx;
  }
  const extraCand = eCore.filter((w) => !tCore.includes(w));
  /* Short 1-2 core word titles ("King", "Dune", "The King") must have ZERO extra content words */
  if (tCore.length <= 2) {
    if (extraCand.length > 0) return -1;
    /* Without exact base match, require year match if both sides have years */
    if (reqYear >= 1900 && entryYear === 0 && !isPrimary) return -1;
    return isPrimary ? 96 : 86;
  }
  /* Longer titles only tolerate at most 1 trailing subtitle token when prefix aligns and year matches */
  if (extraCand.length === 0) return isPrimary ? 96 : 86;
  if (extraCand.length === 1 && eCore.slice(0, tCore.length).every((w, i) => w === tCore[i])) {
    if (reqYear >= 1900 && entryYear >= 1900 && Math.abs(reqYear - entryYear) <= 1) return 68;
    if (/\b(?:imax|encore|re-?release)\b/i.test(fullTitle)) return 64;
  }
  return -1;
}

function filterAndScoreHdEntries(entries, { targets, isTv, reqYear, reqSeason }) {
  return entries
    .map((item) => {
      /* Enforce strict Movie vs TV isolation so "Dune (1984)" never matches "Dune: Prophecy (Season 1)" */
      if (!isTv && (item.isTv || item.season > 0)) return { item, sc: -999 };
      if (isTv && !item.isTv && item.season === 0) return { item, sc: -999 };

      let bestTitleSc = -1;
      targets.forEach((t, idx) => {
        const s = scoreHdTitleAgainstTarget(item.base, t, {
          fullTitle: item.fullTitle,
          entryYear: item.year,
          reqYear,
          isPrimary: idx === 0,
        });
        if (s > bestTitleSc) bestTitleSc = s;
      });
      if (bestTitleSc < 0) return { item, sc: -999 };

      let sc = bestTitleSc;
      if (isTv && item.season > 0) {
        if (item.season === reqSeason) sc += 30;
        else return { item, sc: -999 };
      }
      if (reqYear >= 1900 && item.year >= 1900) {
        const diff = Math.abs(reqYear - item.year);
        const isReRelease = /\b(?:encore|re-?release|imax)\b/i.test(item.fullTitle);
        if (!isTv) {
          if (diff > 1 && !(isReRelease && item.year >= reqYear)) return { item, sc: -999 };
          if (diff === 0) sc += 35;
          else if (diff === 1 && !/\bencore\b/i.test(item.fullTitle)) sc += 15;
        } else {
          if (item.year < reqYear - 2) return { item, sc: -999 };
          if (diff <= 1) sc += 25;
        }
      }
      if (item.has4k) sc += 8;
      if (/\bhdtc|pre-?hd|cam|hdts\b/i.test(item.fullTitle)) sc -= 12;
      return { item, sc };
    })
    .filter((x) => x.sc >= 60)
    .sort((a, b) => b.sc - a.sc)
    .map((x) => x.item);
}

export function lookupHdCatalog({ title = '', altTitle = '', year = 0, type = 'movie', season = 1 }) {
  loadCatalogIndex();
  const isTv = type === 'tv';
  const reqYear = Number(String(year || '').slice(0, 4)) || 0;
  const reqSeason = Number(season) || 1;
  const targets = buildHdTargets(title, altTitle);
  if (!targets.length) return [];

  const candidates = [];
  const seen = new Set();
  for (const t of targets) {
    for (const item of hdExactMap.get(t) || []) {
      if (!seen.has(item.slug)) { seen.add(item.slug); candidates.push(item); }
    }
    if (isTv) {
      for (const item of hdExactMap.get(`${t} season ${reqSeason}`) || []) {
        if (!seen.has(item.slug)) { seen.add(item.slug); candidates.push(item); }
      }
    }
  }

  /* Tight fallback scan only when exact title hits lack a 4K variant or had zero hits */
  const has4kCand = candidates.some((item) => item.has4k);
  if (!candidates.length || !has4kCand) {
    for (const item of hdCatalogRows) {
      if (seen.has(item.slug) || !item.base) continue;
      if (candidates.length && !item.has4k) continue;
      if (targets.some((t) => scoreHdTitleAgainstTarget(item.base, t, { fullTitle: item.fullTitle, entryYear: item.year, reqYear }) >= 0)) {
        seen.add(item.slug);
        candidates.push(item);
      }
    }
  }

  return filterAndScoreHdEntries(candidates, { targets, isTv, reqYear, reqSeason });
}

export function checkHas4kForTitles(items = []) {
  loadCatalogIndex();
  const out = {};
  for (const it of items) {
    if (!it || !it.id) continue;
    const targets = buildHdTargets(it.title || '', it.originalTitle || '');
    const y = Number(String(it.year || '').slice(0, 4)) || 0;
    const isTv = it.type === 'tv';
    let pool = [];
    for (const t of targets) {
      const exact4k = hd4kExactMap.get(t);
      if (exact4k && exact4k.length) pool.push(...exact4k);
    }
    if (!pool.length) {
      for (const [k, entries] of hd4kExactMap.entries()) {
        if (targets.some((t) => scoreHdTitleAgainstTarget(k, t, { reqYear: y }) >= 0)) {
          pool.push(...entries);
        }
      }
    }
    if (filterAndScoreHdEntries(pool, { targets, isTv, reqYear: y, reqSeason: 1 }).length > 0) {
      out[String(it.id)] = '4K';
    }
  }
  return out;
}

async function fetchText(url, { headers = {}, timeoutMs = 8000 } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': CHROME_UA,
          'Accept': '*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          ...headers,
        },
      });
      const text = await res.text();
      return { status: res.status, url: res.url, headers: res.headers, text };
    } catch (err) {
      if (attempt === 1) throw err;
      await new Promise((r) => setTimeout(r, 180));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function probeMediaRange(url, referer = '') {
  if (!url || !/^https:\/\//i.test(url)) return { ok: false };
  if (/googleusercontent\.com\/pw\/|favicon\.|\.(?:png|jpe?g|webp|gif|svg|css|js|zip|rar|7z)(?:\?|$)/i.test(url)) {
    return { ok: false };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: ctrl.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': CHROME_UA,
        'Range': 'bytes=0-1023',
        ...(referer ? { Referer: referer } : {}),
      },
    });
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    const cd = String(res.headers.get('content-disposition') || '').toLowerCase();
    const cr = String(res.headers.get('content-range') || '');
    const cl = Number(res.headers.get('content-length') || 0);
    let totalSize = 0;
    const m = cr.match(/\/(\d+)$/);
    if (m) totalSize = Number(m[1]) || 0;
    else if (res.status === 200 && cl > 100000) totalSize = cl;
    if (/\.(?:zip|rar|7z|tar)(?:["\s;]|$)/i.test(cd) || /\.(?:zip|rar|7z|tar)(?:\?|$)/i.test(res.url || '')) {
      try { await res.body?.cancel(); } catch {}
      return { ok: false, status: 415 };
    }
    const rawBuf = Buffer.from(await res.arrayBuffer());
    const isZipMagic = rawBuf.length >= 4 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b && (rawBuf[2] === 0x03 || rawBuf[2] === 0x05);
    const isRarMagic = rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString('ascii') === 'Rar!';
    if (isZipMagic || isRarMagic) {
      return { ok: false, status: 415 };
    }
    const firstTxt = rawBuf.toString('utf8', 0, Math.min(rawBuf.length, 512));
    if (/quota|"error":|access denied|file is deleted/i.test(firstTxt)) {
      return { ok: false, status: 403 };
    }
    if ((res.status === 206 || res.status === 200) && !ct.includes('text/html') && !ct.includes('application/json') && !ct.includes('image/')) {
      const finalUrl = res.url || url;
      const isDirectCdn = /r2\.cloudflarestorage\.com|\.r2\.dev\b|pixeldrain\.(?:com|dev)/i.test(finalUrl);
      const noRefOk = isDirectCdn;
      /* Verify workers.dev Google Drive proxies with a >=1MB Range (small 1KB probes bypass downloadQuotaExceeded) */
      if (/\.workers\.dev\b/i.test(finalUrl) && totalSize > 4 * 1024 * 1024) {
        const ctrl2 = new AbortController();
        const t2 = setTimeout(() => ctrl2.abort(), 3800);
        try {
          const r2 = await fetch(finalUrl, {
            method: 'GET',
            signal: ctrl2.signal,
            redirect: 'follow',
            headers: {
              'User-Agent': CHROME_UA,
              'Range': 'bytes=0-1048575',
              ...(referer ? { Referer: referer } : {}),
            },
          });
          const ct2 = String(r2.headers.get('content-type') || '').toLowerCase();
          if (r2.status >= 400 || ct2.includes('json') || ct2.includes('text/html')) {
            try { await r2.body?.cancel(); } catch {}
            return { ok: false, status: r2.status || 403 };
          }
          const reader = r2.body?.getReader?.();
          let firstChunk = '';
          if (reader) {
            try {
              const { value } = await reader.read();
              if (value) firstChunk = Buffer.from(value).toString('utf8', 0, Math.min(value.length, 256)).trimStart();
            } finally {
              try { await reader.cancel(); } catch {}
            }
          }
          if (/^[{<]/.test(firstChunk) && /quota|"error":|exceeded|access denied/i.test(firstChunk)) {
            return { ok: false, status: 403 };
          }
        } catch {
          return { ok: false };
        } finally {
          clearTimeout(t2);
        }
      }
      return { ok: true, status: res.status, url: finalUrl, size: totalSize, ct, noRefOk };
    }
    return { ok: false, status: res.status };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/* --------------------- Greenmotors & HubCloud Resolver --------------------- */

function b64DecodeStr(s) {
  let str = String(s || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  str += '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(str, 'base64').toString('utf8');
}

function rot13(s) {
  return String(s || '').replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodeGreenmotorsFromHtml(html) {
  const m = String(html || '').match(/s\(\s*['"]o['"]\s*,\s*['"]([A-Za-z0-9+/=_-]+)['"]/);
  if (!m) return '';
  try {
    const d1 = b64DecodeStr(m[1]);
    const d2 = b64DecodeStr(d1);
    const r = rot13(d2);
    const parsed = JSON.parse(b64DecodeStr(r));
    if (parsed && parsed.o) return b64DecodeStr(parsed.o);
  } catch {}
  return '';
}

function parseHdhubDetailHtml(page, slug) {
  const titleMatch = page.match(/<span class="material-text">\s*([\s\S]*?)\s*<\/span>/) ||
    page.match(/property="og:title"\s+content="([^"]+)"/i);
  const title = (titleMatch ? titleMatch[1] : slug).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const downs = [];
  const seen = new Set();
  for (const m of page.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].replace(/&amp;/g, '&').trim();
    let lab = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href || !href.startsWith('http') || !lab) continue;
    const isPack = /hubdrive\.[^/]+\/packs\//i.test(href);
    if (!/\d{3,4}p|4k|2160p/i.test(lab)) {
      if (!isPack) continue;
      const ctxBefore = page.slice(Math.max(0, m.index - 180), m.index).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!/\d{3,4}p|4k|2160p/i.test(ctxBefore)) continue;
      lab = `${ctxBefore.slice(-60)} ${lab}`.trim();
    }
    if (/\.zip\b|sample|trailer|watch\s*online/i.test(lab)) continue;
    const key = `${href}|${lab}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const szMatch = lab.match(/\[([^\]]*?(?:mb|gb)[^\]]*)\]/i);
    const qMatch = lab.match(/(2160p|4k|1080p|720p|480p)/i);
    downs.push({
      label: lab,
      url: href,
      sizeText: szMatch ? szMatch[1].trim() : '',
      q: qMatch ? qMatch[1].toLowerCase() : 'hd',
      isHevc: /\b(?:hevc|x265|10bit)\b/i.test(lab),
      isX264: /\b(?:x264|h\.?264|avc)\b/i.test(lab),
      isMultiAudioHint: /dual|multi|hindi|telugu|tamil/i.test(lab),
    });
  }
  const eps = [];
  const seenEp = new Set();
  for (const m of page.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].replace(/&amp;/g, '&').trim();
    const lab = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href.startsWith('http') || !lab || /t\.me|telegram|imdb|wikipedia/i.test(href)) continue;
    let epN = 0;
    const epM = lab.match(/^(?:episode|ep)\s*\.?\s*(\d+)/i);
    if (epM) {
      epN = Number(epM[1]);
    } else if (/hubdrive\.|hubcloud\.|hblinks\.|gdflix\./i.test(href)) {
      const rawBefore = page.slice(Math.max(0, m.index - 520), m.index);
      const seg = rawBefore.split(/<hr\b/i).pop() || rawBefore;
      const cleanSeg = seg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const rowMatches = [...cleanSeg.matchAll(/\b(?:episode|ep)\s*\.?\s*0?(\d+)\b/gi)];
      if (rowMatches.length) epN = Number(rowMatches[rowMatches.length - 1][1]);
    }
    if (epN > 0) {
      const epKey = `${epN}|${href}`;
      if (seenEp.has(epKey)) continue;
      seenEp.add(epKey);
      const qM = `${lab} ${page.slice(Math.max(0, m.index - 100), m.index).replace(/<[^>]+>/g, ' ')}`.match(/\b(2160p|4k|1080p|720p|480p)\b/i);
      eps.push({ n: epN, label: `${lab} Ep${epN}`, url: href, q: qM ? qM[1].toLowerCase() : '1080p' });
    }
  }
  return { slug, title, downloads: downs.slice(0, 28), episodes: eps.slice(0, 240) };
}

export async function resolveGamerxytOrHubcloud(hubUrl, { episode = 0 } = {}) {
  let cur = hubUrl;
  let lastHtml = '';

  /* Handle HubDrive episode pack pages (/packs/...) -> pick requested episode /file/<id> */
  if (/hubdrive\.[^/]+\/packs\//i.test(cur)) {
    try {
      const pr = await fetchText(cur, { headers: { Referer: HDHUB_ORIGIN + '/' }, timeoutMs: 6500 });
      if (pr.status === 200) {
        const origin = new URL(cur).origin;
        const epNum = Math.max(1, Number(episode) || 1);
        const fileHits = [];
        for (const m of pr.text.matchAll(/<a[^>]+href="(\/file\/\d+|https?:\/\/[^"]+\/file\/\d+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
          const href = m[1].startsWith('http') ? m[1] : `${origin}${m[1]}`;
          const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          const ctxBefore = pr.text.slice(Math.max(0, m.index - 160), m.index + 40).replace(/<[^>]+>/g, ' ');
          fileHits.push({ href, text: `${label} ${ctxBefore}` });
        }
        const exact = fileHits.find((f) => new RegExp(`(?:e0?${epNum}|episode\\s*0?${epNum})\\b`, 'i').test(f.text));
        cur = (exact || fileHits[epNum - 1] || fileHits[0])?.href || cur;
      }
    } catch {}
  }

  for (let step = 0; step < 4; step += 1) {
    if (!cur || !/^https:\/\//i.test(cur)) break;
    let r;
    try {
      r = await fetchText(cur, { headers: { Referer: HDHUB_ORIGIN + '/' }, timeoutMs: 7000 });
    } catch { break; }
    if (r.status >= 400) break;
    cur = r.url || cur;
    lastHtml = r.text || '';
    if (/r2\.cloudflarestorage\.com|\.r2\.dev\b/i.test(cur)) return [cur];
    const dlIdM = lastHtml.match(/id="download"[^>]*href="([^"]+)"/i) ||
      lastHtml.match(/href="([^"]+)"[^>]*id="download"/i);
    let nextUrl = dlIdM ? dlIdM[1] : '';
    if (!nextUrl) {
      const gxM = lastHtml.match(/https?:\/\/gamerxyt\.com\/hubcloud\.php[^"'\s<>]+/i);
      if (gxM) nextUrl = gxM[0];
    }
    if (!nextUrl) {
      for (const m of lastHtml.matchAll(/https?:\/\/(?:hubcloud|hubdrive)\.[a-z0-9-]+\/(?:drive|file|box)\/[^"'\s<>]+/gi)) {
        const u = m[0];
        if (!/\/drive\/admin/i.test(u) && u.replace(/\/+$/, '') !== cur.replace(/\/+$/, '')) {
          nextUrl = u;
          break;
        }
      }
    }
    if (nextUrl) {
      cur = nextUrl.replace(/&amp;/g, '&');
      if (cur.includes('gamerxyt.com')) {
        try {
          const gr = await fetchText(cur, { headers: { Referer: 'https://hubcloud.mov/' }, timeoutMs: 7000 });
          lastHtml = gr.text || '';
          break;
        } catch { break; }
      }
      continue;
    }
    break;
  }

  /* Collect prioritized candidate mirrors from gamerxyt/hubcloud page (R2 FSLv2 & r2.dev first, never blog logo) */
  const cands = [];
  const seen = new Set();
  const pushCand = (u, priority) => {
    let clean = String(u || '').replace(/&amp;/g, '&').trim();
    if (!clean || !clean.startsWith('https://')) return;
    if (/googleusercontent\.com\/pw\/|hubcloud\.[^/]+\/drive\/admin|hubcloud\.[^/]+\/drive\/zd\/|hubcloud\.[^/]+\/tg\/|t\.me\/|tinyurl|snvhost|one\.one\.one\.one|pixeldrain\.(?:com|dev)\/(?:u|api\/file)\/negn6f\b/i.test(clean)) return;
    const pdM = clean.match(/^https?:\/\/pixeldrain\.(com|dev)\/(?:u|api\/file)\/([A-Za-z0-9]+)/i);
    if (pdM) {
      clean = `https://pixeldrain.${pdM[1].toLowerCase()}/api/file/${pdM[2]}?download`;
    }
    if (seen.has(clean)) return;
    seen.add(clean);
    cands.push({ url: clean, priority });
  };
  const decodedHtml = lastHtml.replace(/&amp;/g, '&');
  for (const m of decodedHtml.matchAll(/https:\/\/[^\s"'<>\\),`]+/gi)) {
    const u = m[0];
    if (/r2\.cloudflarestorage\.com/i.test(u)) pushCand(u, 100);
    else if (/\.r2\.dev\b/i.test(u)) pushCand(u, 95);
    else if (/pixeldrain\.(?:com|dev)\/(?:u|api\/file)\//i.test(u)) pushCand(u, 85);
    else if (/\.mkv|\.mp4/i.test(u) && !/workers\.dev/i.test(u)) pushCand(u, 80);
    else if (/workers\.dev/i.test(u)) pushCand(u, 40);
  }
  cands.sort((a, b) => b.priority - a.priority);
  return cands.map((c) => c.url);
}

async function resolveDownloadEntry(dlUrl, opts = {}) {
  let targetUrl = dlUrl;
  if (/greenmotors\./i.test(targetUrl)) {
    const gr = await fetchText(targetUrl, { headers: { Referer: HDHUB_ORIGIN + '/' }, timeoutMs: 6500 }).catch(() => null);
    const decoded = gr ? decodeGreenmotorsFromHtml(gr.text) : '';
    if (!decoded) return [];
    targetUrl = decoded;
  }
  if (/hblinks\.lol/i.test(targetUrl)) {
    const hr = await fetchText(targetUrl, { headers: { Referer: 'https://greenmotors.cc/' }, timeoutMs: 6500 }).catch(() => null);
    if (!hr) return [];
    const links = [...hr.text.matchAll(/href="(https:\/\/[^"]+)"/gi)]
      .map((m) => m[1])
      .filter((u) => /hubcloud\.|hubdrive\.|gdflix\./i.test(u) && !/\/drive\/admin/i.test(u));
    const hub = links.find((u) => /hubcloud\./i.test(u)) || links[0];
    if (!hub) return [];
    targetUrl = hub;
  }
  if (/4khdhub\./i.test(targetUrl)) {
    targetUrl = targetUrl.replace(/^https?:\/\/4khdhub\.[a-z0-9-]+/i, 'https://4khdhub.lol');
    const r4 = await fetchText(targetUrl, { headers: { Referer: HDHUB_ORIGIN + '/' }, timeoutMs: 6500 }).catch(() => null);
    if (!r4) return [];
    const links4k = [
      ...new Set([
        ...[...r4.text.matchAll(/href="(https:\/\/greenmotors\.[^"]+)"/gi)].map((m) => m[1]),
        ...[...r4.text.matchAll(/href="(https:\/\/(?:hubdrive|hubcloud)\.[^"]+)"/gi)].map((m) => m[1]),
      ]),
    ];
    for (const gm of links4k.slice(0, 4)) {
      const hits = await resolveDownloadEntry(gm, opts).catch(() => []);
      if (hits.length) return hits;
    }
    return [];
  }
  if (/hubcloud\.|hubdrive\./i.test(targetUrl)) {
    return resolveGamerxytOrHubcloud(targetUrl, opts);
  }
  return [];
}

function inferLanguagesFromTitle(label = '', pageTitle = '') {
  const joined = `${label} ${pageTitle}`;
  const found = [];
  const checks = [
    ['Telugu', /\btelugu|\btel\b/i],
    ['Hindi', /\bhindi|\bhin\b/i],
    ['Tamil', /\btamil|\btam\b/i],
    ['Malayalam', /\bmalayalam|\bmal\b/i],
    ['Kannada', /\bkannada|\bkan\b/i],
    ['English', /\benglish|\beng\b/i],
  ];
  for (const [name, rx] of checks) {
    if (rx.test(joined)) found.push(name);
  }
  return found.length ? found : ['Original'];
}

function inferAudioSafety(label = '', url = '') {
  const s = `${label} ${url}`;
  const hasEac3 = /\b(?:ddp?5\.1|dd5\.1|e-?ac-?3|ac3|atmos|truehd|dts)\b/i.test(s);
  const hasAac = /\baac\b/i.test(s);
  if (hasEac3 && !hasAac) return { audioCodec: 'eac3', inAppAudioOk: false };
  return { audioCodec: 'aac', inAppAudioOk: true };
}

export async function resolveHdhub4uStreams(ctx, { signMediaUrl, maxItems = 5, forDownloads = false } = {}) {
  const kind = ctx.type === 'tv' ? 'tv' : 'movie';
  let candidates = lookupHdCatalog({
    title: ctx.title,
    altTitle: ctx.originalTitle,
    year: ctx.year,
    type: kind,
    season: ctx.season || 1,
  });

  if (!candidates.length && ctx.title) {
    try {
      const sr = await fetchText(`${HDHUB_ORIGIN}/?s=${encodeURIComponent(ctx.title)}`, { timeoutMs: 6500 });
      if (sr.status === 200) {
        const liveMatches = [];
        const targets = buildHdTargets(ctx.title, ctx.originalTitle);
        const reqYear = Number(String(ctx.year || '').slice(0, 4)) || 0;
        const seenSl = new Set();
        for (const m of sr.text.matchAll(/<a[^>]+href="https?:\/\/[^/]+\/([a-z0-9-]+)\/"[^>]*>([\s\S]*?)<\/a>/gi)) {
          const sl = m[1];
          const t = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (t.length > 8 && !seenSl.has(sl) && !sl.startsWith('category') && !sl.startsWith('page') && !sl.startsWith('tag')) {
            seenSl.add(sl);
            const base = normTitleTokens(cleanHdIndexTitle(t));
            const ym = t.match(/\b((?:19|20)\d{2})\b/);
            const isTvRow = /\b(?:season|episode|series|s0?\d+)\b/i.test(t);
            const sm = t.match(/\bseason\s*[-_. ]?(\d+)/i);
            liveMatches.push({
              slug: sl,
              fullTitle: t,
              year: ym ? Number(ym[1]) : 0,
              has4k: /4k|2160p/i.test(t),
              base,
              isTv: isTvRow,
              season: sm ? Number(sm[1]) : 0,
              tokens: base ? base.split(' ') : [],
            });
          }
        }
        const filtered = filterAndScoreHdEntries(liveMatches, {
          targets,
          isTv: kind === 'tv',
          reqYear,
          reqSeason: Number(ctx.season) || 1,
        });
        if (filtered.length) candidates = filtered.slice(0, 2);
      }
    } catch {}
  }

  if (!candidates.length) return { sources: [], downloads: [], has4k: false };
  const picked = candidates[0];
  let detail = null;
  for (const cand of candidates.slice(0, 2)) {
    const dr = await fetchText(`${HDHUB_ORIGIN}/${encodeURIComponent(cand.slug)}/`, { timeoutMs: 7000 }).catch(() => null);
    if (dr && dr.status === 200 && /material-text|og:title/i.test(dr.text)) {
      detail = parseHdhubDetailHtml(dr.text, cand.slug);
      if (detail.downloads.length || detail.episodes.length) break;
    }
  }
  if (!detail) return { sources: [], downloads: [], has4k: Boolean(picked.has4k) };

  /* If top post (e.g., 2019 BluRay) lacks 4K while an Encore/IMAX 4K post exists, pull 4K entries from it too */
  const alt4kCand = kind === 'movie' && !detail.downloads.some((d) => d.q === '4k' || d.q === '2160p')
    ? candidates.slice(1, 4).find((c) => c.has4k && c.slug !== picked.slug)
    : null;
  if (alt4kCand) {
    const dr4 = await fetchText(`${HDHUB_ORIGIN}/${encodeURIComponent(alt4kCand.slug)}/`, { timeoutMs: 6500 }).catch(() => null);
    if (dr4 && dr4.status === 200 && /material-text|og:title/i.test(dr4.text)) {
      const altDetail = parseHdhubDetailHtml(dr4.text, alt4kCand.slug);
      const alt4kDls = altDetail.downloads.filter((d) => d.q === '4k' || d.q === '2160p');
      if (alt4kDls.length) {
        detail.downloads.unshift(...alt4kDls.slice(0, 2));
        picked.has4k = true;
      }
    }
  }

  const epNum = Math.max(1, Number(ctx.episode) || 1);
  let dlPool = [];
  if (kind === 'tv' && detail.episodes.length) {
    const epRows = detail.episodes
      .filter((e) => e.n === epNum && !/hubcdn\.wiki/i.test(e.url))
      .sort((a, b) => {
        const qa = a.q === '1080p' ? 2 : a.q === '720p' ? 1 : 0;
        const qb = b.q === '1080p' ? 2 : b.q === '720p' ? 1 : 0;
        if (qb !== qa) return qb - qa;
        return (/hubdrive\.|hubcloud\./i.test(b.url) ? 1 : 0) - (/hubdrive\.|hubcloud\./i.test(a.url) ? 1 : 0);
      });
    for (const epRow of epRows.slice(0, 3)) {
      dlPool.push({ label: `${detail.title} ${epRow.label}`, url: epRow.url, q: epRow.q || '1080p', isHevc: false, isX264: true });
    }
  }
  if (!dlPool.length) {
    /* Pick best coverage across 4K (up to 3 mirrors so quota'd/RAR 4Ks fall back cleanly), 1080p x264, 1080p HEVC, 720p, 480p */
    const byBucket = [];
    const pickFirst = (pred) => {
      const hit = detail.downloads.find((d) => pred(d) && !byBucket.includes(d));
      if (hit) byBucket.push(hit);
    };
    const all4kEntries = detail.downloads.filter((d) => d.q === '4k' || d.q === '2160p').slice(0, 3);
    all4kEntries.forEach((d) => { if (!byBucket.includes(d)) byBucket.push(d); });
    pickFirst((d) => d.q === '1080p' && d.isX264);
    pickFirst((d) => d.q === '1080p' && !d.isX264);
    pickFirst((d) => d.q === '720p' && (d.isHevc || d.isX264));
    pickFirst((d) => d.q === '480p');
    const maxCap = (forDownloads ? 8 : maxItems) + Math.max(0, all4kEntries.length - 1);
    for (const d of detail.downloads) {
      if (byBucket.length >= maxCap) break;
      if (!byBucket.includes(d)) byBucket.push(d);
    }
    dlPool = byBucket.slice(0, maxCap);
  }

  const resolvedGroups = await Promise.all(
    dlPool.map(async (entry) => {
      const cands = await resolveDownloadEntry(entry.url, { episode: kind === 'tv' ? epNum : 0 }).catch(() => []);
      for (const cUrl of cands.slice(0, 6)) {
        const probe = await probeMediaRange(cUrl, 'https://gamerxyt.com/');
        if (probe.ok) {
          const fname = decodeURIComponent(probe.url.split('/').pop()?.split('?')[0] || '');
          const safety = inferAudioSafety(`${entry.label} ${fname}`, probe.url);
          const langs = inferLanguagesFromTitle(fname || entry.label, detail.title);
          const qNum = entry.q === '4k' || entry.q === '2160p' || /\b(?:2160p?|4k)\b/i.test(fname)
            ? 2160
            : entry.q === '1080p' || /\b1080p?\b/i.test(fname)
              ? 1080
              : entry.q === '720p' || /\b720p?\b/i.test(fname)
                ? 720
                : 480;
          return {
            url: probe.url,
            signedUrl: signMediaUrl ? signMediaUrl(probe.url) : probe.url,
            extUrl: probe.noRefOk ? probe.url : '',
            quality: qNum >= 2160 ? '4K' : `${qNum}p`,
            height: qNum,
            size: probe.size || 0,
            sizeText: entry.sizeText,
            labelText: entry.label,
            fileName: fname,
            langs,
            audioCodec: safety.audioCodec,
            inAppAudioOk: safety.inAppAudioOk,
            isHevc: entry.isHevc || /x265|hevc|10bit/i.test(fname),
          };
        }
      }
      return null;
    }),
  );

  const valid = resolvedGroups
    .filter(Boolean)
    .sort((a, b) => {
      const aR2 = /r2\.cloudflarestorage\.com/i.test(a.url) ? 1 : 0;
      const bR2 = /r2\.cloudflarestorage\.com/i.test(b.url) ? 1 : 0;
      if (bR2 !== aR2) return bR2 - aR2;
      return (b.height || 0) - (a.height || 0);
    });
  const sources = [];
  for (const v of valid) {
    /* Only expose 4K MKV in-app if it doesn't require E-AC3 surround, OR expose cleanly tagged so auto-pick never defaults to silent DDP5.1! */
    const primaryLang = v.langs[0] || 'Original';
    sources.push({
      url: v.signedUrl,
      ...(v.extUrl ? { extUrl: v.extUrl } : {}),
      type: 'mp4',
      quality: v.quality,
      label: `Cloud - ${primaryLang}`,
      size: v.size,
      scraperName: v.inAppAudioOk ? 'VIVEK Cloud' : 'VIVEK UHD (VLC/5.1)',
      audioCodec: v.audioCodec,
      audioWarn: !v.inAppAudioOk,
      tracks: [],
    });
  }

  return {
    sources,
    downloads: valid,
    has4k: Boolean(picked.has4k || valid.some((v) => v.height >= 2160)),
  };
}

/* --------------------- Play4u Multi-Audio HLS Engine ---------------------- */

function decryptPlay4uHtml(html, watchUrl) {
  const mPlay = html.match(/window\.__PA_PLAY__\s*=\s*(\{[\s\S]*?\});/);
  if (!mPlay) return null;
  let playObj;
  try {
    playObj = JSON.parse(mPlay[1]);
  } catch {
    return null;
  }
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const big = scripts.find((s) => s.includes('pa!~'));
  if (!big) return null;
  const sep = big.indexOf('function _0x');
  if (sep < 0) return null;
  const nl = big.lastIndexOf('\n', sep);
  const decryptCode = big.slice(nl + 1);
  const noop = () => {};
  const makeEl = () => ({
    style: {},
    classList: { add: noop, remove: noop, toggle: noop },
    addEventListener: noop,
    setAttribute: noop,
    removeAttribute: noop,
    getAttribute: () => '',
    querySelector: makeEl,
    querySelectorAll: () => [],
    appendChild: noop,
    innerHTML: '',
  });
  let parsedUrl;
  try { parsedUrl = new URL(watchUrl); } catch { parsedUrl = new URL(PLAY4U_ORIGIN); }
  const sealMatch = html.match(/__PA_SEAL_KEY__\s*=\s*"([^"]+)"/);
  const sandbox = {
    window: null,
    self: null,
    document: {
      currentScript: null,
      readyState: 'complete',
      addEventListener: noop,
      querySelector: makeEl,
      querySelectorAll: () => [],
      getElementById: makeEl,
      createElement: makeEl,
      body: makeEl(),
      head: makeEl(),
    },
    navigator: { userAgent: CHROME_UA, language: 'en-US' },
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
    },
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout,
    clearTimeout,
    setInterval: noop,
    clearInterval: noop,
    console: { log: noop, warn: noop, error: noop },
    Object, Array, String, Number, Math, Date, JSON, Promise, RegExp, Error, URL, URLSearchParams,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    __PA_PLAY__: playObj,
    __PA_SEAL_KEY__: sealMatch ? sealMatch[1] : 'pa4u-stream-seal-v1',
    __PA_SITE__: 'Play4u',
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  try {
    vm.runInNewContext(decryptCode, sandbox, { timeout: 900 });
  } catch {
    return null;
  }
  return sandbox.__PA_PLAY__;
}

function inferHlsVariantHeight(infLine = '') {
  const resM = infLine.match(/RESOLUTION=(\d+)x(\d+)/);
  if (resM) {
    const w = Number(resM[1]);
    const h = Number(resM[2]);
    if (w >= 3200 || h >= 1800) return { width: w, height: h, labelH: 2160 };
    if (w >= 1600 || h >= 900) return { width: w, height: h, labelH: 1080 };
    if (w >= 1000 || h >= 600) return { width: w, height: h, labelH: 720 };
    if (w >= 780 || h >= 420 || (/\b480p\b/i.test(infLine) && !/\b360p\b/i.test(infLine))) {
      return { width: w, height: h, labelH: 480 };
    }
    return { width: w, height: h, labelH: 360 };
  }
  const tagM = infLine.match(/\b(2160|1080|720|480|360)p\b/i);
  if (tagM) {
    const lh = Number(tagM[1]);
    return { width: 0, height: lh, labelH: lh };
  }
  const bwM = infLine.match(/(?:^|,)BANDWIDTH=(\d+)/);
  const bw = bwM ? Number(bwM[1]) : 0;
  const labelH = bw >= 4500000 ? 2160 : bw >= 2300000 ? 1080 : bw >= 800000 ? 720 : bw >= 450000 ? 480 : 360;
  return { width: 0, height: labelH, labelH };
}

function parseMasterM3u8Meta(masterTxt, masterUrl) {
  const audios = [];
  const subs = [];
  const variants = [];
  const lines = String(masterTxt || '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i].trim();
    if (!ln) continue;
    if (ln.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) {
      const nameM = ln.match(/NAME="([^"]+)"/);
      const langM = ln.match(/LANGUAGE="([^"]+)"/);
      const chM = ln.match(/CHANNELS="(\d+)"/);
      const defM = ln.match(/DEFAULT=(YES|NO)/);
      const name = nameM ? nameM[1] : 'Audio';
      const code = normLangCode(langM ? langM[1] : name);
      const channels = chM ? Number(chM[1]) : 2;
      const dispName = LANG_NAME_BY_CODE[code] || name.replace(/\s*\(5\.1\)/i, '').trim() || 'Original';
      audios.push({ name, dispName, code, channels, isDefault: defM ? defM[1] === 'YES' : false });
    } else if (ln.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) {
      const nameM = ln.match(/NAME="([^"]+)"/);
      const langM = ln.match(/LANGUAGE="([^"]+)"/);
      const uriM = ln.match(/URI="([^"]+)"/);
      if (uriM) {
        subs.push({
          label: nameM ? nameM[1] : 'Subtitle',
          lang: normLangCode(langM ? langM[1] : 'en'),
          rawUrl: new URL(uriM[1], masterUrl).toString(),
        });
      }
    } else if (ln.startsWith('#EXT-X-STREAM-INF:')) {
      const codM = ln.match(/CODECS="([^"]+)"/);
      const bwM = ln.match(/(?:^|,)BANDWIDTH=(\d+)/);
      const idM = ln.match(/STABLE-VARIANT-ID="([^"]+)"/);
      const nextUri = (lines[i + 1] || '').trim();
      if (nextUri && !nextUri.startsWith('#')) {
        const { width, height, labelH } = inferHlsVariantHeight(ln);
        const codecs = codM ? codM[1] : 'avc1';
        variants.push({
          width,
          height,
          labelH,
          quality: labelH >= 2160 ? '4K' : `${labelH}p`,
          codecs,
          isAvc: /^avc1/i.test(codecs),
          bandwidth: bwM ? Number(bwM[1]) : 0,
          variantId: idM ? idM[1] : '',
          uri: new URL(nextUri, masterUrl).toString(),
        });
      }
    }
  }
  return { audios, subs, variants };
}

/**
 * Parse a multi-audio master HLS playlist and emit signed per-language stereo AAC + quality variants.
 */
function buildHlsAudioQualitySources(masterTxt, masterUrl, refererUrl, { signHlsUrl, signHlsSubUrl } = {}) {
  const meta = parseMasterM3u8Meta(masterTxt, masterUrl);
  if (!meta.variants.length) return null;

  /* Deduplicate unique video qualities (prefer avc1 H.264 over hvc1 at identical height for 100% browser compat) */
  const qMap = new Map();
  for (const v of meta.variants) {
    const prev = qMap.get(v.labelH);
    if (!prev || (!prev.isAvc && v.isAvc) || (prev.isAvc === v.isAvc && v.bandwidth > prev.bandwidth)) {
      qMap.set(v.labelH, v);
    }
  }
  const uniqueVariants = [...qMap.values()].sort((a, b) => b.labelH - a.labelH);

  /* Deduplicate unique audio languages (always preferring crisp 2ch stereo AAC internally!) */
  const langMap = new Map();
  for (const a of meta.audios) {
    const k = a.code || normLangCode(a.dispName);
    if (!k) continue;
    const prev = langMap.get(k);
    if (!prev || (prev.channels !== 2 && a.channels === 2)) {
      langMap.set(k, { code: k, name: a.dispName });
    }
  }
  const langs = [...langMap.values()];
  if (!langs.length) langs.push({ code: '', name: 'Original' });

  const tracks = meta.subs.slice(0, 12).map((st) => ({
    lang: st.lang || 'en',
    label: st.label,
    url: signHlsSubUrl ? signHlsSubUrl(st.rawUrl, refererUrl) : st.rawUrl,
  }));

  const sources = [];
  for (const lg of langs) {
    for (const v of uniqueVariants) {
      sources.push({
        url: signHlsUrl(masterUrl, refererUrl, lg.code, v.labelH),
        type: 'hls',
        quality: v.quality,
        label: `Fast HLS - ${lg.name}`,
        audioCodec: 'aac',
        scraperName: 'VIVEK Fast',
        tracks,
      });
    }
  }

  return {
    sources,
    has4k: uniqueVariants.some((v) => v.labelH >= 2160),
    masterUrl,
    watchUrl: refererUrl,
  };
}

export async function resolvePlay4uStreams(ctx, { imdbId = '', tmdbKey = '', signHlsUrl, signHlsSubUrl } = {}) {
  const kind = ctx.type === 'tv' ? 'tv' : 'movie';
  let resolvedImdb = String(imdbId || '').trim();

  if (!/^tt\d{5,12}$/.test(resolvedImdb) && /^\d+$/.test(String(ctx.tmdbId || '')) && tmdbKey) {
    try {
      const er = await fetchText(`https://api.themoviedb.org/3/${kind}/${ctx.tmdbId}/external_ids?api_key=${tmdbKey}`, { timeoutMs: 4500 });
      if (er.status === 200) {
        const ej = JSON.parse(er.text);
        if (ej && /^tt\d{5,12}$/.test(String(ej.imdb_id || ''))) resolvedImdb = ej.imdb_id;
      }
    } catch {}
  }

  let watchUrl = '';
  if (/^tt\d{5,12}$/.test(resolvedImdb)) {
    watchUrl = kind === 'tv'
      ? `${PLAY4U_ORIGIN}/series/${resolvedImdb}?s=${Math.max(1, Number(ctx.season) || 1)}&ep=${Math.max(1, Number(ctx.episode) || 1)}`
      : `${PLAY4U_ORIGIN}/watch/${resolvedImdb}`;
  } else if (ctx.title) {
    try {
      const sr = await fetchText(`${PLAY4U_ORIGIN}/api/search.php?q=${encodeURIComponent(ctx.title)}`, {
        headers: { Referer: PLAY4U_ORIGIN + '/' },
        timeoutMs: 5000,
      });
      if (sr.status === 200) {
        const sj = JSON.parse(sr.text);
        const items = Array.isArray(sj?.items) ? sj.items : [];
        const match = items.find((it) => ctx.tmdbId && String(it.tmdb_id) === String(ctx.tmdbId)) ||
          items.find((it) => it.title && normTitleTokens(it.title) === normTitleTokens(ctx.title));
        if (match?.watch) {
          watchUrl = PLAY4U_ORIGIN + match.watch + (kind === 'tv' ? `?s=${Math.max(1, Number(ctx.season) || 1)}&ep=${Math.max(1, Number(ctx.episode) || 1)}` : '');
        }
      }
    } catch {}
  }

  if (!watchUrl) return null;
  const pageRes = await fetchText(watchUrl, { headers: { Referer: PLAY4U_ORIGIN + '/' }, timeoutMs: 6500 }).catch(() => null);
  if (!pageRes || pageRes.status !== 200 || !pageRes.text.includes('__PA_PLAY__')) return null;

  const playState = decryptPlay4uHtml(pageRes.text, watchUrl);
  if (!playState) return null;
  for (let tick = 0; tick < 26; tick += 1) {
    if (playState?.item?.video_url || (playState?.streams || []).some((s) => s?.m3u8_url)) break;
    await new Promise((r) => setTimeout(r, 25));
  }

  const masterUrls = [];
  const primaryM3u8 = playState?.item?.video_url;
  if (primaryM3u8 && /^https?:\/\//i.test(primaryM3u8)) masterUrls.push(primaryM3u8);
  for (const s of playState?.streams || []) {
    if (s?.m3u8_url && /^https?:\/\//i.test(s.m3u8_url) && !masterUrls.includes(s.m3u8_url)) {
      masterUrls.push(s.m3u8_url);
    }
  }
  if (!masterUrls.length) return null;

  const masterUrl = masterUrls[0];
  const mRes = await fetchText(masterUrl, { headers: { Referer: watchUrl }, timeoutMs: 6500 }).catch(() => null);
  if (!mRes || mRes.status !== 200 || !mRes.text.includes('#EXTM3U')) return null;
  return buildHlsAudioQualitySources(mRes.text, masterUrl, watchUrl, { signHlsUrl, signHlsSubUrl });
}

const ANIMEWORLD_ORIGIN = 'https://watchanimeworld.one';

/**
 * Resolve multi-audio anime episodes (Japanese, English, Hindi, Telugu, Tamil) via WatchAnimeWorld/Zephyrix FirePlayer HLS.
 */
export async function resolveAnimeWorldStreams(ctx, { signHlsUrl, signHlsSubUrl } = {}) {
  if (ctx.type !== 'tv' || !ctx.title) return null;
  const se = Math.max(1, Number(ctx.season) || 1);
  const ep = Math.max(1, Number(ctx.episode) || 1);
  const slug = String(ctx.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) return null;

  let epRes = await fetchText(`${ANIMEWORLD_ORIGIN}/episode/${slug}-${se}x${ep}/`, {
    headers: { Referer: `${ANIMEWORLD_ORIGIN}/` },
    timeoutMs: 4500,
  }).catch(() => null);

  if (!epRes || epRes.status !== 200 || !/\/video\/[a-z0-9]+/i.test(epRes.text)) {
    const sRes = await fetchText(`${ANIMEWORLD_ORIGIN}/?s=${encodeURIComponent(ctx.title)}`, {
      headers: { Referer: `${ANIMEWORLD_ORIGIN}/` },
      timeoutMs: 4500,
    }).catch(() => null);
    if (!sRes || sRes.status !== 200) return null;
    const tgtNorm = normTitleTokens(ctx.title);
    let bestSeries = null;
    let bestSc = -1;
    for (const m of sRes.text.matchAll(/href="(https?:\/\/watchanimeworld\.one\/series\/([^"/]+)\/?)"/gi)) {
      const fUrl = m[1];
      const fSlug = m[2];
      if (!fSlug || fSlug === slug) continue;
      const candNorm = normTitleTokens(fSlug.replace(/-/g, ' '));
      const sc = scoreHdTitleAgainstTarget(candNorm, tgtNorm, { isPrimary: true });
      if (sc > bestSc) {
        bestSc = sc;
        bestSeries = { url: fUrl, slug: fSlug };
      }
    }
    if (!bestSeries || bestSc < 80) return null;
    epRes = await fetchText(`${ANIMEWORLD_ORIGIN}/episode/${bestSeries.slug}-${se}x${ep}/`, {
      headers: { Referer: bestSeries.url },
      timeoutMs: 4500,
    }).catch(() => null);
  }

  if (!epRes || epRes.status !== 200) return null;
  const embedM = epRes.text.match(/https?:\/\/play\.zephyrix\.org\/video\/([a-z0-9]+)/i);
  if (!embedM) return null;

  const embedUrl = embedM[0];
  const hash = embedM[1];
  const origin = new URL(embedUrl).origin;
  const vidRes = await fetch(`${origin}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: embedUrl,
      'User-Agent': CHROME_UA,
    },
    body: `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(`${ANIMEWORLD_ORIGIN}/`)}`,
    signal: AbortSignal.timeout(5500),
  }).catch(() => null);
  if (!vidRes || !vidRes.ok) return null;
  const vidJson = await vidRes.json().catch(() => null);
  const masterUrl = vidJson?.securedLink || vidJson?.videoSource || '';
  if (!masterUrl || !/^https?:\/\//i.test(masterUrl)) return null;

  const mRes = await fetchText(masterUrl, { headers: { Referer: `${origin}/` }, timeoutMs: 5500 }).catch(() => null);
  if (!mRes || mRes.status !== 200 || !mRes.text.includes('#EXTM3U')) return null;
  return buildHlsAudioQualitySources(mRes.text, masterUrl, `${origin}/`, { signHlsUrl, signHlsSubUrl });
}

/* Rewrites master or media playlist so chosen language's 2ch stereo AAC is DEFAULT=YES & chosen height is pinned */
export function rewriteHlsPlaylist(body, baseUrl, referer, { lang = '', targetH = 0, signHlsSegment }) {
  const lines = String(body || '').split(/\r?\n/);
  const isMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF:'));

  if (!isMaster) {
    const out = [];
    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      if (s.startsWith('#')) {
        out.push(line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${signHlsSegment(new URL(u, baseUrl).toString(), referer)}"`));
      } else {
        out.push(signHlsSegment(new URL(s, baseUrl).toString(), referer));
      }
    }
    return out.join('\n') + '\n';
  }

  /* Master playlist rewrite: enforce DEFAULT=YES on requested language's CHANNELS="2" stereo AAC! */
  const hasStereoForLang = lang
    ? lines.some((l) => {
        if (!l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) return false;
        const lm = l.match(/LANGUAGE="([^"]+)"/);
        const ch = l.match(/CHANNELS="(\d+)"/);
        return lm && normLangCode(lm[1]) === lang && (!ch || Number(ch[1]) === 2);
      })
    : false;

  /* Collect matching variant indices if targetH > 0 */
  const candVariants = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i].trim();
    if (!ln.startsWith('#EXT-X-STREAM-INF:')) continue;
    const { labelH: lh } = inferHlsVariantHeight(ln);
    const isAvc = /CODECS="avc1/i.test(ln);
    candVariants.push({ lineIdx: i, lh, isAvc });
  }
  let allowedVariantIdx = null;
  if (targetH > 0 && candVariants.length) {
    const atOrBelow = candVariants.filter((v) => v.lh <= targetH);
    const chosenTier = atOrBelow.length
      ? Math.max(...atOrBelow.map((v) => v.lh))
      : [...candVariants].sort((a, b) => Math.abs(a.lh - targetH) - Math.abs(b.lh - targetH))[0]?.lh;
    const matching = candVariants.filter((v) => v.lh === chosenTier);
    const hasAvc = matching.some((v) => v.isAvc);
    const chosenSet = new Set();
    matching.forEach((v) => {
      if (!hasAvc || v.isAvc) chosenSet.add(v.lineIdx);
    });
    allowedVariantIdx = chosenSet;
  }

  const out = [];
  let chosenAssigned = false;
  for (let i = 0; i < lines.length; i += 1) {
    const s = lines[i].trim();
    if (!s) continue;
    if (s.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) {
      let rewritten = s.replace(/URI="([^"]+)"/, (_, u) => `URI="${signHlsSegment(new URL(u, baseUrl).toString(), referer, true)}"`);
      if (lang) {
        const lm = s.match(/LANGUAGE="([^"]+)"/);
        const ch = s.match(/CHANNELS="(\d+)"/);
        const isLang = Boolean(lm && normLangCode(lm[1]) === lang);
        const isChOk = !hasStereoForLang || !ch || Number(ch[1]) === 2;
        if (isLang && isChOk && !chosenAssigned) {
          chosenAssigned = true;
          rewritten = rewritten.replace(/DEFAULT=(YES|NO)/g, 'DEFAULT=YES').replace(/AUTOSELECT=(YES|NO)/g, 'AUTOSELECT=YES');
        } else {
          rewritten = rewritten.replace(/DEFAULT=(YES|NO)/g, 'DEFAULT=NO');
        }
      }
      out.push(rewritten);
      continue;
    }
    if (s.startsWith('#EXT-X-MEDIA:TYPE=SUBTITLES')) {
      const rewritten = s.replace(/URI="([^"]+)"/, (_, u) => `URI="${signHlsSegment(new URL(u, baseUrl).toString(), referer, true)}"`);
      out.push(rewritten);
      continue;
    }
    if (s.startsWith('#EXT-X-STREAM-INF:')) {
      const nextUri = (lines[i + 1] || '').trim();
      if (!allowedVariantIdx || allowedVariantIdx.has(i)) {
        out.push(s);
        if (nextUri && !nextUri.startsWith('#')) {
          out.push(signHlsSegment(new URL(nextUri, baseUrl).toString(), referer, true));
          i += 1;
        }
      } else if (nextUri && !nextUri.startsWith('#')) {
        i += 1;
      }
      continue;
    }
    if (s.startsWith('#')) {
      out.push(s.replace(/URI="([^"]+)"/g, (_, u) => `URI="${signHlsSegment(new URL(u, baseUrl).toString(), referer)}"`));
    } else {
      out.push(signHlsSegment(new URL(s, baseUrl).toString(), referer));
    }
  }
  return out.join('\n') + '\n';
}

/* ==========================================================================
   VIVEK CINEMA — Core Data, Stores, Metadata & Multi-Mirror Stream Engine
   Vanilla ES2020, bounded LRU caches, AbortController support, multi-audio MP4/HLS.
   ========================================================================== */

const RENDER_HOST = 'https://vivek-cinema-production.up.railway.app';
const SERVER_ORIGIN =
  typeof window !== 'undefined' && (window.VIVEK_NATIVE || window.VivekNative || location.hostname === 'app.vivek.local')
    ? RENDER_HOST
    : '';

const CFG = {
  BRAND: 'VIVEK CINEMA',
  API: `${SERVER_ORIGIN}/api/tmdb`,
  IMG: `${SERVER_ORIGIN}/img`,
  LANG: 'en-US',
  RESOLVERS: [`${SERVER_ORIGIN}/api2/`, `${SERVER_ORIGIN}/api3/`],
  SUBS: `${SERVER_ORIGIN}/api/subs/vtt?`,
  CMS: `${SERVER_ORIGIN}/api/provide/vod/`,
  REGION: 'IN',
  MAX_PROGRESS: 40,
  MAX_CACHE: 320,
};

let hlsLoaderPromise = null;
function ensureHls() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsLoaderPromise) return hlsLoaderPromise;
  hlsLoaderPromise = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'hls.min.js';
    s.async = true;
    s.onload = () => resolve(window.Hls || null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return hlsLoaderPromise;
}

const PLATFORMS = [
  {
    slug: 'netflix',
    name: 'Netflix',
    mark: 'NETFLIX',
    short: 'N',
    providers: '8',
    region: 'IN',
    accent: '#e50914',
    accent2: '#b20710',
    glow: 'rgba(229, 9, 20, 0.42)',
    tag: 'Trending · Top 10 · Originals',
    eyebrow: 'Studio Collection · Cinema & Series',
    theme: 'netflix',
  },
  {
    slug: 'prime',
    name: 'Prime Video',
    mark: 'PRIME',
    short: 'PV',
    providers: '119|9',
    region: 'IN',
    accent: '#00a8e1',
    accent2: '#1d4ed8',
    glow: 'rgba(0, 168, 225, 0.42)',
    tag: 'Originals · Multi-Language',
    eyebrow: 'Studio Collection · Prime Cinema',
    theme: 'prime',
    langs: [
      { code: '', name: 'All Languages' },
      { code: 'hi', name: 'Hindi' },
      { code: 'te', name: 'Telugu' },
      { code: 'ta', name: 'Tamil' },
      { code: 'en', name: 'English' },
    ],
  },
  {
    slug: 'jiohotstar',
    name: 'JioHotstar',
    mark: 'HOTSTAR',
    short: 'JH',
    providers: '2336|122',
    region: 'IN',
    accent: '#2563eb',
    accent2: '#7c3aed',
    glow: 'rgba(59, 130, 246, 0.42)',
    tag: 'Specials · Regional · Blockbusters',
    eyebrow: 'Studio Collection · India Hub',
    theme: 'jiohotstar',
    langs: [
      { code: '', name: 'All Languages' },
      { code: 'hi', name: 'Hindi' },
      { code: 'te', name: 'Telugu' },
      { code: 'ta', name: 'Tamil' },
      { code: 'ml', name: 'Malayalam' },
      { code: 'en', name: 'English' },
    ],
  },
  {
    slug: 'zee5',
    name: 'ZEE5',
    mark: 'ZEE5',
    short: 'Z5',
    providers: '232',
    region: 'IN',
    accent: '#a855f7',
    accent2: '#6d28d9',
    glow: 'rgba(168, 85, 247, 0.42)',
    tag: 'Regional Cinema · Originals',
    eyebrow: 'Studio Collection · Indian Hits',
    theme: 'zee5',
    langs: [
      { code: '', name: 'All Languages' },
      { code: 'hi', name: 'Hindi' },
      { code: 'te', name: 'Telugu' },
      { code: 'ta', name: 'Tamil' },
      { code: 'mr', name: 'Marathi' },
    ],
  },
  {
    slug: 'sonyliv',
    name: 'SonyLIV',
    mark: 'SONYLIV',
    short: 'SL',
    providers: '237',
    region: 'IN',
    accent: '#f97316',
    accent2: '#ea580c',
    glow: 'rgba(249, 115, 22, 0.42)',
    tag: 'Thrillers · Drama · Originals',
    eyebrow: 'Studio Collection · High-Stakes Drama',
    theme: 'sonyliv',
  },
  {
    slug: 'appletv',
    name: 'Apple TV+',
    mark: 'APPLE TV+',
    short: 'TV+',
    providers: '350',
    region: 'US',
    accent: '#e5e7eb',
    accent2: '#94a3b8',
    glow: 'rgba(226, 232, 240, 0.3)',
    tag: 'Apple Originals · Prestige',
    eyebrow: 'Studio Collection · Minimalist Prestige',
    theme: 'appletv',
  },
  {
    slug: 'hbomax',
    name: 'HBO Max',
    mark: 'MAX',
    short: 'MAX',
    providers: '1899',
    region: 'US',
    accent: '#7c3aed',
    accent2: '#4338ca',
    glow: 'rgba(124, 58, 237, 0.42)',
    tag: 'Max Originals · Award Winners',
    eyebrow: 'Studio Collection · Prestige Series',
    theme: 'hbomax',
  },
  {
    slug: 'crunchyroll',
    name: 'Crunchyroll',
    mark: 'CRUNCHYROLL',
    short: 'CR',
    providers: '283',
    region: 'US',
    accent: '#ff6d00',
    accent2: '#f47521',
    glow: 'rgba(244, 117, 33, 0.45)',
    tag: 'Anime · Simulcasts · Films',
    eyebrow: 'Studio Collection · Anime Universe',
    theme: 'crunchyroll',
  },
];

/* --------------------------------------------------------------------------
   1. Vector Icons (Lucide-inspired crisp strokes)
   -------------------------------------------------------------------------- */
const ICONS = {
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  forward: '<path d="M9 18l6-6-6-6"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14"/><path d="M12 5l7 7-7 7"/>',
  chevronLeft: '<path d="M15 18l-6-6 6-6"/>',
  chevronRight: '<path d="M9 18l6-6-6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  tv: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 3l4 4 4-4"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5 13.8 11.3 12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  bookmark: '<path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4.2L5 20V5a1 1 0 0 1 1-1z"/>',
  bookmarkFill: '<path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4.2L5 20V5a1 1 0 0 1 1-1z" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  star: '<path d="M12 3.5l2.7 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17.8l-5.5 2.9 1.1-6.2L3 10.1l6.3-.9z" fill="currentColor" stroke="none"/>',
  volume: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a9 9 0 0 1 0 12"/>',
  mute: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.08A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.08A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.08A1.7 1.7 0 0 0 10.1 3V3a2 2 0 1 1 4 0v.08a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.08a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.08A1.7 1.7 0 0 0 19.4 15z"/>',
  fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  fullscreenExit: '<path d="M8 3v3a2 2 0 0 1-2 2H3M16 3v3a2 2 0 0 0 2 2h3M8 21v-3a2 2 0 0 0-2-2H3M16 21v-3a2 2 0 0 1 2-2h3"/>',
  minimize: '<path d="M6 9l6 6 6-6"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/>',
  fit: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M17 10v4M7 12h2M15 12h2"/>',
  pip: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" stroke="none"/>',
  subtitle: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 14h4M13 14h4M7 10h2M11 10h6"/>',
  audio: '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>',
  quality: '<path d="M3 7h18v10H3z"/><path d="M7 12h2M11 12h2M15 12h2"/>',
  speed: '<path d="M12 21a9 9 0 1 0-9-9"/><path d="M12 12l4-3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>',
  trend: '<path d="M3 17l6-6 4 4 7-7"/><path d="M14 8h6v6"/>',
  flame: '<path d="M12 3c3 4 5 5.5 5 9a5 5 0 0 1-10 0c0-1.5.5-2.6 1.5-4 .3 1.2 1 2 2 2.4C10 8.6 11 5.6 12 3z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 16V3M8 7l4-4 4 4"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
  rw10: '<path d="M11.5 5.5A7.5 7.5 0 1 0 19 13"/><path d="M11.5 2.5L8 5.5l3.5 3"/><text x="12" y="16.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>',
  ff10: '<path d="M12.5 5.5A7.5 7.5 0 1 1 5 13"/><path d="M12.5 2.5L16 5.5l-3.5 3"/><text x="12" y="16.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">10</text>',
  alert: '<path d="M12 9v5M12 17h.01"/><circle cx="12" cy="12" r="9"/>',
  download: '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  dots: '<circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13"/><path d="M9 7V4h6v3"/>',
  radio: '<circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.5 18.5a9 9 0 0 1 0-13M18.5 5.5a9 9 0 0 1 0 13"/>',
  tv: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8M12 18v3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/>',
};

function icon(name, cls = '') {
  const body = ICONS[name] || '';
  return `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" class="${cls}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

/* --------------------------------------------------------------------------
   2. Utils
   -------------------------------------------------------------------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function img(path, size = 'w500') {
  if (!path) return '';
  if (/^https?:\/\//.test(path)) return path;
  return `${CFG.IMG}/${size}${path}`;
}

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
}

function fmtRuntime(min) {
  const n = Number(min) || 0;
  if (!n) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function fmtDate(str) {
  if (!str) return '';
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/* In-memory backed localStorage wrapper to avoid sync parse bottlenecks */
const LS = {
  _mem: new Map(),
  get(key, fallback) {
    if (this._mem.has(key)) return this._mem.get(key);
    try {
      const raw = localStorage.getItem(key);
      const val = raw == null ? fallback : JSON.parse(raw);
      this._mem.set(key, val);
      return val;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    this._mem.set(key, value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* quota / private mode */
    }
  },
};

/* --------------------------------------------------------------------------
   3. Stores (Backwards compatible with existing My List & Watch History)
   -------------------------------------------------------------------------- */
const Progress = {
  key(ctx) {
    return `${ctx.type}:${ctx.id}${ctx.type === 'tv' ? `:${ctx.season || 1}:${ctx.episode || 1}` : ''}`;
  },
  all() {
    return LS.get('vm.progress', {});
  },
  list() {
    return Object.entries(this.all())
      .map(([k, v]) => ({ key: k, ...v }))
      .filter((v) => v && v.ts)
      .sort((a, b) => b.ts - a.ts);
  },
  get(ctx) {
    const all = this.all();
    return all[this.key(ctx)] || null;
  },
  set(ctx, payload) {
    const all = { ...this.all() };
    const key = this.key(ctx);
    all[key] = { ...payload, ts: Date.now() };
    const entries = Object.entries(all).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    const trimmed = {};
    entries.slice(0, CFG.MAX_PROGRESS).forEach(([k, v]) => {
      trimmed[k] = v;
    });
    LS.set('vm.progress', trimmed);
  },
  remove(ctx) {
    const all = { ...this.all() };
    delete all[this.key(ctx)];
    LS.set('vm.progress', all);
  },
  clear() {
    LS.set('vm.progress', {});
  },
};

const MyList = {
  all() {
    return LS.get('vm.mylist', {});
  },
  has(ctx) {
    return Boolean(this.all()[`${ctx.type}:${ctx.id}`]);
  },
  toggle(item) {
    const all = { ...this.all() };
    const key = `${item.type}:${item.id}`;
    if (all[key]) {
      delete all[key];
      LS.set('vm.mylist', all);
      return false;
    }
    all[key] = item;
    LS.set('vm.mylist', all);
    return true;
  },
};

function normalizeQualityLabels(streams = []) {
  const seen = new Map();
  const pushLbl = (rawQ, h = 0) => {
    const tag = qualityTag(h, rawQ);
    const lbl = tag || (/^hd$/i.test(rawQ) ? 'HD' : cleanQualityLabel(h, rawQ));
    if (!lbl) return;
    const key = lbl.toUpperCase();
    const rank = key === '4K' ? 2160 : (parseInt(key, 10) || (key === 'HD' ? 700 : 100));
    if (!seen.has(key)) seen.set(key, { lbl, rank });
  };
  for (const s of streams || []) {
    if (!s) continue;
    pushLbl(String(s.quality || '').trim(), Number(s.height) || 0);
    if (Array.isArray(s.qualities)) {
      for (const q of s.qualities) pushLbl(String(q || '').trim(), 0);
    }
  }
  const out = [...seen.values()].sort((a, b) => b.rank - a.rank).map((x) => x.lbl);
  if (out.some((x) => x === '4K' || /^\d+p$/i.test(x))) {
    return out.filter((x) => x !== 'HD' && x !== 'Standard Stream');
  }
  return out;
}

const verifiedNo4k = new Set();

const Quality = {
  all() {
    return LS.get('vm.quality', {});
  },
  allLists() {
    return LS.get('vm.qlist', {});
  },
  get(id) {
    return this.all()[String(id)] || '';
  },
  getList(id) {
    const k = String(id);
    const list = this.allLists()[k];
    if (Array.isArray(list) && list.length) {
      const clean = verifiedNo4k.has(k) ? list.filter((x) => x !== '4K') : list;
      if (clean.length) return clean;
    }
    const single = this.get(id);
    return single ? [single] : [];
  },
  set(id, label) {
    if (!id || !label) return;
    if (label === '4K') verifiedNo4k.delete(String(id));
    const all = { ...this.all() };
    if (all[String(id)] === label) return;
    all[String(id)] = label;
    LS.set('vm.quality', all);
  },
  setList(id, labels = []) {
    if (!id || !Array.isArray(labels) || !labels.length) return;
    const norm = [];
    const seen = new Set();
    for (const raw of labels) {
      const tag = qualityTag(0, raw) || (raw === 'HD' ? 'HD' : '');
      const lbl = tag || String(raw || '').trim();
      if (!lbl || seen.has(lbl.toUpperCase())) continue;
      seen.add(lbl.toUpperCase());
      norm.push(lbl);
    }
    if (!norm.length) return;
    const k = String(id);
    const lists = { ...this.allLists() };
    lists[k] = norm.slice(0, 5);
    LS.set('vm.qlist', lists);
    if (norm.includes('4K')) verifiedNo4k.delete(k);
    this.set(id, norm[0]);
  },
  markNo4k(id, fallbackTag = 'HD') {
    if (!id) return;
    const k = String(id);
    verifiedNo4k.add(k);
    const lists = { ...this.allLists() };
    if (Array.isArray(lists[k])) {
      lists[k] = lists[k].filter((x) => x !== '4K');
      if (!lists[k].length && fallbackTag) lists[k] = [fallbackTag];
      LS.set('vm.qlist', lists);
    }
    if (this.get(id) === '4K') {
      this.set(id, fallbackTag || 'HD');
    }
  },
};

const Prefs = {
  defaults() {
    return {
      audio: 'original',
      language: '',
      autoplayNext: true,
      soundMode: 'atmos_bal',
    };
  },
  get() {
    return { ...this.defaults(), ...(LS.get('vc.prefs', {}) || {}) };
  },
  set(patch) {
    const next = { ...this.get(), ...patch };
    LS.set('vc.prefs', next);
    return next;
  },
};

/* --------------------------------------------------------------------------
   4. TMDB API Client (Bounded LRU + Instant Sync Peek + AbortSignal support)
   -------------------------------------------------------------------------- */
const tmdbCache = new Map();
const tmdbResolved = new Map();

function cacheSetBounded(map, key, val, max = CFG.MAX_CACHE) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

let sessionTokenState = { token: '', exp: 0 };
let sessionInflight = null;

function isOwnApiUrl(url) {
  const s = String(url || '');
  if (s.startsWith('/')) return true;
  return Boolean(SERVER_ORIGIN && s.startsWith(SERVER_ORIGIN + '/'));
}

async function ensureSessionToken(force = false) {
  if (!force && sessionTokenState.token && Date.now() < sessionTokenState.exp - 30000) {
    return sessionTokenState.token;
  }
  if (!force && sessionInflight) return sessionInflight;
  sessionInflight = (async () => {
    try {
      const res = await fetch(`${SERVER_ORIGIN}/api/session`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return '';
      const data = await res.json();
      if (data && data.token) {
        sessionTokenState = { token: data.token, exp: Number(data.exp) || Date.now() + 14 * 60 * 1000 };
        return sessionTokenState.token;
      }
    } catch {
      /* ignore session fetch failures; callers handle failed responses */
    } finally {
      sessionInflight = null;
    }
    return '';
  })();
  return sessionInflight;
}

if (typeof window !== 'undefined') {
  setTimeout(() => { ensureSessionToken(false); }, 0);
}

async function apiFetch(url, opts = {}) {
  const attach = isOwnApiUrl(url);
  if (!attach) return fetch(url, opts);
  const headers = new Headers(opts.headers || {});
  const tok = await ensureSessionToken(false);
  if (tok) headers.set('X-VC-Token', tok);
  let res = await fetch(url, { ...opts, headers });
  if (res.status === 403) {
    const freshTok = await ensureSessionToken(true);
    if (freshTok) {
      const retryHeaders = new Headers(opts.headers || {});
      retryHeaders.set('X-VC-Token', freshTok);
      res = await fetch(url, { ...opts, headers: retryHeaders });
    }
  }
  return res;
}

function tmdbUrlsFor(path, params = {}) {
  const search = new URLSearchParams({ language: CFG.LANG });
  Object.keys(params || {})
    .sort()
    .forEach((k) => {
      const v = params[k];
      if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
    });
  return [`${SERVER_ORIGIN}/api/tmdb${path}?${search.toString()}`];
}

function tmdbCacheKey(path, params = {}) {
  const search = new URLSearchParams({ language: CFG.LANG });
  Object.keys(params || {})
    .sort()
    .forEach((k) => {
      const v = params[k];
      if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
    });
  return `${path}?${search.toString()}`;
}

function peekTmdb(path, params = {}) {
  const key = tmdbCacheKey(path, params);
  if (tmdbResolved.has(key)) return tmdbResolved.get(key);
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('vc.t:' + key) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.ts && Date.now() - parsed.ts < 15 * 60 * 1000) {
        cacheSetBounded(tmdbResolved, key, parsed.data);
        return parsed.data;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function fetchJsonTimed(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await apiFetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function raceCallerSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

async function tmdb(path, params = {}, signal = null) {
  const key = tmdbCacheKey(path, params);
  const fast = peekTmdb(path, params);
  if (fast) return fast;

  let shared = tmdbCache.get(key);
  if (!shared) {
    const urls = tmdbUrlsFor(path, params);
    shared = (async () => {
      let data = null;
      if (urls.length > 1 && typeof Promise.any === 'function') {
        try {
          data = await Promise.any(urls.map((u) => fetchJsonTimed(u, 12000)));
        } catch {
          data = await fetchJsonTimed(urls[0], 15000);
        }
      } else {
        try {
          data = await fetchJsonTimed(urls[0], 15000);
        } catch {
          data = await fetchJsonTimed(urls[0], 15000);
        }
      }
      cacheSetBounded(tmdbResolved, key, data);
      try {
        if (typeof sessionStorage !== 'undefined' && path.startsWith('/trending')) {
          sessionStorage.setItem('vc.t:' + key, JSON.stringify({ ts: Date.now(), data }));
        }
      } catch {
        /* ignore */
      }
      return data;
    })();
    cacheSetBounded(tmdbCache, key, shared);
    shared.catch(() => tmdbCache.delete(key));
  }
  return raceCallerSignal(shared, signal);
}

const GENRE_NAMES = {
  28: 'Action', 12: 'Adventure', 16: 'Anime / Animation', 35: 'Comedy',
  80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
  14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music',
  9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi', 10770: 'TV Movie',
  53: 'Thriller', 10752: 'War', 37: 'Western', 10759: 'Action & Adventure',
  10765: 'Sci-Fi & Fantasy', 10768: 'War & Politics',
};

const itemMetaCache = new Map();

function norm(item) {
  if (!item) return null;
  const type =
    item.media_type === 'tv' || item.first_air_date
      ? 'tv'
      : item.media_type === 'movie'
        ? 'movie'
        : item.name && !item.title
          ? 'tv'
          : 'movie';
  const date = item.release_date || item.first_air_date || '';
  const clean = {
    id: item.id,
    type,
    title: item.title || item.name || item.original_title || item.original_name || 'Untitled',
    originalTitle: item.original_title || item.original_name || '',
    poster: item.poster_path,
    backdrop: item.backdrop_path,
    releaseDate: date,
    status: item.status || '',
    year: date ? date.slice(0, 4) : '',
    rating: typeof item.vote_average === 'number' ? Math.round(item.vote_average * 10) / 10 : 0,
    votes: item.vote_count || 0,
    overview: item.overview || '',
    lang: item.original_language || '',
    genres: item.genre_ids || (item.genres ? item.genres.map((g) => g.id) : []),
    raw: item,
  };
  if (clean.id) cacheSetBounded(itemMetaCache, `${clean.type}:${clean.id}`, clean, 400);
  return clean;
}

function normList(data) {
  return (data && data.results ? data.results : [])
    .map(norm)
    .filter((x) => x && x.id && (x.poster || x.backdrop));
}

function effectiveReleaseDate(itemOrData) {
  if (!itemOrData) return '';
  const relList = itemOrData.release_dates?.results || itemOrData.raw?.release_dates?.results || [];
  if (Array.isArray(relList) && relList.length) {
    const dated = [];
    const pref = [];
    for (const c of relList) {
      for (const rd of c?.release_dates || []) {
        const iso = String(rd?.release_date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
        const t = Number(rd?.type) || 0;
        dated.push(iso);
        if (t >= 2 && t <= 6) pref.push(iso);
      }
    }
    const pool = pref.length ? pref : dated;
    if (pool.length) {
      pool.sort();
      return pool[0];
    }
  }
  return String(
    itemOrData.releaseDate ||
      itemOrData.release_date ||
      itemOrData.first_air_date ||
      itemOrData.raw?.release_date ||
      itemOrData.raw?.first_air_date ||
      '',
  )
    .trim()
    .slice(0, 10);
}

function isTitleReleased(itemOrData, epAirDate = '') {
  if (!itemOrData) return true;
  if (itemOrData.type === 'live') return true;
  const st = String(itemOrData.status || itemOrData.raw?.status || '').trim();
  if (/^(rumored|planned|in production|post production|canceled|pilot)$/i.test(st)) {
    return false;
  }
  const type = itemOrData.type || (itemOrData.first_air_date ? 'tv' : 'movie');
  if (type === 'movie' && st && !/^released$/i.test(st)) {
    return false;
  }
  const dateStr = String(
    epAirDate ||
      itemOrData.releaseDate ||
      itemOrData.release_date ||
      itemOrData.first_air_date ||
      itemOrData.airDate ||
      itemOrData.raw?.release_date ||
      itemOrData.raw?.first_air_date ||
      '',
  )
    .trim()
    .slice(0, 10);
  const todayIso = new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && dateStr > todayIso) {
    return false;
  }
  if (!epAirDate && type === 'movie') {
    const relList = itemOrData.release_dates?.results || itemOrData.raw?.release_dates?.results || [];
    const votes = Number(itemOrData.votes ?? itemOrData.vote_count ?? itemOrData.raw?.vote_count ?? -1);
    const rating = Number(itemOrData.rating ?? itemOrData.vote_average ?? itemOrData.raw?.vote_average ?? 0);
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
      if (dates.length && dates.every((d) => d > todayIso)) {
        return false;
      }
      const origLang = String(
        itemOrData.original_language || itemOrData.originalLanguage || itemOrData.lang || itemOrData.raw?.original_language || '',
      ).toLowerCase();
      if (/^(hi|te|ta|ml|kn|pa|bn|mr)$/.test(origLang) && inDate && inDate > todayIso && votes === 0 && rating === 0) {
        return false;
      }
    }
    if (dateStr === todayIso && votes === 0 && rating === 0) {
      return false;
    }
  }
  if (!dateStr && st && !/^(released|returning series|ended)$/i.test(st)) {
    return false;
  }
  if (!dateStr && type === 'movie' && !st && (itemOrData.votes === 0 || itemOrData.vote_count === 0)) {
    return false;
  }
  return true;
}

function genreTags(ids = []) {
  return (ids || [])
    .map((id) => GENRE_NAMES[id])
    .filter(Boolean)
    .slice(0, 2);
}

/* --------------------------------------------------------------------------
   5. Stream Resolution, Mirrors, Multi-Audio & Subtitle Engine
   -------------------------------------------------------------------------- */
function absStreamUrl(u) {
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('/')) return SERVER_ORIGIN + u;
  return u;
}

function heightFrom(quality) {
  const q = String(quality || '');
  if (/2160|4k|uhd/i.test(q)) return 2160;
  const m = q.match(/\b(1440|1080|720|540|480|360|240)\b/);
  if (m) return parseInt(m[1], 10);
  const anyNum = q.match(/(\d{3,4})p?/i);
  if (anyNum) return parseInt(anyNum[1], 10);
  return 0;
}

/* Clean online playback quality label — never shows file sizes */
function cleanQualityLabel(height, rawQuality) {
  if (height >= 2160) return '2160p';
  if (height >= 1440) return '1440p';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  const s = String(rawQuality || '')
    .replace(/\b\d+(\.\d+)?\s*(gb|mb|gib|mib)\b/gi, '')
    .trim();
  return s && !/^stream$/i.test(s) ? s : 'HD';
}

function qualityTag(height, quality) {
  if (height >= 2000 || /4k|uhd|2160/i.test(String(quality))) return '4K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  if (height >= 360) return '360p';
  return '';
}

const LANG_CODES = {
  english: 'EN', hindi: 'HI', telugu: 'TE', tamil: 'TA', malayalam: 'ML',
  kannada: 'KN', marathi: 'MR', bengali: 'BN', punjabi: 'PA', urdu: 'UR',
  gujarati: 'GU', arabic: 'AR', spanish: 'ES', french: 'FR',
  portuguese: 'PT', russian: 'RU', chinese: 'ZH', japanese: 'JA',
  korean: 'KO', german: 'DE', italian: 'IT', turkish: 'TR',
  indonesian: 'ID', malay: 'MS', filipino: 'FIL', thai: 'TH',
  vietnamese: 'VI', ukrainian: 'UK', hausa: 'HA', swahili: 'SW',
  dutch: 'NL', polish: 'PL', persian: 'FA',
};

const DISPLAY_LANG = {
  en: 'English', hi: 'Hindi', te: 'Telugu', ta: 'Tamil', ml: 'Malayalam',
  kn: 'Kannada', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French',
  de: 'German', it: 'Italian', pt: 'Portuguese', zh: 'Chinese',
};

function audioInfo(stream, ctx = null) {
  const raw = String((stream && stream.label) || '').trim();
  const match = raw.match(/^([^-–—()]+?)\s*[-–—]\s*(.+)$/);
  const code = ((match ? match[1] : raw) || 'Original').trim();
  let lang = ((match ? match[2] : raw) || 'Original').trim();
  const region = lang.match(/\(([^)]+)\)/);
  lang = lang.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() || 'Original';
  if (/^(stream|catalogue|server|auto)$/i.test(lang)) lang = 'Original';

  const origCode = ctx && ctx.originalLanguage ? String(ctx.originalLanguage).toLowerCase() : '';
  const origName = DISPLAY_LANG[origCode] || '';
  if (lang === 'Original' && origName) {
    lang = origName;
  }

  const key = lang.toLowerCase() + (region ? `:${region[1].toLowerCase()}` : '');
  return { code, lang, region: region ? region[1] : '', key };
}

function langCode(name) {
  const key = String(name || '').toLowerCase().trim();
  if (LANG_CODES[key]) return LANG_CODES[key];
  const word = key.split(/[\s(]/)[0] || '';
  return (LANG_CODES[word] || word.slice(0, 2) || 'AU').toUpperCase();
}

function groupByAudio(streams, ctx = null) {
  const origCode = ctx && ctx.originalLanguage ? String(ctx.originalLanguage).toLowerCase() : '';
  const spoken = Array.isArray(ctx && ctx.spokenLanguages)
    ? ctx.spokenLanguages.map((x) => String(x).toLowerCase())
    : [];
  const INDIAN_LANGS = new Set(['te', 'hi', 'ta', 'ml', 'kn', 'mr', 'bn', 'pa', 'gu', 'ur']);
  const origName = DISPLAY_LANG[origCode] || '';

  /* Upstream MovieBox often tags default/non-dubbed Indian rips as "Alpha - English".
     Never show bogus "English" unless TMDB confirms English OR English is the sole stream for non-Indian dubs. */
  const englishLikelyVerified =
    !origCode ||
    origCode === 'en' ||
    spoken.includes('en');

  const rawEntries = (streams || [])
    .filter((s) => s && s.url)
    .map((s) => ({ stream: s, info: audioInfo(s, ctx) }));

  const hasNonEnglishTrack = rawEntries.some((e) => e.info.lang.toLowerCase() !== 'english');
  const splitLangNames = new Set(
    rawEntries
      .map((e) => e.info.lang.toLowerCase())
      .filter((l) => l && !l.includes('/')),
  );
  const hasAnySplitOfCompound = (lang) =>
    lang.includes('/') &&
    lang
      .split('/')
      .map((x) => x.trim().toLowerCase())
      .some((part) => splitLangNames.has(part));
  const shouldSuppressFalseEnglish =
    !englishLikelyVerified &&
    INDIAN_LANGS.has(origCode);

  const map = new Map();
  rawEntries.forEach(({ stream, info }) => {
    let fixedInfo = info;
    if (hasAnySplitOfCompound(fixedInfo.lang)) return;
    if (shouldSuppressFalseEnglish && fixedInfo.lang.toLowerCase() === 'english') {
      if (hasNonEnglishTrack) return; /* Drop bogus duplicate English slot when real Indian tracks exist */
      if (origName) {
        fixedInfo = { ...fixedInfo, lang: `${origName} (Original)`, key: origName.toLowerCase() };
      }
    }
    let group = map.get(fixedInfo.key);
    if (!group) {
      group = { key: fixedInfo.key, code: fixedInfo.code, lang: fixedInfo.lang, region: fixedInfo.region, streams: [] };
      map.set(fixedInfo.key, group);
    }
    group.streams.push(stream);
  });

  /* Fallback safety: if filtering somehow removed everything, keep original un-filtered streams */
  if (!map.size && rawEntries.length) {
    rawEntries.forEach(({ stream, info }) => {
      let group = map.get(info.key);
      if (!group) {
        group = { key: info.key, code: info.code, lang: info.lang, region: info.region, streams: [] };
        map.set(info.key, group);
      }
      group.streams.push(stream);
    });
  }

  const groups = [...map.values()];
  groups.forEach((g) => g.streams.sort((a, b) => (b.height || 0) - (a.height || 0)));
  const prefLang = Prefs.get().audio || 'original';
  const targetLang = prefLang === 'original' ? (origName || 'English') : prefLang;

  groups.sort((a, b) => {
    const aOrig = origName && a.lang.toLowerCase().startsWith(origName.toLowerCase()) ? 1 : 0;
    const bOrig = origName && b.lang.toLowerCase().startsWith(origName.toLowerCase()) ? 1 : 0;
    const aPref = new RegExp(targetLang, 'i').test(a.lang) ? 3 : aOrig ? 2 : /telugu|hindi|tamil|english/i.test(a.lang) ? 1 : 0;
    const bPref = new RegExp(targetLang, 'i').test(b.lang) ? 3 : bOrig ? 2 : /telugu|hindi|tamil|english/i.test(b.lang) ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;
    return (b.streams[0]?.height || 0) - (a.streams[0]?.height || 0);
  });
  return groups;
}

const providerCache = new Map();
async function fetchWatchProviders(items, signal = null) {
  const keys = [...new Set((items || []).filter((x) => x && x.id).map((x) => `${x.type}:${x.id}`))];
  const missing = keys.filter((k) => !providerCache.has(k));
  if (missing.length) {
    const base = `${SERVER_ORIGIN}/api/providers`;
    try {
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await apiFetch(`${base}?ids=${encodeURIComponent(missing.slice(0, 24).join(','))}`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (res.ok) {
        const json = await res.json();
        missing.slice(0, 24).forEach((k) => cacheSetBounded(providerCache, k, json[k] || [], 400));
      }
    } catch {
      /* ignore non-critical enrichment failure */
    }
  }
  const out = {};
  keys.forEach((k) => {
    const v = providerCache.get(k);
    if (v && v.length) out[k] = v;
  });
  return out;
}

function closestQuality(group, height) {
  const list = (group && group.streams) || [];
  if (!list.length) return null;
  const want = Number(height) || 0;
  let best = list[0];
  let bestDiff = Infinity;
  list.forEach((s) => {
    const diff = Math.abs((s.height || 0) - want);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  });
  return best;
}

function parseSourcePayload(text, acc) {
  const pushEntry = (url, s, isMirror = false) => {
    const cleanUrl = absStreamUrl(url);
    if (!cleanUrl || /\/share\//i.test(cleanUrl)) return;
    const height = heightFrom(s.quality);
    const quality = cleanQualityLabel(height, s.quality);
    const tracks = Array.isArray(s.tracks)
      ? s.tracks
          .filter((t) => t && typeof t.url === 'string' && t.url.trim())
          .map((t) => ({
            label: t.label || DISPLAY_LANG[t.lang] || t.lang || 'Subtitle',
            lang: t.lang || 'en',
            url: absStreamUrl(t.url),
          }))
      : [];
    const isHlsType = /\.m3u8(\?|$)/i.test(cleanUrl) || /\/api\/hls\?/i.test(cleanUrl) || s.type === 'hls';
    const isEmbedType = s.type === 'embed' || /youtube\.com\/embed\//i.test(cleanUrl);
    acc.push({
      url: cleanUrl,
      extUrl: s.extUrl ? absStreamUrl(s.extUrl) : '',
      compAudioUrl: s.compAudioUrl ? absStreamUrl(s.compAudioUrl) : '',
      type: isEmbedType ? 'embed' : isHlsType ? 'hls' : 'mp4',
      label: s.label || s.scraperName || 'Original',
      quality,
      ...(Array.isArray(s.qualities) && s.qualities.length ? { qualities: s.qualities } : {}),
      ...(s.isMultiEpPack ? { isMultiEpPack: true, packRange: s.packRange || '' } : {}),
      height,
      size: Number(s.size) || 0,
      audioCodec: s.audioCodec || 'aac',
      audioWarn: Boolean(s.audioWarn),
      tracks,
      provider: (s.scraperName || s.scraperId || 'Server') + (isMirror ? ' (Mirror)' : ''),
      isMirror,
    });
  };

  const consume = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    const list = Array.isArray(obj.sources)
      ? obj.sources
      : obj.source
        ? [obj.source]
        : obj.url
          ? [obj]
          : [];
    list.forEach((s) => {
      if (!s || typeof s.url !== 'string' || !s.url) return;
      pushEntry(s.url, s, false);
      if (Array.isArray(s.mirrors)) {
        s.mirrors.forEach((mUrl) => {
          if (typeof mUrl === 'string' && mUrl && mUrl !== s.url) {
            pushEntry(mUrl, s, true);
          }
        });
      }
    });
  };

  const raw = String(text || '').trim();
  if (!raw) return acc;

  /* Direct JSON payload fallback */
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) parsed.forEach(consume);
      else consume(parsed);
      if (acc.length) return acc;
    } catch {
      /* NDJSON path below */
    }
  }

  raw.split('\n').forEach((line) => {
    const cleaned = line.trim().replace(/^data:\s*/i, '');
    if (!cleaned.startsWith('{')) return;
    try {
      consume(JSON.parse(cleaned));
    } catch {
      /* ignore malformed partial chunk */
    }
  });
  return acc;
}

const resolveCache = new Map();

const resolveInflight = new Map();

function peekStreams(ctx) {
  const cacheKey = `${ctx.type}:${ctx.id}:${ctx.season || ''}:${ctx.episode || ''}`;
  if (!resolveCache.has(cacheKey)) return null;
  const hit = resolveCache.get(cacheKey);
  return hit && hit.streams && hit.streams.length && Date.now() - hit.at < 15 * 60 * 1000 ? hit : null;
}

async function resolveStreams(ctx, { force = false, signal = null } = {}) {
  if (!isTitleReleased(ctx, ctx?.airDate)) {
    return { streams: [], unreleased: true, at: Date.now() };
  }
  const cacheKey = `${ctx.type}:${ctx.id}:${ctx.season || ''}:${ctx.episode || ''}`;
  if (!force) {
    const fast = peekStreams(ctx);
    if (fast) return fast;
    if (resolveInflight.has(cacheKey)) {
      return raceCallerSignal(resolveInflight.get(cacheKey), signal);
    }
  }

  const query = new URLSearchParams({ type: ctx.type, tmdb_id: String(ctx.id) });
  if (ctx.type === 'tv') {
    query.set('season', String(ctx.season || 1));
    query.set('episode', String(ctx.episode || 1));
  }
  if (ctx.title) query.set('title', ctx.title);
  if (ctx.year) query.set('year', String(ctx.year));

  const sharedPromise = (async () => {
    const qs = query.toString();
    const fetchResolver = async (base) => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 16500);
        try {
          const res = await apiFetch(`${base}?${qs}${force ? '&fresh=1' : ''}`, {
            headers: { Accept: 'application/json, text/plain, */*' },
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (!res.ok) {
            if (attempt === 0 && (res.status === 502 || res.status === 503 || res.status === 504)) {
              await new Promise((r) => setTimeout(r, 700));
              continue;
            }
            return { items: [], unreleased: false };
          }
          const text = await res.text();
          if (text.includes('"unreleased":true')) return { items: [], unreleased: true };
          const items = [];
          parseSourcePayload(text, items);
          return { items, unreleased: false };
        } catch (err) {
          clearTimeout(timer);
          if (attempt === 0 && err?.name !== 'AbortError' && !signal?.aborted) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          return { items: [], unreleased: false };
        }
      }
      return { items: [], unreleased: false };
    };

    const collected = [];
    let isUnreleased = false;
    const primaryBase = CFG.RESOLVERS[0];
    const secondaryBase = CFG.RESOLVERS[1];
    const primaryP = primaryBase ? fetchResolver(primaryBase) : Promise.resolve({ items: [], unreleased: false });

    const fastPrimary = await Promise.race([
      primaryP,
      new Promise((resolve) => setTimeout(() => resolve('HEDGE'), 350)),
    ]);

    if (fastPrimary !== 'HEDGE') {
      if (fastPrimary.unreleased) isUnreleased = true;
      if (fastPrimary.items.length) collected.push(...fastPrimary.items);
      else if (secondaryBase && !isUnreleased) {
        const sec = await fetchResolver(secondaryBase);
        if (sec.unreleased) isUnreleased = true;
        if (sec.items.length) collected.push(...sec.items);
      }
    } else if (secondaryBase) {
      const secP = fetchResolver(secondaryBase);
      await new Promise((resolve) => {
        let doneCount = 0;
        const finish = (r) => {
          if (r) {
            if (r.unreleased) isUnreleased = true;
            if (r.items && r.items.length) {
              collected.push(...r.items);
              resolve();
              return;
            }
          }
          doneCount += 1;
          if (doneCount >= 2 || isUnreleased) resolve();
        };
        primaryP.then(finish);
        secP.then(finish);
      });
    } else {
      const r1 = await primaryP;
      if (r1.unreleased) isUnreleased = true;
      collected.push(...r1.items);
    }

    if (isUnreleased && !collected.length) {
      return { streams: [], unreleased: true, at: Date.now() };
    }

    /* Deduplicate URLs (+ companion audio keys) while preferring single-episode streams over multi-episode packs */
    const seen = new Set();
    const deduped = collected.filter((s) => {
      const dedupKey = s.url ? `${s.url}|${s.compAudioUrl || ''}` : '';
      if (!dedupKey || seen.has(dedupKey)) return false;
      seen.add(dedupKey);
      return true;
    });
    const hasSingleEp = deduped.some((s) => !s.isMultiEpPack);
    const unique = hasSingleEp ? deduped.filter((s) => !s.isMultiEpPack) : deduped;
    unique.sort((a, b) => {
      if (a.type !== b.type) {
        if (a.type === 'embed') return 1;
        if (b.type === 'embed') return -1;
      }
      if (a.isMirror !== b.isMirror) return a.isMirror ? 1 : -1;
      return (b.height || 0) - (a.height || 0);
    });

  /* Backfill subtitle tracks onto variants that omitted them from sibling streams */
  const sharedTracks = [];
  const seenTrackKey = new Set();
  for (const s of unique) {
    if (!Array.isArray(s.tracks)) continue;
    for (const tr of s.tracks) {
      if (!tr || !tr.url) continue;
      const k = `${String(tr.lang || '').toLowerCase()}|${String(tr.label || '').toLowerCase()}`;
      if (seenTrackKey.has(k)) continue;
      seenTrackKey.add(k);
      sharedTracks.push(tr);
    }
  }
  if (sharedTracks.length) {
    unique.forEach((s) => {
      if (!s.tracks || !s.tracks.length) s.tracks = sharedTracks;
    });
  }

    const result = { streams: unique, at: Date.now() };
    if (unique.length) {
      cacheSetBounded(resolveCache, cacheKey, result, 120);
      const qList = normalizeQualityLabels(unique);
      if ((ctx.type === 'movie' || ctx.type === 'tv') && qList.length) Quality.setList(ctx.id, qList);
    }
    return result;
  })();

  resolveInflight.set(cacheKey, sharedPromise);
  sharedPromise.finally(() => {
    if (resolveInflight.get(cacheKey) === sharedPromise) resolveInflight.delete(cacheKey);
  });
  return raceCallerSignal(sharedPromise, signal);
}

/* Subtitle proxy -> CORS-safe WebVTT Blob URL (handles VTT and SRT, caches normalized VTT text) */
const subCache = new Map();
function normalizeVttText(raw) {
  let text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  /* Repair common double-encoded UTF-8 punctuation artifacts cleanly */
  text = text
    .replace(/â€™|â€˜/g, "'")
    .replace(/â€œ|â€\x9d|â€/g, '"')
    .replace(/â€”/g, '—')
    .replace(/â€“/g, '–')
    .replace(/â€¦/g, '…')
    .replace(/Â\s?/g, '');
  /* Convert SRT comma decimals cleanly into valid WebVTT cues (HH:MM:SS,mmm and MM:SS,mmm) */
  text = text
    .replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .replace(/(\b\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  const trimmed = text.trimStart();
  if (!/^WEBVTT(?:\s|$)/i.test(trimmed.slice(0, 20))) {
    text = 'WEBVTT\n\n' + trimmed;
  } else if (/^WEBVTT[^\n]*\n(?!\n)/i.test(trimmed)) {
    text = trimmed.replace(/^(WEBVTT[^\n]*\n)/i, '$1\n');
  } else {
    text = trimmed;
  }
  return text;
}

async function subtitleUrl(trackUrl) {
  if (!trackUrl) return '';
  if (subCache.has(trackUrl)) {
    const cachedVtt = subCache.get(trackUrl);
    return URL.createObjectURL(new Blob([cachedVtt], { type: 'text/vtt;charset=utf-8' }));
  }

  const candidates = [];
  if (/[?&]c=/.test(trackUrl)) {
    const q = trackUrl.split('?')[1] || '';
    candidates.push(`${CFG.SUBS}${q}`);
  } else {
    candidates.push(trackUrl);
    candidates.push(`${CFG.SUBS}c=${encodeURIComponent(trackUrl)}`);
  }

  for (const target of candidates) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await apiFetch(target, {
        headers: { Accept: 'text/vtt,text/plain,*/*' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const raw = await res.text();
      if (!raw || raw.trim().startsWith('<')) continue;
      const vttText = normalizeVttText(raw);
      if (!/\d{2}:\d{2}\.\d{3}/.test(vttText)) continue;
      cacheSetBounded(subCache, trackUrl, vttText, 60);
      return URL.createObjectURL(new Blob([vttText], { type: 'text/vtt;charset=utf-8' }));
    } catch {
      /* try next candidate */
    }
  }
  return '';
}

const VIDEO_LANG_QUERY = 'en,te,hi,ta,ml,kn,ja,ko,null';

function pickBestTrailer(videos, data = {}) {
  const list = (videos || []).filter(
    (v) => v && v.site === 'YouTube' && /^[a-zA-Z0-9_-]{6,20}$/.test(v.key || ''),
  );
  if (!list.length) return null;

  const rejectRe =
    /\b(fan\s*(?:made|trailer|edit|cut)|concept|spoof|parody|reaction|review|breakdown|explained|lyrical|full\s*song|video\s*song|jukebox|making\s*of|behind\s*the\s*scenes|interview|speech|press\s*(?:meet|room)|audio\s*launch|pre[\s-]*release\s*event|birthday\s*(?:glimpse|teaser|special))\b/i;

  const candidates = list.filter((v) => /^(Trailer|Teaser)$/i.test(v.type || '') && !rejectRe.test(v.name || ''));
  if (!candidates.length) return null;

  const origLang = String(data.original_language || data.originalLanguage || '').toLowerCase();
  const prefs = Prefs.get();
  const prefAudioCode =
    prefs.audio === 'Hindi'
      ? 'hi'
      : prefs.audio === 'Telugu'
        ? 'te'
        : prefs.audio === 'Tamil'
          ? 'ta'
          : prefs.audio === 'English'
            ? 'en'
            : prefs.audio === 'Japanese'
              ? 'ja'
              : '';
  const wantLang = prefs.language || prefAudioCode || origLang;

  const titleTokens = `${data.title || data.name || ''} ${data.original_title || data.original_name || ''}`
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u0d7f]+/)
    .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with', 'part', 'movie', 'film'].includes(w));

  const inferLang = (v) => {
    const nm = (v.name || '').toLowerCase();
    if (/\btelugu\b|\(te\)/i.test(nm)) return 'te';
    if (/\bhindi\b|\(hi\)/i.test(nm)) return 'hi';
    if (/\btamil\b|\(ta\)/i.test(nm)) return 'ta';
    if (/\bmalayalam\b|\(ml\)/i.test(nm)) return 'ml';
    if (/\bkannada\b|\(kn\)/i.test(nm)) return 'kn';
    if (/\bjapanese\b/i.test(nm)) return 'ja';
    return String(v.iso_639_1 || '').toLowerCase();
  };

  let best = null;
  let bestScore = -1e9;
  for (const v of candidates) {
    const nm = (v.name || '').toLowerCase();
    const isTrailer = /^trailer$/i.test(v.type || '');
    const effLang = inferLang(v);
    let score = isTrailer ? 200 : 80;
    if (v.official === true) score += 90;
    else if (v.official === false) score -= 25;
    if (/\b(official\s*trailer|theatrical\s*trailer|release\s*trailer|main\s*trailer)\b/i.test(nm)) score += 50;
    if (/\b(promo|motion\s*poster|first\s*look|glimpse|announcement)\b/i.test(nm)) score -= 45;
    if (/\bdub(?:bed)?\s*trailer\b/i.test(nm)) score -= 40;
    if (titleTokens.some((t) => nm.includes(t))) score += 25;
    if (origLang && effLang === origLang) score += 70;
    if (wantLang && wantLang !== origLang && effLang === wantLang) score += 55;
    if (effLang === 'en' && origLang !== 'en') score += 20;
    const ts = Date.parse(v.published_at || '') || 0;
    score += ts / 1e13;
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

/* --------------------------------------------------------------------------
   7. Live TV Channels Catalogue & Helpers
   -------------------------------------------------------------------------- */
let liveCache = null;
let liveInflight = null;

async function loadLiveChannels(signal = null) {
  if (liveCache) return liveCache;
  if (liveInflight) return raceCallerSignal(liveInflight, signal);
  liveInflight = (async () => {
    try {
      const res = await apiFetch(`${SERVER_ORIGIN}/api/live`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      liveCache = Array.isArray(list) ? list.filter((c) => c && c.id && Array.isArray(c.urls) && c.urls.length) : [];
      return liveCache;
    } finally {
      liveInflight = null;
    }
  })();
  return raceCallerSignal(liveInflight, signal);
}

function liveBucketCounts(list) {
  const counts = new Map();
  (list || []).forEach((c) => {
    const b = c.bucket || 'More';
    counts.set(b, (counts.get(b) || 0) + 1);
  });
  return Array.from(counts.entries())
    .map(([bucket, count]) => ({ bucket, count }))
    .sort((a, b) => b.count - a.count);
}

function channelInitials(name) {
  const words = String(name || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'TV';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/* --------------------------------------------------------------------------
   8. Collections, Languages, Download & Cinemeta Helpers
   -------------------------------------------------------------------------- */
const COLLECTIONS = [
  { id: 86311, name: 'The Avengers', tag: 'Marvel Saga', grad: 'linear-gradient(135deg,#dc2626,#7f1d1d)' },
  { id: 1241, name: 'Harry Potter', tag: '8 Films', grad: 'linear-gradient(135deg,#4f46e5,#1e1b4b)' },
  { id: 10, name: 'Star Wars', tag: '9 Films', grad: 'linear-gradient(135deg,#0284c7,#0f172a)' },
  { id: 119, name: 'Lord of the Rings', tag: 'Middle-Earth', grad: 'linear-gradient(135deg,#d97706,#451a03)' },
  { id: 87096, name: 'Avatar', tag: 'Pandora', grad: 'linear-gradient(135deg,#06b6d4,#083344)' },
  { id: 404609, name: 'John Wick', tag: 'Action Saga', grad: 'linear-gradient(135deg,#7c3aed,#1e1b4b)' },
  { id: 263, name: 'The Dark Knight', tag: 'Gotham Trilogy', grad: 'linear-gradient(135deg,#334155,#020617)' },
  { id: 230, name: 'The Godfather', tag: 'Classic Trilogy', grad: 'linear-gradient(135deg,#991b1b,#1c1917)' },
];

const BROWSE_LANGUAGES = [
  { code: 'te', name: 'Telugu', native: 'తెలుగు' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'en', name: 'English', native: 'English' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'ja', name: 'Japanese', native: '日本語' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
];

function fmtBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)} MB`;
  return `${(n / 1e3).toFixed(0)} KB`;
}

function buildDownloadUrl(streamUrl, fileName) {
  if (!streamUrl) return '';
  const safeName = String(fileName || 'vivek-cinema')
    .replace(/[^a-zA-Z0-9._\- ]+/g, ' ')
    .replace(/\s+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 84) || 'vivek-cinema';
  const finalName = /\.(mp4|mkv|ts)$/i.test(safeName) ? safeName : `${safeName}.mp4`;
  if (streamUrl.includes('/api/media?')) {
    return `${streamUrl}&dl=${encodeURIComponent(finalName)}`;
  }
  if (streamUrl.includes('/api/hls?')) {
    const tsName = finalName.replace(/\.(mp4|mkv)$/i, '') + '.ts';
    return streamUrl.replace('/api/hls?', '/api/hls-dl?') + `&dl=${encodeURIComponent(tsName)}`;
  }
  return streamUrl;
}

async function fetchDownloadSources(ctx, signal = null) {
  if (!ctx || !ctx.id) return [];
  const q = new URLSearchParams({
    type: ctx.type === 'tv' ? 'tv' : 'movie',
    tmdb_id: String(ctx.id),
    title: ctx.title || '',
    originalTitle: ctx.originalTitle || '',
    year: String(ctx.year || ''),
    season: String(ctx.season || 1),
    episode: String(ctx.episode || 1),
  });
  try {
    const res = await apiFetch(`${SERVER_ORIGIN}/api/download-sources?${q.toString()}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const acc = [];
    parseSourcePayload(JSON.stringify(data), acc);
    return acc;
  } catch {
    return [];
  }
}

let cached4kShelfPromise = null;
async function fetch4kShelf(optsOrSignal = {}, maybeSignal = null) {
  let opts = optsOrSignal;
  let signal = maybeSignal;
  if (optsOrSignal && (typeof optsOrSignal.aborted === 'boolean' || (typeof AbortSignal !== 'undefined' && optsOrSignal instanceof AbortSignal))) {
    signal = optsOrSignal;
    opts = {};
  }
  const page = Math.max(1, Number(opts?.page || 1));
  const type = String(opts?.type || '').toLowerCase();
  const q = String(opts?.q || '').trim();
  if (page === 1 && !type && !q) {
    if (!cached4kShelfPromise) {
      cached4kShelfPromise = (async () => {
        try {
          const res = await apiFetch(`${SERVER_ORIGIN}/api/4k-shelf`, { headers: { Accept: 'application/json' } });
          if (!res.ok) return { results: [] };
          return await res.json();
        } catch {
          cached4kShelfPromise = null;
          return { results: [] };
        }
      })();
    }
    return raceCallerSignal(cached4kShelfPromise, signal);
  }
  try {
    const qs = new URLSearchParams({ page: String(page) });
    if (type) qs.set('type', type);
    if (q) qs.set('q', q);
    const res = await apiFetch(`${SERVER_ORIGIN}/api/4k-shelf?${qs.toString()}`, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { results: [], page, totalPages: 1 };
    return await res.json();
  } catch {
    return { results: [], page, totalPages: 1 };
  }
}

async function sync4kBadges(items = [], signal = null) {
  const pending = (items || [])
    .filter((it) => it && it.id && it.title && Quality.get(it.id) !== '4K' && !verifiedNo4k.has(String(it.id)))
    .slice(0, 50);
  if (!pending.length) return {};
  const packed = pending
    .map((it) => `${it.id}|${it.type === 'tv' ? 'tv' : 'movie'}|${String(it.year || '').slice(0, 4)}|${String(it.title || '').replace(/[;|]/g, ' ')}|${String(it.originalTitle || '').replace(/[;|]/g, ' ')}`)
    .join(';');
  try {
    const res = await apiFetch(`${SERVER_ORIGIN}/api/hd-badges?items=${encodeURIComponent(packed)}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return {};
    const map = await res.json();
    if (map && typeof map === 'object') {
      Object.entries(map).forEach(([id, tag]) => {
        if (tag === '4K') Quality.set(id, '4K');
      });
    }
    return map || {};
  } catch {
    return {};
  }
}

async function fetch4kStreamSources(ctx, signal = null) {
  if (!ctx || !ctx.id || ctx.type === 'live') return [];
  const qs = new URLSearchParams({
    type: ctx.type === 'tv' ? 'tv' : 'movie',
    tmdb_id: String(ctx.id),
    title: ctx.title || '',
    originalTitle: ctx.originalTitle || '',
    year: String(ctx.year || '').slice(0, 4),
    season: String(ctx.season || '1'),
    episode: String(ctx.episode || '1'),
  });
  try {
    const res = await apiFetch(`${SERVER_ORIGIN}/api/4k-stream?${qs.toString()}`, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const txt = await res.text();
    return parseSourcePayload(txt, []);
  } catch {
    return [];
  }
}

const cinemetaCache = new Map();
async function fetchCinemeta(type, imdbId, signal = null) {
  if (!imdbId || !/^tt\d{5,12}$/.test(imdbId)) return null;
  const cmType = type === 'tv' ? 'series' : 'movie';
  const k = `${cmType}:${imdbId}`;
  if (cinemetaCache.has(k)) return cinemetaCache.get(k);
  try {
    const res = await apiFetch(`${SERVER_ORIGIN}/api/cinemeta/${cmType}/${imdbId}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return null;
    const j = await res.json();
    const meta = j && j.meta ? j.meta : null;
    cacheSetBounded(cinemetaCache, k, meta, 120);
    return meta;
  } catch {
    return null;
  }
}




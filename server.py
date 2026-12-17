#!/usr/bin/env python3
"""
HDHub4u live mirror / front-end.
Serves the real catalogue from new18.hdhub4u.cl through a fast local cache.

Usage:  python3 server.py [port]      (default port 98)
"""
import os, re, sys, html, json, time, sqlite3, hashlib, threading, base64, codecs, math, urllib.parse, ipaddress
import concurrent.futures
import urllib.request, urllib.error, gzip, io
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ORIGIN = "https://new18.hdhub4u.cl"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
IMGD = os.path.join(DATA, "img")
DB = os.path.join(DATA, "catalog.db")
DB_WRITABLE = os.access(DATA, os.W_OK) and (not os.path.exists(DB) or os.access(DB, os.W_OK))
IMGD_WRITE = IMGD if DB_WRITABLE else "/tmp/vm_img"
try:
    os.makedirs(IMGD_WRITE, exist_ok=True)
except Exception:
    pass

_rl_lock = threading.Lock()
_rl_buckets = {}

def _rate_limit_ok(ip, bucket="default", limit=45, window=10):
    if os.environ.get("DISABLE_RATE_LIMIT") == "1":
        return True
    key = f"{bucket}:{ip or '0'}"
    now = time.time()
    with _rl_lock:
        if len(_rl_buckets) > 2000:
            _rl_buckets.clear()
        arr = [t for t in _rl_buckets.get(key, []) if now - t < window]
        if len(arr) >= limit:
            _rl_buckets[key] = arr
            return False
        arr.append(now)
        _rl_buckets[key] = arr
        return True

def _is_safe_public_url(url):
    if not url or not isinstance(url, str):
        return False
    u = url.strip()
    if len(u) > 4096:
        return False
    p = urllib.parse.urlparse(u)
    if p.scheme not in ("http", "https") or not p.hostname:
        return False
    host = p.hostname.lower().strip("[]")
    if host in ("localhost", "ip6-localhost") or host.endswith((".local", ".internal")):
        return False
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved or ip_obj.is_multicast:
            return False
    except ValueError:
        pass
    return True

_fast_lock = threading.Lock()
_fast_cache = {}

def _is_fast_cacheable(full_path):
    if not full_path or "refresh=" in full_path or "force=" in full_path:
        return False
    p = full_path.split("?", 1)[0]
    if p in ("/", "/health", "/trending", "/trending/", "/discover", "/discover/",
             "/api", "/api/", "/api/health", "/api/categories", "/api/home", "/api/search"):
        return True
    return p.startswith(("/api/category/", "/api/movie/", "/api/qualities/", "/c/", "/m/"))

def _fast_get(full_path):
    now = time.time()
    with _fast_lock:
        ent = _fast_cache.get(full_path)
        if ent and ent[0] > now:
            return ent[1]
        if ent:
            _fast_cache.pop(full_path, None)
    return None

def _fast_set(full_path, val, ttl=45.0):
    now = time.time()
    with _fast_lock:
        if len(_fast_cache) > 512:
            dead = [k for k, (exp, _) in _fast_cache.items() if exp <= now]
            for k in dead[:256]:
                _fast_cache.pop(k, None)
            if len(_fast_cache) > 512:
                _fast_cache.clear()
        _fast_cache[full_path] = (now + ttl, val)

def _fast_clear():
    with _fast_lock:
        _fast_cache.clear()

CATS = [
    ("bollywood-movies", "Bollywood"), ("hollywood-movies", "Hollywood"),
    ("south-hindi-movies", "South Hindi"), ("web-series", "Web Series"),
    ("tv-shows", "TV Shows"), ("dual-audio", "Dual Audio"),
    ("hindi-dubbed", "Hindi Dubbed"), ("unofficial-hindi-dubbed", "UnOfficial Dubbed"),
    ("adult", "18+"), ("action-movies", "Action"), ("adventure", "Adventure"),
    ("animated-movies", "Animation"), ("biography", "Biography"), ("comedy-movies", "Comedy"),
    ("crime", "Crime"), ("drama", "Drama"), ("documentary", "Documentary"),
    ("family", "Family"), ("fantasy", "Fantasy"), ("history", "History"),
    ("horror-movies", "Horror"), ("music", "Musical"), ("mystery", "Mystery"),
    ("romantic-movies", "Romance"), ("sci-fi", "Sci-Fi"), ("thriller", "Thriller"),
    ("netflix", "NetFlix"), ("amazon-prime-video", "PrimeVideo"), ("crunchyroll", "CrunchyRoll"),
    ("hbo-max", "HBO MAX"), ("jiohotstar", "JioHotStar"), ("sonyliv", "SonyLiv"),
    ("zee5", "ZEE5"), ("apple-tv", "Apple TV+"), ("peacock", "Peacock"),
    ("bluray", "BluRay"), ("imax", "IMAX"), ("hd-movies", "HD Movies"),
    ("true-web-dl", "TRUE WEB-DL"), ("marathi", "Marathi"), ("punjabi", "Punjabi"),
    ("gujarati", "Gujarati"), ("wrestling-shows", "WWE"), ("sport", "Sport"),
    ("trailers", "TRAILERs"), ("movie-series-collection", "MovieLogy Collection"),
]
CATMAP = dict(CATS)

# ─────────────────────────── cache & live overlay ───────────────────────────
db_lock = threading.Lock()
_origin_down_until = 0.0
_bg_refreshing = set()
LIVE_DB = DB if DB_WRITABLE else "/tmp/vm_live.db"
_mem_pages = {}

def db():
    if not DB_WRITABLE and os.path.exists(DB):
        return sqlite3.connect(f"file:{DB}?mode=ro&immutable=1", uri=True, timeout=15)
    c = sqlite3.connect(DB, timeout=15)
    c.execute("PRAGMA busy_timeout=15000")
    return c

def live_db():
    c = sqlite3.connect(LIVE_DB, timeout=15)
    c.execute("PRAGMA busy_timeout=15000")
    return c

def _init_schema(c):
    c.executescript("""
    CREATE TABLE IF NOT EXISTS pages(url TEXT PRIMARY KEY, body BLOB, ts REAL);
    CREATE TABLE IF NOT EXISTS posts(slug TEXT PRIMARY KEY, title TEXT, poster TEXT,
                                     cat TEXT, seen REAL);
    CREATE INDEX IF NOT EXISTS posts_title ON posts(title);
    CREATE INDEX IF NOT EXISTS posts_seen ON posts(seen DESC);
    CREATE TABLE IF NOT EXISTS details(slug TEXT PRIMARY KEY, body TEXT, ts REAL);
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
    """)

def init_db():
    if DB_WRITABLE:
        with db() as c:
            _init_schema(c)
    if LIVE_DB != DB:
        try:
            with live_db() as lc:
                _init_schema(lc)
        except Exception:
            pass
init_db()

CACHE_VER = "2026-12-14.3"
if DB_WRITABLE:
    with db_lock, db() as _c:
        _row = _c.execute("SELECT v FROM meta WHERE k='ver'").fetchone()
        if not _row or _row[0] != CACHE_VER:
            _c.execute("DELETE FROM details")
            _c.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('ver',?)", (CACHE_VER,))

def _query_posts_merged(where_sql, params, limit=60, offset=0, order_sql="seen DESC"):
    """Query merged LIVE_DB + base DB posts, preserving live timestamps and multi-cats."""
    cap = max(60, limit + offset + 30)
    rows_by_slug = {}
    with db_lock:
        if LIVE_DB != DB:
            try:
                with live_db() as lc:
                    for sl, ti, po, ct, sn in lc.execute(
                        f"SELECT slug,title,poster,cat,seen FROM posts WHERE {where_sql} ORDER BY {order_sql} LIMIT ?",
                        list(params) + [cap],
                    ).fetchall():
                        rows_by_slug[sl] = {"slug": sl, "title": ti, "poster": po or "", "cat": ct or "", "seen": sn or 0.0}
            except Exception:
                pass
        try:
            with db() as c:
                for sl, ti, po, ct, sn in c.execute(
                    f"SELECT slug,title,poster,cat,seen FROM posts WHERE {where_sql} ORDER BY {order_sql} LIMIT ?",
                    list(params) + [cap],
                ).fetchall():
                    if sl not in rows_by_slug:
                        rows_by_slug[sl] = {"slug": sl, "title": ti, "poster": po or "", "cat": ct or "", "seen": sn or 0.0}
        except Exception:
            pass
    items = list(rows_by_slug.values())
    if "title" in (order_sql or "").lower():
        items.sort(key=lambda x: (x.get("title") or "").lower())
    else:
        items.sort(key=lambda x: x.get("seen") or 0.0, reverse=True)
    return items[offset:offset + limit]

def _count_posts_merged(where_sql, params):
    tot = 0
    with db_lock:
        try:
            with db() as c:
                tot = c.execute(f"SELECT COUNT(*) FROM posts WHERE {where_sql}", list(params)).fetchone()[0]
        except Exception:
            pass
        if LIVE_DB != DB and tot < 50:
            try:
                with live_db() as lc:
                    lt = lc.execute(f"SELECT COUNT(*) FROM posts WHERE {where_sql}", list(params)).fetchone()[0]
                    tot = max(tot, lt)
            except Exception:
                pass
    return tot

def _count_all_posts():
    with db_lock:
        n = 0
        try:
            with db() as c:
                n = c.execute("SELECT COUNT(*) FROM posts").fetchone()[0]
        except Exception:
            pass
        if LIVE_DB != DB:
            try:
                with live_db() as lc:
                    ln = lc.execute("SELECT COUNT(*) FROM posts").fetchone()[0]
                    n = n + max(0, ln - 50) if ln > 0 else n
            except Exception:
                pass
        return n

def _bg_refresh_page(url):
    try:
        body = fetch(url, timeout=6, tries=1)
        if body:
            now = time.time()
            _mem_pages[url] = (body, now)
            try:
                with db_lock, live_db() as lc:
                    lc.execute("INSERT OR REPLACE INTO pages(url,body,ts) VALUES(?,?,?)",
                               (url, body.encode(), now))
            except Exception:
                pass
    finally:
        _bg_refreshing.discard(url)

def get_page(url, ttl=3600, force=False):
    now = time.time()
    if not force:
        mh = _mem_pages.get(url)
        if mh and (now - mh[1] < ttl):
            return mh[0]
    fallback_body = ""
    fallback_ts = 0.0
    if LIVE_DB != DB:
        try:
            with db_lock, live_db() as lc:
                lr = lc.execute("SELECT body,ts FROM pages WHERE url=?", (url,)).fetchone()
            if lr:
                body_lr = lr[0].decode("utf-8", "ignore")
                if not force and (now - lr[1] < ttl):
                    _mem_pages[url] = (body_lr, lr[1])
                    return body_lr
                fallback_body, fallback_ts = body_lr, lr[1]
        except Exception:
            pass
    try:
        with db_lock, db() as c:
            row = c.execute("SELECT body,ts FROM pages WHERE url=?", (url,)).fetchone()
        if row:
            body_db = row[0].decode("utf-8", "ignore")
            if not force and (now - row[1] < ttl):
                _mem_pages[url] = (body_db, row[1])
                return body_db
            if not fallback_body:
                fallback_body, fallback_ts = body_db, row[1]
    except Exception:
        pass

    if now < _origin_down_until:
        return fallback_body

    # Locally on non-critical long-TTL cache hits, refresh asynchronously;
    # on Vercel serverless or short-TTL live feeds, fetch fresh HTML now so updates appear immediately.
    is_serverless = bool(os.environ.get("VERCEL") or not DB_WRITABLE)
    if fallback_body and not force and not is_serverless and ttl > 300 and url not in _bg_refreshing:
        _bg_refreshing.add(url)
        threading.Thread(target=_bg_refresh_page, args=(url,), daemon=True).start()
        return fallback_body

    body = fetch(url, timeout=5, tries=1)
    if body:
        ts_now = time.time()
        if len(_mem_pages) > 120:
            _mem_pages.clear()
        _mem_pages[url] = (body, ts_now)
        try:
            with db_lock, live_db() as lc:
                lc.execute("INSERT OR REPLACE INTO pages(url,body,ts) VALUES(?,?,?)",
                           (url, body.encode(), ts_now))
        except Exception:
            pass
        return body
    return fallback_body

_origin_fail_streak = 0
def fetch(url, timeout=10, tries=2):
    global _origin_down_until, _origin_fail_streak
    if time.time() < _origin_down_until:
        return ""
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
                "Accept-Encoding": "gzip",
                "Referer": ORIGIN + "/",
            })
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                _origin_fail_streak = 0
                return raw.decode("utf-8", "ignore")
        except urllib.error.HTTPError as he:
            if he.code in (400, 404, 410, 451):
                return ""
            if i == tries - 1:
                return ""
            time.sleep(0.25)
        except Exception:
            if i == tries - 1:
                _origin_fail_streak += 1
                if _origin_fail_streak >= 3:
                    _origin_down_until = time.time() + 15
                    _origin_fail_streak = 0
                return ""
            time.sleep(0.35)
    return ""

# ─────────────────────────── parsing ───────────────────────────
TAG = re.compile(r"<[^>]+>")
def txt(s):
    return html.unescape(TAG.sub(" ", s)).replace("\u00a0", " ").strip()
def clean(s, n=400):
    s = re.sub(r"\s+", " ", txt(s))
    return s[:n]

CARD = re.compile(r'<li class="thumb[^"]*">(.*?)</li>', re.S)

def parse_listing(page):
    out, seen = [], set()
    for block in CARD.findall(page):
        m = re.search(r'<a href="([^"]+)"[^>]*?(?:aria-label="([^"]*)")?[^>]*>', block)
        if not m:
            continue
        href = m.group(1)
        if not href.startswith("/") or href.startswith("/category") or href.startswith("/page"):
            continue
        slug = href.strip("/").split("?")[0]
        if slug in seen:
            continue
        title = m.group(2)
        if not title:
            t = re.search(r'alt="([^"]*)"', block)
            title = t.group(1) if t else slug.replace("-", " ").title()
        img = re.search(r'<img[^>]*?src="([^"]+)"', block)
        if not img:
            img = re.search(r'data-src="([^"]+)"', block)
        poster = img.group(1) if img else ""
        seen.add(slug)
        out.append({"slug": slug, "title": html.unescape(title).strip(), "poster": poster})
    return out

def _merge_cats(old_c, new_c):
    parts, seen_p = [], set()
    for src in (old_c or "", new_c or ""):
        for x in str(src).split(","):
            k = x.strip().lower()
            if k and k not in seen_p:
                seen_p.add(k)
                parts.append(k)
    return ",".join(parts)

def remember(posts, cat="", base_seen=None):
    if not posts:
        return
    now = base_seen if base_seen is not None else time.time()
    slugs = [p["slug"] for p in posts if p.get("slug")]
    if not slugs:
        return
    existing = {}
    with db_lock:
        try:
            ph = ",".join("?" for _ in slugs)
            with db() as c:
                for sl, ct, sn in c.execute(f"SELECT slug,cat,seen FROM posts WHERE slug IN ({ph})", slugs).fetchall():
                    existing[sl] = (ct or "", sn or 0.0)
        except Exception:
            pass
        if LIVE_DB != DB:
            try:
                ph = ",".join("?" for _ in slugs)
                with live_db() as lc:
                    for sl, ct, sn in lc.execute(f"SELECT slug,cat,seen FROM posts WHERE slug IN ({ph})", slugs).fetchall():
                        prev_ct, prev_sn = existing.get(sl, ("", 0.0))
                        existing[sl] = (_merge_cats(prev_ct, ct), max(prev_sn, sn or 0.0))
            except Exception:
                pass
        rows_to_write = []
        for idx, p in enumerate(posts):
            sl = p.get("slug")
            if not sl:
                continue
            prev_ct, prev_sn = existing.get(sl, ("", 0.0))
            merged_cat = _merge_cats(prev_ct, cat)
            cand_seen = max(0.0, now - idx * 0.001)
            final_seen = cand_seen if base_seen is None else max(prev_sn, cand_seen)
            if base_seen is None and prev_sn > cand_seen:
                final_seen = cand_seen  # Keep fresh order on explicit live page 1 sync
            elif base_seen is not None and prev_sn > cand_seen:
                final_seen = prev_sn
            rows_to_write.append((sl, p["title"], p.get("poster", ""), merged_cat, final_seen))
        try:
            with live_db() as lc:
                lc.executemany(
                    "INSERT INTO posts(slug,title,poster,cat,seen) VALUES(?,?,?,?,?) "
                    "ON CONFLICT(slug) DO UPDATE SET title=excluded.title, "
                    "poster=CASE WHEN excluded.poster!='' THEN excluded.poster ELSE posts.poster END, "
                    "cat=excluded.cat, seen=excluded.seen",
                    rows_to_write,
                )
        except Exception:
            pass

QUAL = re.compile(r"(2160p|4k|1080p|720p|480p|360p|hdrip|hdtc|bluray|web-?dl)", re.I)
HOSTS = ("hubcloud", "hubcdn", "hubdrive", "greenmotors", "gdflix", "driveleech",
         "filepress", "gdrive", "googleusercontent", "pixeldrain", "instant")

def parse_detail(page, slug):
    d = {"slug": slug}
    t = re.search(r'<span class="material-text">\s*(.*?)\s*</span>', page, re.S)
    if t:
        d["title"] = clean(t.group(1), 300)
    if not d.get("title"):
        t = re.search(r'property="og:title" content="([^"]+)"', page)
        d["title"] = html.unescape(t.group(1)) if t else slug.replace("-", " ").title()
    m = re.search(r'property="og:image" content="([^"]+)"', page)
    d["poster"] = m.group(1) if m else ""
    m = re.search(r'href="(https://www\.imdb\.com/title/[^"]+)"', page)
    d["imdb"] = m.group(1) if m else ""
    m = re.search(r'<iframe[^>]*src="(https://www\.youtube(?:-nocookie)?\.com/embed/[^"?]+)', page)
    d["trailer"] = m.group(1) if m else ""
    watch = re.search(r'href="(https?://(?:hdplay|hdhub4u\.hot|4khdhub)[^"/]*/[^"]+)"[^>]*class="[^"]*nav-play', page) \
        or re.search(r'class="[^"]*nav-play[^"]*"[^>]*href="(https?://[^"/]+/[^"]+)"', page) \
        or re.search(r'href="(https?://hdplay4u[^"/]*/[^"]+)"', page)
    d["watch"] = watch.group(1) if watch else ""

    flat = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", page, flags=re.S)
    flat = re.sub(r"\s+", " ", flat)
    def grab(label, n=160):
        m = re.search(label + r"\s*:?\s*(?:</strong>)?\s*[:：]?\s*(?:<[^>]+>)*\s*([^<]{2,%d})" % n, flat)
        return clean(m.group(1), n) if m else ""
    d["genre"] = grab("Genre", 120)
    d["language"] = grab("Language", 90)
    d["quality"] = grab("Quality", 90)
    d["stars"] = grab("Stars", 200)
    d["director"] = grab("Director", 120)
    m = re.search(r"\b((?:19|20)\d{2})\b", d["title"])
    d["year"] = m.group(1) if m else ""
    d["season"] = "Series" if re.search(r"season|episode|series|\bs\d{1,2}\b", d["title"], re.I) else ""

    st = re.search(r"Storyline", page)
    plot = ""
    if st:
        seg = page[st.start():st.start() + 9000]
        seg = re.sub(r"<h2.*", "", seg, flags=re.S)
        plot = clean(seg, 1400)
        plot = re.sub(r"^.{0,40}?(?:toryline|ynopsis|lot)\s*[:\-\u2013]\s*", "", plot, flags=re.I)
        plot = re.sub(r"^\W+", "", plot)
    d["plot"] = plot if len(plot) > 60 else ""

    shots = []
    for u in re.findall(r'src="(https?://catimages\.org/images/[^"]+)"', page):
        if u not in shots:
            shots.append(u)
    d["shots"] = shots[:8]

    downs, seen = [], set()
    _DL_HOST_RE = re.compile(r'hubcloud\.|hubdrive\.|hubcdn\.|greenmotors\.|hblinks\.|gdflix\.|filepress\.|pixeldrain\.|hubstream\.', re.I)
    for am in re.finditer(r'<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', page, re.S):
        href = html.unescape(am.group(1)).strip()
        lab = clean(am.group(2), 80)
        if not lab or href.startswith("/") or href.startswith("#") or _JUNK_HOST_RE.search(href):
            continue
        is_q = bool(re.search(r"\d{3,4}p|4k|2160p", lab, re.I))
        if not is_q:
            if not _DL_HOST_RE.search(href) or re.match(r"^(?:episode|ep)\s*\.?\s*\d+", lab, re.I):
                continue
            pre_raw = page[max(0, am.start() - 260):am.start()]
            # Split at block boundary so unrelated earlier lines do not bleed in
            pre_blk = re.split(r'(?:<h[1-6]|<p|<div|<hr)[^>]*>', pre_raw, flags=re.I)[-1]
            pre_txt = clean(html.unescape(re.sub(r"<[^>]+>", " ", pre_blk)), 120)
            mq_ctx = list(re.finditer(r"(?:480p|720p|1080p|1440p|2160p|4K)[^|]{0,45}", pre_txt, re.I))
            if mq_ctx:
                ctx_lab = mq_ctx[-1].group(0).strip(" –—-:|")
                lab = f"{ctx_lab} ({lab})" if lab.lower() not in ctx_lab.lower() else ctx_lab
            elif re.search(r"instant|direct|drive|pack|zip|download|hubcloud|g-direct|v-cloud|server", lab, re.I):
                lab = pre_txt[:45].strip(" –—-:|") + (" · " if pre_txt else "") + lab
            else:
                continue
        key = (href, lab)
        if key in seen:
            continue
        seen.add(key)
        size = re.search(r"\[([^\]]*?(?:mb|gb)[^\]]*)\]", lab, re.I)
        downs.append({
            "label": lab,
            "url": href,
            "size": size.group(1) if size else "",
            "q": (QUAL.search(lab).group(1).lower() if QUAL.search(lab) else "hd"),
        })
    d["downloads"] = downs[:40]

    eps = []
    for href, label in re.findall(r'<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', page, re.S):
        href = html.unescape(href).strip()
        lab = clean(label, 80)
        if not lab or href.startswith("/") or href.startswith("#"):
            continue
        m = re.match(r"(?:episode|ep)\s*\.?\s*(\d+)", lab, re.I)
        if m:
            eps.append({"n": int(m.group(1)), "label": lab, "url": href, "watch": ""})
        elif lab.upper() in ("WATCH", "WATCH NOW", "PLAY") and eps and not eps[-1]["watch"]:
            eps[-1]["watch"] = href
    d["episodes"] = eps[:120]
    return d

_mem_details = {}
_last_home_sync = 0.0
_home_sync_lock = threading.Lock()

def _ensure_fresh_home(ttl=120):
    global _last_home_sync
    if time.time() - _last_home_sync < ttl:
        return
    with _home_sync_lock:
        if time.time() - _last_home_sync < ttl:
            return
        body = get_page(ORIGIN + "/", ttl)
        if body:
            items = parse_listing(body)
            if items:
                remember(items)
            _last_home_sync = time.time()

def sync_catalog(cat="", force=True):
    """Actively refresh origin home & OTT/category page 1 feeds into LIVE_DB."""
    global _last_home_sync
    targets = []
    if cat and cat != "all":
        targets.append((cat, f"{ORIGIN}/category/{cat}/"))
        targets.append((cat, f"{ORIGIN}/category/{cat}/page/2/"))
    else:
        targets.append(("", ORIGIN + "/"))
        targets.append(("", ORIGIN + "/page/2/"))
        sync_cats = list(OTT_META.keys()) + [
            "bollywood-movies", "hollywood-movies", "south-hindi-movies",
            "web-series", "hd-movies", "animated-movies",
        ]
        for cslug in sync_cats:
            targets.append((cslug, f"{ORIGIN}/category/{cslug}/"))
            if cslug in ("netflix", "amazon-prime-video", "jiohotstar", "animated-movies"):
                targets.append((cslug, f"{ORIGIN}/category/{cslug}/page/2/"))

    synced_counts = {}
    def _pull(item):
        cslug, url = item
        body = get_page(url, 60 if not force else 0, force=force)
        items = parse_listing(body)
        return cslug, url, items

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_pull, targets))

    # Apply remembered pages in reverse order within same cat so page 1 stays newest
    for idx, (cslug, url, items) in enumerate(results):
        if items:
            base_s = time.time() - (10.0 if "/page/2/" in url else 0.0)
            remember(items, cslug, base_seen=base_s)
            key = cslug or "home"
            synced_counts[key] = synced_counts.get(key, 0) + len(items)
    _last_home_sync = time.time()
    home_top = [p["slug"] for p in home_posts(1)[:5]]
    nf_top = [p["slug"] for p in category_posts("netflix", 1)[0][:5]]
    return {
        "ok": True,
        "indexed": _count_all_posts(),
        "storage_mode": "writable" if DB_WRITABLE else "overlay",
        "synced_feeds": synced_counts,
        "home_top5": home_top,
        "netflix_top5": nf_top,
    }

def _sanitize_cached_detail(d):
    if isinstance(d, dict) and re.fullmatch(r'https?://[^/]+/?', d.get("watch") or ""):
        d["watch"] = ""
    return d

def get_detail(slug, ttl=6 * 3600, force=False):
    now = time.time()
    if not force:
        mh = _mem_details.get(slug)
        if mh and (now - mh[1] < ttl):
            return _sanitize_cached_detail(mh[0])
    stale = None
    if LIVE_DB != DB:
        try:
            with db_lock, live_db() as lc:
                lr = lc.execute("SELECT body,ts FROM details WHERE slug=?", (slug,)).fetchone()
            if lr:
                d_lr = _sanitize_cached_detail(json.loads(lr[0]))
                if not force and (now - lr[1] < ttl):
                    _mem_details[slug] = (d_lr, lr[1])
                    return d_lr
                stale = d_lr
        except Exception:
            pass
    try:
        with db_lock, db() as c:
            row = c.execute("SELECT body,ts FROM details WHERE slug=?", (slug,)).fetchone()
        if row:
            d_base = _sanitize_cached_detail(json.loads(row[0]))
            if not force and (now - row[1] < ttl):
                _mem_details[slug] = (d_base, row[1])
                return d_base
            if not stale:
                stale = d_base
    except Exception:
        pass

    # Skip slow origin re-check on already-cached older details unless stale AND origin healthy
    page = get_page(ORIGIN + "/" + urllib.parse.quote(slug) + "/", ttl, force=force)
    if page:
        d = parse_detail(page, slug)
        ts_now = time.time()
        _mem_details[slug] = (d, ts_now)
        if len(_mem_details) > 250:
            _mem_details.clear()
        try:
            with db_lock, live_db() as lc:
                lc.execute("INSERT OR REPLACE INTO details(slug,body,ts) VALUES(?,?,?)",
                           (slug, json.dumps(d), ts_now))
        except Exception:
            pass
        if d.get("title"):
            remember([{"slug": slug, "title": d["title"], "poster": d.get("poster", "")}])
        return d
    if stale:
        return stale
    # Fallback to indexed post metadata if origin is unreachable
    rows = _query_posts_merged("slug=?", [slug], limit=1)
    if not rows:
        return None
    prow = rows[0]
    title = prow.get("title") or slug.replace("-", " ").title()
    yr = re.search(r"((?:19|20)\d{2})", title)
    return {
        "slug": prow["slug"],
        "title": title,
        "poster": prow.get("poster", ""),
        "genre": CATMAP.get((prow.get("cat") or "").split(",")[0], prow.get("cat") or ""),
        "language": "Hindi" if "hindi" in title.lower() else ("Dual Audio" if "dual" in title.lower() else ""),
        "quality": q_of(title) if "q_of" in globals() else "",
        "year": yr.group(1) if yr else "",
        "season": "Series" if re.search(r"season|episode|series", title, re.I) else "",
        "plot": "",
        "stars": "",
        "director": "",
        "shots": [],
        "downloads": [],
        "episodes": [],
        "imdb": "",
        "trailer": "",
        "watch": "",
    }

# ─────────────────────────── crawl control ───────────────────────────
crawl_state = {"next": 1, "lock": threading.Lock(), "depth": 0}
MAXPAGES = int(os.environ.get("MAXPAGES", "900"))

def crawl_pages(count=8, cat=""):
    """Pull the next N listing pages into the local index without burying page-1 releases."""
    if not DB_WRITABLE or time.time() < _origin_down_until:
        return 0
    got = 0
    with crawl_state["lock"]:
        for _ in range(count):
            if time.time() < _origin_down_until:
                break
            n = crawl_state["next"]
            if n > MAXPAGES:
                break
            url = ORIGIN + ("/" if n == 1 else "/page/%d/" % n)
            page = fetch(url)
            posts = parse_listing(page)
            # Keep older pages strictly below live page-1 releases in seen ordering
            bseen = None if n <= 2 else max(1.0, time.time() - n * 3600.0)
            remember(posts, cat, base_seen=bseen)
            if posts:
                got += len(posts)
            crawl_state["next"] = n + 1
            crawl_state["depth"] = n
            time.sleep(0.2)
    return got

def warmer():
    time.sleep(2)
    try:
        with db_lock, db() as c:
            row = c.execute("SELECT v FROM meta WHERE k='cursor'").fetchone()
            if row:
                crawl_state["next"] = max(1, int(row[0]))
                crawl_state["depth"] = crawl_state["next"] - 1
    except Exception:
        pass
    while crawl_state["depth"] < MAXPAGES:
        if time.time() < _origin_down_until:
            time.sleep(30)
            continue
        try:
            crawl_pages(10)
            with db_lock, db() as c:
                c.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('cursor',?)",
                          (str(crawl_state["next"]),))
            time.sleep(5)
        except Exception:
            time.sleep(10)
    while True:
        time.sleep(120)
        if time.time() < _origin_down_until:
            continue
        try:
            sync_catalog(cat="", force=True)
        except Exception:
            pass

if DB_WRITABLE and os.environ.get("DISABLE_WARMER") != "1":
    threading.Thread(target=warmer, daemon=True).start()

def _search_rows(q, cap=240):
    like = "%" + q.replace("%", "") + "%"
    like_slug = "%" + q.replace("%", "").replace(" ", "-") + "%"
    rows = _query_posts_merged("(title LIKE ? OR slug LIKE ?)", [like, like_slug], limit=cap)
    words = [w for w in re.split(r"[\s\-_]+", q.strip()) if len(w) >= 2]
    if len(rows) < 5 and len(words) >= 2:
        wcond = " AND ".join("(title LIKE ? OR slug LIKE ?)" for _ in words)
        wparams = []
        for w in words:
            wparams.extend([f"%{w}%", f"%{w}%"])
        extra = _query_posts_merged(f"({wcond})", wparams, limit=cap)
        seen_s = {x["slug"] for x in rows}
        for x in extra:
            if x["slug"] not in seen_s:
                seen_s.add(x["slug"])
                rows.append(x)
    return rows

def search(q, limit=120, offset=0):
    q = (q or "").strip()
    if not q:
        return []
    _ensure_fresh_home(120)
    rows = _search_rows(q, cap=max(120, limit * 2 + offset))
    return _deduplicate_posts(rows)[offset:offset + limit]

def search_page(q, page=1, per=30):
    q = (q or "").strip()
    if not q:
        return [], 1, 0
    _ensure_fresh_home(120)
    page = max(1, int(page or 1))
    rows = _search_rows(q, cap=450)
    deduped = _deduplicate_posts(rows)
    total = len(deduped)
    pages = max(1, math.ceil(total / per))
    off = (page - 1) * per
    return deduped[off:off + per], pages, total

_DEDUP_STRIP_RE = re.compile(
    r"\b(\d+(?:\.\d+)?\s*(?:mb|gb)|WEB-?DL|WEBRip|Blu-?Ray|HDRip|HDTC|DVDRip|PreDVD|DS4K|TRUE|UNCUT|Extended|"
    r"x264|x265|HEVC|10bit|DDP?\s*5\.1|DD\s*2\.0|AAC|ESubs?|MSubs?|Full Movie|Full Series|Movie|ORG|"
    r"Complete|Dual Audio|Multi Audio|Hindi Dubbed|UnOfficial|LiNE|2160p|4K|1080p|720p|480p|360p|HQ|"
    r"Hindi|Telugu|Tamil|English|Malayalam|Kannada|Japanese|Korean|Spanish|Chinese)\b",
    re.I,
)

def _dedup_key(title, slug=""):
    s = re.sub(r"\[[^\]]*\]", " ", title or "")
    s = s.split("|")[0]
    s = _DEDUP_STRIP_RE.sub(" ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s or (slug or "")

def _dedup_score(title):
    low = (title or "").lower()
    sc = 0
    if re.search(r"dual audio|multi", low): sc += 30
    if "telugu" in low: sc += 14
    if "hindi" in low: sc += 10
    if "japanese" in low: sc += 6
    if "4k" in low or "2160p" in low or "ds4k" in low: sc += 8
    if "1080p" in low: sc += 6
    if "web-dl" in low or "bluray" in low: sc += 5
    if re.search(r"predvd|cam|hdtc", low): sc -= 20
    return sc

def _deduplicate_posts(posts):
    by_key, order = {}, []
    for p in (posts or []):
        k = _dedup_key(p.get("title", ""), p.get("slug", ""))
        if k not in by_key:
            by_key[k] = dict(p)
            order.append(k)
        else:
            if _dedup_score(p.get("title", "")) > _dedup_score(by_key[k].get("title", "")):
                kept_rank = by_key[k].get("trendingRank")
                cand = dict(p)
                if kept_rank and not cand.get("trendingRank"):
                    cand["trendingRank"] = kept_rank
                by_key[k] = cand
    return [by_key[k] for k in order]

_CR_ANIME_RE = re.compile(
    r"\b(crunchyroll|anime|japanese|studio ghibli|miyazaki|shinkai|naruto|boruto|one piece|jujutsu kaisen|"
    r"demon slayer|kimetsu|attack on titan|solo leveling|dragon ball|bleach|doraemon|shinchan|crayon shin|"
    r"spy x family|dandadan|kaiju no|suzume|your name\.|weathering with you|spirited away|howl.?s moving|"
    r"princess mononoke|totoro|ponyo|pokemon|digimon|blue lock|my hero academia|tokyo revengers|"
    r"vinland saga|frieren|mashle|haikyuu|mob psycho|hunter x hunter|fullmetal alchemist|death note|"
    r"code geass|evangelion|cowboy bebop|kaguya|overlord|re:zero|konosuba|sword art online|black clover|"
    r"ghost in the shell|beyblade|detective conan|one punch man|oshi no ko|sakamoto days)\b",
    re.I,
)
_CR_EXCLUDE_RE = re.compile(r"texas chainsaw|chinese", re.I)

def _crunchyroll_posts(page=1, flt=None, force=False):
    flt = flt or {}
    pool = []
    # 1. Origin Crunchyroll category + Animated/Anime catalog pages (fast 120s TTL on p1)
    for idx_u, u in enumerate((
        f"{ORIGIN}/category/crunchyroll/",
        f"{ORIGIN}/category/animated-movies/",
        f"{ORIGIN}/category/animated-movies/page/2/",
        f"{ORIGIN}/category/animated-movies/page/3/",
    )):
        ttl_u = 120 if idx_u <= 1 else 600
        items_u = parse_listing(get_page(u, ttl_u, force=force))
        if items_u and idx_u == 0:
            remember(items_u, "crunchyroll")
        elif items_u:
            remember(items_u, "animated-movies")
        for x in items_u:
            if not _CR_EXCLUDE_RE.search(x.get("title", "")):
                pool.append(x)
    # 2. Enrich with real Japanese/Anime indexed records from LIVE_DB + bundled DB
    rows = _query_posts_merged(
        "((',' || cat || ',') LIKE '%,crunchyroll,%' OR title LIKE '%Japanese%' OR title LIKE '%Crunchyroll%' "
        "OR title LIKE '%Anime%' OR title LIKE '%Doraemon%' OR title LIKE '%Evangelion%' "
        "OR title LIKE '%Ghost in the Shell%' OR title LIKE '%Demon Slayer%' "
        "OR title LIKE '%Bleach%' OR title LIKE '%One Piece%' OR title LIKE '%Death Note%' "
        "OR title LIKE '%Ghibli%' OR title LIKE '%Totoro%' OR title LIKE '%Mononoke%' "
        "OR title LIKE '%Howl%' OR title LIKE '%Ponyo%' OR title LIKE '%Suzume%' "
        "OR title LIKE '%Black Clover%' OR title LIKE '%Naruto%' OR title LIKE '%Jujutsu%')",
        [], limit=450,
    )
    sql_cr = []
    for p in rows:
        ti, sl = p.get("title", ""), p.get("slug", "")
        if not _CR_EXCLUDE_RE.search(ti) and (_CR_ANIME_RE.search(ti) or "animated" in sl.lower()):
            sql_cr.append(p)
    merged = _deduplicate_posts(pool + sql_cr)
    for item in merged:
        item["cleanTitle"] = True

    q_txt = (flt.get("q") or "").strip().lower()
    t_flt = (flt.get("type") or "").strip().lower()
    l_flt = (flt.get("lang") or "").strip().lower()
    sort_flt = (flt.get("sort") or "").strip().lower()
    if q_txt:
        merged = [x for x in merged if q_txt in (x["title"] + " " + x["slug"]).lower()]
    if t_flt == "series":
        merged = [x for x in merged if re.search(r"season|series|episode|ep-?\d+", x["title"], re.I)]
    elif t_flt == "movie":
        merged = [x for x in merged if not re.search(r"season|full series", x["title"], re.I)]
    if l_flt:
        merged = [x for x in merged if l_flt in x["title"].lower()]
    if sort_flt == "az":
        merged.sort(key=lambda x: clean_display_title(x["title"]).lower())
    elif sort_flt == "year":
        merged.sort(key=lambda x: int((re.search(r"\b((?:19|20)\d{2})\b", x["title"]) or [0, 0])[1]), reverse=True)

    pages = max(1, math.ceil(len(merged) / 30))
    off = (max(1, page) - 1) * 30
    return merged[off:off + 30], pages

CAT_KEYWORDS = {
    "netflix": ["netflix", "[nf", "nf series", "nf web-dl", "nf-series"],
    "amazon-prime-video": ["amazon prime", "prime video", "[prime", "amzn"],
    "jiohotstar": ["jiohotstar", "hotstar", "jio cinema", "jiocinema", "disney+"],
    "hbo-max": ["hbo max", "hbo series", "[hbo", "max original"],
    "apple-tv": ["apple tv", "appletv", "atvp", "[apple"],
    "sonyliv": ["sonyliv", "sony liv"],
    "zee5": ["zee5", "[zee5"],
    "crunchyroll": ["crunchyroll", "[cr]", "anime"],
    "peacock": ["peacock", "[pco]"],
    "bollywood-movies": ["hindi", "bollywood"],
    "hollywood-movies": ["english", "dual audio"],
    "south-hindi-movies": ["south", "telugu", "tamil", "malayalam", "kannada"],
    "web-series": ["season", "series", "episode"],
    "tv-shows": ["season", "episode", "show"],
    "animated-movies": ["animation", "animated", "anime"],
    "dual-audio": ["dual audio"],
    "hindi-dubbed": ["hindi dubbed"],
    "hd-movies": ["1080p", "720p"],
    "imax": ["imax", "2160p", "4k"],
    "bluray": ["bluray", "blu-ray"],
    "true-web-dl": ["web-dl"],
}

def _origin_max_page(body):
    mx = 1
    for pm in re.findall(r'/page/(\d+)/"[^>]*>\s*(?:<[^>]+>\s*)*\d+\s*<', body or ""):
        mx = max(mx, int(pm))
    for pm in re.findall(r'class=["\'][^"\']*page-numbers[^"\']*["\'][^>]*href=["\'][^"\']*/page/(\d+)/', body or ""):
        mx = max(mx, int(pm))
    return mx

def _ott_trend_score(p, idx=0):
    t = p.get("title") or ""
    low = t.lower()
    sc = max(0, 40 - idx * 2)
    ym = re.search(r"\b(20\d{2})\b", t)
    if ym:
        yr = int(ym.group(1))
        sc += max(0, (yr - 2020) * 12)
    if re.search(r"\b(season|series|episode|ep-?\d+)\b", low):
        sc += 18
    if re.search(r"\b(4k|2160p|ds4k|imax)\b", low):
        sc += 10
    if re.search(r"\b(netflix|nf|prime|amzn|hotstar|zee5|sonyliv|apple|hbo|crunchyroll|japanese)\b", low):
        sc += 14
    if re.search(r"\b(telugu|hindi|tamil|dual audio|multi)\b", low):
        sc += 8
    return sc

def _ott_trending_list(cat, seed=None, limit=10, force=False):
    """Return deduplicated top trending items for an OTT platform from genuine platform listings."""
    if cat == "crunchyroll" and not seed:
        cr_items, _ = _crunchyroll_posts(1, force=force)
        seed = cr_items
    pool, seen = [], set()
    for x in (seed or []):
        if x["slug"] not in seen:
            seen.add(x["slug"])
            pool.append(dict(x))
    if len(pool) < 15 and cat != "crunchyroll":
        for pno in (1, 2):
            u = f"{ORIGIN}/category/{cat}/" + ("" if pno == 1 else f"page/{pno}/")
            items = parse_listing(get_page(u, 120 if pno == 1 else 600, force=force))
            if items:
                remember(items, cat)
            for x in items:
                if x["slug"] not in seen:
                    seen.add(x["slug"])
                    pool.append(dict(x))
            if len(pool) >= 24:
                break
    if not pool:
        pool = _query_posts_merged("(',' || cat || ',') LIKE ?", [f"%,{cat},%"], limit=30)
    pool = _deduplicate_posts(pool)
    scored = sorted(enumerate(pool), key=lambda kv: (-_ott_trend_score(kv[1], kv[0]), kv[0]))
    out = []
    for rank, (_, item) in enumerate(scored[:limit], 1):
        citem = dict(item)
        citem["trendingRank"] = rank
        if cat == "crunchyroll":
            citem["cleanTitle"] = True
        out.append(citem)
    return out

def _exclude_keys(posts, exclude_keys):
    if not exclude_keys:
        return posts
    return [p for p in posts if _dedup_key(p.get("title", ""), p.get("slug", "")) not in exclude_keys]

def home_posts(page=1, force=False):
    page = max(1, int(page or 1))
    # Origin homepage "/" holds the ~70 freshest releases; always sync it with 120s TTL.
    p1_raw = parse_listing(get_page(ORIGIN + "/", 120, force=force))
    if p1_raw:
        remember(p1_raw)
    p1_dedup = _deduplicate_posts(p1_raw)
    if page == 1:
        if len(p1_dedup) >= 30:
            return p1_dedup[:30]
        p2_raw = parse_listing(get_page(ORIGIN + "/page/2/", 300, force=force))
        if p2_raw:
            remember(p2_raw)
        return _deduplicate_posts(p1_dedup + p2_raw)[:30]
    page1_keys = {_dedup_key(p.get("title", ""), p.get("slug", "")) for p in p1_dedup[:30]}
    if page == 2:
        p2_raw = parse_listing(get_page(ORIGIN + "/page/2/", 300, force=force))
        if p2_raw:
            remember(p2_raw)
        cand = _deduplicate_posts(p1_dedup[30:] + p2_raw)
        cand = _exclude_keys(cand, page1_keys)
        if cand:
            return cand[:30]
    else:
        posts, seen = [], set()
        for pno in (page, page + 1):
            url = f"{ORIGIN}/page/{pno}/"
            items = parse_listing(get_page(url, 600, force=force))
            if items:
                remember(items)
            for x in items:
                if x["slug"] not in seen:
                    seen.add(x["slug"])
                    posts.append(x)
        if posts:
            ded = _exclude_keys(_deduplicate_posts(posts), page1_keys)
            if ded:
                return ded[:30]
    off = max(0, (page - 1) * 30)
    db_rows = _query_posts_merged("1=1", [], limit=45, offset=off)
    return _deduplicate_posts(db_rows)[:30]

def category_posts(cat, page=1, flt=None, force=False):
    page = max(1, int(page or 1))
    flt = flt or {}
    has_flt = any((flt.get(k) or "").strip() for k in ("type", "lang", "q", "sort"))
    if cat == "crunchyroll":
        items, pages = _crunchyroll_posts(page, flt=flt, force=force)
        if page == 1 and not has_flt:
            trank = {x["slug"]: x["trendingRank"] for x in _ott_trending_list("crunchyroll", seed=items, limit=10)}
            for it in items:
                if it["slug"] in trank:
                    it["trendingRank"] = trank[it["slug"]]
        return items, pages
    is_ott = cat in OTT_META

    if is_ott and not has_flt:
        p1 = page * 2 - 1
        p2 = page * 2
        ttl1 = 120 if page == 1 else 600
        u1 = f"{ORIGIN}/category/{cat}/" + ("" if p1 == 1 else f"page/{p1}/")
        b1 = get_page(u1, ttl1, force=force)
        posts1 = parse_listing(b1)
        origin_pages = _origin_max_page(b1)
        merged, seen_s = [], set()
        for p in posts1:
            if p["slug"] not in seen_s:
                seen_s.add(p["slug"])
                merged.append(p)
        if posts1 and (origin_pages >= p2 or len(posts1) >= 15):
            u2 = f"{ORIGIN}/category/{cat}/page/{p2}/"
            b2 = get_page(u2, 180 if page == 1 else 600, force=force)
            origin_pages = max(origin_pages, _origin_max_page(b2))
            for p in parse_listing(b2):
                if p["slug"] not in seen_s:
                    seen_s.add(p["slug"])
                    merged.append(p)
        if merged:
            remember(merged, cat)
            merged = _deduplicate_posts(merged)
            if page > 1:
                seed_p1 = parse_listing(get_page(f"{ORIGIN}/category/{cat}/", 120))
                p1_keys = {_dedup_key(x.get("title", ""), x.get("slug", "")) for x in seed_p1}
                merged = _exclude_keys(merged, p1_keys)
            pages = max(page, math.ceil(origin_pages / 2))
            tlist = _ott_trending_list(cat, seed=merged if page == 1 else None, limit=10)
            trank = {x["slug"]: x["trendingRank"] for x in tlist}
            for item in merged:
                if item["slug"] in trank:
                    item["trendingRank"] = trank[item["slug"]]
            return merged, pages
        off = max(0, (page - 1) * 30)
        tot = _count_posts_merged("(',' || cat || ',') LIKE ?", [f"%,{cat},%"])
        rows = _query_posts_merged("(',' || cat || ',') LIKE ?", [f"%,{cat},%"], limit=45, offset=off)
        if rows:
            sql_only = _deduplicate_posts(rows)[:30]
            return sql_only, max(1, math.ceil(tot / 30))

    if is_ott:
        for pno in (1, 2):
            u = f"{ORIGIN}/category/{cat}/" + ("" if pno == 1 else f"page/{pno}/")
            items = parse_listing(get_page(u, 180, force=force))
            if items:
                remember(items, cat)

    off = max(0, (page - 1) * 30)
    kws = CAT_KEYWORDS.get(cat) or [cat.replace("-movies", "").replace("-", " ")]
    clauses = ["(',' || cat || ',') LIKE ?"]
    params = [f"%,{cat},%"]
    if not is_ott:
        kw_cond = " OR ".join("(title LIKE ? OR slug LIKE ?)" for _ in kws)
        clauses.append(f"({kw_cond})")
        for k in kws:
            params.extend([f"%{k}%", f"%{k.replace(' ', '-')}%"])
    base_where = "(" + " OR ".join(clauses) + ")"

    extra_clauses = [base_where]
    extra_params = list(params)
    q_txt = (flt.get("q") or "").strip()
    if q_txt:
        extra_clauses.append("(title LIKE ? OR slug LIKE ?)")
        extra_params.extend([f"%{q_txt}%", f"%{q_txt.replace(' ', '-')}%"])
    t_flt = (flt.get("type") or "").strip().lower()
    if t_flt == "series":
        extra_clauses.append("(title LIKE '%Season%' OR title LIKE '%Series%' OR title LIKE '%Episode%' OR title LIKE '%S0%' OR title LIKE '%S1%')")
    elif t_flt == "movie":
        extra_clauses.append("(title NOT LIKE '%Season%' AND title NOT LIKE '%Full Series%')")
    l_flt = (flt.get("lang") or "").strip().lower()
    if l_flt:
        extra_clauses.append("title LIKE ?")
        extra_params.append(f"%{l_flt}%")

    where_sql = " AND ".join(extra_clauses)
    sort_flt = (flt.get("sort") or "").strip().lower()
    order_sql = "title ASC" if sort_flt == "az" else "seen DESC"

    sql_total = _count_posts_merged(where_sql, extra_params)
    if sort_flt == "year":
        rows_all = _query_posts_merged(where_sql, extra_params, limit=900)
        def _yr_key(r):
            ym = re.search(r"\b((?:19|20)\d{2})\b", r.get("title") or "")
            return int(ym.group(1)) if ym else 0
        rows_all.sort(key=_yr_key, reverse=True)
        sql_posts_raw = _deduplicate_posts(rows_all)
        sql_total = len(sql_posts_raw)
        sql_posts = sql_posts_raw[off:off + 30]
    else:
        sql_rows = _query_posts_merged(where_sql, extra_params, limit=45, offset=off, order_sql=order_sql)
        sql_posts = _deduplicate_posts(sql_rows)[:30]
    sql_pages = max(1, math.ceil(sql_total / 30)) if sql_total > 0 else 1

    if has_flt:
        if is_ott and sql_posts:
            trank = {x["slug"]: x["trendingRank"] for x in _ott_trending_list(cat, limit=10)}
            for item in sql_posts:
                if item["slug"] in trank:
                    item["trendingRank"] = trank[item["slug"]]
        return sql_posts, sql_pages

    url = f"{ORIGIN}/category/{cat}/" + ("" if page == 1 else f"page/{page}/")
    body = get_page(url, 120 if page == 1 else 600, force=force)
    origin_posts = parse_listing(body)
    origin_pages = _origin_max_page(body)

    if origin_posts:
        remember(origin_posts, cat)
        merged = _deduplicate_posts(origin_posts + sql_posts)[:30]
        return merged, max(origin_pages, sql_pages)

    return sql_posts, sql_pages

# ─────────────────────────── html ───────────────────────────
def e(s):
    return html.escape(s or "", quote=True)

def safe_json(obj):
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")

def img(u):
    return "/img?u=" + urllib.parse.quote(u, safe="") if u else "/static/blank.svg"

def head(title, desc=""):
    full_title = title if "VIVEK MOVIES" in (title or "") else f"{title} · VIVEK MOVIES"
    return f"""<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#000000">
<title>{e(full_title)}</title>
<meta name="description" content="{e(desc or 'VIVEK MOVIES — Your Cinema. Your Experience. Stream HD & 4K movies, series, anime & OTT originals.')}">
<link rel="icon" href="/static/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css?v=21">
</head><body>
<div class="vm-splash" id="vmSplash" aria-hidden="true">
  <div class="vm-splash-aura"></div>
  <div class="vm-splash-particles" id="vmSplashParticles"></div>
  <div class="vm-splash-in">
    <div class="vm-splash-mark">
      <svg viewBox="0 0 24 24" fill="none"><path d="M5 4l5.5 16h3L19 4h-3.4L12 14.5 8.4 4H5z" fill="#e50914"/><path d="M10.5 6l4 2.5-4 2.5V6z" fill="#fff"/></svg>
    </div>
    <div class="vm-splash-title">VIVEK <span>MOVIES</span></div>
    <div class="vm-splash-sub">Pure Cinema · Zero Compromise</div>
  </div>
  <button type="button" class="vm-splash-skip" id="vmSkipIntro">Skip →</button>
</div>
<script>(function(){{try{{if(sessionStorage.getItem('vm_intro_done')==='1'){{var el=document.getElementById('vmSplash');if(el)el.classList.add('hide');}}}}catch(e){{}}}})();</script>"""

def header(q="", active=""):
    ott_dd = "".join(
        f'<a href="/c/{oslug}/"><span class="vm-dd-dot" style="background:{meta[2]}"></span>{e(meta[0])}</a>'
        for oslug, meta in OTT_META.items()
    )
    nav = [
        ("/", "Home", "home"),
        ("/c/hd-movies/", "Movies", "movies"),
        ("/c/web-series/", "Series", "series"),
        ("/c/crunchyroll/", "Anime", "anime"),
    ]
    nav_html = "".join(
        f'<a href="{u}" class="{"active" if active == k else ""}">{lbl}</a>'
        for u, lbl, k in nav
    )
    return f"""
<header class="hd">
  <div class="hd-bar"><div class="wrap hd-in">
    <button type="button" class="icon-btn ham-btn" id="vmHamBtn" aria-label="Menu">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    </button>
    <a class="brand" href="/">
      <span class="bm"><svg viewBox="0 0 24 24" fill="none"><path d="M4.5 4l5.8 16h3.4L19.5 4h-3.6L12 14.8 8.1 4H4.5z" fill="#fff"/></svg></span>
      <span class="brand-name"><span>VIVEK</span><b>MOVIES</b></span>
    </a>
    <nav class="tnav">
      {nav_html}
      <div class="vm-nav-has-dd">
        <a href="/discover#ott" class="{"active" if active == "ott" else ""}">OTT ▾</a>
        <div class="vm-nav-dd">{ott_dd}<a href="/discover" style="border-top:1px solid var(--line);margin-top:4px;padding-top:8px">All Genres →</a></div>
      </div>
      <a href="/discover" class="{"active" if active == "discover" else ""}">Discover</a>
    </nav>
    <div class="hd-actions">
      <button type="button" class="icon-btn" id="vmSearchOpenBtn" aria-label="Search (Press /)" title="Search (/)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      </button>
      <button type="button" class="icon-btn" id="vmTvToggle" title="Android TV Remote Mode">TV</button>
      <a class="icon-btn" href="/profile" title="My List &amp; History">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
        <span class="badge-dot" id="vmWlCount" style="display:none">0</span>
      </a>
      <div class="vm-prof-wrap" id="vmProfWrap">
        <button type="button" class="prof-pill" id="vmProfBtn" title="Switch Profile" aria-haspopup="true">
          <span class="prof-ava" id="vmProfAva">V</span>
          <span id="vmProfName">Vivek</span>
          <span style="font-size:10px;opacity:.65">▾</span>
        </button>
        <div class="vm-prof-drop" id="vmProfDrop"></div>
      </div>
    </div>
  </div></div>
  <nav class="vm-mob-tabs" aria-label="Browse Categories">
    <a href="/" class="{"active" if active == "home" else ""}">For You</a>
    <a href="/c/hd-movies/" class="{"active" if active == "movies" else ""}">Movies</a>
    <a href="/c/web-series/" class="{"active" if active == "series" else ""}">Series</a>
    <a href="/c/crunchyroll/" class="{"active" if active == "anime" else ""}">Anime</a>
    <a href="/trending" class="{"active" if active == "trending" else ""}">Trending</a>
    <a href="/discover" class="{"active" if active == "discover" else ""}">Discover</a>
  </nav>
</header>
<div class="vm-soverlay" id="vmSearchOverlay" role="dialog" aria-modal="true" aria-label="Search VIVEK MOVIES">
  <div class="vm-soverlay-in">
    <form class="vm-sbar-row" id="vmSearchForm" action="/search" method="get" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input class="vm-sbar-input" id="vmSearchInput" type="search" name="q" value="{e(q)}" placeholder="Search movies, series, anime, actors, OTT…" autocomplete="off">
      <button type="button" class="vm-sbar-close" id="vmSearchCloseBtn" aria-label="Close Search">✕</button>
    </form>
    <div class="vm-soverlay-body" id="vmSearchOverlayBody"></div>
  </div>
</div>
<div class="vm-drawer" id="vmDrawer">
  <div class="vm-drawer-bg js-drawer-close"></div>
  <nav class="vm-drawer-panel">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 6px 14px;border-bottom:1px solid var(--line);margin-bottom:8px">
      <span class="brand-name"><span>VIVEK</span><b>MOVIES</b></span>
      <button type="button" class="icon-btn js-drawer-close" aria-label="Close">✕</button>
    </div>
    <a href="/">Home</a>
    <a href="/c/hd-movies/">Movies</a>
    <a href="/c/web-series/">Series</a>
    <a href="/c/crunchyroll/">Anime</a>
    <a href="/trending">Trending Now</a>
    <a href="/discover#ott" class="js-drawer-close">OTT Platforms</a>
    <a href="/discover">Discover</a>
    <a href="/profile">Profile &amp; My List</a>
    <a href="/app" style="color:var(--acc)">Android Mobile &amp; TV App</a>
  </nav>
</div>"""

def footer():
    return """
<footer class="ft"><div class="wrap">
  <div class="ft-grid">
    <div>
      <div class="brand-name" style="font-size:20px"><span>VIVEK</span><b>MOVIES</b></div>
      <p style="margin:8px 0 0;color:var(--faint);font-size:12.5px;max-width:36ch;line-height:1.65">Pure cinema across Web, Android Mobile, and Android TV.</p>
    </div>
    <div class="ft-col"><h4>Browse</h4><div class="ft-links">
      <a href="/">Home</a><a href="/c/hd-movies/">Movies</a><a href="/c/web-series/">Series</a><a href="/trending">Trending</a><a href="/discover">Discover</a>
    </div></div>
    <div class="ft-col"><h4>Destinations</h4><div class="ft-links">
      <a href="/c/netflix/">Netflix</a><a href="/c/amazon-prime-video/">Prime Video</a><a href="/c/jiohotstar/">JioHotstar</a><a href="/c/hbo-max/">HBO Max</a><a href="/c/crunchyroll/">Crunchyroll</a>
    </div></div>
    <div class="ft-col"><h4>Experience</h4><div class="ft-links">
      <a href="/app">Android &amp; TV APK</a><a href="/profile">Profiles &amp; Preferences</a><a href="/info/about">About</a><a href="/info/help">Playback FAQ</a>
    </div></div>
  </div>
  <div class="fbtm">
    <span>© <span id="yr"></span> VIVEK MOVIES</span>
    <span>Desktop · Mobile Web · Android · Android TV</span>
  </div>
</div></footer>
<nav class="vm-bnav" aria-label="Mobile Navigation">
  <a href="/"><span>⌂</span>Home</a>
  <button type="button" id="vmMobSearchBtn"><span>🔍</span>Search</button>
  <a href="/discover#ott"><span>◈</span>OTT</a>
  <a href="/discover"><span>◎</span>Discover</a>
  <a href="/profile"><span>👤</span>Profile</a>
</nav>
<button type="button" class="vm-top-btn" id="vmTopBtn" aria-label="Back to top">↑</button>
<script>document.getElementById('yr').textContent=new Date().getFullYear();</script>
<script src="/static/app.js?v=21"></script>
</body></html>"""

def badge(p):
    t = p["title"]
    q = ""
    for cand in ("4K", "1080p", "720p", "480p", "HDTC", "WEB-DL", "BluRay", "HDRip"):
        if re.search(re.escape(cand), t, re.I):
            q = cand.upper().replace("WEB-DL", "WEB")
            break
    return q

def card(p):
    slug = p["slug"]
    title = p["title"]
    clean_t = clean_display_title(title)
    yr = _extract_year(title)
    poster = p.get("poster", "")
    return f"""<div class="card" data-slug="{e(slug)}" data-title="{e(title)}" data-poster="{e(poster)}">
  <a href="/m/{e(slug)}/" title="{e(clean_t)}">
    <div class="poster"><img src="{img(poster)}" alt="{e(clean_t)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'"><span class="pl">▶</span></div>
    <h3>{e(clean_t)}</h3>
    {f'<div class="vm-card-sub">{e(yr)}</div>' if yr else ''}
  </a>
  <div class="vm-card-acts">
    <button type="button" class="vm-mini-btn js-preview" title="More Info" data-slug="{e(slug)}">✦</button>
    <button type="button" class="vm-mini-btn js-wl" title="My List" data-slug="{e(slug)}">+</button>
  </div>
</div>"""

def grid(posts):
    return '<div class="grid">' + "".join(card(p) for p in posts) + "</div>" if posts else \
        '<div class="empty"><h3>Nothing found</h3><p>Try another spelling or browse a genre or OTT platform.</p><a class="btn watch" href="/discover">Explore Discover</a></div>'

OTT_META = {
    "netflix": ("Netflix", "N", "#e50914", "Global Originals, Series & Cinema"),
    "amazon-prime-video": ("Prime Video", "PV", "#00a8e1", "Blockbusters, Indian Originals & More"),
    "jiohotstar": ("JioHotstar", "JH", "#3b82f6", "Disney, Marvel, Sports & Indian Hits"),
    "hbo-max": ("HBO Max", "MAX", "#8b5cf6", "Prestige Drama & Warner Bros"),
    "apple-tv": ("Apple TV+", "tv+", "#e5e7eb", "4K HDR Sci-Fi & Award Originals"),
    "sonyliv": ("SonyLIV", "LIV", "#f59e0b", "Indian Crime Thrillers & Originals"),
    "zee5": ("ZEE5", "Z5", "#a855f7", "Regional & Hindi Blockbusters"),
    "crunchyroll": ("Crunchyroll", "CR", "#f47521", "Subbed & Dubbed Anime Universe"),
    "peacock": ("Peacock", "PC", "#22c55e", "Universal Cinema & TV Hits"),
}

def _page_href(base, page_num, qs_tail=""):
    is_query = "?" in base
    u = f"{base}{page_num}" if is_query else f"{base}{page_num}/"
    if qs_tail:
        u += ("&" if "?" in u else "?") + qs_tail
    return u

def listing(posts, title, sub="", base="", page=1, pages=999, filters=False, q="", active="", cat="", flt=None):
    flt = flt or {}
    tail_parts = []
    if cat:
        for k in ("q", "type", "lang", "sort"):
            v = (flt.get(k) or "").strip()
            if v:
                tail_parts.append(f"{k}={urllib.parse.quote(v)}")
    qs_tail = "&".join(tail_parts)

    prev = f'<a class="pg" href="{e(_page_href(base, page - 1, qs_tail))}">← Prev</a>' if page > 1 else '<span class="pg off">← Prev</span>'
    nxt = f'<a class="pg" href="{e(_page_href(base, page + 1, qs_tail))}">Next →</a>' if page < pages else '<span class="pg off">Next →</span>'

    nums = ""
    if pages > 1:
        win = []
        lo, hi = max(1, page - 2), min(pages, page + 2)
        if lo > 1:
            win.append(1)
            if lo > 2:
                win.append("…")
        win.extend(range(lo, hi + 1))
        if hi < pages:
            if hi < pages - 1:
                win.append("…")
            win.append(pages)
        for item in win:
            if item == "…":
                nums += '<span class="pgn">…</span>'
            elif item == page:
                nums += f'<span class="pg active">{item}</span>'
            else:
                nums += f'<a class="pg num" href="{e(_page_href(base, item, qs_tail))}">{item}</a>'

    load_more = ""
    if cat and page < pages:
        load_more = f'<div style="text-align:center;margin-top:8px"><button type="button" class="btn glass" id="vmLoadMoreBtn" data-infinite="1" data-cat="{e(cat)}" data-page="{page}" data-pages="{pages}" data-qs="{e(qs_tail)}">Load More {e(title)} ({page}/{pages}) ↓</button></div>'

    nav = f'<div class="pager">{prev}{nums}{nxt}<span class="pgn">Page {page} of {pages}</span></div>{load_more}' if pages > 1 else ""

    fbar = ""
    if filters:
        fbar = """<div class="vm-filters" id="vmSearchFilters">
          <select class="vm-select" id="vmFiltQual"><option value="">All Qualities</option><option value="4k">4K / 2160p</option><option value="1080p">1080p Full HD</option><option value="720p">720p HD</option><option value="web">WEB-DL / WEBRip</option><option value="bluray">BluRay</option></select>
          <select class="vm-select" id="vmFiltType"><option value="">All Types</option><option value="movie">Movies</option><option value="series">TV / Web Series</option></select>
          <select class="vm-select" id="vmFiltLang"><option value="">All Languages</option><option value="hindi">Hindi</option><option value="telugu">Telugu</option><option value="tamil">Tamil</option><option value="english">English</option><option value="dual">Dual Audio</option></select>
          <select class="vm-select" id="vmFiltSort"><option value="rel">Sort: Relevance</option><option value="year">Sort: Latest Year</option><option value="az">Sort: Title A-Z</option></select>
        </div>"""
    elif cat:
        tq = (flt.get("q") or "").strip()
        tt = (flt.get("type") or "").strip().lower()
        tl = (flt.get("lang") or "").strip().lower()
        ts = (flt.get("sort") or "").strip().lower()
        fbar = f"""<form class="vm-filters" method="get" action="/c/{e(cat)}/">
          <input class="vm-select" type="search" name="q" value="{e(tq)}" placeholder="Filter inside {e(title)}…" style="min-width:190px;flex:1">
          <select class="vm-select" name="type">
            <option value="">All Formats</option>
            <option value="movie" {"selected" if tt=="movie" else ""}>Movies</option>
            <option value="series" {"selected" if tt=="series" else ""}>TV &amp; Web Series</option>
          </select>
          <select class="vm-select" name="lang">
            <option value="">All Languages</option>
            <option value="hindi" {"selected" if tl=="hindi" else ""}>Hindi</option>
            <option value="telugu" {"selected" if tl=="telugu" else ""}>Telugu</option>
            <option value="tamil" {"selected" if tl=="tamil" else ""}>Tamil</option>
            <option value="english" {"selected" if tl=="english" else ""}>English</option>
            <option value="dual audio" {"selected" if tl=="dual audio" else ""}>Dual Audio</option>
          </select>
          <select class="vm-select" name="sort">
            <option value="">Sort: Latest</option>
            <option value="year" {"selected" if ts=="year" else ""}>Sort: Release Year</option>
            <option value="az" {"selected" if ts=="az" else ""}>Sort: Title A-Z</option>
          </select>
          <button type="submit" class="btn watch sm">Apply</button>
          {f'<a class="btn glass sm" href="/c/{e(cat)}/">Reset</a>' if qs_tail else ""}
        </form>"""

    ott_banner = ""
    ott_trend_sec = ""
    show_grid = True
    if cat in OTT_META:
        oname, mono, col, otag = OTT_META[cat]
        _ott_pills_map = {
            "netflix": [("All", ""), ("Movies", "?type=movie"), ("Series", "?type=series"), ("Hindi", "?lang=hindi"), ("Telugu", "?lang=telugu"), ("4K UHD", "?q=4k"), ("View Catalog", "?sort=latest")],
            "amazon-prime-video": [("All", ""), ("Movies", "?type=movie"), ("TV Shows", "?type=series"), ("Telugu", "?lang=telugu"), ("Hindi", "?lang=hindi"), ("Dual Audio", "?lang=dual+audio"), ("View Catalog", "?sort=latest")],
            "jiohotstar": [("All", ""), ("Movies", "?type=movie"), ("Web Series", "?type=series"), ("Action", "?q=action"), ("Drama", "?q=drama"), ("Sports", "?q=ipl"), ("View Catalog", "?sort=latest")],
            "zee5": [("All", ""), ("Hindi", "?lang=hindi"), ("Telugu", "?lang=telugu"), ("Tamil", "?lang=tamil"), ("Malayalam", "?lang=malayalam"), ("Kannada", "?lang=kannada"), ("Series", "?type=series"), ("View Catalog", "?sort=latest")],
            "sonyliv": [("All", ""), ("Originals & Series", "?type=series"), ("Movies", "?type=movie"), ("Hindi", "?lang=hindi"), ("Telugu", "?lang=telugu"), ("Sports", "?q=sport"), ("View Catalog", "?sort=latest")],
            "peacock": [("All", ""), ("Movies", "?type=movie"), ("Series", "?type=series"), ("Comedy", "?q=comedy"), ("Drama", "?q=drama"), ("View Catalog", "?sort=latest")],
            "hbo-max": [("All", ""), ("Prestige Drama", "?q=drama"), ("Series", "?type=series"), ("Movies", "?type=movie"), ("Documentary", "?q=documentary"), ("View Catalog", "?sort=latest")],
            "apple-tv": [("All", ""), ("Apple Originals", "?q=4k"), ("Series", "?type=series"), ("Movies", "?type=movie"), ("Sci-Fi", "?q=sci-fi"), ("View Catalog", "?sort=latest")],
            "crunchyroll": [("All Anime", ""), ("Anime Series", "?type=series"), ("Anime Movies", "?type=movie"), ("Action", "?q=demon"), ("Fantasy", "?q=ghibli"), ("Hindi Dubbed", "?lang=hindi"), ("View Catalog", "?sort=latest")],
        }
        pills_list = _ott_pills_map.get(cat, [("All", ""), ("Movies", "?type=movie"), ("Series", "?type=series"), ("View Catalog", "?sort=latest")])
        quick_pills = '<div class="vm-ott-filterbar">' + "".join(
            f'<a class="vm-ott-pill" href="/c/{e(cat)}/{qs_p}">{e(lbl)}</a>' for lbl, qs_p in pills_list
        ) + "</div>"
        feat = posts[0] if posts else None
        feat_bg = img(feat.get("poster", "")) if feat else ""
        feat_title = clean_display_title(feat["title"]) if feat else oname
        feat_cta = (
            f'<div class="vm-hero-actions" style="margin-top:14px">'
            f'<a class="btn ott-cta" href="/watch/{e(feat["slug"])}">▶ Watch {e(feat_title[:24])}</a>'
            f'<a class="btn glass" href="/m/{e(feat["slug"])}/">More Info</a></div>'
            if feat else ""
        )
        ott_banner = f"""<section class="vm-ott-hero" style="--ott-c:{col}">
          {f'<div class="vm-ott-hero-bg" style="background-image:url({repr(feat_bg)})"></div>' if feat_bg else ''}
          <div class="vm-ott-hero-scrim"></div>
          <div class="vm-ott-hero-in">
            <div class="vm-ott-eyebrow">{e(mono)} · {e(oname)} Destination</div>
            <h1 class="vm-ott-title">{e(oname)}</h1>
            <p class="vm-ott-sub">{e(otag)}</p>
            {feat_cta}
            {quick_pills}
          </div>
        </section>"""
        if page == 1 and not qs_tail:
            show_grid = False
            t_items = _ott_trending_list(cat, seed=posts, limit=10)
            t_sec = ""
            if t_items:
                t_cards = "".join(
                    (lambda sp, y: f"""<article class="vm-trend-card" data-slug="{e(it['slug'])}" data-title="{e(it['title'])}" data-poster="{e(it.get('poster',''))}">
                      <span class="vm-rank">{idx}</span>
                      <a href="/m/{e(it['slug'])}/" title="{e(sp['cleanTitle'])}">
                        <div class="poster"><img src="{img(it.get('poster',''))}" alt="{e(sp['cleanTitle'])}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'"><span class="pl">▶</span></div>
                        <h3>{e(sp['cleanTitle'])}</h3>
                        {f'<div class="vm-card-sub">{e(y)}</div>' if y else ''}
                      </a>
                      <div class="vm-card-acts">
                        <button type="button" class="vm-mini-btn js-preview" title="More Info" data-slug="{e(it['slug'])}">ⓘ</button>
                        <button type="button" class="vm-mini-btn js-wl" data-slug="{e(it['slug'])}" title="My List">+</button>
                      </div>
                    </article>""")(_extract_movie_specs(it['title']), _extract_year(it['title']))
                    for idx, it in enumerate(t_items, 1)
                )
                t_sec = f"""<section class="vm-sec" style="margin-top:24px">
                  <div class="vm-sec-hd"><div><div class="vm-sec-kicker" style="color:{col}">Trending Charts</div><h2 class="vm-sec-h">Top 10 on {e(oname)}</h2></div></div>
                  <div class="vm-trend-rail" id="vmTrendRail">{t_cards}</div>
                </section>"""
            latest_cards = "".join(card(p) for p in posts[:18])
            latest_sec = f"""<section class="vm-sec">
              <div class="vm-sec-hd"><div><div class="vm-sec-kicker" style="color:{col}">Verified {e(oname)}</div><h2 class="vm-sec-h">New &amp; Featured</h2></div><a class="vm-sec-link" href="/c/{e(cat)}/?sort=latest">Full Catalog ({pages}p) →</a></div>
              <div class="vm-rail-wrap"><button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button><div class="vm-carousel">{latest_cards}</div><button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button></div>
            </section>"""
            ott_trend_sec = f"""{t_sec}{latest_sec}<div id="vmOttShelves" data-ott="{e(cat)}">
              <section class="vm-sec" data-url="/api/category/{e(cat)}?type=movie&page=1">
                <div class="vm-sec-hd"><div><h2 class="vm-sec-h">{e(oname)} Movies</h2></div><a class="vm-sec-link" href="/c/{e(cat)}/?type=movie">See All →</a></div>
                <div class="vm-rail-wrap"><button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button><div class="vm-carousel"><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div></div><button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button></div>
              </section>
              <section class="vm-sec" data-url="/api/category/{e(cat)}?type=series&page=1">
                <div class="vm-sec-hd"><div><h2 class="vm-sec-h">{e(oname)} Series</h2></div><a class="vm-sec-link" href="/c/{e(cat)}/?type=series">See All →</a></div>
                <div class="vm-rail-wrap"><button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button><div class="vm-carousel"><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div><div class="vm-skel"></div></div><button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button></div>
              </section>
            </div>
            <div style="margin:34px 0 8px;display:flex;justify-content:center">
              <a class="btn glass" href="/c/{e(cat)}/?sort=latest">Browse All Verified {e(oname)} Releases →</a>
            </div>"""
    if ott_banner:
        main_cls = f"vm-ott-page vm-ott-{e(cat)}"
        body_inner = f"""{ott_banner}<div class="wrap" style="padding-bottom:48px">{ott_trend_sec}{(fbar + grid(posts) + nav) if show_grid else ""}</div>"""
        return head(title) + header(q=q, active="ott") + f'<main class="{main_cls}">{body_inner}</main>' + footer()
    hdr_block = f'<div class="ph"><h1>{e(title)}</h1>{f"<p class=sub>{e(sub)}</p>" if sub else ""}</div>'
    return head(title) + header(q=q, active=active) + f"""
<main class="wrap">
  {hdr_block}
  {fbar if show_grid else ""}{grid(posts) if show_grid else ""}{nav if show_grid else ""}
</main>""" + footer()

def clean_display_title(raw):
    s = (raw or "").split("|")[0]
    s = re.sub(r"\[[^\]]*\]|\((?:19|20)\d{2}\)", " ", s)
    s = re.sub(r"(?i)\b(DS4K|WEB-?DL|WEBRip|Blu-?Ray|HDRip|HDTC|DVDRip|PreDVD|TRUE|UNCUT|UNRATED|EXTENDED|REMASTERED|IMAX|HDR10\+?|Dolby Vision|x264|x265|HEVC|10bit|DDP?\s*5\.1|DD\s*2\.0|AAC|ESubs?|MSubs?|Full Movie|Full Series|Full Event|Complete|Multi\s*Audio|Dual\s*Audio|Hindi Dubbed|UnOfficial|HQ\s*Dub|2160p|4K|1080p|720p|480p|360p|HDR|HQ|HD)\b", " ", s)
    s = re.sub(r"(?i)Exclusively on.*$", " ", s)
    s = re.sub(r"(?i)[-–:\s]+(Action|Comedy|Crime|Drama|Horror|Mystery|Thriller|Sci-Fi|Romance|Fantasy|Adventure)(\/.*)?$", " ", s)
    s = re.sub(r"\s+&\s+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" -–:.,&")
    return s or (raw or "")

def _extract_year(raw, extra=""):
    m = re.search(r"\b((?:19|20)\d{2})\b", f"{extra or ''} {raw or ''}")
    return m.group(1) if m else ""

_imdb_rating_cache = {}
_imdb_rating_lock = threading.Lock()
def _imdb_rating(imdb_url, is_series=False, plot=""):
    if plot:
        pm = re.search(r"(?:IMDb|Rating)\s*[:\-–]?\s*([0-9](?:\.[0-9])?)\s*(?:/\s*10)?", plot, re.I)
        if pm:
            val = float(pm.group(1))
            if 1.0 <= val <= 10.0:
                return f"{val:.1f}"
    m = re.search(r"(tt\d{6,10})", imdb_url or "")
    if not m:
        return ""
    tt = m.group(1)
    with _imdb_rating_lock:
        hit = _imdb_rating_cache.get(tt)
    if hit and time.time() - hit[0] < 86400:
        return hit[1]
    rating = ""
    for kind in (("series", "movie") if is_series else ("movie", "series")):
        try:
            req = urllib.request.Request(f"https://v3-cinemeta.strem.io/meta/{kind}/{tt}.json", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=1.4) as r:
                j = json.loads(r.read(65536).decode("utf-8", "ignore"))
                rv = str(((j.get("meta") or {}).get("imdbRating")) or "").strip()
                if re.match(r"^\d(?:\.\d)?$", rv):
                    rating = rv
                    break
        except Exception:
            pass
    with _imdb_rating_lock:
        if len(_imdb_rating_cache) > 512:
            _imdb_rating_cache.clear()
        _imdb_rating_cache[tt] = (time.time(), rating)
    return rating

def _extract_movie_specs(title, language="", quality="", downloads=None):
    clean_t = clean_display_title(title)
    yr = _extract_year(title)
    dl_txt = " ".join((x.get("q", "") + " " + x.get("label", "")) for x in (downloads or []))
    lang_txt = " ".join(x for x in (title or "", language or "", dl_txt) if x)
    ah = _audio_hints_from_text(lang_txt)
    langs = list(ah.get("languages") or [])
    qual_src = f"{title or ''} {quality or ''} {dl_txt}"
    quals = []
    for pat, lbl in (
        (r"\b(?:4K|2160p|DS4K)\b", "4K"),
        (r"\b1080p\b", "1080p"),
        (r"\b720p\b", "720p"),
        (r"\b480p\b", "480p"),
        (r"\b360p\b", "360p"),
        (r"\bHDR10\+?\b", "HDR"),
        (r"\bDolby Vision\b", "Dolby Vision"),
        (r"\bIMAX\b", "IMAX"),
        (r"\bBlu-?Ray\b", "BluRay"),
        (r"\bWEB-?DL\b", "WEB-DL"),
    ):
        if re.search(pat, qual_src, re.I) and lbl not in quals:
            quals.append(lbl)
    return {
        "cleanTitle": clean_t,
        "year": yr,
        "languages": langs,
        "qualities": quals,
        "audioFormat": ah.get("codec") or "",
    }

def _enrich_hero_items(posts):
    hero, seen = [], set()
    try:
        with db_lock, db() as c:
            rows = c.execute("SELECT slug,body FROM details WHERE body LIKE '%\"trailer\": \"http%' ORDER BY ts DESC LIMIT 4").fetchall()
        for slug, body in rows:
            try:
                d = json.loads(body)
                if d.get("trailer") and slug not in seen:
                    seen.add(slug)
                    it = api_item({"slug": slug, "title": d.get("title", slug), "poster": d.get("poster", ""), "language": d.get("language", ""), "quality": d.get("quality", "")})
                    it.update({
                        "trailer": d.get("trailer", ""),
                        "plot": d.get("plot", ""),
                        "year": d.get("year") or it.get("year", ""),
                        "genre": d.get("genre", ""),
                        "language": d.get("language", ""),
                        "quality": d.get("quality", ""),
                        "type": d.get("season") or "Movie",
                        "screenshots": d.get("shots", []),
                    })
                    hero.append(it)
            except Exception:
                pass
    except Exception:
        pass
    for p in posts:
        if p["slug"] not in seen and len(hero) < 8:
            seen.add(p["slug"])
            hero.append(api_item(p))
    return hero[:8]

def home_page(posts):
    hero_items = _enrich_hero_items(posts)
    first = hero_items[0] if hero_items else {"title": "VIVEK MOVIES", "poster": ""}
    first_specs = _extract_movie_specs(first.get("title", "VIVEK MOVIES"), first.get("language", ""), first.get("quality", ""))
    first_title = first.get("cleanTitle") or first_specs["cleanTitle"]
    first_yr = str(first.get("year") or first_specs["year"] or "")
    first_langs = " · ".join(first_specs["languages"][:3])
    first_sub = " · ".join(x for x in (first_yr, first.get("genre", ""), first_langs) if x)
    first_bg = img((first.get("screenshots") or [None])[0] or first.get("poster", ""))
    ott_portals = "".join(
        f'<a class="vm-ott-portal" style="--ott-c:{meta[2]}" href="/c/{oslug}/">'
        f'<span class="vm-ott-badge">{e(meta[1])}</span>'
        f'<span style="min-width:0"><strong>{e(meta[0])}</strong><small>{e(meta[3])}</small></span></a>'
        for oslug, meta in OTT_META.items()
    )
    return head("VIVEK MOVIES — Pure Cinema") + header(active="home") + f"""
<section class="vm-hero" id="vmHero">
  <div class="vm-hero-bg" id="vmHeroBg" style="background-image:url('{first_bg}')"></div>
  <div class="vm-hero-video" id="vmHeroVideo"></div>
  <div class="vm-hero-scrim"></div>
  <div class="vm-hero-in">
    <div class="vm-hero-content" id="vmHeroGlass">
      <div class="vm-hero-kicker"><span class="dot"></span> Featured Premiere</div>
      <h1 class="vm-hero-title" id="vmHeroTitle">{e(first_title)}</h1>
      <div class="vm-hero-meta" id="vmHeroMeta">{e(first_sub)}</div>
      <p class="vm-hero-desc" id="vmHeroDesc">{e(first.get('plot') or 'Stream cinema, web series, and anime with calibrated sound and instant quality switching.')}</p>
      <div class="vm-hero-actions" id="vmHeroActs">
        <a class="btn stark" href="/watch/{e(first.get('slug',''))}">▶ Watch Now</a>
        <a class="btn glass" href="/m/{e(first.get('slug',''))}/">More Info</a>
        <button type="button" class="icon-btn js-wl" data-slug="{e(first.get('slug',''))}" title="Add to My List">+</button>
      </div>
    </div>
    <div class="vm-hero-ctrl">
      <button type="button" class="icon-btn" id="vmHeroMuteBtn" title="Toggle Trailer Audio" aria-label="Toggle Trailer Audio" style="display:none">🔇</button>
      <div class="vm-dots" id="vmHeroDots"></div>
      <button type="button" class="icon-btn" id="vmHeroPrevBtn" aria-label="Previous">‹</button>
      <button type="button" class="icon-btn" id="vmHeroNextBtn" aria-label="Next">›</button>
    </div>
  </div>
</section>

<main class="wrap vm-home-main">
  <section class="vm-sec" id="vmContinueSec" style="display:none">
    <div class="vm-sec-hd"><div><h2 class="vm-sec-h">Continue Watching</h2></div><a class="vm-sec-link" href="/profile">History →</a></div>
    <div class="vm-rail-wrap">
      <button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button>
      <div class="vm-carousel vm-rail-wide" id="vmContinueRail"></div>
      <button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button>
    </div>
  </section>

  <section class="vm-sec" id="trending">
    <div class="vm-sec-hd">
      <div><h2 class="vm-sec-h">Trending Now</h2></div>
      <div class="vm-tabs" id="vmTrendTabs"></div>
    </div>
    <div class="vm-trend-rail" id="vmTrendRail"></div>
  </section>

  <div id="vmCarouselsPre"></div>

  <section class="vm-sec">
    <div class="vm-sec-hd">
      <div><h2 class="vm-sec-h">Latest Releases</h2></div>
      <a class="vm-sec-link" href="/page/2/">View Catalog →</a>
    </div>
    <div class="vm-rail-wrap">
      <button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button>
      <div class="vm-carousel">{"".join(card(p) for p in posts[:18])}</div>
      <button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button>
    </div>
  </section>

  <div id="vmCarouselsMid"></div>

  <section class="vm-sec" id="ott-hub">
    <div class="vm-sec-hd">
      <div><div class="vm-sec-kicker">Destinations</div><h2 class="vm-sec-h">Explore by OTT Platform</h2></div>
      <a class="vm-sec-link" href="/discover#ott">All Platforms →</a>
    </div>
    <div class="vm-ott-strip" id="vmOttShowcase">{ott_portals}</div>
  </section>

  <div id="vmCarouselsPost"></div>
</main>
<script>window.__VM_HOME__={safe_json(hero_items)};</script>""" + footer()

def trending_page():
    return head("Trending Now") + header(active="trending") + """
<main class="wrap">
  <div class="ph"><h1>Trending Now</h1><p class="sub">Top movies, series, anime and OTT charts updated from the catalog.</p></div>
  <section class="vm-sec" style="margin-top:8px">
    <div class="vm-sec-hd"><div class="vm-tabs" id="vmTrendTabs"></div></div>
    <div class="vm-trend-rail vm-trend-grid" id="vmTrendRail"></div>
  </section>
</main>""" + footer()

_CURATED_COLLECTIONS = [
    ("action-movies", "Action & Adrenaline", "High-octane blockbusters & stunts", "#e50914"),
    ("thriller", "Edge-of-Seat Thrillers", "Suspense, espionage & mystery", "#f59e0b"),
    ("sci-fi", "Sci-Fi & Futures", "Space epics, time loops & AI", "#38bdf8"),
    ("crime", "Crime & Noir", "Heists, syndicates & investigations", "#a855f7"),
    ("horror-movies", "Dark Horror", "Supernatural & psychological chills", "#dc2626"),
    ("comedy-movies", "Comedy & Feel-Good", "Lighthearted laughs & capers", "#10b981"),
    ("romantic-movies", "Romance & Drama", "Emotional cinema & love stories", "#ec4899"),
    ("animated-movies", "Anime & Animation", "Studio features & dubbed anime", "#f47521"),
    ("bollywood-movies", "Bollywood Cinema", "Hindi hits & acclaimed Indian films", "#f5b942"),
    ("south-hindi-movies", "South Indian Cinema", "Telugu, Tamil, Malayalam & Kannada", "#fb7185"),
    ("hollywood-movies", "Hollywood Studio", "Global theatrical blockbusters", "#60a5fa"),
    ("imax", "4K & IMAX Masters", "Reference BluRay & Ultra HD prints", "#e2e8f0"),
]

def _otts_for_slug(slug):
    """Return genuinely indexed OTT platforms for a movie/series from merged posts.cat (never guessed)."""
    out, seen_o = [], set()
    try:
        rows = []
        with db_lock:
            if LIVE_DB != DB:
                try:
                    with live_db() as lc:
                        r1 = lc.execute("SELECT cat FROM posts WHERE slug=?", (slug,)).fetchone()
                        if r1 and r1[0]:
                            rows.append(r1[0])
                except Exception:
                    pass
            with db() as c:
                r2 = c.execute("SELECT cat FROM posts WHERE slug=?", (slug,)).fetchone()
                if r2 and r2[0]:
                    rows.append(r2[0])
        for raw_cat in rows:
            for k in [x.strip().lower() for x in str(raw_cat).split(",") if x.strip()]:
                if k in OTT_META and k not in seen_o:
                    seen_o.add(k)
                    out.append((k, OTT_META[k]))
    except Exception:
        pass
    return out

def discover_page():
    col_cards = "".join(
        f'<a class="vm-col-card" style="--col-c:{col}" href="/c/{s}/">'
        f'<span class="vm-col-bar"></span><b>{e(title)}</b><span>{e(sub)}</span></a>'
        for s, title, sub, col in _CURATED_COLLECTIONS
    )
    ott_portals = "".join(
        f'<a class="vm-ott-portal" style="--ott-c:{meta[2]}" href="/c/{oslug}/">'
        f'<span class="vm-ott-badge">{e(meta[1])}</span>'
        f'<span style="min-width:0"><strong>{e(meta[0])}</strong><small>{e(meta[3])}</small></span></a>'
        for oslug, meta in OTT_META.items()
    )
    return head("Discover & Collections") + header(active="discover") + f"""
<main class="wrap" style="padding-bottom:48px">
  <div class="ph"><h1>Discover Cinema</h1><p class="sub">Curated editorial shelves, OTT destinations &amp; regional cinema.</p></div>
  <section class="vm-sec" id="ott" style="margin-top:8px">
    <div class="vm-sec-hd"><div><div class="vm-sec-kicker">Destinations</div><h2 class="vm-sec-h">OTT Platforms</h2></div></div>
    <div class="vm-ott-strip" id="vmDiscOtt">{ott_portals}</div>
  </section>
  <section class="vm-sec">
    <div class="vm-sec-hd"><div><div class="vm-sec-kicker">Editorial Collections</div><h2 class="vm-sec-h">Browse by Mood &amp; Genre</h2></div></div>
    <div class="vm-grid-cards">{col_cards}</div>
  </section>
</main>""" + footer()

def profile_page():
    return head("My List & Profiles") + header(active="profile") + """
<main class="wrap" id="vmProfilePage"></main>""" + footer()

def info_page(slug):
    copy = {
        "about": ("About VIVEK MOVIES", "VIVEK MOVIES — Your Cinema. Your Experience. A refined cinematic OTT platform for effortless discovery, smooth adaptive streaming, and multi-audio playback."),
        "contact": ("Contact", "Need help with playback, alternate mirrors, or feedback? Use Discover & Search to find other quality sources or switch streams directly inside the player."),
        "privacy": ("Privacy Policy", "Your profiles, My List, Continue Watching progress, and subtitle preferences stay securely in your browser storage."),
        "terms": ("Terms of Use", "VIVEK MOVIES indexes external media links provided by upstream hosts."),
        "help": ("Help & Playback FAQ", "Press CC for Subtitles On/Off, ♪ Audio to switch tracks, or Space/F/J/L for keyboard shortcuts. Swipe left for brightness and right for volume on mobile."),
    }
    title, desc = copy.get(slug, ("Information", "VIVEK MOVIES platform information."))
    return head(title) + header() + f"""
<main class="wrap"><div class="ph"><h1>{e(title)}</h1></div>
<div class="vm-surface"><p style="margin:0;color:#d6daea;max-width:72ch;line-height:1.75">{e(desc)}</p>
<div class="actions"><a class="btn watch" href="/">Back to Home</a><a class="btn glass" href="/discover">Discover</a></div></div></main>""" + footer()

def detail_page(d):
    rows = ""
    slug_q = urllib.parse.quote(d["slug"])
    raw_title = d.get("title") or d["slug"]
    specs = _extract_movie_specs(raw_title, d.get("language", ""), d.get("quality", ""), d.get("downloads"))
    clean_t = specs["cleanTitle"]
    yr = str(d.get("year") or specs["year"] or "")
    eps = d.get("episodes") or []
    imdb_r = _imdb_rating(d.get("imdb", ""), is_series=bool(d.get("season") or eps), plot=d.get("plot", ""))
    if eps:
        for x in eps:
            rows += f"""<div class="dlrow"><span class="qi">EP {x['n']}</span>
  <span class="nm">{e(x['label'])}</span>
  <div class="dl-acts"><a class="go w" href="/watch/{slug_q}?ep={x['n']}">▶ Watch</a>
  <a class="go" href="/dl/{slug_q}?ep={x['n']}">Download ↓</a></div></div>"""
        head_txt = "Episodes — Stream &amp; Download"
    else:
        head_txt = "Available Versions &amp; Downloads"
    for i, x in enumerate(d["downloads"] if not eps else []):
        size = f'<span class="sz">{e(x["size"])}</span>' if x["size"] else ""
        rows += f"""<div class="dlrow">
  <span class="qi">{e(x['q'].upper())}</span><span class="nm">{e(x['label'])}</span>{size}
  <div class="dl-acts"><a class="go w" href="/watch/{slug_q}">▶ Watch</a>
  <a class="go" href="/dl/{slug_q}?i={i}">Download ↓</a></div></div>"""
    if not rows:
        rows = '<div class="empty sm"><p>No separate download versions listed — use Watch Now or explore similar titles below.</p></div>'

    meta_items = []
    if yr:
        meta_items.append(f'<span class="vm-yr-badge">{e(yr)}</span>')
    if imdb_r:
        imdb_href = e(d["imdb"]) if d.get("imdb") else "#"
        meta_items.append(f'<a class="vm-imdb-pill" href="{imdb_href}" target="_blank" rel="noopener nofollow">★ <b>{e(imdb_r)}</b><span>IMDb</span></a>')
    elif d.get("imdb"):
        meta_items.append(f'<a class="vm-imdb-pill" href="{e(d["imdb"])}" target="_blank" rel="noopener nofollow">★ <span>IMDb</span> ↗</a>')
    if d.get("season"):
        meta_items.append(f'<span class="pill">{e(d["season"])}</span>')
    if d.get("genre"):
        meta_items.append(f'<span class="pill">{e(d["genre"])}</span>')
    dmeta_html = f'<div class="vm-dmeta">{"".join(meta_items)}</div>' if meta_items else ""

    lang_chips = "".join(f'<span class="vm-chip lang">🎧 {e(lg)}</span>' for lg in specs["languages"])
    qual_chips = "".join(f'<span class="vm-chip qual">{e(ql)}</span>' for ql in specs["qualities"])
    aud_chip = f'<span class="vm-chip aud">{e(specs["audioFormat"])}</span>' if specs["audioFormat"] else ""
    ott_list = _otts_for_slug(d["slug"])
    ott_chips = "".join(
        f'<a class="vm-chip" style="border-color:{meta[2]}66;color:#fff" href="/c/{oslug}/">{e(meta[0])} ↗</a>'
        for oslug, meta in ott_list
    )
    sub_hint = "ESub / Embedded (Check CC in Player)" if re.search(r"esub|msub|sub", raw_title, re.I) else "External .SRT / .VTT + Embedded CC Supported"

    spec_rows = []
    if lang_chips or aud_chip:
        spec_rows.append(f'<div class="vm-spec-row"><span class="vm-spec-lbl">Audio</span>{lang_chips}{aud_chip}</div>')
    if qual_chips:
        spec_rows.append(f'<div class="vm-spec-row"><span class="vm-spec-lbl">Quality</span>{qual_chips}</div>')
    spec_rows.append(f'<div class="vm-spec-row"><span class="vm-spec-lbl">Subtitles</span><span class="vm-chip">{e(sub_hint)}</span></div>')
    if ott_chips:
        spec_rows.append(f'<div class="vm-spec-row"><span class="vm-spec-lbl">Streaming On</span>{ott_chips}</div>')
    spec_card_html = f'<div class="vm-spec-card">{"".join(spec_rows)}</div>'

    trailer = ""
    if d.get("trailer"):
        trailer = f"""<section class="block"><h2>Official Trailer</h2>
        <div class="frame"><iframe src="{e(d['trailer'])}" title="Trailer" allowfullscreen loading="lazy"
        allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture"></iframe></div></section>"""
    watch = f'<a class="btn watch" href="/watch/{slug_q}">▶ Watch Now</a>'
    trailer_btn = '<button type="button" class="btn glass" id="vmDetailTrailer">🎬 Trailer</button>'
    wl_btn = '<button type="button" class="btn glass" id="vmDetailWl">+ My List</button>'
    fav_btn = '<button type="button" class="btn glass" id="vmDetailFav">♡ Favorite</button>'
    share_btn = '<button type="button" class="btn glass" id="vmDetailShare">↗ Share</button>'

    shots = ""
    if d.get("shots"):
        shots = '<section class="block"><h2>Stills &amp; Previews</h2><div class="shots">' + "".join(
            f'<a href="{e(u)}" target="_blank" rel="noopener"><img src="{img(u)}" loading="lazy" alt="Still"></a>'
            for u in d["shots"]) + "</div></section>"

    cast_cards = []
    if d.get("director"):
        for nm in [x.strip() for x in d["director"].split(",") if x.strip()][:3]:
            cast_cards.append((nm, "Director"))
    if d.get("stars"):
        for nm in [x.strip() for x in d["stars"].split(",") if x.strip()][:8]:
            cast_cards.append((nm, "Cast"))
    cast_html = ""
    if cast_cards:
        cast_html = '<section class="block"><h2>Cast &amp; Crew</h2><div class="vm-cast-grid">' + "".join(
            f'<a class="vm-cast-card" href="/search?q={urllib.parse.quote(nm)}"><span class="vm-cast-ava">{e(nm[:2].upper())}</span>'
            f'<div><div class="vm-cast-name">{e(nm)}</div><div class="vm-cast-role">{e(role)}</div></div></a>'
            for nm, role in cast_cards
        ) + "</div></section>"

    poster_u = img(d["poster"])
    bg_u = img(d["shots"][0]) if d.get("shots") else poster_u
    page_title = clean_t + (f" ({yr})" if yr and yr not in clean_t else "")
    return head(page_title) + header() + f"""
<div class="vm-dhero">
  <div class="vm-dhero-bg" style="background-image:url('{bg_u}')"></div>
  <div class="wrap">
    <nav class="crumb"><a href="/">Home</a><span>/</span><span>{e(page_title)}</span></nav>
    <section class="dhead">
      <div class="dposter"><img src="{poster_u}" alt="{e(page_title)}" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'"></div>
      <div class="dinfo">
        <h1>{e(clean_t)}</h1>
        {dmeta_html}
        {f'<p class="plot">{e(d["plot"])}</p>' if d.get('plot') else ''}
        <div class="actions">{watch}{trailer_btn}{wl_btn}{fav_btn}{share_btn}</div>
        {spec_card_html}
      </div>
    </section>
  </div>
</div>
<main class="wrap">
  <section class="block"><h2>{head_txt}</h2><div class="dl">{rows}</div></section>
  {cast_html}
  {trailer}
  {shots}
  <section class="block"><h2>More Like This</h2><div class="vm-carousel" id="vmSimilarRail"></div></section>
</main>
<script>window.__VM_DETAIL__={safe_json({"slug": d["slug"], "title": page_title, "poster": d["poster"], "genre": d.get("genre", "")})};</script>""" + footer()

# ─────────────────────────── link resolver ───────────────────────────
DIRECT_PAT = re.compile(
    r'https?://[^"\'\s<>]*(?:storage\.googleapis\.com/photos-web-downloads|video-downloads\.googleusercontent\.com'
    r'|workers\.dev|googleusercontent\.com|\.m3u8|\.mp4|\.mkv|\.webm'
    r'|pixeldrain\.(?:com|dev)/api/file|r2\.dev|r2\.cloudflarestorage\.com)[^"\'\s<>]*',
    re.I,
)
_JUNK_HOST_RE = re.compile(
    r'/drive/admin|/adminv\d+/|/assets/|bonuscaf\.|winexch\.|t\.me/|one\.one\.one\.one|tinyurl\.com|snvhost\.com|google\.com/search|#t=0,1|=m18#|\.(?:gif|png|jpe?g|webp|svg|ico|css|js|woff2?|ttf|eot)(?:\?|$)',
    re.I,
)
_gm_cache, _pack_cache, _hb_cache = {}, {}, {}
_res_meta_lock = threading.Lock()

def _open(url, timeout=20, referer=""):
    hdr = {"User-Agent": UA, "Accept": "*/*"}
    if referer:
        hdr["Referer"] = referer
    last_err = None
    for attempt in range(3):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=timeout)
        except urllib.error.HTTPError as ex:
            last_err = ex
            if ex.code in (429, 503) and attempt < 2:
                try:
                    ra = float(ex.headers.get("Retry-After") or 0)
                except Exception:
                    ra = 0
                time.sleep(min(3.0, max(0.7 * (attempt + 1), ra)))
                continue
            raise
    raise last_err

def _unwrap_play4u(u):
    if not u or "play4u.pages.dev" not in u:
        return ""
    try:
        pq = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        raw = (pq.get("u") or [""])[0].strip()
        if not raw:
            return ""
        raw = urllib.parse.unquote(raw).replace("-", "+").replace("_", "/")
        raw += "=" * (-len(raw) % 4)
        dec = base64.b64decode(raw).decode("utf-8", "ignore").strip()
        return dec if dec.startswith("http") else ""
    except Exception:
        return ""

def _is_valid_media_head(ct, head_bytes, url=""):
    ctl = (ct or "").lower()
    if any(bad in ctl for bad in ("image/", "text/html", "text/css", "javascript", "font/")):
        return False
    hb = head_bytes or b""
    hlow = hb[:64].lstrip().lower()
    if hlow.startswith((b"<html", b"<!doc", b"<head", b"<script", b"<body", b"gif87a", b"gif89a", b"\x89png", b"\xff\xd8\xff")):
        return False
    if any(ok in ctl for ok in ("video/", "audio/", "octet-stream", "mpegurl", "dash+xml", "matroska", "mp4")):
        return True
    if re.search(r'\.(?:mkv|mp4|m3u8|webm|ts|avi)(?:\?|$)', url or "", re.I):
        return True
    if hb[:4] == b"\x1a\x45\xdf\xa3" or hb[4:8] == b"ftyp" or b"#EXTM3U" in hb[:32] or hb[:4] == b"RIFF":
        return True
    return False

def _unwrap_greenmotors(url):
    with _res_meta_lock:
        hit = _gm_cache.get(url)
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    try:
        r = _open(url, 10, ORIGIN + "/")
        text = r.read(200000).decode("utf-8", "ignore")
        r.close()
        m = re.search(r"s\('o'\s*,\s*'([^']+)'", text)
        if not m:
            return ""
        s = m.group(1)
        s1 = base64.b64decode(s + "=" * (-len(s) % 4)).decode("utf-8", "ignore")
        s2 = base64.b64decode(s1 + "=" * (-len(s1) % 4)).decode("utf-8", "ignore")
        s3 = codecs.decode(s2, "rot_13")
        obj = json.loads(base64.b64decode(s3 + "=" * (-len(s3) % 4)).decode("utf-8", "ignore"))
        o = obj.get("o") or ""
        out = base64.b64decode(o + "=" * (-len(o) % 4)).decode("utf-8", "ignore").strip()
        if out.startswith("http"):
            with _res_meta_lock:
                _gm_cache[url] = (time.time(), out)
            return out
    except Exception:
        pass
    return ""

def _expand_hblinks(url):
    with _res_meta_lock:
        hit = _hb_cache.get(url)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    hosts = []
    try:
        r = _open(url, 10, ORIGIN + "/")
        text = r.read(300000).decode("utf-8", "ignore")
        r.close()
        seen = set()
        for raw_href in re.findall(r'href=["\'](https?://[^"\']+)["\']', text):
            u = html.unescape(raw_href).strip()
            if u in seen or _JUNK_HOST_RE.search(u):
                continue
            if re.search(r'hubcloud\.|hubdrive\.|hubcdn\.|gdflix\.|filepress\.|pixeldrain\.', u, re.I):
                if re.search(r'/(?:drive|file|u|packs)/', u, re.I):
                    seen.add(u)
                    hosts.append(u)
            elif re.search(r'play4u\.pages\.dev/\?u=|workers\.dev|r2\.dev|r2\.cloudflarestorage\.com', u, re.I):
                seen.add(u)
                hosts.append(u)
        # Prioritize HubCloud & HubDrive ahead of slower secondary hosts
        hosts.sort(key=lambda u: 0 if "hubcloud" in u else (1 if "hubdrive" in u else (2 if "pixeldrain" in u else (3 if "play4u" in u else 4))))
        with _res_meta_lock:
            _hb_cache[url] = (time.time(), hosts)
    except Exception:
        pass
    return hosts

def _expand_hubdrive_pack(url):
    with _res_meta_lock:
        hit = _pack_cache.get(url)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    eps = []
    try:
        r = _open(url, 10, ORIGIN + "/")
        base = r.geturl() or url
        text = r.read(300000).decode("utf-8", "ignore")
        r.close()
        seen = set()
        for m in re.finditer(r'<a[^>]*href=["\']([^"\']*/file/[^"\']+)["\'][^>]*>(.*?)</a>', text, re.S | re.I):
            u = urllib.parse.urljoin(base, html.unescape(m.group(1)).strip())
            if u in seen:
                continue
            seen.add(u)
            lab = clean(m.group(2), 100) or f"Episode {len(eps) + 1}"
            eps.append({"n": len(eps) + 1, "label": lab, "url": u, "watch": ""})
        with _res_meta_lock:
            _pack_cache[url] = (time.time(), eps)
    except Exception:
        pass
    return eps

def _check_direct_ok(u):
    if not u or _JUNK_HOST_RE.search(u):
        return False
    try:
        req = urllib.request.Request(u, method="GET", headers={"User-Agent": UA, "Range": "bytes=0-127"})
        with urllib.request.urlopen(req, timeout=6) as rr:
            ct = (rr.headers.get("Content-Type") or "").lower()
            hb = rr.read(128)
            return (rr.status in (200, 206)) and _is_valid_media_head(ct, hb, rr.geturl() or u)
    except Exception:
        return False

def _is_bad_page(text):
    return bool(re.search(r"File not found\s*!|File Removed|Access Denied|404 Not Found|File is Deleted|Something went wrong\.\.\s*Deleted", text or "", re.I))

def resolve_link(url, depth=6, _seen=None):
    """Walk upload page -> host page -> final direct file. Returns hops + direct."""
    hops, seen, direct, size, kind = [], (set(_seen) if _seen else set()), "", 0, "unknown"
    cur = html.unescape(url or "").strip()
    if "greenmotors." in cur:
        unwrapped = _unwrap_greenmotors(cur)
        if unwrapped:
            hops.append(cur)
            cur = unwrapped
    if "hblinks." in cur:
        hops.append(cur)
        for cand_host in _expand_hblinks(cur)[:5]:
            sub = resolve_link(cand_host, depth=max(3, depth - 1), _seen=seen)
            if sub.get("ok"):
                sub["hops"] = hops + sub.get("hops", [])
                return sub
        return {"ok": False, "direct": "", "size": 0, "kind": "unknown", "hops": hops}

    for _ in range(depth):
        if not cur or cur in seen or _JUNK_HOST_RE.search(cur):
            break
        seen.add(cur)
        hops.append(cur)
        unwrapped_p4u = _unwrap_play4u(cur)
        if unwrapped_p4u and not _JUNK_HOST_RE.search(unwrapped_p4u) and _check_direct_ok(unwrapped_p4u):
            direct = unwrapped_p4u
            kind = "m3u8" if ".m3u8" in direct.lower() else "file"
            break
        pq = urllib.parse.parse_qs(urllib.parse.urlparse(cur).query)
        if "cryptonewz." in cur and pq.get("link") and DIRECT_PAT.match(pq["link"][0]):
            direct = pq["link"][0]
            kind = "m3u8" if ".m3u8" in direct.lower() else "file"
            break
        try:
            r = _open(cur, 15, ORIGIN + "/")
            ct = (r.headers.get("Content-Type") or "").lower()
            cl = r.headers.get("Content-Length")
            final = r.geturl()
            fq = urllib.parse.parse_qs(urllib.parse.urlparse(final).query)
            if "cryptonewz." in final and fq.get("link") and DIRECT_PAT.match(fq["link"][0]):
                r.close()
                hops.append(final)
                direct = fq["link"][0]
                kind = "m3u8" if ".m3u8" in direct.lower() else "file"
                break
            if "text" not in ct and "json" not in ct and "html" not in ct:
                hb = r.read(128)
                r.close()
                if _is_valid_media_head(ct, hb, final):
                    direct = final
                    size = int(cl) if (cl or "").isdigit() else 0
                    kind = "m3u8" if ".m3u8" in final.lower() else "file"
                else:
                    hops.append(f"REJECTED_CT:{ct or 'unknown'}")
                break
            body = r.read(400000)
            r.close()
        except Exception as ex:
            hops.append("ERROR: " + str(ex)[:120])
            break
        if final and final != cur and final not in seen:
            hops.append(final)
            seen.add(final)
            cur = final
        text = body.decode("utf-8", "ignore")
        if _is_bad_page(text):
            break

        hrefs = [html.unescape(x) for x in re.findall(r'href=["\'](https?://[^"\']+)["\']', text)]
        cands = [x for x in hrefs if DIRECT_PAT.match(x) and not _JUNK_HOST_RE.search(x)]
        for pu_raw in [x for x in hrefs if "play4u.pages.dev" in x]:
            dec_u = _unwrap_play4u(pu_raw)
            if dec_u and dec_u not in cands:
                cands.append(dec_u)
        if not cands:
            cands = [html.unescape(x) for x in DIRECT_PAT.findall(text) if not _JUNK_HOST_RE.search(x)]
            for pu_m in re.findall(r'https?://play4u\.pages\.dev/\?u=[A-Za-z0-9+/=%_-]+', text):
                dec_u = _unwrap_play4u(html.unescape(pu_m))
                if dec_u and dec_u not in cands:
                    cands.append(dec_u)
        for cand_d in cands[:6]:
            if _check_direct_ok(cand_d):
                direct = cand_d
                kind = "m3u8" if ".m3u8" in direct.lower() else "file"
                break
        if direct:
            break

        pd_u = [x for x in hrefs if re.search(r'pixeldrain\.(?:com|dev)/u/[A-Za-z0-9]+', x, re.I)]
        for pu in pd_u:
            api_pd = re.sub(r'/u/([A-Za-z0-9]+)', r'/api/file/\1', pu)
            if _check_direct_ok(api_pd):
                direct = api_pd
                kind = "file"
                break
        if direct:
            break

        # Collect ordered candidate next hops so one dead ad button does not abort working mirrors
        next_q = []
        def _push_cand(u):
            u = html.unescape(u or "").strip()
            if u and u.startswith("http") and u not in seen and u not in next_q and not _JUNK_HOST_RE.search(u):
                next_q.append(u)

        for x in hrefs:
            if any(h in x for h in ("pixel.hubcloud.", "gpdl.hubcloud.", "fsl.", "gamerxyt.com/hubcloud")):
                _push_cand(x)

        m_dl = re.search(r'id="download"[^>]*href="([^"]+)"', text) or re.search(r'href="([^"]+)"[^>]*id="download"', text)
        if m_dl:
            _push_cand(m_dl.group(1))

        mr = re.search(r'reurl\s*=\s*["\']https?://[^"\']*[?&]r=([A-Za-z0-9+/=%_-]+)', text) or \
             re.search(r'[?&]r=([A-Za-z0-9+/=%_-]{24,})', text)
        if mr and "hubcdn." in (final + " " + cur):
            try:
                b64 = urllib.parse.unquote(mr.group(1))
                b64 += "=" * (-len(b64) % 4)
                dec = base64.b64decode(b64).decode("utf-8", "ignore").strip()
                dq = urllib.parse.parse_qs(urllib.parse.urlparse(dec).query)
                if dq.get("link") and dq["link"][0].startswith("http"):
                    direct = dq["link"][0]
                    kind = "m3u8" if ".m3u8" in direct.lower() else "file"
                    break
                _push_cand(dec)
            except Exception:
                pass

        for x in re.findall(r'(https?://(?:hubcloud|hubdrive|hubcdn)\.[a-z]+/(?:drive|file)/[^"\'\s<>]+)', text):
            if x.rstrip("/") != cur.rstrip("/"):
                _push_cand(x)

        for pat_js in (r'location\.href\s*=\s*["\']([^"\']+)', r'window\.location(?:\.href)?\s*=\s*["\']([^"\']+)'):
            mjs = re.search(pat_js, text)
            if mjs and "greenmotors." not in mjs.group(1):
                _push_cand(mjs.group(1))

        if not next_q:
            break
        if len(next_q) == 1:
            cur = next_q[0]
            continue
        for cand_nxt in next_q[:4]:
            sub = resolve_link(cand_nxt, depth=max(2, depth - 1), _seen=seen)
            hops.extend(sub.get("hops", []))
            if sub.get("ok"):
                return {"ok": True, "direct": sub["direct"], "size": sub.get("size", 0), "kind": sub.get("kind", "file"), "hops": hops}
        break

    if direct and not size:
        try:
            hreq = urllib.request.Request(direct, method="HEAD", headers={"User-Agent": UA})
            with urllib.request.urlopen(hreq, timeout=6) as rr:
                cl = rr.headers.get("Content-Length")
                if (cl or "").isdigit():
                    size = int(cl)
        except Exception:
            pass
    return {"ok": bool(direct), "direct": direct, "size": size, "kind": kind, "hops": hops}

# ─────────────────────── inline streaming + direct download ───────────────────────
PLAY_ORIGIN = "https://play4u.org"
SEAL_KEY = b"pa4u-stream-seal-v1"
PLAY_HOSTS = re.compile(r"playdrive\.|play4u\.|hdplay4u|hdhub4u\.hot", re.I)

def unseal(val):
    s = (val or "").strip()
    if s.startswith("pa!~"):
        s = s[4:]
    s = s.replace("-", "+").replace("_", "/")
    s += "=" * (-len(s) % 4)
    try:
        raw = base64.b64decode(s)
    except Exception:
        return ""
    out = bytes(c ^ SEAL_KEY[i % len(SEAL_KEY)] for i, c in enumerate(raw))
    u = out.decode("utf-8", "ignore").strip()
    return u if u.startswith("http") else ""

def _uopen(url, referer="", timeout=30, extra=None):
    h = {"User-Agent": UA, "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9"}
    if referer:
        h["Referer"] = referer
    if extra:
        h.update(extra)
    return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout)

def _sealed_url(page):
    for pat in (r'"m3u8_url"\s*:\s*"(pa!~[^"]+)"',
                r'"video_url"\s*:\s*"(pa!~[^"]+)"',
                r'"hls"\s*:\s*"(pa!~[^"]+)"'):
        m = re.search(pat, page)
        if m:
            u = unseal(m.group(1))
            if u:
                return u
    return ""

def _embed_links(d, ep):
    rows = []
    if ep:
        for x in d.get("episodes") or []:
            if str(x.get("n")) == str(ep):
                rows = [x.get("watch"), x.get("url")]
    if not rows:
        rows = [d.get("watch")]
    out = []
    for u in rows:
        if u and PLAY_HOSTS.search(u):
            p = urllib.parse.urlparse(u).path or ""
            if len(p.strip("/")) >= 2:
                out.append(u)
    return out

def _season_of(d):
    m = re.search(r"(?:[Ss]eason\s*[-_. ]?|(?<![A-Za-z0-9])[Ss])(\d{1,2})\b",
                  (d.get("title") or "") + " " + (d.get("slug") or ""))
    return str(int(m.group(1))) if m else ""

def _norm_title_words(s):
    s = re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()
    return [w for w in s.split() if w]

def _imdb_id_of(d):
    m = re.search(r"(tt\d{5,10})", d.get("imdb") or "")
    return m.group(1).lower() if m else ""

def _title_matches(expected_clean, cand_title, expected_year="", cand_year="", expected_imdb="", cand_imdb=""):
    if expected_imdb and cand_imdb:
        return expected_imdb.lower() == cand_imdb.lower()
    ew = _norm_title_words(expected_clean)
    cw = _norm_title_words(cand_title)
    if not ew or not cw:
        return False
    if " ".join(ew) == " ".join(cw):
        return True
    es, cs = set(ew), set(cw)
    # All words of expected title must be present, and candidate cannot have lots of unrelated extra words
    if es.issubset(cs) and len(cw) <= len(ew) + 2:
        if expected_year and cand_year and re.match(r"^(19|20)\d{2}$", str(expected_year)) and re.match(r"^(19|20)\d{2}$", str(cand_year)):
            return abs(int(expected_year) - int(cand_year)) <= 1
        return True
    return False

def _play4u_by_title(d, ep):
    q = clean_display_title(d.get("title") or "")
    q = re.sub(r"(?i)\b(s\d{1,2}|vol\s*\d+|part\s*\d+|season\s*\d+)\b", " ", q)
    q = re.sub(r"\s+", " ", q).strip(" -:.")
    if not q:
        return ""
    try:
        data = json.loads(_uopen(PLAY_ORIGIN + "/api/search.php?q=" + urllib.parse.quote(q),
                                 PLAY_ORIGIN + "/", 8).read().decode("utf-8", "ignore"))
    except Exception:
        return ""
    items = [x for x in (data.get("items") or []) if x.get("watch")]
    if not items:
        return ""
    year = d.get("year") or ""
    if not re.match(r"^(19|20)\d{2}$", str(year)):
        ym = re.search(r"\b((?:19|20)\d{2})\b", d.get("title") or "")
        year = ym.group(1) if ym else ""
    exp_imdb = _imdb_id_of(d)
    matches = [
        it for it in items
        if _title_matches(q, it.get("title") or "", year, it.get("year") or "", exp_imdb, it.get("imdb_id") or it.get("imdb") or "")
    ]
    if not matches:
        return ""
    pick = matches[0]
    for it in matches:
        if year and str(it.get("year") or "") == str(year):
            pick = it
            break
    url = PLAY_ORIGIN + pick["watch"]
    s = _season_of(d)
    if ep and s:
        url += "?s=%s&ep=%s" % (s, ep)
    return url

_stream_cache, _stream_lock = {}, threading.Lock()
_ep_expand_cache = {}
RANGE_CAP = {}
_resolve_pool = concurrent.futures.ThreadPoolExecutor(max_workers=8)

def resolve_bounded(url, secs=12):
    """resolve_link, but never let a slow host stall the user's download"""
    if not url:
        return ""
    fut = _resolve_pool.submit(resolve_link, url)
    try:
        return fut.result(timeout=secs).get("direct") or ""
    except Exception:
        return ""

def cached_stream_info(slug, ep=""):
    key = (slug, str(ep or ""))
    with _stream_lock:
        hit = _stream_cache.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    return None

def _is_video_url(u):
    if not u or re.search(r"\.(zip|rar|7z|tar|gz)(\?|$)", u, re.I):
        return False
    if re.search(r"\.(mp4|mkv|webm|m3u8)(\?|$)", u, re.I):
        return True
    try:
        req = urllib.request.Request(u, headers={"User-Agent": UA, "Range": "bytes=0-63"})
        with urllib.request.urlopen(req, timeout=5) as rr:
            ct = (rr.headers.get("Content-Type") or "").lower()
            cd = (rr.headers.get("Content-Disposition") or "").lower()
            head_b = rr.read(64)
            if "zip" in ct or "rar" in ct or ".zip" in cd or ".rar" in cd or "text/html" in ct:
                return False
            if "video" in ct or "octet-stream" in ct or "mpegurl" in ct or ".mp4" in cd or ".mkv" in cd:
                return True
            return head_b[:4] == b"\x1a\x45\xdf\xa3" or b"ftyp" in head_b[:16]
    except Exception:
        return bool(re.search(r"r2\.dev|r2\.cloudflarestorage\.com", u, re.I))

def _audio_hints_from_text(text):
    t = text or ""
    langs = []
    for kw, lbl in (
        ("hindi", "Hindi"), ("english", "English"), ("telugu", "Telugu"),
        ("tamil", "Tamil"), ("malayalam", "Malayalam"), ("kannada", "Kannada"),
        ("japanese", "Japanese"), ("korean", "Korean"), ("punjabi", "Punjabi"),
        ("marathi", "Marathi"), ("bengali", "Bengali"), ("gujarati", "Gujarati"),
        ("spanish", "Spanish"), ("french", "French"), ("chinese", "Chinese"),
    ):
        if re.search(r"\b" + kw + r"\b", t, re.I) and lbl not in langs:
            langs.append(lbl)
    codec = ""
    if re.search(r"atmos", t, re.I):
        codec = "Dolby Digital Plus / Atmos"
    elif re.search(r"ddp\s*5\.1|dd\+|e-?ac-?3", t, re.I):
        codec = "Dolby Digital Plus (5.1)"
    elif re.search(r"dd\s*5\.1|ac-?3", t, re.I):
        codec = "Dolby Digital (5.1)"
    elif re.search(r"dd\s*2\.0", t, re.I):
        codec = "Dolby Digital (2.0)"
    elif re.search(r"\baac\b", t, re.I):
        codec = "AAC"
    return {"languages": langs, "codec": codec}

def _expand_series_episodes(d):
    if not d:
        return []
    if d.get("episodes"):
        return d["episodes"]
    slug = d.get("slug") or ""
    with _stream_lock:
        hit = _ep_expand_cache.get(slug)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    eps = []
    for x in (d.get("downloads") or []):
        u = x.get("url") or ""
        lab = x.get("label") or ""
        if "hubdrive.blog/packs/" in u:
            eps = _expand_hubdrive_pack(u)
            if eps:
                break
        elif re.search(r"\bep.?s\b|\bepisodes?\b", lab, re.I) and "greenmotors." in u:
            hb = _unwrap_greenmotors(u)
            if hb and "hblinks." in hb:
                links = [h for h in _expand_hblinks(hb) if re.search(r"hubcloud\.|hubdrive\.", h, re.I)]
                if len(links) >= 2:
                    eps = [{"n": i + 1, "label": f"Episode {i + 1} ({x.get('q', 'HD').upper()})", "url": h, "watch": ""} for i, h in enumerate(links)]
                    break
    if eps:
        with _stream_lock:
            _ep_expand_cache[slug] = (time.time(), eps)
    return eps

def _codec_priority_score(item):
    lab = (item.get("label") or "").lower()
    q = (item.get("q") or "").lower()
    score = 0
    if "x264" in lab or "h.264" in lab or "avc" in lab or "mp4" in lab:
        score -= 40
    if "hevc" in lab or "x265" in lab or "10bit" in lab:
        score += 25
    if "720p" in q or "720p" in lab:
        score -= 20
    elif "1080p" in q or "1080p" in lab:
        score -= 15
    elif "480p" in q or "480p" in lab:
        score -= 10
    elif "2160p" in q or "4k" in q:
        score += 15
    return score

_mkv_track_cache, _mkv_track_lock = {}, threading.Lock()
_LANG_639_MAP = {
    "hin": "Hindi", "hi": "Hindi", "tel": "Telugu", "te": "Telugu",
    "tam": "Tamil", "ta": "Tamil", "mal": "Malayalam", "ml": "Malayalam",
    "kan": "Kannada", "kn": "Kannada", "eng": "English", "en": "English",
    "jpn": "Japanese", "ja": "Japanese", "kor": "Korean", "ko": "Korean",
    "pan": "Punjabi", "pa": "Punjabi", "mar": "Marathi", "mr": "Marathi",
    "ben": "Bengali", "bn": "Bengali", "guj": "Gujarati", "gu": "Gujarati",
    "spa": "Spanish", "es": "Spanish", "fra": "French", "fre": "French", "fr": "French",
}

def _ebml_id(buf, pos):
    if pos >= len(buf):
        return 0, pos
    b0 = buf[pos]
    if b0 == 0:
        return 0, pos + 1
    n = 1
    while n <= 4 and not (b0 & (0x80 >> (n - 1))):
        n += 1
    if n > 4 or pos + n > len(buf):
        return 0, pos + 1
    val = int.from_bytes(buf[pos:pos + n], "big")
    return val, pos + n

def _ebml_size(buf, pos):
    if pos >= len(buf):
        return 0, pos
    b0 = buf[pos]
    if b0 == 0:
        return 0, pos + 1
    n = 1
    while n <= 8 and not (b0 & (0x80 >> (n - 1))):
        n += 1
    if n > 8 or pos + n > len(buf):
        return 0, pos + 1
    val = b0 & ((0x80 >> (n - 1)) - 1)
    for i in range(1, n):
        val = (val << 8) | buf[pos + i]
    if val == ((1 << (7 * n)) - 1):
        val = len(buf) - (pos + n)
    return val, pos + n

def _codec_friendly(cid, name=""):
    c = (cid or "").upper()
    n = (name or "").lower()
    if "ATMOS" in n or "JOC" in n:
        return "Dolby Atmos"
    if "TRUEHD" in c:
        return "Dolby TrueHD"
    if "EAC3" in c:
        return "Dolby Digital Plus"
    if "AC3" in c:
        return "Dolby Digital"
    if "DTS" in c:
        return "DTS"
    if "AAC" in c:
        return "AAC"
    if "OPUS" in c:
        return "Opus"
    if "FLAC" in c:
        return "FLAC"
    if "VORBIS" in c:
        return "Vorbis"
    if "MPEG" in c:
        return "MP3"
    return c.replace("A_", "") or "Audio"

def _ebml_find_element(buf, magic4, expected_child_ids=()):
    seg = buf.find(b"\x18\x53\x80\x67")
    if 0 <= seg < 1024:
        _, p = _ebml_size(buf, seg + 4)
        while p < len(buf) - 6:
            eid, p2 = _ebml_id(buf, p)
            esz, p3 = _ebml_size(buf, p2)
            if eid == 0 or p3 <= p:
                break
            if buf[p:p + 4] == magic4:
                return p3, min(len(buf), p3 + max(0, esz))
            if p3 + esz > len(buf) or p3 + esz <= p:
                break
            p = p3 + esz
    pos = 0
    while True:
        idx = buf.find(magic4, pos)
        if idx < 0:
            return -1, -1
        if idx >= 3 and buf[idx - 3:idx - 1] == b"\x53\xab":
            pos = idx + 4
            continue
        sz, payload = _ebml_size(buf, idx + 4)
        if sz > 0 and payload < len(buf):
            if not expected_child_ids:
                return payload, min(len(buf), payload + sz)
            cid, _ = _ebml_id(buf, payload)
            if cid in expected_child_ids:
                return payload, min(len(buf), payload + sz)
        pos = idx + 1

def _parse_mkv_tracks_bytes(data):
    pos, end = _ebml_find_element(data, b"\x16\x54\xae\x6b", (0xAE,))
    if pos < 0:
        return [], []
    auds, subs = [], []
    while pos < end:
        eid, p2 = _ebml_id(data, pos)
        esz, p3 = _ebml_size(data, p2)
        if eid == 0 or p3 + esz > len(data):
            break
        nxt_entry = min(end, p3 + esz)
        if eid == 0xAE:  # TrackEntry
            tnum, ttype, cid, lang, bcp, name = 0, 0, "", "", "", ""
            cp_raw = b""
            ch, sr = 0, 0
            tp = p3
            while tp < nxt_entry:
                fid, fp2 = _ebml_id(data, tp)
                fsz, fp3 = _ebml_size(data, fp2)
                if fid == 0 or fp3 + fsz > nxt_entry:
                    break
                val = data[fp3:fp3 + fsz]
                if fid == 0xD7:
                    tnum = int.from_bytes(val, "big")
                elif fid == 0x83:
                    ttype = int.from_bytes(val, "big")
                elif fid == 0x86:
                    cid = val.decode("ascii", "ignore").rstrip("\x00")
                elif fid == 0x63A2:
                    cp_raw = val
                elif fid == 0x22B59C:
                    lang = val.decode("ascii", "ignore").rstrip("\x00").strip().lower()
                elif fid == 0x22B59D:
                    bcp = val.decode("utf-8", "ignore").rstrip("\x00").strip().lower()
                elif fid == 0x536E:
                    name = val.decode("utf-8", "ignore").rstrip("\x00").strip()
                elif fid == 0xE1:  # Audio settings container
                    ap = fp3
                    aend = fp3 + fsz
                    while ap < aend:
                        aid, ap2 = _ebml_id(data, ap)
                        asz, ap3 = _ebml_size(data, ap2)
                        if aid == 0 or ap3 + asz > aend:
                            break
                        aval = data[ap3:ap3 + asz]
                        if aid == 0x9F:
                            ch = int.from_bytes(aval, "big")
                        elif aid == 0xB5:
                            try:
                                import struct
                                if asz == 4:
                                    sr = int(round(struct.unpack(">f", aval)[0]))
                                elif asz == 8:
                                    sr = int(round(struct.unpack(">d", aval)[0]))
                            except Exception:
                                pass
                        ap = ap3 + asz
                tp = fp3 + fsz
            code = (bcp.split("-")[0] if bcp else lang) or "und"
            friendly = _LANG_639_MAP.get(code, "")
            if not friendly and name:
                for kw, lbl in _LANG_639_MAP.items():
                    if re.search(r"\b" + re.escape(lbl) + r"\b", name, re.I):
                        friendly = lbl
                        break
            if not friendly:
                friendly = code.upper() if code != "und" else f"Track {tnum or len(auds) + 1}"
            if ttype == 2:
                ch_lbl = "7.1" if ch >= 8 else ("5.1" if ch >= 6 else ("2.0" if ch == 2 else (f"{ch}ch" if ch else "")))
                cid_up = (cid or "").upper()
                adts = _adts_params_from_codec_private(cp_raw, sr or 48000, ch or 2) if "AAC" in cid_up else None
                ff_codecs = ("EAC3", "AC3", "DTS", "OPUS", "VORBIS", "FLAC", "TRUEHD", "PCM", "MPEG")
                can_web = bool(adts or "MPEG" in cid_up or (_find_ffmpeg() and any(k in cid_up for k in ff_codecs)))
                auds.append({
                    "trackNumber": tnum,
                    "lang": code,
                    "language": friendly,
                    "name": re.sub(r"(?i)hdhub4u\.[a-z0-9]+|hdhub4u", "VIVEK MOVIES", name or "").strip(),
                    "codec": _codec_friendly(cid, name),
                    "codecId": cid,
                    "channels": ch,
                    "channelLayout": ch_lbl,
                    "sampleRate": sr,
                    "adts": list(adts) if adts else None,
                    "_cp": cp_raw,
                    "webSwitchable": can_web,
                })
            elif ttype == 0x11:
                subs.append({
                    "trackNumber": tnum,
                    "lang": code,
                    "language": friendly,
                    "name": name or friendly,
                    "codec": cid,
                })
        pos = nxt_entry
    return auds, subs

_ffmpeg_bin_cache = None
_ffmpeg_lock = threading.Lock()
def _find_ffmpeg():
    global _ffmpeg_bin_cache
    if _ffmpeg_bin_cache is not None:
        return _ffmpeg_bin_cache
    with _ffmpeg_lock:
        if _ffmpeg_bin_cache is not None:
            return _ffmpeg_bin_cache
        import shutil, platform, subprocess, gzip
        cands = []
        if os.environ.get("VM_FFMPEG"):
            cands.append(os.environ["VM_FFMPEG"])
        w = shutil.which("ffmpeg")
        if w:
            cands.append(w)
        if platform.machine().lower() in ("x86_64", "amd64"):
            cand = os.path.join(HERE, "bin", "ffmpeg-linux-x64")
            cand_gz = os.path.join(HERE, "bin", "ffmpeg-linux-x64.gz")
            tmp_ff = "/tmp/vm-ffmpeg"
            if os.path.isfile(cand):
                if os.access(cand, os.X_OK):
                    cands.append(cand)
                else:
                    try:
                        if not os.path.isfile(tmp_ff):
                            shutil.copy2(cand, tmp_ff + ".tmp")
                            os.chmod(tmp_ff + ".tmp", 0o755)
                            os.replace(tmp_ff + ".tmp", tmp_ff)
                        cands.append(tmp_ff)
                    except Exception:
                        pass
            elif os.path.isfile(cand_gz):
                try:
                    if not os.path.isfile(tmp_ff) or os.path.getsize(tmp_ff) < 1000000:
                        with gzip.open(cand_gz, "rb") as src_f, open(tmp_ff + ".tmp", "wb") as dst_f:
                            shutil.copyfileobj(src_f, dst_f)
                        os.chmod(tmp_ff + ".tmp", 0o755)
                        os.replace(tmp_ff + ".tmp", tmp_ff)
                    cands.append(tmp_ff)
                except Exception:
                    pass
        found = ""
        for p in cands:
            try:
                r = subprocess.run([p, "-version"], capture_output=True, timeout=3)
                if r.returncode == 0:
                    found = p
                    break
            except Exception:
                continue
        _ffmpeg_bin_cache = found
        return _ffmpeg_bin_cache

def _ebml_u(val):
    if val <= 0xFF:
        return bytes([val])
    n = max(1, (val.bit_length() + 7) // 8)
    return val.to_bytes(n, "big")

def _ebml_sz_bytes(n):
    if n < 0x7F:
        return bytes([0x80 | n])
    if n < 0x3FFF:
        return (0x4000 | n).to_bytes(2, "big")
    if n < 0x1FFFFF:
        return (0x200000 | n).to_bytes(3, "big")
    return (0x10000000 | n).to_bytes(4, "big")

def _ebml_el(tag_bytes, pay):
    return tag_bytes + _ebml_sz_bytes(len(pay)) + pay

def _ebml_wrap_audio_mkv(tr, seg_frames):
    import struct
    sr = float(tr.get("sampleRate") or 48000)
    ch = max(1, int(tr.get("channels") or 2))
    cid = (tr.get("codecId") or "A_EAC3").encode("ascii", "ignore")
    cp = tr.get("_cp") or b""

    ebml_hdr = _ebml_el(b"\x1a\x45\xdf\xa3",
        _ebml_el(b"\x42\x86", b"\x01") +
        _ebml_el(b"\x42\xf7", b"\x01") +
        _ebml_el(b"\x42\xf2", b"\x04") +
        _ebml_el(b"\x42\xf3", b"\x08") +
        _ebml_el(b"\x42\x82", b"matroska") +
        _ebml_el(b"\x42\x87", b"\x04") +
        _ebml_el(b"\x42\x85", b"\x02")
    )
    info = _ebml_el(b"\x15\x49\xa9\x66", _ebml_el(b"\x2a\xd7\xb1", (1000000).to_bytes(3, "big")))
    aud_box = _ebml_el(b"\xe1", _ebml_el(b"\xb5", struct.pack(">d", sr)) + _ebml_el(b"\x9f", bytes([ch])))
    t_parts = [
        _ebml_el(b"\xd7", b"\x01"),
        _ebml_el(b"\x73\xc5", b"\x01"),
        _ebml_el(b"\x83", b"\x02"),
        _ebml_el(b"\x86", cid),
    ]
    if cp:
        t_parts.append(_ebml_el(b"\x63\xa2", cp))
    t_parts.append(aud_box)
    tracks = _ebml_el(b"\x16\x54\xae\x6b", _ebml_el(b"\xae", b"".join(t_parts)))

    t0 = seg_frames[0][0] if seg_frames else 0
    clusters = bytearray()
    cur_base = 0
    cur_pay = bytearray(_ebml_el(b"\xe7", b"\x00"))
    for abs_ms, pkt in seg_frames:
        rel = max(0, abs_ms - t0)
        if rel - cur_base > 30000:
            clusters += _ebml_el(b"\x1f\x43\xb6\x75", bytes(cur_pay))
            cur_base = rel
            cur_pay = bytearray(_ebml_el(b"\xe7", _ebml_u(cur_base)))
        blk = b"\x81" + struct.pack(">h", rel - cur_base) + b"\x80" + pkt
        cur_pay += _ebml_el(b"\xa3", blk)
    if len(cur_pay) > 3:
        clusters += _ebml_el(b"\x1f\x43\xb6\x75", bytes(cur_pay))
    return ebml_hdr + _ebml_el(b"\x18\x53\x80\x67", info + tracks + bytes(clusters))

_SR_TABLE = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
def _adts_params_from_codec_private(cp, sr=48000, ch=2):
    if len(cp) >= 2:
        val = (cp[0] << 8) | cp[1]
        obj = (val >> 11) & 0x1F
        fidx = (val >> 7) & 0x0F
        chc = (val >> 3) & 0x0F
        if obj == 31 and len(cp) >= 3:
            obj = 2
        prof = 1 if obj in (0, 2, 5, 29) else max(0, min(3, obj - 1))
        if fidx == 15:
            fidx = _SR_TABLE.index(sr) if sr in _SR_TABLE else 3
        if chc == 0:
            chc = max(1, min(7, ch))
        return (prof, fidx, chc)
    fidx = _SR_TABLE.index(sr) if sr in _SR_TABLE else 3
    return (1, fidx, max(1, min(7, ch)))

def _adts_header(frame_len, params):
    prof, fidx, chc = params
    full = 7 + frame_len
    return bytes((
        0xFF, 0xF1,
        ((prof & 3) << 6) | ((fidx & 15) << 2) | ((chc >> 2) & 1),
        ((chc & 3) << 6) | ((full >> 11) & 3),
        (full >> 3) & 0xFF,
        ((full & 7) << 5) | 0x1F,
        0xFC,
    ))

_mkv_idx_cache = {}
def _mkv_parse_cues(buf, seg_pay):
    p, cend = _ebml_find_element(buf, b"\x1c\x53\xbb\x6b", (0xBB,))
    if p < 0:
        return []
    cues = []
    while p < cend:
        eid, p2 = _ebml_id(buf, p)
        esz, p3 = _ebml_size(buf, p2)
        if eid == 0 or p3 + esz > cend:
            break
        if eid == 0xBB:  # CuePoint
            ctime, cpos = None, None
            cp = p3
            cpend = p3 + esz
            while cp < cpend:
                fid, fp2 = _ebml_id(buf, cp)
                fsz, fp3 = _ebml_size(buf, fp2)
                if fid == 0 or fp3 + fsz > cpend:
                    break
                val = buf[fp3:fp3 + fsz]
                if fid == 0xB3:
                    ctime = int.from_bytes(val, "big")
                elif fid == 0xB7 and cpos is None:
                    tp = fp3
                    tpend = fp3 + fsz
                    while tp < tpend:
                        tid, tp2 = _ebml_id(buf, tp)
                        tsz, tp3 = _ebml_size(buf, tp2)
                        if tid == 0 or tp3 + tsz > tpend:
                            break
                        if tid == 0xF1:
                            cpos = seg_pay + int.from_bytes(buf[tp3:tp3 + tsz], "big")
                            break
                        tp = tp3 + tsz
                cp = fp3 + fsz
            if ctime is not None and cpos is not None:
                cues.append((ctime, cpos))
        p = p3 + esz
    return cues

def _mkv_probe_cluster_tc(buf, scale_ms):
    pos = buf.find(b"\x1f\x43\xb6\x75")
    while pos >= 0 and pos < len(buf) - 12:
        eid, p2 = _ebml_id(buf, pos)
        esz, p3 = _ebml_size(buf, p2)
        if eid == 0x1F43B675 and p3 < len(buf) - 4:
            cp = p3
            cend = min(len(buf), p3 + max(16, min(esz, 4096)))
            while cp < cend - 3:
                ceid, cp2 = _ebml_id(buf, cp)
                cesz, cp3 = _ebml_size(buf, cp2)
                if ceid == 0 or cp3 + cesz > len(buf):
                    break
                if ceid == 0xE7:
                    return int(round(int.from_bytes(buf[cp3:cp3 + cesz], "big") * scale_ms)), pos
                cp = cp3 + cesz
        pos = buf.find(b"\x1f\x43\xb6\x75", pos + 1)
    return None, -1

def _mkv_idx_tmp_path(url):
    import hashlib
    return "/tmp/vm_mkv_idx_" + hashlib.sha1((url.split("?")[0]).encode("utf-8", "ignore")).hexdigest()[:16] + ".json"

def _mkv_get_index(url):
    key = url.split("?")[0]
    with _mkv_track_lock:
        hit = _mkv_idx_cache.get(key)
    if hit and time.time() - hit[0] < 1800:
        return hit[1]
    tpath = _mkv_idx_tmp_path(key)
    try:
        if os.path.isfile(tpath) and time.time() - os.path.getmtime(tpath) < 1800:
            with open(tpath, "r", encoding="utf-8") as tf:
                meta = json.load(tf)
            for a in meta.get("auds") or []:
                cph = a.pop("_cp_hex", "")
                a["_cp"] = bytes.fromhex(cph) if cph else b""
            with _mkv_track_lock:
                _mkv_idx_cache[key] = (time.time(), meta)
            return meta
    except Exception:
        pass
    def _mkv_hdr_fetch(sb, eb):
        import random
        for att in range(3):
            try:
                rq = urllib.request.Request(url, headers={"User-Agent": UA, "Range": f"bytes={sb}-{eb}"})
                with urllib.request.urlopen(rq, timeout=10) as rr:
                    return rr.read(eb - sb + 1), (rr.headers.get("Content-Range") or "")
            except urllib.error.HTTPError as ex:
                if ex.code in (429, 502, 503) and att < 2:
                    time.sleep(0.55 * (att + 1) + random.uniform(0.05, 0.25))
                    continue
                raise
    hdr, cr = _mkv_hdr_fetch(0, 131071)
    total = int(cr.split("/")[-1]) if "/" in cr and cr.split("/")[-1].isdigit() else len(hdr)
    seg = hdr.find(b"\x18\x53\x80\x67")
    _, seg_pay = _ebml_size(hdr, seg + 4) if seg >= 0 else (0, 0)
    auds, subs = _parse_mkv_tracks_bytes(hdr)
    if not auds and total > 131072:
        hdr2, _ = _mkv_hdr_fetch(0, 327679)
        auds, subs = _parse_mkv_tracks_bytes(hdr2)
    tscale = 1000000
    raw_dur = 0.0
    ip, iend = _ebml_find_element(hdr, b"\x15\x49\xa9\x66", (0x2A, 0x73, 0x4D, 0x57, 0x2AD7B1, 0x4489, 0x73A4, 0x4D80))
    if ip >= 0:
        import struct
        while ip < iend:
            fid, fp2 = _ebml_id(hdr, ip)
            fsz, fp3 = _ebml_size(hdr, fp2)
            if fid == 0 or fp3 + fsz > iend:
                break
            if fid == 0x2AD7B1:
                tscale = max(1, int.from_bytes(hdr[fp3:fp3 + fsz], "big"))
            elif fid == 0x4489 and fsz in (4, 8):
                raw_dur = struct.unpack(">f" if fsz == 4 else ">d", hdr[fp3:fp3 + fsz])[0]
            ip = fp3 + fsz

    cl_p, _ = _ebml_find_element(hdr, b"\x1f\x43\xb6\x75", (0xE7, 0xA3, 0xA0))
    first_cl = max(0, cl_p - 8) if cl_p >= 0 else 0
    cues = _mkv_parse_cues(hdr, seg_pay)
    cues_abs = None
    if not cues:
        sp, send = _ebml_find_element(hdr, b"\x11\x4d\x9b\x74", (0x4DBB,))
        if sp >= 0:
            while sp < send:
                eid, p2 = _ebml_id(hdr, sp)
                esz, p3 = _ebml_size(hdr, p2)
                if eid == 0 or p3 + esz > send:
                    break
                if eid == 0x4DBB:
                    sid, spos = b"", 0
                    ep = p3
                    while ep < p3 + esz:
                        fid, fp2 = _ebml_id(hdr, ep)
                        fsz, fp3 = _ebml_size(hdr, fp2)
                        if fid == 0 or fp3 + fsz > p3 + esz:
                            break
                        if fid == 0x53AB: sid = hdr[fp3:fp3 + fsz]
                        elif fid == 0x53AC: spos = int.from_bytes(hdr[fp3:fp3 + fsz], "big")
                        ep = fp3 + fsz
                    if sid == b"\x1c\x53\xbb\x6b" and spos > 0:
                        cues_abs = seg_pay + spos
                sp = p3 + esz
        if cues_abs and cues_abs < total:
            cbuf, _ = _mkv_hdr_fetch(cues_abs, min(total - 1, cues_abs + 524287))
            cues = _mkv_parse_cues(cbuf, seg_pay)
        elif total > 131072:
            tail_start = max(0, total - 524288)
            tbuf, _ = _mkv_hdr_fetch(tail_start, total - 1)
            cues = _mkv_parse_cues(tbuf, seg_pay)

    scale_ms = tscale / 1000000.0
    duration_ms = int(round(raw_dur * scale_ms)) if raw_dur > 0 else 0
    cues_ms = [[int(round(t * scale_ms)), pos] for t, pos in cues]
    cues_ms.sort(key=lambda x: x[0])
    if not duration_ms and cues_ms:
        duration_ms = cues_ms[-1][0] + 15000
    meta = {
        "total": total,
        "seg_pay": seg_pay,
        "scale_ms": scale_ms,
        "duration_ms": duration_ms,
        "first_cluster": first_cl if first_cl >= 0 else 0,
        "auds": auds,
        "sub_nums": [s["trackNumber"] for s in (subs or [])],
        "cues": cues_ms,
    }
    try:
        disk_auds = [{**a, "_cp_hex": (a.get("_cp") or b"").hex()} for a in auds]
        for da in disk_auds:
            da.pop("_cp", None)
        disk_meta = {**meta, "auds": disk_auds}
        with open(tpath + ".tmp", "w", encoding="utf-8") as tf:
            json.dump(disk_meta, tf)
        os.replace(tpath + ".tmp", tpath)
    except Exception:
        pass
    with _mkv_track_lock:
        if len(_mkv_idx_cache) > 64:
            _mkv_idx_cache.clear()
        _mkv_idx_cache[key] = (time.time(), meta)
    return meta

def _range_fetch(url, start_b, end_b, timeout=14):
    import random
    deadline = time.time() + timeout
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": f"bytes={start_b}-{end_b}"})
            with urllib.request.urlopen(req, timeout=min(10, timeout)) as resp:
                buf = bytearray()
                while time.time() < deadline:
                    part = resp.read(262144)
                    if not part:
                        break
                    buf += part
                return bytes(buf)
        except urllib.error.HTTPError as ex:
            if ex.code in (429, 502, 503) and attempt < 2 and time.time() < deadline - 1:
                time.sleep(0.35 * (attempt + 1) + random.uniform(0.05, 0.2))
                continue
            raise

def _mkv_range_read(url, start_b, end_b):
    span = max(0, end_b - start_b + 1)
    is_r2 = bool(re.search(r"r2\.dev|r2\.cloudflarestorage\.com", url or "", re.I))
    if span <= 2000000 or is_r2:
        return _range_fetch(url, start_b, end_b, timeout=18)
    import concurrent.futures
    n_parts = 2
    step = (span + n_parts - 1) // n_parts
    ranges = [(start_b + i * step, min(end_b, start_b + (i + 1) * step - 1)) for i in range(n_parts)]
    ranges = [ab for ab in ranges if ab[0] <= ab[1]]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(ranges)) as ex:
        parts = list(ex.map(lambda ab: _range_fetch(url, ab[0], ab[1], 14), ranges))
    return b"".join(parts)

def _mkv_probe_offset_for_ms(url, meta, start_ms, lo, hi, lo_ms, hi_ms):
    total = meta["total"]
    scale_ms = meta["scale_ms"]
    best_pos = None
    cur_lo, cur_hi = max(0, lo), min(total - 1, hi)
    t_lo, t_hi = lo_ms, hi_ms
    learned = []
    for step_i in range(4):
        if cur_hi - cur_lo <= 1200000:
            break
        if t_hi > t_lo and t_lo <= start_ms <= t_hi:
            frac = max(0.03, min(0.97, (start_ms - t_lo) / max(1.0, t_hi - t_lo)))
            mid = cur_lo + int((cur_hi - cur_lo) * frac)
        else:
            mid = (cur_lo + cur_hi) // 2
        probe_span = 393215 if step_i < 2 else 655359
        probe_end = min(total - 1, mid + probe_span)
        try:
            pbuf = _range_fetch(url, mid, probe_end, timeout=8)
        except Exception:
            break
        tc, cl_rel = _mkv_probe_cluster_tc(pbuf, scale_ms)
        if tc is None:
            # Widen once inside 2MB if cluster was unusually large
            try:
                pbuf2 = _range_fetch(url, mid, min(total - 1, mid + 1310719), timeout=9)
                tc, cl_rel = _mkv_probe_cluster_tc(pbuf2, scale_ms)
            except Exception:
                break
            if tc is None:
                break
        cl_abs = mid + cl_rel
        learned.append([int(tc), int(cl_abs)])
        if tc <= start_ms:
            best_pos = cl_abs
            cur_lo, t_lo = cl_abs, tc
            if start_ms - tc <= 22000:
                break
        else:
            cur_hi, t_hi = cl_abs, tc
    if learned:
        cues = meta.setdefault("cues", [])
        cues.extend(learned)
        cues.sort(key=lambda x: x[0])
    if best_pos is None:
        if t_hi > t_lo and lo <= hi and start_ms > t_lo:
            est = lo + int((hi - lo) * min(0.98, max(0.0, (start_ms - t_lo) / max(1.0, t_hi - t_lo))))
            return max(lo, est - 1572864)
        return max(0, lo)
    return max(0, best_pos)

def _mkv_unpack_frames(blk):
    if len(blk) < 4:
        return 0, 0, []
    tnum, p = _ebml_size(blk, 0)
    if p + 3 > len(blk):
        return tnum, 0, []
    rel_tc = int.from_bytes(blk[p:p + 2], "big", signed=True)
    flags = blk[p + 2]
    lacing = (flags >> 1) & 3
    p += 3
    if lacing == 0:
        return tnum, rel_tc, [blk[p:]]
    if p >= len(blk):
        return tnum, rel_tc, []
    n_frames = blk[p] + 1
    p += 1
    sizes = []
    if lacing == 1:  # Xiph
        for _ in range(n_frames - 1):
            s = 0
            while p < len(blk):
                b = blk[p]
                p += 1
                s += b
                if b < 255:
                    break
            sizes.append(s)
    elif lacing == 2:  # Fixed
        rem = max(0, len(blk) - p)
        unit = rem // max(1, n_frames)
        sizes = [unit] * (n_frames - 1)
    elif lacing == 3:  # EBML
        if p < len(blk):
            first_s, p = _ebml_size(blk, p)
            sizes.append(first_s)
            prev = first_s
            for _ in range(n_frames - 2):
                if p >= len(blk):
                    break
                b0 = blk[p]
                nb = 1
                while nb <= 8 and not (b0 & (0x80 >> (nb - 1))):
                    nb += 1
                raw_d, p = _ebml_size(blk, p)
                prev += raw_d - ((1 << (7 * nb - 1)) - 1)
                sizes.append(max(0, prev))
    frames = []
    for s in sizes:
        frames.append(blk[p:p + s])
        p += s
    if p < len(blk):
        frames.append(blk[p:])
    return tnum, rel_tc, frames

_audio_seg_cache = {}
_audio_seg_lock = threading.Lock()

def _mkv_extract_audio_seg(url, track_num, start_sec=0.0, dur_sec=6.0):
    c_key = (url.split("?")[0], int(track_num), round(float(start_sec), 1), round(float(dur_sec), 1))
    with _audio_seg_lock:
        c_hit = _audio_seg_cache.get(c_key)
    if c_hit and (time.time() - c_hit[0] < 300):
        return c_hit[1], None

    meta = _mkv_get_index(url)
    tr = next((a for a in meta["auds"] if a["trackNumber"] == track_num), None)
    if not tr:
        return None, "Track not found in MKV header"
    adts_params = tuple(tr["adts"]) if tr.get("adts") else None
    is_mp3 = "MPEG" in (tr.get("codecId") or "").upper()
    ff_bin = None if (adts_params or is_mp3) else _find_ffmpeg()
    if not adts_params and not is_mp3 and not ff_bin:
        return None, f"Audio codec {tr.get('codec') or tr.get('codecId')} requires hardware/app playback"

    start_ms = max(0, int(round(start_sec * 1000)))
    end_ms = start_ms + max(3000, int(round(dur_sec * 1000)))
    cues = meta["cues"]
    total = meta["total"]
    scale_ms = meta["scale_ms"]
    min_frame_ms = max(0, start_ms - 250)

    byte_start = meta["first_cluster"] or 0
    est_span = 3000000
    if cues:
        best_i = 0
        for idx, (ct, cpos) in enumerate(cues):
            if ct <= start_ms:
                best_i = idx
            else:
                break
        ct0, pos0 = cues[best_i]
        byte_start = pos0
        if best_i + 1 < len(cues):
            ct1, pos1 = cues[best_i + 1]
            if start_ms - ct0 > 5000 and pos1 - pos0 > 9000000:
                byte_start = _mkv_probe_offset_for_ms(url, meta, start_ms, pos0, pos1, ct0, ct1)
        for j in range(best_i + 1, len(cues)):
            if cues[j][0] >= end_ms:
                est_span = max(2400000, (cues[j][1] - byte_start) + 196608)
                break
    elif meta.get("duration_ms") and start_ms > 2000:
        byte_start = _mkv_probe_offset_for_ms(
            url, meta, start_ms, byte_start, total - 1, 0, meta["duration_ms"]
        )

    out = bytearray()
    raw_seg_frames = []
    seg_start_ms, seg_end_ms = None, None
    cur_byte = max(0, byte_start)
    total_fetched = 0
    span_cap = min(9000000, max(2400000, est_span))

    for chunk_idx in range(4):
        if cur_byte >= total - 1 or total_fetched >= 20000000:
            break
        chunk_span = span_cap if chunk_idx == 0 else 4500000
        byte_end = min(total - 1, cur_byte + chunk_span - 1)
        buf = _mkv_range_read(url, cur_byte, byte_end)
        if not buf:
            break
        total_fetched += len(buf)
        pos = buf.find(b"\x1f\x43\xb6\x75")
        last_done_end = 0
        reached_target = False
        while pos >= 0 and pos < len(buf) - 8:
            eid, p2 = _ebml_id(buf, pos)
            esz, p3 = _ebml_size(buf, p2)
            if eid != 0x1F43B675:
                pos = buf.find(b"\x1f\x43\xb6\x75", pos + 1)
                continue
            cend = p3 + esz
            if cend > len(buf):
                if seg_end_ms is not None and seg_end_ms >= end_ms:
                    reached_target = True
                break
            cp = p3
            cl_tc = 0
            while cp < cend - 4:
                ceid, cp2 = _ebml_id(buf, cp)
                cesz, cp3 = _ebml_size(buf, cp2)
                if ceid == 0 or cp3 + cesz > len(buf):
                    break
                nxt_c = min(cend, cp3 + cesz)
                if ceid == 0xE7:
                    cl_tc = int(round(int.from_bytes(buf[cp3:nxt_c], "big") * scale_ms))
                elif ceid == 0xA3:
                    tn, rel_tc, frames = _mkv_unpack_frames(buf[cp3:nxt_c])
                    if tn == track_num and frames:
                        abs_tc = cl_tc + int(round(rel_tc * scale_ms))
                        if abs_tc >= min_frame_ms:
                            if seg_start_ms is None:
                                seg_start_ms = abs_tc
                            seg_end_ms = abs_tc + 45
                            for fr in frames:
                                if not fr:
                                    continue
                                if adts_params:
                                    if len(fr) >= 2 and fr[0] == 0xFF and (fr[1] & 0xF0) == 0xF0:
                                        out += fr
                                    else:
                                        out += _adts_header(len(fr), adts_params) + fr
                                elif is_mp3:
                                    out += fr
                                else:
                                    raw_seg_frames.append((abs_tc, fr))
                elif ceid == 0xA0:
                    bp = cp3
                    while bp < nxt_c - 4:
                        beid, bp2 = _ebml_id(buf, bp)
                        besz, bp3 = _ebml_size(buf, bp2)
                        if beid == 0 or bp3 + besz > nxt_c:
                            break
                        if beid == 0xA1:
                            tn, rel_tc, frames = _mkv_unpack_frames(buf[bp3:bp3 + besz])
                            if tn == track_num and frames:
                                abs_tc = cl_tc + int(round(rel_tc * scale_ms))
                                if abs_tc >= min_frame_ms:
                                    if seg_start_ms is None:
                                        seg_start_ms = abs_tc
                                    seg_end_ms = abs_tc + 45
                                    for fr in frames:
                                        if not fr:
                                            continue
                                        if adts_params:
                                            if len(fr) >= 2 and fr[0] == 0xFF and (fr[1] & 0xF0) == 0xF0:
                                                out += fr
                                            else:
                                                out += _adts_header(len(fr), adts_params) + fr
                                        elif is_mp3:
                                            out += fr
                                        else:
                                            raw_seg_frames.append((abs_tc, fr))
                        bp = bp3 + besz
                cp = nxt_c
            last_done_end = cend
            if seg_end_ms is not None and seg_end_ms >= end_ms:
                reached_target = True
                break
            pos = cend
        if reached_target or cur_byte + len(buf) >= total:
            break
        cur_byte = cur_byte + last_done_end if last_done_end > 0 else (cur_byte + max(1, len(buf)))

    if raw_seg_frames and ff_bin:
        import subprocess
        mkv_mini = _ebml_wrap_audio_mkv(tr, raw_seg_frames)
        proc = subprocess.run(
            [ff_bin, "-hide_banner", "-loglevel", "error", "-threads", "2", "-f", "matroska", "-i", "pipe:0",
             "-map", "0:a:0", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-f", "adts", "pipe:1"],
            input=mkv_mini,
            capture_output=True,
            timeout=12,
        )
        if proc.returncode != 0 or not proc.stdout:
            err_msg = (proc.stderr or b"").decode("utf-8", "ignore")[-160:]
            return None, f"Audio transcode error: {err_msg or proc.returncode}"
        out = bytearray(proc.stdout)
        is_mp3 = False

    mime = "audio/mpeg" if is_mp3 else "audio/aac"
    res_seg = {
        "bytes": bytes(out),
        "mime": mime,
        "start_sec": round((seg_start_ms if seg_start_ms is not None else start_ms) / 1000.0, 3),
        "end_sec": round((seg_end_ms if seg_end_ms is not None else end_ms) / 1000.0, 3),
        "track": track_num,
    }
    if res_seg["bytes"]:
        with _audio_seg_lock:
            if len(_audio_seg_cache) > 64:
                oldest = next(iter(_audio_seg_cache))
                _audio_seg_cache.pop(oldest, None)
            _audio_seg_cache[c_key] = (time.time(), res_seg)
    return res_seg, None

def _mkv_clean_sub_text(raw_b, is_ass=False):
    s = raw_b.decode("utf-8", "ignore").replace("\r", "")
    if is_ass:
        parts = s.split(",", 8)
        if len(parts) == 9:
            s = parts[8]
    s = re.sub(r"\{[^}]*\}", "", s)
    s = s.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
    s = re.sub(r"<[^>]+>", "", s)
    return s.strip()

def _mkv_extract_sub_seg(url, track_num, start_sec=0.0, dur_sec=180.0):
    meta = _mkv_get_index(url)
    if track_num == 1 or any(a.get("trackNumber") == track_num for a in (meta.get("auds") or [])):
        return [], round(start_sec, 3), round(start_sec + dur_sec, 3), "Track is not a text subtitle track"
    if "sub_nums" in meta and meta["sub_nums"] and track_num not in meta["sub_nums"]:
        return [], round(start_sec, 3), round(start_sec + dur_sec, 3), "Subtitle track not found in MKV"
    start_ms = max(0, int(round(start_sec * 1000)))
    end_ms = start_ms + max(20000, int(round(dur_sec * 1000)))
    cues = meta["cues"]
    total = meta["total"]
    scale_ms = meta["scale_ms"]
    byte_start = meta["first_cluster"] or 0
    if cues:
        best_i = 0
        for idx, (ct, cpos) in enumerate(cues):
            if ct <= start_ms:
                best_i = idx
            else:
                break
        byte_start = cues[best_i][1]
    elif meta.get("duration_ms") and start_ms > 2000:
        byte_start = _mkv_probe_offset_for_ms(url, meta, start_ms, byte_start, total - 1, 0, meta["duration_ms"])

    raw_cues = []
    cur_byte = max(0, byte_start)
    for _ in range(3):
        if cur_byte >= total - 1:
            break
        byte_end = min(total - 1, cur_byte + 4500000 - 1)
        buf = _mkv_range_read(url, cur_byte, byte_end)
        if not buf:
            break
        pos = buf.find(b"\x1f\x43\xb6\x75")
        last_done = 0
        reached = False
        while pos >= 0 and pos < len(buf) - 8:
            eid, p2 = _ebml_id(buf, pos)
            esz, p3 = _ebml_size(buf, p2)
            if eid != 0x1F43B675:
                pos = buf.find(b"\x1f\x43\xb6\x75", pos + 1)
                continue
            cend = p3 + esz
            if cend > len(buf):
                break
            cp = p3
            cl_tc = 0
            while cp < cend - 4:
                ceid, cp2 = _ebml_id(buf, cp)
                cesz, cp3 = _ebml_size(buf, cp2)
                if ceid == 0 or cp3 + cesz > len(buf):
                    break
                nxt_c = min(cend, cp3 + cesz)
                if ceid == 0xE7:
                    cl_tc = int(round(int.from_bytes(buf[cp3:nxt_c], "big") * scale_ms))
                    if cl_tc > end_ms:
                        reached = True
                        break
                elif ceid == 0xA3:
                    tn, rel_tc, frames = _mkv_unpack_frames(buf[cp3:nxt_c])
                    if tn == track_num and frames:
                        abs_tc = cl_tc + int(round(rel_tc * scale_ms))
                        if abs_tc > end_ms:
                            reached = True
                            break
                        if abs_tc >= max(0, start_ms - 5000):
                            for fr in frames:
                                txt = _mkv_clean_sub_text(fr, is_ass=b"," in fr[:60] and fr.count(b",") >= 7)
                                if txt:
                                    raw_cues.append({"start": round(abs_tc / 1000.0, 3), "end": round((abs_tc + 3200) / 1000.0, 3), "txt": txt})
                elif ceid == 0xA0:
                    bp = cp3
                    blk_bytes = None
                    blk_dur = 3200
                    while bp < nxt_c - 4:
                        beid, bp2 = _ebml_id(buf, bp)
                        besz, bp3 = _ebml_size(buf, bp2)
                        if beid == 0 or bp3 + besz > nxt_c:
                            break
                        if beid == 0xA1:
                            blk_bytes = buf[bp3:bp3 + besz]
                        elif beid == 0x9B and besz > 0:
                            blk_dur = max(600, min(12000, int(round(int.from_bytes(buf[bp3:bp3 + besz], "big") * scale_ms))))
                        bp = bp3 + besz
                    if blk_bytes:
                        tn, rel_tc, frames = _mkv_unpack_frames(blk_bytes)
                        if tn == track_num and frames:
                            abs_tc = cl_tc + int(round(rel_tc * scale_ms))
                            if abs_tc > end_ms:
                                reached = True
                                break
                            if abs_tc >= max(0, start_ms - 5000):
                                for fr in frames:
                                    txt = _mkv_clean_sub_text(fr, is_ass=b"," in fr[:60] and fr.count(b",") >= 7)
                                    if txt:
                                        raw_cues.append({"start": round(abs_tc / 1000.0, 3), "end": round((abs_tc + blk_dur) / 1000.0, 3), "txt": txt})
                cp = nxt_c
            last_done = cend
            if reached:
                break
            pos = cend
        if reached or cur_byte + len(buf) >= total:
            break
        cur_byte = cur_byte + last_done if last_done > 0 else (cur_byte + max(1, len(buf)))
    return raw_cues, round(start_ms / 1000.0, 2), round(end_ms / 1000.0, 2), None

def _probe_mkv_tracks(url):
    if not url or re.search(r"\.(mp4|m4v|mov|m3u8)(\?|$)", url, re.I):
        return [], [], True
    key = url.split("?")[0]
    with _mkv_track_lock:
        hit = _mkv_track_cache.get(key)
    if hit and time.time() - hit[0] < 1800:
        return hit[1], hit[2], True
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-65535"})
        with urllib.request.urlopen(req, timeout=4.5) as r:
            data = r.read(65536)
        if data[:4] != b"\x1a\x45\xdf\xa3":
            return [], [], True
        auds, subs = _parse_mkv_tracks_bytes(data)
        if not auds:
            req2 = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-262143"})
            data2 = urllib.request.urlopen(req2, timeout=5).read(262144)
            auds, subs = _parse_mkv_tracks_bytes(data2)
        with _mkv_track_lock:
            if len(_mkv_track_cache) > 128:
                _mkv_track_cache.clear()
            _mkv_track_cache[key] = (time.time(), auds, subs)
        return auds, subs, True
    except urllib.error.HTTPError as he:
        if he.code in (401, 403, 404, 410, 451):
            return [], [], False
        return [], [], True
    except Exception:
        return [], [], True

def _source_entry(kind, raw_url, referer="", label="Stream", q="", source_page="", title="", probe_tracks=False):
    hints = _audio_hints_from_text((title or "") + " " + (raw_url or "") + " " + (label or ""))
    aud_tracks, sub_tracks, live_ok = ([], [], True)
    if probe_tracks and kind == "file" and raw_url:
        raw_auds, sub_tracks, live_ok = _probe_mkv_tracks(raw_url)
        aud_tracks = [{k: v for k, v in at.items() if k != "_cp"} for at in raw_auds]
        if aud_tracks:
            real_langs = []
            for at in aud_tracks:
                if at["language"] and at["language"] not in real_langs:
                    real_langs.append(at["language"])
            if real_langs:
                hints["languages"] = real_langs
            first_c = aud_tracks[0].get("codec") or ""
            first_ch = aud_tracks[0].get("channelLayout") or ""
            if first_c:
                hints["codec"] = first_c + (f" ({first_ch})" if first_ch else "")
    codec_hint = "HEVC / H.265" if re.search(r"hevc|x265|h\.265|10bit", raw_url + " " + label, re.I) else (
        "H.264 / AVC" if re.search(r"x264|h\.264|\.mp4", raw_url + " " + label, re.I) else "HLS Adaptive" if kind == "hls" else "Container Video"
    )
    info = {
        "kind": kind,
        "m3u8": raw_url if kind == "hls" else "",
        "file": raw_url if kind == "file" else "",
        "referer": referer,
        "source": source_page,
        "page": source_page,
        "label": label or (q.upper() if q else "Stream"),
        "quality": (q or "").upper() or ("HLS" if kind == "hls" else "HD"),
        "codec": codec_hint,
        "audioHints": hints,
        "audioTracks": aud_tracks,
        "subtitleTracks": sub_tracks,
        "dead": not live_ok,
    }
    info["playlist"] = stream_url_for(info)
    return info

def stream_info(slug, ep="", refresh=False):
    """Resolve a title/episode to validated HLS or direct streamable video sources."""
    key = (slug, str(ep or ""))
    if refresh:
        with _stream_lock:
            _stream_cache.pop(key, None)
    else:
        hit = cached_stream_info(slug, ep)
        if hit:
            return hit
    d = get_detail(slug)
    if not d:
        return None
    title = d.get("title") or ""
    sources = []

    def _try_hls():
        cands_play = list(_embed_links(d, ep))
        imdb_id = _imdb_id_of(d)
        if imdb_id:
            s = _season_of(d)
            u_imdb = f"{PLAY_ORIGIN}/watch/{imdb_id}" + (f"?s={s}&ep={ep}" if (ep and s) else "")
            if u_imdb not in cands_play:
                cands_play.append(u_imdb)
        for link in cands_play:
            try:
                page = _uopen(link, PLAY_ORIGIN + "/", 4).read().decode("utf-8", "ignore")
                m3 = _sealed_url(page)
                if m3:
                    return _source_entry("hls", m3, link, "HLS Adaptive", "AUTO", link, title)
            except Exception:
                continue
        w = _play4u_by_title(d, ep)
        if w:
            try:
                page = _uopen(w, PLAY_ORIGIN + "/", 4).read().decode("utf-8", "ignore")
                m3 = _sealed_url(page)
                if m3:
                    return _source_entry("hls", m3, w, "HLS Adaptive", "AUTO", w, title)
            except Exception:
                pass
        return None

    hls_fut = _resolve_pool.submit(_try_hls)

    # Expand series episodes (including HubDrive Packs & EP's GD) or movie downloads concurrently
    eps = _expand_series_episodes(d)
    cand_items = []
    if ep:
        for x in eps:
            if str(x.get("n")) == str(ep) and x.get("url") and not PLAY_HOSTS.search(x["url"]):
                cand_items.append({"url": x["url"], "label": x.get("label", f"Episode {ep}"), "q": "EP " + str(ep)})
    elif eps:
        ep1 = eps[0]
        if ep1.get("url") and not PLAY_HOSTS.search(ep1["url"]):
            cand_items.append({"url": ep1["url"], "label": ep1.get("label", "Episode 1"), "q": "EP 1"})
    if not cand_items and not ep:
        dls = [
            x for x in (d.get("downloads") or [])
            if x.get("url")
            and not PLAY_HOSTS.search(x["url"])
            and "4khdhub" not in x["url"].lower()
            and "search-recover.php" not in x["url"].lower()
            and not re.search(r"\bpack\b|\.zip\b|packs/", x.get("label", "") + " " + x.get("url", ""), re.I)
        ]
        dls.sort(key=_codec_priority_score)
        tier_pick, seen_idx = [], set()
        for rx in (r"2160p|\b4k\b", r"1080p", r"720p", r"480p"):
            for i, x in enumerate(dls):
                if i not in seen_idx and re.search(rx, f"{x.get('q','')} {x.get('label','')}", re.I):
                    tier_pick.append(x)
                    seen_idx.add(i)
                    break
        for i, x in enumerate(dls):
            if len(tier_pick) >= 6:
                break
            if i not in seen_idx:
                tier_pick.append(x)
                seen_idx.add(i)
        cand_items = tier_pick[:6]

    import concurrent.futures
    fut_map = {_resolve_pool.submit(resolve_link, it["url"]): it for it in cand_items}
    try:
        hls_entry = hls_fut.result(timeout=4.5)
        if hls_entry:
            sources.append(hls_entry)
    except Exception:
        pass

    resolved_files = []
    seen_urls = set()
    deadline = time.time() + 5.8
    try:
        for fut in concurrent.futures.as_completed(list(fut_map.keys()), timeout=5.8):
            it = fut_map[fut]
            try:
                res = fut.result(timeout=0.5)
            except Exception:
                continue
            direct = (res or {}).get("direct") or ""
            if not direct or direct in seen_urls:
                continue
            if ".m3u8" in direct.lower():
                seen_urls.add(direct)
                sources.append(_source_entry("hls", direct, "", it.get("label", ""), it.get("q", ""), it["url"], title))
            elif _is_video_url(direct):
                seen_urls.add(direct)
                resolved_files.append((it, direct))
            if (len(resolved_files) >= 3 or (sources and len(resolved_files) >= 2)) and time.time() > deadline - 3.2:
                break
    except Exception:
        pass

    # Probe exact MKV EBML audio/subtitle tracks across resolved qualities concurrently
    probe_futs = [
        _resolve_pool.submit(_source_entry, "file", direct, "", it.get("label", ""), it.get("q", ""), it["url"], title, True)
        for it, direct in resolved_files
    ]
    for pf in probe_futs:
        try:
            sources.append(pf.result(timeout=4.5))
        except Exception:
            pass

    live = [s for s in sources if not s.get("dead")]
    sources = live
    if not sources:
        return None
    def _parse_gb(s):
        txt = f"{s.get('label') or ''} {s.get('file') or ''}"
        m_gb = re.search(r"(\d+(?:\.\d+)?)\s*GB", txt, re.I)
        if m_gb:
            try:
                return float(m_gb.group(1))
            except Exception:
                pass
        m_mb = re.search(r"(\d+(?:\.\d+)?)\s*MB", txt, re.I)
        if m_mb:
            try:
                return float(m_mb.group(1)) / 1024.0
            except Exception:
                pass
        return 0.0
    def _host_pen(s):
        u = str(s.get("file") or s.get("m3u8") or "")
        if "r2.dev" in u:
            return 2
        if "556138dca" in u or "/hub3/" in u:
            return 1
        return 0
    def _play_tier(s):
        qstr = f"{s.get('quality') or ''} {s.get('label') or ''}"
        gb = _parse_gb(s)
        if s.get("kind") == "hls":
            return 0
        if re.search(r"2160p|\b4k\b", qstr, re.I) or gb > 7.5:
            return 5
        if re.search(r"1440p", qstr, re.I) or gb > 4.5:
            return 4
        if re.search(r"1080p", qstr, re.I):
            return 1
        if re.search(r"720p", qstr, re.I):
            return 2
        if re.search(r"480p", qstr, re.I):
            return 3
        return 2
    sources.sort(key=lambda s: (
        _play_tier(s),
        _host_pen(s),
        1 if "HEVC" in (s.get("codec") or "") or "10Bit" in (s.get("label") or "") else 0,
        0 if (s.get("kind") == "hls" or any(a.get("webSwitchable") for a in (s.get("audioTracks") or []))) else 1,
        round(_parse_gb(s), 2),
        -len(s.get("audioTracks") or []),
    ))
    primary = dict(sources[0])
    primary["sources"] = sources
    with _stream_lock:
        _stream_cache[key] = (time.time(), primary)
    return primary

def prox(u, ref):
    return "/hls?u=" + urllib.parse.quote(u, safe="") + "&r=" + urllib.parse.quote(ref or "", safe="")

def stream_url_for(info):
    if not info:
        return ""
    if info.get("file"):
        return "/stream-file?u=" + urllib.parse.quote(info["file"], safe="")
    return prox(info["m3u8"], info.get("referer", ""))

def rewrite_playlist(body, base, ref):
    out = []
    def sub(m):
        return 'URI="' + prox(urllib.parse.urljoin(base, m.group(1)), ref) + '"'
    for line in body.splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("#"):
            out.append(re.sub(r'URI="([^"]+)"', sub, line))
        else:
            out.append(prox(urllib.parse.urljoin(base, s), ref))
    return "\n".join(out) + "\n"

def player_page(d, ep="", info=None, async_resolve=False):
    slug_q = urllib.parse.quote(d["slug"])
    raw_title = d.get("title") or d["slug"]
    specs = _extract_movie_specs(raw_title, d.get("language", ""), d.get("quality", ""), d.get("downloads"))
    clean_t = specs["cleanTitle"]
    yr = str(d.get("year") or specs["year"] or "")
    imdb_r = _imdb_rating(d.get("imdb", ""), is_series=bool(d.get("season") or d.get("episodes")), plot=d.get("plot", ""))
    sub = f"Episode {ep}" if ep else ""
    if ep:
        best = f"/dl/{slug_q}?ep={ep}"
    else:
        dl = d.get("downloads") or []
        best = f"/dl/{slug_q}?i=0" if dl else ""
    dlbtn = f'<a class="btn watch" href="{best}">⬇ Download</a>' if best else ""

    eps = _expand_series_episodes(d) if (d.get("season") or d.get("episodes")) else (d.get("episodes") or [])
    prev_ep, next_ep = None, None
    if ep and eps:
        ep_nums = [x["n"] for x in eps]
        try:
            idx = ep_nums.index(int(ep))
            if idx > 0:
                prev_ep = ep_nums[idx - 1]
            if idx + 1 < len(ep_nums):
                next_ep = ep_nums[idx + 1]
        except Exception:
            pass
    ep_nav = ""
    if prev_ep:
        ep_nav += f'<a class="btn glass sm" href="/watch/{slug_q}?ep={prev_ep}">← EP {prev_ep}</a>'
    if next_ep:
        ep_nav += f'<a class="btn glass sm" href="/watch/{slug_q}?ep={next_ep}">EP {next_ep} →</a>'

    movie_quals = [
        {"q": (x.get("q") or "HD").upper(), "label": x.get("label", ""), "size": x.get("size", ""), "dl": f"/dl/{slug_q}?i={i}"}
        for i, x in enumerate(d.get("downloads") or [])
    ]
    audio_hints = (info or {}).get("audioHints") or _audio_hints_from_text(raw_title + " " + (d.get("language") or ""))
    sub_meta = " · ".join(
        x for x in (
            f"★ {imdb_r} IMDb" if imdb_r else "",
            yr,
            " · ".join(specs["languages"][:4]),
            specs["audioFormat"],
        ) if x
    )
    meta_strip = f'<div class="vm-ply-submeta"><span>{e(sub_meta)}</span></div>' if sub_meta else ""
    title = clean_t + (f" ({yr})" if yr and yr not in clean_t else "")

    body = f"""
<main class="wrap ply" id="vmPlyWrap">
  <div class="pbar">
    <a class="back" href="/m/{slug_q}/">← Back</a>
    <h1>{e(title)}</h1>{f'<span class="pep">{e(sub)}</span>' if sub else ''}{ep_nav}
  </div>"""
    if info or async_resolve:
        async_url = f"/api/stream/{slug_q}?json=1" + (f"&ep={urllib.parse.quote(ep)}" if ep else "")
        pcfg = {
            "src": stream_url_for(info) if info else "",
            "directUrl": (info.get("file") or info.get("m3u8") or "") if info else "",
            "kind": info.get("kind", "hls") if info else "hls",
            "sources": (info or {}).get("sources", []),
            "audioTracks": (info or {}).get("audioTracks", []),
            "subtitleTracks": (info or {}).get("subtitleTracks", []),
            "audioHints": audio_hints,
            "asyncStreamUrl": async_url,
            "hasCached": bool(info),
            "slug": d["slug"],
            "title": title,
            "poster": d.get("poster", ""),
            "ep": ep or "",
            "nextEp": next_ep,
            "qualities": movie_quals,
        }
        body += f"""
  <div class="vm-player-shell" id="vmPlayerShell">
    <video id="v" playsinline preload="auto" poster="{img(d.get('poster',''))}"></video>
    <div class="vm-sub-box" id="vmSubBox"></div>
    <div class="vm-p-overlay"><div class="vm-spinner"></div></div>
    <div class="vm-gesture-hud" id="vmGestureHud"></div>
    <div class="vm-seek-flash left" id="vmFlashL">-10s</div>
    <div class="vm-seek-flash right" id="vmFlashR">+10s</div>
    <button type="button" class="vm-skip-btn" id="vmSkipBtn">Skip Intro →</button>
    <div class="vm-resume-toast" id="vmResumeToast"></div>
    <div class="vm-next-up" id="vmNextUp"></div>
    <div class="vm-err-box" id="vmErrBox">
      <div><b style="font-size:18px;display:block;margin-bottom:6px">Playback Interrupted</b>
      <p style="color:var(--dim);margin:0 0 14px;font-size:13.5px">Network or host error occurred. Refresh or try another quality or download below.</p>
      <button type="button" class="btn watch" id="vmRetryBtn">↻ Refresh &amp; Retry</button></div>
    </div>
    <div class="vm-pmenu" id="vmPMenu">
      <div class="vm-pmenu-tabs">
        <button type="button" class="vm-pmenu-tab active" data-tab="audio">Audio &amp; Subtitles</button>
        <button type="button" class="vm-pmenu-tab" data-tab="quality">Quality</button>
        <button type="button" class="vm-pmenu-tab" data-tab="speed">Speed</button>
        <button type="button" class="vm-pmenu-tab" data-tab="stats">Picture</button>
      </div>
      <div id="vmPMenuBody"></div>
    </div>
    <div class="vm-controls">
      <div class="vm-progress-wrap" id="vmProgWrap">
        <div class="vm-time-tip" id="vmTimeTip">0:00</div>
        <div class="vm-progress-track">
          <div class="vm-progress-buf" id="vmProgBuf"></div>
          <div class="vm-progress-cur" id="vmProgCur"></div>
        </div>
      </div>
      <div class="vm-ctrl-row">
        <div class="vm-ctrl-grp">
          <button type="button" class="vm-cbtn" id="vmPlayBtn" aria-label="Play or Pause"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></button>
          <button type="button" class="vm-cbtn" id="vmRwBtn" title="Rewind 10s">-10</button>
          <button type="button" class="vm-cbtn" id="vmFwBtn" title="Forward 10s">+10</button>
          <button type="button" class="vm-cbtn" id="vmMuteBtn" aria-label="Mute">🔊</button>
          <input type="range" class="vm-vol" id="vmVol" min="0" max="1" step="0.05" value="1" aria-label="Volume">
          <span class="vm-time" id="vmTimeLbl">0:00 / 0:00</span>
        </div>
        <div class="vm-ctrl-grp">
          <button type="button" class="vm-cbtn" id="vmSubQuickBtn" title="Subtitles On / Off">CC</button>
          <button type="button" class="vm-cbtn" id="vmAudQuickBtn" title="Audio &amp; Subtitles">Audio</button>
          <button type="button" class="vm-cbtn" id="vmAspectBtn" title="Fit / Fill / Zoom">Fit</button>
          <button type="button" class="vm-cbtn" id="vmLockBtn" title="Lock Controls">🔓</button>
          <button type="button" class="vm-cbtn" id="vmSetBtn" title="Quality &amp; Settings">⚙</button>
          <button type="button" class="vm-cbtn vm-hide-mob" id="vmPipBtn" title="Picture in Picture">⧉</button>
          <button type="button" class="vm-cbtn vm-hide-mob" id="vmTheatreBtn" title="Theatre Mode">▭</button>
          <button type="button" class="vm-cbtn" id="vmFsBtn" title="Fullscreen">⛶</button>
        </div>
      </div>
    </div>
  </div>
  <div class="pact">
    {dlbtn}
    <button type="button" class="btn glass sm" id="vmNativeBtn" style="display:none">Live Audio Ready</button>
    {ep_nav}
    <span class="phint">Swipe Left: Brightness · Right: Volume · Pinch: Zoom · J/K/L/F</span>
  </div>
  {meta_strip}
  <script>window.__VM_PLAYER__={safe_json(pcfg)};</script>
  <script src="https://cdn.jsdelivr.net/npm/hls.js@1.7.4/dist/hls.min.js"></script>
  <script src="/static/player.js?v=22"></script>"""
    else:
        body += """
  <div class="pwrap no"><div class="pmsg2"><b>No stream source for this title</b>
  <p>The post has download links only.</p><a class="btn watch" href="#dl">Get the download below</a></div></div>"""

    rows = ""
    if eps:
        for x in eps:
            active_ep = " style='border-color:var(--gold)'" if str(x["n"]) == str(ep) else ""
            rows += (f'<div class="dlrow"{active_ep}><span class="qi">EP {x["n"]}</span><span class="nm">{e(x["label"])}</span>'
                     f'<div class="dl-acts"><a class="go w" href="/watch/{slug_q}?ep={x["n"]}">▶ Watch</a>'
                     f'<a class="go" href="/dl/{slug_q}?ep={x["n"]}">Download ↓</a></div></div>')
    for i, x in enumerate(d.get("downloads") or []):
        sz_chip = f'<span class="sz">{e(x["size"])}</span>' if x.get("size") else ""
        rows += (f'<div class="dlrow"><span class="qi">{e(x["q"].upper())}</span>'
                 f'<span class="nm">{e(x["label"])}</span>{sz_chip}<div class="dl-acts"><a class="go" href="/dl/{slug_q}?i={i}">Download ↓</a></div></div>')
    if rows:
        body += f'<section class="block" id="dl"><h2>{"Episodes &amp; Downloads" if eps else "Download Options"}</h2><div class="dl">{rows}</div></section>'
    return head(title) + header() + body + "</main>" + footer()

def pick_download(d, i=None, ep="", q=""):
    rows = d.get("downloads") or []
    if i is not None and str(i).isdigit() and int(i) < len(rows):
        return rows[int(i)]
    if ep:
        for x in _expand_series_episodes(d):
            if str(x.get("n")) == str(ep):
                for u in (x.get("url"), x.get("watch")):
                    if u and not PLAY_HOSTS.search(u):
                        return {"url": u, "label": x.get("label", ""), "q": "", "size": ""}
                return None
    want = (q or "").upper().replace("-", "")
    if want:
        for x in rows:
            if (x.get("q") or "").upper().replace("-", "") == want:
                return x
    return rows[0] if rows else None

def _fname(url, fallback="video"):
    base = urllib.parse.unquote(os.path.basename(urllib.parse.urlparse(url).path)) or fallback
    return _safe_name(base, fallback)

def _safe_name(name, fallback="video"):
    s = re.sub(r"[^A-Za-z0-9 ._()\[\]-]+", " ", name or "")
    s = re.sub(r"\s+", " ", s).strip(" .")
    return s[:120] or fallback

# ─────────────────────────── json api ───────────────────────────
API_VER = "1.0"
QRANK = ["2160P", "4K", "1080P", "720P", "480P", "360P", "BLURAY", "WEBDL", "WEBRIP",
         "HDRIP", "HDTC", "HQ", "HD"]

def q_of(title):
    m = re.search(r"(2160p|4k|1080p|720p|480p|360p|bluray|blu-ray|web-?dl|webrip|hdrip|hdtc|\bhq\b)",
                  title or "", re.I)
    return m.group(1).upper().replace("-", "") if m else ""

def qrank(q):
    q = (q or "").upper().replace("-", "")
    return QRANK.index(q) if q in QRANK else 99

def qlabel(files):
    """Friendly per-quality summary: one entry per quality with its files."""
    return files

def api_item(p):
    slug = p.get("slug", "")
    poster = p.get("poster", "")
    raw_t = p.get("title", "")
    specs = _extract_movie_specs(raw_t, p.get("language", ""), p.get("quality", ""))
    yr = specs["year"]
    status_lbl = "Newly Released" if yr in ("2025", "2026") else "Newly Indexed"
    obj = {
        "slug": slug,
        "title": raw_t,
        "cleanTitle": specs["cleanTitle"],
        "year": yr,
        "releaseYear": yr,
        "languages": specs["languages"],
        "qualitiesList": specs["qualities"],
        "quality": q_of(raw_t),
        "catalogStatus": status_lbl,
        "verifiedPlayable": bool(cached_stream_info(slug)),
        "poster": poster,
        "image": ("/img?u=" + urllib.parse.quote(poster, safe="")) if poster else "/static/blank.svg",
        "page": "/m/" + slug,
        "api": "/api/movie/" + slug,
        "stream": "/api/stream/" + slug,
    }
    if p.get("trendingRank"):
        obj["trendingRank"] = p["trendingRank"]
    return obj

def api_list(posts, **extra):
    out = {"ok": True, "count": len(posts), "items": [api_item(p) for p in posts]}
    out.update(extra)
    return out

def qualities_of(slug, d):
    quals, order = {}, []
    for x in d.get("downloads", []):
        q = (x.get("q") or "hd").upper().replace("-", "")
        if q not in quals:
            quals[q] = {"quality": q, "sizes": [], "files": []}
            order.append(q)
        quals[q]["files"].append({
            "label": x.get("label", ""),
            "size": x.get("size", ""),
            "url": x.get("url", ""),
            "endpoint": "/api/download/" + slug + "?q=" + urllib.parse.quote(q),
        })
        if x.get("size"):
            quals[q]["sizes"].append(x["size"])
    order.sort(key=qrank)
    return [quals[q] for q in order], order

def api_movie(slug):
    d = get_detail(slug)
    if not d:
        return None
    quallist, order = qualities_of(slug, d)
    eps_raw = _expand_series_episodes(d) if (d.get("season") or d.get("episodes")) else (d.get("episodes") or [])
    episodes = []
    for ep in eps_raw:
        episodes.append({
            "episode": ep["n"],
            "label": ep.get("label", ""),
            "page": ep.get("url", ""),
            "watch": ep.get("watch", ""),
            "download_endpoint": "/api/download/" + slug + "?ep=" + str(ep["n"]),
            "stream_endpoint": "/api/stream/" + slug + "?ep=" + str(ep["n"]),
        })
    poster = d.get("poster", "")
    specs = _extract_movie_specs(d.get("title", ""), d.get("language", ""), d.get("quality", ""), d.get("downloads"))
    rating = _imdb_rating(d.get("imdb", ""), is_series=bool(d.get("season") or episodes), plot=d.get("plot", ""))
    return {
        "ok": True,
        "slug": slug,
        "title": d.get("title", ""),
        "cleanTitle": specs["cleanTitle"],
        "year": d.get("year") or specs["year"],
        "type": d.get("season") or "Movie",
        "genre": d.get("genre", ""),
        "language": d.get("language", ""),
        "languages": specs["languages"],
        "qualitiesList": specs["qualities"],
        "audioFormat": specs["audioFormat"],
        "imdbRating": rating,
        "quality": d.get("quality", ""),
        "stars": d.get("stars", ""),
        "director": d.get("director", ""),
        "plot": d.get("plot", ""),
        "poster": poster,
        "image": ("/img?u=" + urllib.parse.quote(poster, safe="")) if poster else "/static/blank.svg",
        "screenshots": d.get("shots", []),
        "imdb": d.get("imdb", ""),
        "trailer": d.get("trailer", ""),
        "stream": {
            "watch": d.get("watch", ""),
            "endpoint": "/api/stream/" + slug,
            "trailer_embed": d.get("trailer", ""),
            "needs_episode": bool(episodes) and not d.get("watch"),
        },
        "qualities": quallist,
        "available_qualities": order,
        "downloads": d.get("downloads", []),
        "episodes": episodes,
        "page": "/m/" + slug,
    }

API_DOC = {
    "name": "VIVEK MOVIES JSON API",
    "version": API_VER,
    "endpoints": {
        "/api/health": "service status + how many titles are indexed",
        "/api/categories": "all genres with their slugs",
        "/api/home?page=1": "latest releases, 30 per page",
        "/api/category/<slug>?page=1": "one genre from the real catalogue",
        "/api/search?q=pushpa&limit=60": "search the local index of the real catalogue",
        "/api/movie/<slug>": "everything for one title: meta, plot, cast, screenshots, quality ladder, download links, episodes, stream endpoint",
        "/api/qualities/<slug>": "just the quality ladder (480p/720p/1080p/4K + sizes)",
        "/api/stream/<slug>[?ep=1]": "302 to the in-site player page. add &json=1 to get the real m3u8 + referer + a ready proxied playlist URL",
        "/api/download/<slug>?q=1080p[&ep=2]": "302 straight into an instant file download for that quality (or episode) - no host page",
        "/hls?u=<m3u8>&r=<referer>": "HLS proxy used by the player: playlists are rewritten, segments streamed, CORS open",
        "/watch/<slug>[?ep=1]": "the player page - streams inside the site, never redirects out",
        "/dl/<slug>?i=0[&ep=2]": "instant download endpoint: resolves to the real file and starts the transfer",
        "/api/resolve?u=<download page url>": "unwraps one download link all the way to the final direct file (upload page -> host page -> cdn/m3u8) and reports every hop + byte size",
        "/api/file/<slug>?q=1080p[&ep=2]": "same unwrap, but you pass slug+quality and get the parsed JSON with the direct link, size and hop chain",
    },
    "examples": [
        "/api/movie/a-quiet-place-part-2-2021-hindi-dubbed",
        "/api/download/a-quiet-place-part-2-2021-hindi-dubbed?q=1080p",
        "/api/file/a-quiet-place-part-2-2021-hindi-dubbed?q=1080p",
        "/api/stream/a-quiet-place-part-2-2021-hindi-dubbed",
    ],
}

# ─────────────────────────── http ───────────────────────────
ALLOW_IMG = ("image.tmdb.org", "catimages.org", "imgshare.info", "hdhub4u.cl",
             "i.ytimg.com", "blogspot.com", "googleusercontent.com")

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 15
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="text/html; charset=utf-8", cache="no-store"):
        if isinstance(body, str):
            body = body.encode()
        if code == 200 and getattr(self, "command", "GET") == "GET" and _is_fast_cacheable(self.path):
            _fast_set(self.path, (body, ctype, cache))
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        if self.close_connection:
            self.send_header("Connection", "close")
        if self.path.startswith(("/api", "/hls", "/stream-file")):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def do_GET(self):
        if threading.active_count() > 64:
            self.close_connection = True
        if _is_fast_cacheable(self.path):
            hit = _fast_get(self.path)
            if hit is not None:
                body, ctype, cache_hdr = hit
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", cache_hdr)
                if self.close_connection:
                    self.send_header("Connection", "close")
                if self.path.startswith(("/api", "/hls", "/stream-file")):
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
                self.end_headers()
                try:
                    self.wfile.write(body)
                except Exception:
                    pass
                return
        u = urllib.parse.urlparse(self.path)
        path, qs = u.path, urllib.parse.parse_qs(u.query)
        try:
            if path == "/api" or path.startswith("/api/"):
                return self.api(path, qs)
            if path == "/img":
                return self.serve_img(qs.get("u", [""])[0])
            if path in ("/static/style.css", "/static/app.js", "/static/player.js",
                        "/static/favicon.svg", "/static/blank.svg", "/static/vivek-movies.apk"):
                return self.serve_static(path)
            if path in ("/apk", "/download-app", "/download/vivek-movies.apk"):
                return self.serve_static("/static/vivek-movies.apk")
            if path in ("/app", "/app/"):
                apk_p = os.path.join(HERE, "static", "vivek-movies.apk")
                sz = f"{os.path.getsize(apk_p) / 1024:.0f} KB" if os.path.exists(apk_p) else "Building..."
                return self.send(200, head("Download VIVEK MOVIES App") + header() + f"""
<main class="wrap">
  <div class="ph"><h1>VIVEK MOVIES — Native Android &amp; Android TV App</h1><p class="sub">Universal Signed APK v3.0.0 · Native Mobile UI, Separate Android TV Leanback UI, &amp; Hardware Cinema Player</p></div>
  <div class="vm-glass-panel" style="display:grid;gap:16px">
    <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <div class="vm-ott-logo" style="width:62px;height:62px;font-size:24px;color:#ff3b47;border-color:#ff3b47">VM</div>
      <div>
        <h2 style="margin:0;font-size:22px">VIVEK-MOVIES.apk ({sz})</h2>
        <p style="margin:4px 0 0;color:var(--dim);font-size:13.5px">100% Native Android Interface (NOT a WebView) · Onboarding, 5-Tab Navigation, Live Audio/Subtitle Switcher &amp; DownloadManager.</p>
      </div>
      <a class="btn watch" href="/static/vivek-movies.apk" style="margin-left:auto">⬇ Download APK Now</a>
    </div>
    <ul style="margin:0;padding-left:20px;color:#d6daea;line-height:1.8;font-size:13.5px">
      <li><b>Native Mobile OTT Experience:</b> Branded native Splash + Onboarding, 5-tab bottom navigation (Home, OTT &amp; Genres, Search, Downloads &amp; List, Settings), native image cache &amp; detail sheets.</li>
      <li><b>Dedicated Android TV Experience:</b> Separate Leanback D-pad interface (`TvActivity`) with left TV rail, widescreen Hero billboard, and oversized focusable shelves.</li>
      <li><b>Native Cinema Player:</b> Online resolution switcher (`Auto` / `2160p` / `1080p` / `720p` / `480p`), Multi-Audio switching, Subtitles ON/OFF, Screen Lock, Brightness/Volume swipe &amp; Pinch Zoom.</li>
      <li><b>Live Backend Sync:</b> Consumes the live VIVEK MOVIES JSON API directly so new releases on Home, Netflix, Prime Video, and Crunchyroll appear automatically.</li>
    </ul>
  </div>
</main>""" + footer())
            if path == "/health":
                n = _count_all_posts()
                return self.send(200, json.dumps({"ok": True, "indexed": n, "depth": crawl_state["depth"],
                                                  "storage_mode": "writable" if DB_WRITABLE else "overlay"}), "application/json")
            if path in ("/trending", "/trending/"):
                return self.send(200, trending_page())
            if path in ("/discover", "/discover/"):
                return self.send(200, discover_page())
            if path in ("/tv", "/tv/"):
                return self.redirect("/?tv=1")
            if path in ("/profile", "/profile/", "/watchlist", "/watchlist/"):
                return self.send(200, profile_page())
            m = re.match(r"^/info/([^/]+)/?$", path)
            if m:
                return self.send(200, info_page(m.group(1)))
            if path in ("/search", "/search/"):
                q = (qs.get("q", [""])[0] or "").strip()
                try:
                    page = max(1, int((qs.get("page", ["1"])[0] or "1").rstrip("/")))
                except ValueError:
                    page = 1
                posts, pages, total = search_page(q, page=page, per=30)
                return self.send(200, listing(posts, f"Search: {q}" if q else "Search",
                                              f"{total} titles match your query",
                                              base="/search?q=" + urllib.parse.quote(q) + "&page=",
                                              page=page, pages=pages, filters=True, q=q))
            m = re.match(r"^/watch/([^/]+)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                ep = (qs.get("ep", [""])[0] or "").strip()
                d = get_detail(slug)
                if not d:
                    return self.send(404, head("Not found") + header() +
                                     '<main class="wrap"><div class="empty"><h3>Not found</h3><p>Title unavailable.</p><a class="btn watch" href="/">Go Home</a></div></main>' + footer())
                info = cached_stream_info(slug, ep)
                return self.send(200, player_page(d, ep, info, async_resolve=(info is None)))
            if path == "/hls":
                return self.do_hls(qs)
            if path == "/stream-file":
                return self.do_stream_file(qs)
            m = re.match(r"^/dl/([^/]+)/?$", path)
            if m:
                return self.do_download(urllib.parse.unquote(m.group(1)), qs)
            m = re.match(r"^/m/([^/]+)/?$", path)
            if m:
                d = get_detail(urllib.parse.unquote(m.group(1)))
                if not d:
                    return self.send(404, head("Not found") + header() +
                                     '<main class="wrap"><div class="empty"><h3>Page not found</h3>'
                                     '<p>That title is not available right now.</p><a class="btn watch" href="/">Go Home</a></div></main>' + footer())
                return self.send(200, detail_page(d))
            m = re.match(r"^/c/([^/]+)(?:/(?:page/)?(\d+))?/?$", path)
            if m:
                cat = urllib.parse.unquote(m.group(1))
                try:
                    page = max(1, int((qs.get("page", [m.group(2) or "1"])[0] or "1").rstrip("/")))
                except ValueError:
                    page = 1
                flt = {k: (qs.get(k, [""])[0] or "").strip() for k in ("q", "type", "lang", "sort")}
                posts, pages = category_posts(cat, page, flt=flt)
                name = CATMAP.get(cat, cat.replace("-", " ").title())
                act = "movies" if cat == "hd-movies" else ("series" if cat == "web-series" else ("anime" if cat == "animated-movies" else ""))
                return self.send(200, listing(posts, name, "Live catalogue · VIVEK MOVIES",
                                              base=f"/c/{cat}/page/", page=page, pages=pages,
                                              active=act, cat=cat, flt=flt))
            m = re.match(r"^/(?:page/(\d+)/?)?$", path)
            if m:
                is_home = (path == "/" and not m.group(1))
                page = max(1, int(m.group(1) or 1))
                posts = home_posts(page)
                if is_home:
                    return self.send(200, home_page(posts))
                return self.send(200, listing(posts, "Latest Releases", "Fresh uploads, updated live",
                                              base="/page/", page=page, pages=490))
            return self.send(404, head("404") + header() +
                             '<main class="wrap"><div class="empty"><h3>404 — Scene Missing</h3><p>That page does not exist on VIVEK MOVIES.</p><a class="btn watch" href="/">Back to Home</a></div></main>' + footer())
        except Exception as ex:
            self.send(500, head("Error") + header() +
                      f'<main class="wrap"><div class="empty"><h3>Something broke</h3><p>{e(str(ex))}</p><a class="btn watch" href="/">Reload Home</a></div></main>' + footer())

    def do_stream_file(self, qs):
        target = (qs.get("u", [""])[0] or "").strip()
        if not _is_safe_public_url(target):
            return self.send(400, b"bad url", "text/plain")
        # Redirect pre-signed CDN video URLs directly so <video> uses native range streaming
        # without hitting Vercel's 4.5MB serverless response cap or 30s timeout.
        if (qs.get("proxy", [""])[0] != "1") and re.search(
            r"r2\.cloudflarestorage\.com|storage\.googleapis\.com|video-downloads\.googleusercontent\.com|pixeldrain\.|r2\.dev|workers\.dev",
            target, re.I
        ):
            return self.redirect(target)
        extra = {}
        rng = self.headers.get("Range")
        if rng:
            mr = re.match(r"bytes=(\d+)-(\d*)", rng.strip())
            if mr:
                a = int(mr.group(1))
                b = int(mr.group(2)) if mr.group(2) else (a + 2621439)
                b = min(b, a + 2621439)
                extra["Range"] = f"bytes={a}-{b}"
            else:
                extra["Range"] = rng
        elif os.environ.get("VERCEL"):
            extra["Range"] = "bytes=0-2621439"
        try:
            r = _uopen(target, "", 20, extra)
        except urllib.error.HTTPError as ex:
            return self.send(ex.code, b"", "text/plain")
        except Exception:
            return self.send(502, b"", "text/plain")
        self.send_response(getattr(r, "status", 200) or 200)
        ctype = (r.headers.get("Content-Type") or "").lower()
        self.send_header("Content-Type", ctype if ("video" in ctype or "audio" in ctype) else "video/mp4")
        clen = r.headers.get("Content-Length")
        if clen and clen.isdigit():
            self.send_header("Content-Length", clen)
        else:
            self.close_connection = True
        cr = r.headers.get("Content-Range")
        if cr:
            self.send_header("Content-Range", cr)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            sent = 0
            while sent < 3 * 1024 * 1024:
                chunk = r.read(262144)
                if not chunk:
                    break
                self.wfile.write(chunk)
                sent += len(chunk)
        except Exception:
            pass
        finally:
            try:
                r.close()
            except Exception:
                pass

    def do_hls(self, qs):
        target = (qs.get("u", [""])[0] or "").strip()
        ref = (qs.get("r", [""])[0] or "").strip() or (PLAY_ORIGIN + "/")
        if not _is_safe_public_url(target):
            return self.send(400, b"bad url", "text/plain")
        extra = {}
        rng = self.headers.get("Range")
        if rng:
            extra["Range"] = rng
        try:
            r = _uopen(target, ref, 15, extra)
        except urllib.error.HTTPError as ex:
            return self.send(ex.code, b"", "text/plain")
        except Exception:
            return self.send(502, b"", "text/plain")
        try:
            head = r.read(2048)
        except Exception:
            return self.send(502, b"", "text/plain")
        ctype = (r.headers.get("Content-Type") or "").lower()
        pl = urllib.parse.urlparse(target).path.lower()
        if head.lstrip().startswith(b"#EXTM3U") or pl.endswith((".m3u8", ".m3u")):
            try:
                body = head + r.read(6 * 1024 * 1024)
            finally:
                r.close()
            if r.headers.get("Content-Encoding") == "gzip":
                try:
                    body = gzip.decompress(body)
                except Exception:
                    pass
            out = rewrite_playlist(body.decode("utf-8", "ignore"), r.geturl() or target, ref)
            return self.send(200, out, "application/vnd.apple.mpegurl", "no-store")
        self.send_response(getattr(r, "status", 200) or 200)
        if pl.endswith(".vtt") or head.lstrip().startswith(b"WEBVTT"):
            self.send_header("Content-Type", "text/vtt; charset=utf-8")
        else:
            self.send_header("Content-Type", ctype if ctype and "text/html" not in ctype and "text/css" not in ctype else "video/mp2t")
        clen = r.headers.get("Content-Length")
        if clen and clen.isdigit():
            self.send_header("Content-Length", clen)
        else:
            self.close_connection = True
        cr = r.headers.get("Content-Range")
        if cr:
            self.send_header("Content-Range", cr)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            if head:
                self.wfile.write(head)
            while True:
                chunk = r.read(262144)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except Exception:
            pass
        finally:
            try:
                r.close()
            except Exception:
                pass

    def pipe_file(self, url, fname, src=""):
        """Stream the real file to the browser as an attachment (instant download).
        These hosts cap a single range and their signed links die fast, so we walk the
        file in ~10MB chunks and re-resolve the source link whenever one dies."""
        CH = 10 * 1024 * 1024
        ERR = ('<meta http-equiv="refresh" content="2;url=/"><body style="background:#0b0b0c;'
               'color:#eee;font:15px system-ui;padding:40px">That file host is not answering right now. '
               '<a style="color:#f57f26" href="/">Go back</a></body>')

        def fetch(a=0, b=CH - 1, u=None, tmo=90, tries=2):
            for _ in range(tries):
                try:
                    return _uopen(u or url, "", tmo, {"Range": "bytes=%d-%d" % (a, b)})
                except Exception:
                    time.sleep(0.3)
            return None

        def refresh():
            if not src:
                return ""
            try:
                return resolve_link(src).get("direct") or ""
            except Exception:
                return ""

        r = None
        for _ in range(1):
            r = fetch(tmo=6, tries=1)
            if r is not None:
                break
            nd = refresh()
            if nd:
                url = nd
        if r is None:
            try:
                r = _uopen(url, "", 120)
            except Exception:
                return False
        total = None
        m = re.search(r"/\s*(\d+)\s*$", r.headers.get("Content-Range") or "")
        if m:
            total = int(m.group(1))
        elif (r.headers.get("Content-Length") or "").isdigit():
            total = int(r.headers.get("Content-Length"))
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Disposition", 'attachment; filename="%s"' % _safe_name(fname))
        if total:
            self.send_header("Content-Length", str(total))
        else:
            self.close_connection = True
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        pos, alive = 0, True
        while alive and r is not None:
            try:
                while True:
                    chunk = r.read(1 << 18)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    pos += len(chunk)
            except Exception:
                alive = False
            try:
                r.close()
            except Exception:
                pass
            r = None
            if not alive or not total or pos >= total:
                break
            r = None
            for _ in range(2):
                r = fetch(pos, min(pos + CH - 1, total - 1))
                if r is not None:
                    break
                nd = refresh()
                if nd:
                    url = nd
            if r is None:
                break
        return True

    def pipe_hls(self, info, name):
        """No file host on this post - stream the HLS out as one downloadable .ts."""
        try:
            r = _uopen(info["m3u8"], info["referer"], 30)
            body = r.read().decode("utf-8", "ignore")
            base = r.geturl()
            r.close()
            if "#EXT-X-STREAM-INF" in body:
                best, bw = "", -1
                lines = body.splitlines()
                for i, ln in enumerate(lines):
                    if ln.startswith("#EXT-X-STREAM-INF") and i + 1 < len(lines):
                        m = re.search(r"BANDWIDTH=(\d+)", ln)
                        if m and int(m.group(1)) > bw:
                            bw = int(m.group(1))
                            best = urllib.parse.urljoin(base, lines[i + 1].strip())
                if not best:
                    return self.send(404, b"", "text/plain")
                r = _uopen(best, info["referer"], 30)
                body = r.read().decode("utf-8", "ignore")
                base = r.geturl()
                r.close()
            segs = [urllib.parse.urljoin(base, ln.strip()) for ln in body.splitlines()
                    if ln.strip() and not ln.startswith("#")]
            if not segs:
                return self.send(404, b"", "text/plain")
        except Exception:
            return self.send(502, b"", "text/plain")
        self.send_response(200)
        self.send_header("Content-Type", "video/mp2t")
        self.send_header("Content-Disposition", 'attachment; filename="%s.ts"' % _safe_name(name))
        self.send_header("Cache-Control", "no-store")
        self.close_connection = True
        self.end_headers()
        for seg in segs:
            try:
                s = _uopen(seg, info["referer"], 40)
                while True:
                    chunk = s.read(262144)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                s.close()
            except Exception:
                continue

    def do_download(self, slug, qs):
        d = get_detail(slug)
        if not d:
            return self.send(404, "not found", "text/plain")
        i = (qs.get("i", [""])[0] or "").strip()
        ep = (qs.get("ep", [""])[0] or "").strip()
        q = (qs.get("q", [""])[0] or "").strip()
        row = pick_download(d, i, ep, q)
        src = (row or {}).get("url") or ""
        base_name = _safe_name(d.get("title") or slug, "video")
        if ep:
            base_name += " EP" + ep
        if not src:
            info = stream_info(slug, ep)
            if info:
                return self.pipe_hls(info, base_name)
            return self.send(404, b"no downloadable file on this post", "text/plain")
        if PLAY_HOSTS.search(src):
            info = stream_info(slug, ep)
            if info:
                return self.pipe_hls(info, base_name)
            return self.send(404, b"no downloadable file on this post", "text/plain")
        direct = ""
        if re.search(r"\.(mkv|mp4|m4v|webm|ts|m3u8|zip|rar|srt)(\?|$)", src, re.I):
            direct = src
        else:
            direct = resolve_bounded(src, 14)
        if not direct:
            qkey = (row or {}).get("q") or ""
            tried = 0
            for x in (d.get("downloads") or []):
                if tried >= 4:
                    break
                if x.get("url") == src or (qkey and (x.get("q") or "") != qkey):
                    continue
                tried += 1
                nd = resolve_bounded(x.get("url", ""), 12)
                if nd:
                    direct = nd
                    break
        if not direct:
            info = stream_info(slug, ep)
            if info:
                if info.get("file"):
                    direct = info["file"]
                elif not (qs.get("json", [""])[0] in ("1", "true")):
                    return self.pipe_hls(info, base_name)
        if (qs.get("json", [""])[0] in ("1", "true")):
            return self.send(200 if direct else 404, json.dumps({
                "ok": bool(direct),
                "direct": direct,
                "filename": _fname(direct, base_name + ".mkv") if direct else "",
                "label": (row or {}).get("label") or base_name,
                "audioHints": _audio_hints_from_text((d.get("title") or "") + " " + (direct or "")),
            }), "application/json; charset=utf-8")
        if not direct:
            return self.send(200, """<meta http-equiv="refresh" content="2;url=/m/%s/">
<body style="background:#0b0b0c;color:#eee;font:15px system-ui;padding:40px">
That host is unavailable or only a pack wrapper right now. <a style="color:#f57f26" href="/m/%s/">Pick another quality</a></body>"""
                             % (urllib.parse.quote(slug), urllib.parse.quote(slug)))
        # Redirect CDN downloads directly so multi-GB files resume natively and never hit Vercel's 4.5MB limit.
        if (qs.get("proxy", [""])[0] != "1") and re.search(
            r"r2\.cloudflarestorage\.com|storage\.googleapis\.com|video-downloads\.googleusercontent\.com|pixeldrain\.|r2\.dev|workers\.dev",
            direct, re.I
        ):
            return self.redirect(direct)
        ext = os.path.splitext(urllib.parse.urlparse(direct).path)[1].lower()
        if not os.environ.get("VERCEL") and self.pipe_file(direct, _fname(direct, base_name + (ext or ".mkv")), src):
            return
        return self.redirect(direct)

    def redirect(self, url):
        self.send_response(302)
        self.send_header("Location", url)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        if self.path.startswith("/api"):
            self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def api(self, path, qs):
        g = lambda k, d="": (qs.get(k, [d])[0] or d).strip()

        def J(obj, code=200, cache="no-store"):
            return self.send(code, json.dumps(obj, ensure_ascii=False, indent=2),
                             "application/json; charset=utf-8", cache)

        def player_from(page):
            for pat in (r'<iframe[^>]*src="(https?://[^"]+)"',
                        r'href="(https?://hdplay[^"]+)"',
                        r'(https?://[^"\']+\.m3u8[^"\']*)'):
                m = re.search(pat, page)
                if m:
                    return m.group(1)
            return ""

        try:
            if path in ("/api", "/api/"):
                return J(dict(API_DOC, ok=True))

            if path == "/api/health":
                n = _count_all_posts()
                return J({"ok": True, "indexed": n, "depth": crawl_state["depth"],
                          "storage_mode": "writable" if DB_WRITABLE else "overlay",
                          "version": API_VER})

            if path == "/api/sync":
                if not _rate_limit_ok(self.client_address[0], "sync", limit=10, window=60):
                    return J({"ok": False, "error": "rate limit exceeded"}, 429)
                cat_arg = g("cat", "")
                res = sync_catalog(cat=cat_arg, force=(g("force", "1") != "0"))
                _fast_clear()
                return J(res, 200, "no-store")

            if path == "/api/sync/status":
                return J({
                    "ok": True,
                    "indexed": _count_all_posts(),
                    "storage_mode": "writable" if DB_WRITABLE else "overlay",
                    "last_sync_epoch": round(_last_home_sync, 1),
                    "auto_sync_interval_s": 120 if os.environ.get("VERCEL") else 1200,
                }, 200, "no-store")

            if path == "/api/categories":
                return J({"ok": True, "count": len(CATS),
                          "items": [{"slug": s, "name": n, "page": "/c/" + s, "api": "/api/category/" + s}
                                    for s, n in CATS]})

            if path == "/api/home":
                try:
                    page = max(1, int(g("page", "1")))
                except ValueError:
                    page = 1
                force = g("refresh") in ("1", "true", "yes")
                posts = home_posts(page, force=force)
                hdr = "no-store" if force else "public, max-age=60, s-maxage=60, stale-while-revalidate=120"
                return J(api_list(posts, page=page, pages=490,
                                  api_next="/api/home?page=%d" % (page + 1)), 200, hdr)

            m = re.match(r"^/api/category/([^/]+)/?$", path)
            if m:
                cat = urllib.parse.unquote(m.group(1))
                try:
                    page = max(1, int(g("page", "1")))
                except ValueError:
                    page = 1
                force = g("refresh") in ("1", "true", "yes")
                flt = {k: g(k) for k in ("q", "type", "lang", "sort")}
                mode = g("mode").lower()
                hdr = "no-store" if force else "public, max-age=60, s-maxage=60, stale-while-revalidate=120"
                if cat in OTT_META and mode == "trending":
                    tlist = _ott_trending_list(cat, limit=12, force=force)
                    name = OTT_META[cat][0]
                    return J(api_list(tlist, category=cat, name=name, page=1, pages=1, mode="trending",
                                      trending=[api_item(x) for x in tlist]),
                             200, hdr)
                posts, pages = category_posts(cat, page, flt=flt, force=force)
                name = CATMAP.get(cat, cat.replace("-", " ").title())
                extra = {"category": cat, "name": name, "page": page, "pages": pages,
                         "api_next": "/api/category/%s?page=%d" % (cat, page + 1)}
                if cat in OTT_META and page == 1:
                    extra["trending"] = [api_item(x) for x in _ott_trending_list(cat, seed=posts, limit=10)]
                return J(api_list(posts, **extra), 200, hdr)

            if path == "/api/search":
                q = g("q")
                try:
                    limit = min(200, max(1, int(g("limit", "60"))))
                except ValueError:
                    limit = 60
                posts = search(q, limit)
                return J(api_list(posts, query=q), 200, "public, max-age=45, s-maxage=45")

            m = re.match(r"^/api/movie/(.+?)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                d = api_movie(slug)
                if not d:
                    return J({"ok": False, "error": "not found", "slug": slug}, 404)
                return J(d, 200, "public, max-age=180")

            m = re.match(r"^/api/qualities/(.+?)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                d = get_detail(slug)
                if not d:
                    return J({"ok": False, "error": "not found", "slug": slug}, 404)
                quallist, order = qualities_of(slug, d)
                eps_raw = _expand_series_episodes(d) if (d.get("season") or d.get("episodes")) else (d.get("episodes") or [])
                return J({"ok": True, "slug": slug, "title": d.get("title", ""),
                          "available_qualities": order, "qualities": quallist,
                          "stream_endpoint": "/api/stream/" + slug,
                          "episodes": [{"episode": x["n"],
                                        "download_endpoint": "/api/download/%s?ep=%d" % (slug, x["n"]),
                                        "stream_endpoint": "/api/stream/%s?ep=%d" % (slug, x["n"])}
                                       for x in eps_raw]},
                         200, "public, max-age=300")

            m = re.match(r"^/api/stream/(.+?)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                d = get_detail(slug)
                if not d:
                    return J({"ok": False, "error": "not found", "slug": slug}, 404)
                ep = g("ep")
                refresh = g("refresh") in ("1", "true", "yes")
                info = stream_info(slug, ep, refresh=refresh)
                if not info:
                    return J({"ok": False, "error": "Stream unavailable — upstream file may have been removed or is download-only.", "slug": slug,
                              "download": "/api/download/%s" % slug}, 404)
                if g("json") in ("1", "true", "yes"):
                    return J({"ok": True, "slug": slug, "episode": ep or "",
                              "kind": info.get("kind", "hls"),
                              "label": info.get("label", ""),
                              "quality": info.get("quality", ""),
                              "codec": info.get("codec", ""),
                              "audioHints": info.get("audioHints", {}),
                              "audioTracks": info.get("audioTracks", []),
                              "subtitleTracks": info.get("subtitleTracks", []),
                              "sources": info.get("sources", []),
                              "m3u8": info.get("m3u8", ""), "file": info.get("file", ""),
                              "referer": info.get("referer", ""),
                              "playlist": stream_url_for(info),
                              "player": "/watch/%s%s" % (slug, ("?ep=" + ep) if ep else ""),
                              "note": "fetch playlist (already proxied, CORS open)"})
                return self.redirect("/watch/%s%s" % (slug, ("?ep=" + ep) if ep else ""))

            m = re.match(r"^/api/download/(.+?)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                d = get_detail(slug)
                if not d:
                    return J({"ok": False, "error": "not found", "slug": slug}, 404)
                want = g("q").upper().replace("-", "")
                ep, url = g("ep"), ""
                if ep:
                    for x in _expand_series_episodes(d):
                        if str(x.get("n")) == str(ep):
                            return self.redirect("/dl/%s?ep=%s" % (slug, ep))
                if not url and want:
                    for x in d.get("downloads", []):
                        if (x.get("q") or "").upper().replace("-", "") == want:
                            url = x.get("url", "")
                            break
                if not url and not ep and not want:
                    dl = d.get("downloads") or []
                    url = dl[0]["url"] if dl else ""
                if not url:
                    avail = sorted({(x.get("q") or "hd").upper().replace("-", "") for x in d.get("downloads", [])},
                                   key=qrank)
                    if not avail and d.get("episodes"):
                        return self.redirect("/dl/%s?ep=%s" % (slug, ep or "1"))
                    return J({"ok": False, "error": "that quality is not on this post", "slug": slug,
                              "available_qualities": avail,
                              "hint": "/api/download/%s?q=%s" % (slug, (avail[0] if avail else "1080p"))}, 404)
                try:
                    idx = d["downloads"].index(next(x for x in d["downloads"] if x["url"] == url))
                except Exception:
                    idx = 0
                return self.redirect("/dl/%s?i=%d" % (slug, idx))

            if path == "/api/resolve":
                target = g("u") or g("url")
                if not target or not _is_safe_public_url(target):
                    return J({"ok": False, "error": "pass a valid public http(s) ?u=<url>"}, 400)
                if not _rate_limit_ok(self.client_address[0], "resolve", limit=30, window=10):
                    return J({"ok": False, "error": "rate limit exceeded"}, 429)
                return J(resolve_link(target), 200, "public, max-age=600")

            if path == "/api/audio-seg":
                target = g("u")
                try:
                    tnum = int(g("track", "2"))
                    st = max(0.0, float(g("start", "0")))
                    dur = min(30.0, max(3.0, float(g("dur", "10"))))
                except Exception:
                    return J({"ok": False, "error": "invalid parameters"}, 400)
                if not _is_safe_public_url(target):
                    return J({"ok": False, "error": "missing or invalid url"}, 400)
                if not _rate_limit_ok(self.client_address[0], "seg", limit=60, window=10):
                    return J({"ok": False, "error": "rate limit exceeded"}, 429)
                try:
                    seg, err = _mkv_extract_audio_seg(target, tnum, st, dur)
                except urllib.error.HTTPError as hx:
                    return J({"ok": False, "error": f"Upstream HTTP {hx.code}"}, hx.code if hx.code in (429, 502, 503) else 502)
                except Exception as ex:
                    return J({"ok": False, "error": str(ex)[:120]}, 502)
                if err or not seg or not seg.get("bytes"):
                    return J({"ok": False, "error": err or "empty audio segment"}, 422)
                raw = seg["bytes"]
                self.send_response(200)
                self.send_header("Content-Type", seg["mime"])
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "public, max-age=300")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Expose-Headers", "X-Seg-Start, X-Seg-End, X-Track")
                self.send_header("X-Seg-Start", str(seg["start_sec"]))
                self.send_header("X-Seg-End", str(seg["end_sec"]))
                self.send_header("X-Track", str(seg["track"]))
                self.end_headers()
                try:
                    self.wfile.write(raw)
                except Exception:
                    pass
                return

            if path == "/api/sub-seg":
                target = g("u")
                try:
                    tnum = int(g("track", "0"))
                    st = max(0.0, float(g("start", "0")))
                    dur = min(300.0, max(30.0, float(g("dur", "180"))))
                except Exception:
                    return J({"ok": False, "error": "invalid parameters"}, 400)
                if not _is_safe_public_url(target) or tnum <= 0:
                    return J({"ok": False, "error": "missing or invalid url/track"}, 400)
                if not _rate_limit_ok(self.client_address[0], "seg", limit=60, window=10):
                    return J({"ok": False, "error": "rate limit exceeded"}, 429)
                cues, s0, s1, err = _mkv_extract_sub_seg(target, tnum, st, dur)
                if err:
                    return J({"ok": False, "error": err, "cues": []}, 422)
                return J({"ok": True, "track": tnum, "start": s0, "end": s1, "cues": cues}, 200, "public, max-age=300")

            m = re.match(r"^/api/file/(.+?)/?$", path)
            if m:
                slug = urllib.parse.unquote(m.group(1))
                d = get_detail(slug)
                if not d:
                    return J({"ok": False, "error": "not found", "slug": slug}, 404)
                want = g("q").upper().replace("-", "")
                ep = g("ep")
                src = ""
                if ep:
                    for x in _expand_series_episodes(d):
                        if str(x.get("n")) == str(ep):
                            src = x.get("url", "")
                            break
                if not src and want:
                    for x in d.get("downloads", []):
                        if (x.get("q") or "").upper().replace("-", "") == want:
                            src = x.get("url", "")
                            break
                if not src:
                    avail = sorted({(x.get("q") or "hd").upper().replace("-", "")
                                    for x in d.get("downloads", [])}, key=qrank)
                    return J({"ok": False, "error": "pick a quality", "slug": slug,
                              "available_qualities": avail,
                              "hint": "/api/file/%s?q=%s" % (slug, avail[0] if avail else "1080p")}, 400)
                res = resolve_link(src)
                res.update({"slug": slug, "title": d.get("title", ""),
                            "quality": want or "", "episode": ep or "",
                            "source": src})
                if not res.get("ok"):
                    player = d.get("watch") or ""
                    if ep:
                        for x in d.get("episodes", []):
                            if str(x.get("n")) == str(ep):
                                player = x.get("watch") or player
                                break
                    if player:
                        res.update({"player": player, "kind": "player",
                                    "hint": "this host is an ad-gateway, not a file host - use the player link or /api/stream/%s" % slug})
                    if d.get("trailer"):
                        res["trailer"] = d["trailer"]
                return J(res, 200 if res.get("ok") else 502, "public, max-age=600")

            return J({"ok": False, "error": "unknown endpoint", "docs": "/api"}, 404)
        except Exception as ex:
            return J({"ok": False, "error": str(ex)}, 500)

    def serve_static(self, path):
        f = os.path.join(HERE, "static", os.path.basename(path))
        if not os.path.exists(f):
            return self.send(404, "not found", "text/plain")
        ext = path.rsplit(".", 1)[-1].lower()
        ct = {"css": "text/css; charset=utf-8", "js": "application/javascript; charset=utf-8",
              "svg": "image/svg+xml", "apk": "application/vnd.android.package-archive"}.get(ext, "application/octet-stream")
        with open(f, "rb") as fh:
            data = fh.read()
        if ext == "apk":
            self.send_response(200)
            self.send_header("Content-Type", ct)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", 'attachment; filename="VIVEK-MOVIES.apk"')
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except Exception:
                pass
            return
        self.send(200, data, ct, "public, max-age=86400")

    def serve_img(self, url):
        if not url or not url.startswith("http"):
            return self.serve_static("/static/blank.svg")
        host = urllib.parse.urlparse(url).netloc.lower()
        if not any(host.endswith(a) for a in ALLOW_IMG):
            return self.serve_static("/static/blank.svg")
        h = hashlib.sha1(url.encode()).hexdigest()
        ext = os.path.splitext(urllib.parse.urlparse(url).path)[1].lower()
        if ext not in (".jpg", ".jpeg", ".png", ".webp", ".avif"):
            ext = ".jpg"
        for base_d in (IMGD, IMGD_WRITE):
            f = os.path.join(base_d, h + ext)
            if os.path.exists(f) and os.path.getsize(f) > 512:
                with open(f, "rb") as fh:
                    return self.send(200, fh.read(), "image/" + ext[1:].replace("jpg", "jpeg"), "public, max-age=604800")
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": ORIGIN + "/",
                                                       "Accept": "image/avif,image/webp,image/*,*/*;q=0.8"})
            with urllib.request.urlopen(req, timeout=5) as r:
                data = r.read()
                ct = r.headers.get("Content-Type", "image/jpeg")
        except Exception:
            return self.serve_static("/static/blank.svg")
        if len(data) > 512:
            try:
                with open(os.path.join(IMGD_WRITE, h + ext), "wb") as fh:
                    fh.write(data)
            except Exception:
                pass
        return self.send(200, data, ct, "public, max-age=604800")

class PooledHTTPServer(ThreadingHTTPServer):
    request_queue_size = 1024
    daemon_threads = True
    allow_reuse_address = True

def _start_auto_sync_loop():
    if os.environ.get("VERCEL") or os.environ.get("DISABLE_WARMER") == "1":
        return
    def _loop():
        while True:
            time.sleep(1200)
            try:
                sync_catalog(force=False)
                _fast_clear()
            except Exception:
                pass
    threading.Thread(target=_loop, daemon=True, name="vm-auto-sync").start()

def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 98))
    _start_auto_sync_loop()
    srv = PooledHTTPServer(("0.0.0.0", port), H)
    print(f"[ok] serving on 0.0.0.0:{port}", flush=True)
    srv.serve_forever()

if __name__ == "__main__":
    main()

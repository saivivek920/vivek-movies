/* ============================================================================
   VIVEK MOVIES — Frontend Application Engine
   Preserves all real backend APIs; adds glassmorphic OTT hub, trending preview,
   hero rotator, personalization, live search, carousels, and detail/profile UI.
   ============================================================================ */
(function () {
  "use strict";

  const STORE_KEY = "vm_state_v1";
  const OTTS = [
    { slug: "netflix", name: "Netflix", mono: "N", color: "#e50914", tag: "Originals & Series" },
    { slug: "amazon-prime-video", name: "Prime Video", mono: "PV", color: "#00a8e1", tag: "Blockbusters" },
    { slug: "jiohotstar", name: "JioHotstar", mono: "JH", color: "#3b82f6", tag: "Sports & Cinema" },
    { slug: "hbo-max", name: "HBO Max", mono: "MAX", color: "#8b5cf6", tag: "Prestige Drama" },
    { slug: "apple-tv", name: "Apple TV+", mono: "tv+", color: "#e5e7eb", tag: "4K Originals" },
    { slug: "sonyliv", name: "SonyLIV", mono: "LIV", color: "#f59e0b", tag: "Indian Originals" },
    { slug: "zee5", name: "ZEE5", mono: "Z5", color: "#a855f7", tag: "Regional & Hindi" },
    { slug: "crunchyroll", name: "Crunchyroll", mono: "CR", color: "#f47521", tag: "Anime Hub" },
    { slug: "peacock", name: "Peacock", mono: "PC", color: "#22c55e", tag: "Universal & TV" },
  ];

  const TRENDING_TABS = [
    { id: "today", label: "Trending Today", url: "/api/home?page=1" },
    { id: "netflix", label: "Netflix Top 10", url: "/api/category/netflix?mode=trending" },
    { id: "prime", label: "Prime Video", url: "/api/category/amazon-prime-video?mode=trending" },
    { id: "hotstar", label: "JioHotstar", url: "/api/category/jiohotstar?mode=trending" },
    { id: "movies", label: "Movies", url: "/api/category/hd-movies?page=1" },
    { id: "series", label: "Series", url: "/api/category/web-series?page=1" },
    { id: "anime", label: "Anime", url: "/api/category/crunchyroll?mode=trending" },
  ];

  const CAROUSEL_ROWS = [
    { id: "popular", slot: "pre", title: "Popular Movies", kicker: "Blockbusters & Acclaimed Hits", url: "/api/category/hollywood-movies?page=1", link: "/c/hollywood-movies/" },
    { id: "toprated", slot: "mid", title: "Top Rated", kicker: "4K · IMAX & BluRay Masters", url: "/api/category/imax?page=1", link: "/c/imax/" },
    { id: "series", slot: "mid", title: "Popular Series", kicker: "Complete Seasons & Originals", url: "/api/category/web-series?page=1", link: "/c/web-series/" },
    { id: "anime", slot: "mid", title: "Anime Spotlight", kicker: "Crunchyroll & Animated Features", url: "/api/category/crunchyroll?page=1", link: "/c/crunchyroll/" },
    { id: "regional", slot: "post", title: "Regional Cinema", kicker: "Telugu · Tamil · Hindi · Malayalam · Kannada", url: "/api/category/south-hindi-movies?page=1", link: "/c/south-hindi-movies/" },
    { id: "recommended", slot: "post", title: "Recommended For You", kicker: "Matched From Your Activity", url: "/api/home?page=2", link: "/discover" },
  ];

  /* ── Helpers ── */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function imgUrl(poster) {
    if (!poster) return "/static/blank.svg";
    if (poster.startsWith("/img") || poster.startsWith("/static")) return poster;
    return "/img?u=" + encodeURIComponent(poster);
  }
  function qualityBadge(title) {
    const m = String(title || "").match(/(4K|2160p|1080p|720p|480p|HDTC|WEB-DL|BluRay|HDRip)/i);
    return m ? m[1].toUpperCase().replace("WEB-DL", "WEB") : "";
  }
  function extractYear(title) {
    const m = String(title || "").match(/\b((?:19|20)\d{2})\b/);
    return m ? m[1] : "";
  }
  function extractLangs(raw, extra) {
    const t = String(raw || "") + " " + String(extra || "");
    const langs = [];
    for (const [re, lbl] of [
      [/\bhindi\b/i, "Hindi"], [/\benglish\b/i, "English"], [/\btelugu\b/i, "Telugu"],
      [/\btamil\b/i, "Tamil"], [/\bmalayalam\b/i, "Malayalam"], [/\bkannada\b/i, "Kannada"],
      [/\bjapanese\b/i, "Japanese"], [/\bkorean\b/i, "Korean"], [/\bpunjabi\b/i, "Punjabi"],
      [/\bmarathi\b/i, "Marathi"], [/\bbengali\b/i, "Bengali"], [/\bspanish\b/i, "Spanish"], [/\bfrench\b/i, "French"],
    ]) {
      if (re.test(t) && !langs.includes(lbl)) langs.push(lbl);
    }
    return langs;
  }
  function cleanTitle(raw) {
    let s = String(raw || "").split("|")[0];
    s = s.replace(/\[[^\]]*\]/g, " ");
    s = s.replace(/\((?:19|20)\d{2}\)/g, " ");
    s = s.replace(/\b(DS4K|WEB-?DL|WEBRip|Blu-?Ray|HDRip|HDTC|DVDRip|PreDVD|TRUE|UNCUT|UNRATED|EXTENDED|REMASTERED|IMAX|HDR10\+?|Dolby Vision|x264|x265|HEVC|10bit|DDP?\s*5\.1|DD\s*2\.0|AAC|ESubs?|MSubs?|Full Movie|Full Series|Full Event|Complete|Multi\s*Audio|Dual\s*Audio|Hindi Dubbed|UnOfficial|HQ\s*Dub|2160p|4K|1080p|720p|480p|360p|HDR|HQ|HD)\b/gi, " ");
    s = s.replace(/Exclusively on.*$/i, " ").replace(/[-–:\s]+(Action|Comedy|Crime|Drama|Horror|Mystery|Thriller|Sci-Fi|Romance|Fantasy|Adventure)(\/.*)?$/i, " ");
    s = s.replace(/\s+&\s+/g, " ").replace(/\s+/g, " ").trim().replace(/^[-–:.,&\s]+|[-–:.,&\s]+$/g, "");
    return s || String(raw || "");
  }
  const _warmed = new Set();
  function warmStream(slug) {
    if (!slug || _warmed.has(slug)) return;
    _warmed.add(slug);
    fetch("/api/stream/" + encodeURIComponent(slug) + "?json=1", { priority: "low" }).catch(() => {});
  }
  function toast(msg) {
    let wrap = $("#vmToasts");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "vmToasts";
      wrap.className = "vm-toast-wrap";
      document.body.appendChild(wrap);
    }
    clearTimeout(wrap._t);
    wrap.innerHTML = "";
    const el = document.createElement("div");
    el.className = "vm-toast";
    el.textContent = msg;
    wrap.appendChild(el);
    wrap._t = setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity .25s";
      setTimeout(() => el.remove(), 260);
    }, 2400);
  }
  async function apiJson(url) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  /* ── Personalization Store ── */
  const defaultState = () => ({
    activeProfile: "vivek",
    theme: "crimson",
    profiles: {
      vivek: {
        name: "Vivek",
        color: "#e50914",
        watchlist: [],
        favorites: [],
        continueWatching: [],
        history: [],
        searchHistory: [],
        prefs: { lang: "All", subLang: "English", subSize: "18", subColor: "#ffffff", subBg: "0.7", autoNext: true },
      },
      family: {
        name: "Family",
        color: "#f5b942",
        watchlist: [],
        favorites: [],
        continueWatching: [],
        history: [],
        searchHistory: [],
        prefs: { lang: "Hindi", subLang: "English", subSize: "18", subColor: "#ffffff", subBg: "0.7", autoNext: true },
      },
    },
  });

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.profiles) return defaultState();
      return parsed;
    } catch (_) {
      return defaultState();
    }
  }
  let state = loadStore();
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) {}
  }
  function activeProf() {
    if (!state.profiles[state.activeProfile]) {
      state.activeProfile = Object.keys(state.profiles)[0] || "vivek";
    }
    return state.profiles[state.activeProfile];
  }
  function applyTheme(t) {
    state.theme = t || "crimson";
    if (state.theme === "crimson") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", state.theme);
    saveStore();
  }
  function inList(key, slug) {
    return (activeProf()[key] || []).some((x) => x.slug === slug);
  }
  function toggleListItem(key, item) {
    const p = activeProf();
    p[key] = p[key] || [];
    const idx = p[key].findIndex((x) => x.slug === item.slug);
    let added = false;
    if (idx >= 0) {
      p[key].splice(idx, 1);
    } else {
      p[key].unshift({
        slug: item.slug,
        title: item.title || item.slug,
        poster: item.poster || "",
        image: item.image || imgUrl(item.poster),
        ts: Date.now(),
      });
      p[key] = p[key].slice(0, 60);
      added = true;
    }
    saveStore();
    syncHeaderProfile();
    syncCardButtons();
    return added;
  }
  function recordHistory(item) {
    if (!item || !item.slug) return;
    const p = activeProf();
    p.history = (p.history || []).filter((x) => x.slug !== item.slug);
    p.history.unshift({
      slug: item.slug,
      title: item.title || item.slug,
      poster: item.poster || "",
      image: item.image || imgUrl(item.poster),
      genre: item.genre || "",
      ts: Date.now(),
    });
    p.history = p.history.slice(0, 40);
    saveStore();
  }
  function recordSearch(q) {
    q = (q || "").trim();
    if (!q) return;
    const p = activeProf();
    p.searchHistory = (p.searchHistory || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
    p.searchHistory.unshift(q);
    p.searchHistory = p.searchHistory.slice(0, 12);
    saveStore();
  }

  window.VMStore = {
    getState: () => state,
    activeProf,
    applyTheme,
    inList,
    toggleListItem,
    recordHistory,
    saveProgress(item) {
      const p = activeProf();
      p.continueWatching = (p.continueWatching || []).filter((x) => x.slug !== item.slug);
      if (item.duration > 30 && item.time / item.duration < 0.96) {
        p.continueWatching.unshift(item);
        p.continueWatching = p.continueWatching.slice(0, 20);
      }
      saveStore();
    },
    getProgress(slug, ep) {
      const p = activeProf();
      return (p.continueWatching || []).find((x) => x.slug === slug && String(x.ep || "") === String(ep || "")) || null;
    },
    switchProfile(id) {
      if (state.profiles[id]) {
        state.activeProfile = id;
        saveStore();
        syncHeaderProfile();
        toast("Switched to " + state.profiles[id].name);
      }
    },
    createProfile(name) {
      name = (name || "").trim().slice(0, 20);
      if (!name) return null;
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Date.now().toString(36).slice(-3);
      const colors = ["#e50914", "#f5b942", "#3b82f6", "#10b981", "#a855f7"];
      state.profiles[id] = {
        name,
        color: colors[Object.keys(state.profiles).length % colors.length],
        watchlist: [],
        favorites: [],
        continueWatching: [],
        history: [],
        searchHistory: [],
        prefs: { lang: "All", subLang: "English", subSize: "18", subColor: "#ffffff", subBg: "0.7", autoNext: true },
      };
      state.activeProfile = id;
      saveStore();
      syncHeaderProfile();
      return id;
    },
    save: saveStore,
    toast,
  };

  function syncHeaderProfile() {
    const p = activeProf();
    const ava = $("#vmProfAva");
    const nm = $("#vmProfName");
    const wl = $("#vmWlCount");
    if (ava) {
      ava.textContent = (p.name || "V").charAt(0).toUpperCase();
      ava.style.background = `linear-gradient(135deg, ${p.color || "var(--acc)"}, var(--gold))`;
    }
    if (nm) nm.textContent = p.name || "Vivek";
    if (wl) {
      const n = (p.watchlist || []).length;
      wl.textContent = n;
      wl.style.display = n > 0 ? "grid" : "none";
    }
  }

  /* ── Card Renderers (Poster 2:3 · Continue 16:9 · Widescreen 16:9) ── */
  function buildCard(item, opts) {
    opts = opts || {};
    const slug = item.slug;
    const rawTitle = item.title || slug;
    const yr = item.year || extractYear(rawTitle);
    const baseClean = item.cleanTitle || cleanTitle(rawTitle);
    const poster = item.image || imgUrl(item.poster);
    const saved = inList("watchlist", slug);
    const href = opts.href || `/m/${encodeURIComponent(slug)}/`;
    return `<div class="card" data-slug="${esc(slug)}" data-title="${esc(rawTitle)}" data-poster="${esc(item.poster || "")}">
      <a href="${href}" title="${esc(baseClean)}">
        <div class="poster">
          <img src="${esc(poster)}" alt="${esc(baseClean)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'">
          <span class="pl">▶</span>
        </div>
        <h3>${esc(baseClean)}</h3>
        ${yr ? `<div class="vm-card-sub">${esc(yr)}</div>` : ""}
      </a>
      <div class="vm-card-acts">
        <button type="button" class="vm-mini-btn js-preview" title="More Info" data-slug="${esc(slug)}">ⓘ</button>
        <button type="button" class="vm-mini-btn js-wl ${saved ? "active" : ""}" title="${saved ? "In My List" : "Add to My List"}" data-slug="${esc(slug)}">${saved ? "✓" : "+"}</button>
      </div>
    </div>`;
  }

  function buildContinueCard(item) {
    const slug = item.slug;
    const clean = item.cleanTitle || cleanTitle(item.title || slug);
    const pct = Math.min(100, Math.max(4, Math.round(((item.time || 0) / Math.max(1, item.duration || 1)) * 100)));
    const poster = item.image || imgUrl(item.poster);
    const href = `/watch/${encodeURIComponent(slug)}${item.ep ? "?ep=" + encodeURIComponent(item.ep) : ""}`;
    return `<div class="vm-cw-card" data-slug="${esc(slug)}" data-title="${esc(item.title || slug)}" data-poster="${esc(item.poster || "")}">
      <a href="${href}" title="Resume ${esc(clean)}">
        <div class="vm-cw-thumb">
          <img src="${esc(poster)}" alt="${esc(clean)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'">
          <span class="vm-cw-play">▶</span>
          <div class="vm-cw-bar"><i style="width:${pct}%"></i></div>
        </div>
        <div class="vm-cw-meta"><b>${esc(clean)}</b><span>${item.ep ? "EP " + esc(item.ep) : pct + "%"}</span></div>
      </a>
    </div>`;
  }

  function buildWideCard(item) {
    const slug = item.slug;
    const rawTitle = item.title || slug;
    const clean = item.cleanTitle || cleanTitle(rawTitle);
    const yr = item.year || extractYear(rawTitle);
    const poster = (item.screenshots && item.screenshots.length) ? imgUrl(item.screenshots[0]) : (item.image || imgUrl(item.poster));
    return `<div class="vm-wcard" data-slug="${esc(slug)}" data-title="${esc(rawTitle)}" data-poster="${esc(item.poster || "")}">
      <a href="/m/${encodeURIComponent(slug)}/" title="${esc(clean)}">
        <div class="vm-wcard-img">
          <img src="${esc(poster)}" alt="${esc(clean)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'">
          <div class="vm-wcard-scrim"></div>
          <div class="vm-wcard-info"><b>${esc(clean)}</b>${yr ? `<span>${esc(yr)}</span>` : ""}</div>
        </div>
      </a>
    </div>`;
  }

  function syncCardButtons() {
    $$(".js-wl").forEach((btn) => {
      const slug = btn.dataset.slug;
      const saved = inList("watchlist", slug);
      btn.classList.toggle("active", saved);
      btn.textContent = saved ? "✓" : "+";
    });
  }

  /* ── Cinematic Preview & Trailer Modal ── */
  const movieCache = new Map();
  async function getMovieCached(slug) {
    if (movieCache.has(slug)) return movieCache.get(slug);
    const d = await apiJson("/api/movie/" + encodeURIComponent(slug));
    movieCache.set(slug, d);
    return d;
  }

  const VMPreview = {
    _stopTimer: null,
    open: async function (slug, fallback) {
      if (window.VMHoverPreview) window.VMHoverPreview.stop(true);
      clearTimeout(VMPreview._stopTimer);
      let modal = $("#vmPreviewModal");
      if (!modal) {
        modal = document.createElement("div");
        modal.id = "vmPreviewModal";
        modal.className = "vm-modal";
        modal.innerHTML = `
          <div class="vm-modal-card" role="dialog" aria-modal="true">
            <div class="vm-modal-media" id="vmPrevMedia">
              <button type="button" class="vm-modal-close" id="vmPrevClose" aria-label="Close">✕</button>
              <div id="vmPrevVisual" style="width:100%;height:100%"></div>
            </div>
            <div class="vm-modal-body" id="vmPrevBody"></div>
          </div>`;
        document.body.appendChild(modal);
        $("#vmPrevClose", modal).onclick = () => VMPreview.close();
        modal.addEventListener("click", (ev) => { if (ev.target === modal) VMPreview.close(); });
      }
      modal.classList.add("open");
      const media = $("#vmPrevVisual");
      const body = $("#vmPrevBody");
      const imgSrc = (fallback && (fallback.image || imgUrl(fallback.poster))) || "/static/blank.svg";
      const fbClean = cleanTitle((fallback && fallback.title) || slug);
      media.innerHTML = `<img src="${esc(imgSrc)}" alt="Preview" style="filter:brightness(.65)"><div style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-weight:700">Loading preview…</div>`;
      body.innerHTML = `<h2 style="font-size:22px">${esc(fbClean)}</h2><p style="color:var(--dim);margin:8px 0 0">Fetching live metadata & trailer…</p>`;

      try {
        const d = await getMovieCached(slug);
        if (!modal.classList.contains("open")) return;
        const mTitle = d.cleanTitle || cleanTitle(d.title || slug);
        const yr = d.year || extractYear(d.title);
        const trailer = d.trailer || "";
        const posterBg = (d.screenshots && d.screenshots.length) ? imgUrl(d.screenshots[0]) : (d.image || imgSrc);
        if (trailer) {
          const src = trailer + (trailer.includes("?") ? "&" : "?") + "autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1";
          media.innerHTML = `<iframe src="${esc(src)}" allow="autoplay;encrypted-media;picture-in-picture;fullscreen" allowfullscreen title="Trailer"></iframe>`;
          VMPreview._stopTimer = setTimeout(() => {
            if (!modal.classList.contains("open")) return;
            media.innerHTML = `<img src="${esc(posterBg)}" alt="${esc(mTitle)}" style="object-fit:cover;filter:brightness(.78)">
              <div style="position:absolute;left:16px;bottom:16px;padding:6px 12px;border-radius:9px;background:rgba(0,0,0,.78);font-size:12px;color:var(--dim)">20s preview ended</div>`;
          }, 20000);
        } else {
          media.innerHTML = `<img src="${esc(posterBg)}" alt="${esc(mTitle)}" style="object-fit:cover;filter:brightness(.78)">
            <div style="position:absolute;left:16px;bottom:16px;padding:6px 12px;border-radius:9px;background:rgba(0,0,0,.78);font-size:12px;color:var(--dim)">Official trailer unavailable — showing poster</div>`;
        }
        const langs = (d.languages && d.languages.length) ? d.languages : extractLangs(d.title, d.language);
        const quals = (d.qualitiesList && d.qualitiesList.length) ? d.qualitiesList : (d.quality ? [d.quality] : []);
        const metaRow = [
          yr && `<span class="vm-yr-badge">${esc(yr)}</span>`,
          d.imdbRating && `<span class="vm-imdb-pill">★ <b>${esc(d.imdbRating)}</b> IMDb</span>`,
          d.genre && `<span class="pill">${esc(d.genre)}</span>`,
        ].filter(Boolean).join("");
        const langChips = langs.map((l) => `<span class="vm-chip lang">🎧 ${esc(l)}</span>`).join("");
        const qualChips = quals.map((q) => `<span class="vm-chip qual">${esc(q)}</span>`).join("");
        const saved = inList("watchlist", slug);
        const hasWatch = Boolean((d.stream && d.stream.watch) || (d.episodes && d.episodes.length));
        const watchBtn = hasWatch
          ? `<a class="btn watch" href="/watch/${encodeURIComponent(slug)}">▶ Watch Now</a>`
          : `<a class="btn watch" href="/m/${encodeURIComponent(slug)}/">▶ Open Stream & Downloads</a>`;
        body.innerHTML = `
          <h2 style="font-size:24px;line-height:1.2">${esc(mTitle)}</h2>
          ${metaRow ? `<div class="vm-dmeta" style="margin-top:8px">${metaRow}</div>` : ""}
          ${(langChips || qualChips) ? `<div class="vm-pchips" style="margin-top:10px;margin-bottom:0">${langChips}${qualChips}</div>` : ""}
          ${d.plot ? `<p class="plot" style="margin-top:12px">${esc(d.plot)}</p>` : ""}
          ${d.stars || d.director ? `<div class="crew" style="margin-top:12px">
            ${d.director ? `<div><b>Director</b>${esc(d.director)}</div>` : ""}
            ${d.stars ? `<div><b>Stars</b>${esc(d.stars)}</div>` : ""}
          </div>` : ""}
          <div class="actions" style="margin-top:18px">
            ${watchBtn}
            <a class="btn glass" href="/m/${encodeURIComponent(slug)}/">Full Details</a>
            <button type="button" class="btn glass js-modal-wl ${saved ? "in-list" : ""}">${saved ? "✓ In Watchlist" : "+ Watchlist"}</button>
          </div>`;
        $(".js-modal-wl", body).onclick = function () {
          const added = toggleListItem("watchlist", d);
          this.classList.toggle("in-list", added);
          this.textContent = added ? "✓ In Watchlist" : "+ Watchlist";
          toast(added ? "Added to Watchlist" : "Removed from Watchlist");
        };
      } catch (err) {
        body.innerHTML = `<h3>${esc((fallback && fallback.title) || slug)}</h3>
          <p style="color:var(--dim)">Could not load full preview right now.</p>
          <div class="actions"><a class="btn watch" href="/m/${encodeURIComponent(slug)}/">Open Page</a></div>`;
      }
    },
    close: function () {
      clearTimeout(VMPreview._stopTimer);
      const modal = $("#vmPreviewModal");
      if (!modal) return;
      modal.classList.remove("open");
      const vis = $("#vmPrevVisual");
      if (vis) vis.innerHTML = "";
    },
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (window.VMHoverPreview) window.VMHoverPreview.stop(true);
      const m = $("#vmPreviewModal");
      if (m && m.classList.contains("open")) VMPreview.close();
      const hv = $("#vmHeroVideo");
      if (hv) { hv.classList.remove("playing"); hv.innerHTML = ""; }
    }
  });
  window.VMPreview = VMPreview;

  /* ── Splash, Header, Live Search, Drawer ── */
  function initChrome() {
    applyTheme(state.theme);
    syncHeaderProfile();

    const splash = $("#vmSplash");
    if (splash) {
      const done = sessionStorage.getItem("vm_intro_done") === "1";
      const finishIntro = () => {
        splash.classList.add("hide");
        try { sessionStorage.setItem("vm_intro_done", "1"); } catch (_) {}
      };
      const skipBtn = $("#vmSkipIntro");
      if (skipBtn) skipBtn.onclick = finishIntro;
      if (done) {
        splash.classList.add("hide");
      } else {
        const pWrap = $("#vmSplashParticles");
        if (pWrap) {
          for (let i = 0; i < 16; i++) {
            const dot = document.createElement("span");
            dot.className = "vm-sp-dot";
            const sz = 2 + (i % 4);
            dot.style.cssText = `width:${sz}px;height:${sz}px;left:${(i * 19 + 7) % 94}%;top:${35 + ((i * 23) % 55)}%;animation-delay:${(i % 5) * 0.25}s`;
            pWrap.appendChild(dot);
          }
        }
        setTimeout(finishIntro, 1250);
      }
    }

    const hd = $(".hd");
    const topBtn = $("#vmTopBtn");
    window.addEventListener("scroll", () => {
      const y = window.scrollY;
      if (hd) hd.classList.toggle("scrolled", y > 24);
      if (topBtn) topBtn.classList.toggle("show", y > 500);
    }, { passive: true });
    if (topBtn) topBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

    // Mobile drawer
    const ham = $("#vmHamBtn"), drawer = $("#vmDrawer");
    if (ham && drawer) {
      ham.onclick = () => drawer.classList.add("open");
      $$(".js-drawer-close", drawer).forEach((el) => { el.onclick = () => drawer.classList.remove("open"); });
    }

    // Universal horizontal row arrows (Latest Releases, OTT Hub, Similar, etc.)
    document.addEventListener("click", (ev) => {
      const rBtn = ev.target.closest(".js-rail-scroll");
      if (!rBtn) return;
      const rail = rBtn.parentElement && rBtn.parentElement.querySelector(".vm-carousel");
      if (rail) rail.scrollBy({ left: (rBtn.classList.contains("next") ? 1 : -1) * Math.max(320, rail.clientWidth * 0.78), behavior: "smooth" });
    });

    // Quick Profile Switcher Popover in header
    const profWrap = $("#vmProfWrap"), profBtn = $("#vmProfBtn"), profDrop = $("#vmProfDrop");
    function renderProfDrop() {
      if (!profDrop) return;
      const cur = activeProf();
      const profList = Object.entries(state.profiles).map(([id, prof]) => `
        <button type="button" class="vm-prof-opt ${id === state.activeProfile ? "active" : ""} js-pd-sw" data-id="${esc(id)}">
          <span class="prof-ava" style="width:24px;height:24px;font-size:11px;background:${esc(prof.color)}">${esc(prof.name.charAt(0).toUpperCase())}</span>
          <span style="flex:1">${esc(prof.name)}</span>
          <span style="font-size:11px;color:var(--faint)">${id === state.activeProfile ? "✓" : (prof.watchlist || []).length}</span>
        </button>`).join("");
      profDrop.innerHTML = `
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--faint);padding:4px 10px 6px;font-weight:700">Profiles</div>
        ${profList}
        <div class="vm-prof-div"></div>
        <div style="display:flex;gap:6px;padding:4px 6px 6px">
          <input id="vmPdNewInp" placeholder="New profile…" style="flex:1;min-width:0;background:rgba(255,255,255,.07);border:1px solid var(--line);border-radius:6px;padding:5px 8px;font-size:12px">
          <button type="button" class="btn watch sm" id="vmPdAddBtn">+</button>
        </div>
        <div class="vm-prof-div"></div>
        <a class="vm-prof-opt" href="/profile">My List (${(cur.watchlist || []).length}) &amp; Preferences</a>
        <a class="vm-prof-opt" href="/app">Android &amp; TV App (APK)</a>`;
      $$(".js-pd-sw", profDrop).forEach((b) => {
        b.onclick = () => { window.VMStore.switchProfile(b.dataset.id); renderProfDrop(); renderPersonalRails(); toast("Switched to " + activeProf().name); };
      });
      const addB = $("#vmPdAddBtn", profDrop), inpN = $("#vmPdNewInp", profDrop);
      if (addB && inpN) {
        addB.onclick = () => { if (window.VMStore.createProfile(inpN.value)) { renderProfDrop(); toast("Profile created"); } };
      }
    }
    if (profWrap && profBtn && profDrop) {
      profBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        renderProfDrop();
        profWrap.classList.toggle("open");
      });
      document.addEventListener("click", (ev) => {
        if (!ev.target.closest("#vmProfWrap")) profWrap.classList.remove("open");
      });
    }

    // OTT dropdown tap support (desktop hover still works)
    const ottDd = $(".vm-nav-has-dd");
    if (ottDd) {
      const ddTrigger = $(":scope > a", ottDd);
      if (ddTrigger) {
        ddTrigger.addEventListener("click", (ev) => {
          if (window.matchMedia("(hover: none)").matches) {
            ev.preventDefault();
            ottDd.classList.toggle("open");
          }
        });
      }
      document.addEventListener("click", (ev) => {
        if (!ev.target.closest(".vm-nav-has-dd")) ottDd.classList.remove("open");
      });
    }

    // Full-Screen Spotlight Search Overlay
    const overlay = $("#vmSearchOverlay"), inp = $("#vmSearchInput"), overlayBody = $("#vmSearchOverlayBody");
    const form = $("#vmSearchForm"), searchOpenBtn = $("#vmSearchOpenBtn"), mobSearchBtn = $("#vmMobSearchBtn"), closeBtn = $("#vmSearchCloseBtn");
    function renderOverlaySuggestions() {
      if (!overlayBody) return;
      const hist = activeProf().searchHistory || [];
      const hot = ["Pushpa", "Stranger Things", "Anime", "Telugu", "Hindi", "4K", "Marvel", "Netflix"];
      overlayBody.innerHTML = `
        ${hist.length ? `<div><div class="vm-ssec-h">Recent Searches</div>
          <div class="vm-stags">${hist.slice(0, 8).map((q) => `<a class="vm-stag" href="/search?q=${encodeURIComponent(q)}">${esc(q)}</a>`).join("")}</div></div>` : ""}
        <div><div class="vm-ssec-h">Trending &amp; Popular Queries</div>
          <div class="vm-stags">${hot.map((q) => `<a class="vm-stag" href="/search?q=${encodeURIComponent(q)}">${esc(q)}</a>`).join("")}</div></div>`;
    }
    function openSearchOverlay() {
      if (!overlay) return;
      overlay.classList.add("open");
      if (!inp || !inp.value.trim()) renderOverlaySuggestions();
      if (inp) setTimeout(() => inp.focus(), 40);
    }
    function closeSearchOverlay() {
      if (overlay) overlay.classList.remove("open");
    }
    if (searchOpenBtn) searchOpenBtn.onclick = openSearchOverlay;
    if (mobSearchBtn) mobSearchBtn.onclick = openSearchOverlay;
    if (closeBtn) closeBtn.onclick = closeSearchOverlay;
    if (overlay) overlay.addEventListener("click", (ev) => { if (ev.target === overlay) closeSearchOverlay(); });
    if (form && inp) form.addEventListener("submit", () => recordSearch(inp.value));

    if (inp && overlayBody) {
      let timer = null;
      inp.addEventListener("input", () => {
        const q = inp.value.trim();
        clearTimeout(timer);
        if (!q) return renderOverlaySuggestions();
        timer = setTimeout(async () => {
          try {
            const res = await apiJson("/api/search?q=" + encodeURIComponent(q) + "&limit=12");
            const items = res.items || [];
            if (!items.length) {
              overlayBody.innerHTML = `<div class="empty sm"><p>No instant matches for "${esc(q)}" — press Enter for full catalog search.</p></div>`;
            } else {
              overlayBody.innerHTML = `<div><div class="vm-ssec-h" style="display:flex;justify-content:space-between"><span>Results (${res.count})</span><a href="/search?q=${encodeURIComponent(q)}" style="color:#fff">View All Results →</a></div><div class="vm-sres-grid">${items.map((it) => buildCard(it)).join("")}</div></div>`;
              syncCardButtons();
            }
          } catch (_) {}
        }, 200);
      });
      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          closeSearchOverlay();
          VMPreview.close();
          if (drawer) drawer.classList.remove("open");
          if (profWrap) profWrap.classList.remove("open");
        }
        if ((ev.key === "/" || (ev.ctrlKey && ev.key.toLowerCase() === "k")) && !/input|textarea|select/i.test(document.activeElement.tagName)) {
          ev.preventDefault();
          openSearchOverlay();
        }
      });
    }

    // Delegated card Watchlist & Preview clicks
    document.addEventListener("click", (ev) => {
      const prevBtn = ev.target.closest(".js-preview");
      if (prevBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const card = prevBtn.closest("[data-slug]");
        VMPreview.open(prevBtn.dataset.slug, card ? { title: card.dataset.title, poster: card.dataset.poster } : null);
        return;
      }
      const wlBtn = ev.target.closest(".js-wl");
      if (wlBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const card = wlBtn.closest("[data-slug]");
        const added = toggleListItem("watchlist", {
          slug: wlBtn.dataset.slug,
          title: card ? card.dataset.title : wlBtn.dataset.slug,
          poster: card ? card.dataset.poster : "",
        });
        toast(added ? "Added to Watchlist" : "Removed from Watchlist");
      }
    });
  }

  /* ── Homepage: Hero Rotator, Continue Watching, Trending, Glass OTT Hub, Carousels ── */
  function initHome() {
    const heroEl = $("#vmHero");
    if (!heroEl) return;
    const baseItems = (window.__VM_HOME__ || []).slice(0, 8);
    let heroIdx = 0, heroTimer = null, heroMuted = true, currentTrailerSlug = "";
    const heroSlides = new Map();

    async function renderHero(idx) {
      if (!baseItems.length) return;
      heroIdx = (idx + baseItems.length) % baseItems.length;
      const base = baseItems[heroIdx];
      let d = heroSlides.get(base.slug);
      if (!d) {
        d = base;
        getMovieCached(base.slug).then((full) => {
          heroSlides.set(base.slug, full);
          if (baseItems[heroIdx] && baseItems[heroIdx].slug === base.slug) paintHero(full);
        }).catch(() => {});
      }
      paintHero(d);
      $$(".vm-dot", heroEl).forEach((dot, i) => dot.classList.toggle("active", i === heroIdx));
    }

    function ytEmbedBg(url) {
      const m = String(url || "").match(/embed\/([^?&/]+)/);
      if (!m) return "";
      const id = m[1];
      return `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&controls=0&showinfo=0&rel=0&iv_load_policy=3&loop=1&playlist=${id}&playsinline=1&enablejsapi=1`;
    }

    function paintHero(d) {
      const bg = $("#vmHeroBg"), vid = $("#vmHeroVideo"),
        title = $("#vmHeroTitle"), meta = $("#vmHeroMeta"),
        desc = $("#vmHeroDesc"), acts = $("#vmHeroActs");
      const art = d.image || imgUrl(d.poster);
      const backdrop = (d.screenshots && d.screenshots.length) ? imgUrl(d.screenshots[0]) : art;
      if (bg) bg.style.backgroundImage = `url("${backdrop}")`;

      const yr = d.year || extractYear(d.title);
      const clean = d.cleanTitle || cleanTitle(d.title || d.slug);
      const langs = (d.languages && d.languages.length) ? d.languages : extractLangs(d.title, d.language);
      const quals = (d.qualitiesList && d.qualitiesList.length) ? d.qualitiesList : ((d.quality || qualityBadge(d.title)) ? [d.quality || qualityBadge(d.title)] : []);
      if (title) title.textContent = clean;

      // Subtle background trailer crossfade after initial hero render (20s max preview)
      clearTimeout(heroEl._tfTimer);
      clearTimeout(heroEl._stop20sTimer);
      heroEl.classList.remove("trailer-focus");
      if (vid) {
        const bgUrl = d.trailer ? ytEmbedBg(d.trailer) : "";
        if (bgUrl && currentTrailerSlug !== d.slug) {
          currentTrailerSlug = d.slug;
          heroMuted = true;
          vid.classList.remove("playing");
          vid.innerHTML = `<iframe id="vmHeroIframe" src="${esc(bgUrl)}" allow="autoplay;encrypted-media" title="Background Trailer"></iframe>`;
          const ifr = $("#vmHeroIframe", vid);
          if (ifr) ifr.onload = () => setTimeout(() => vid.classList.add("playing"), 400);
          setTimeout(() => vid.classList.add("playing"), 900);
          heroEl._tfTimer = setTimeout(() => heroEl.classList.add("trailer-focus"), 3600);
          heroEl._stop20sTimer = setTimeout(() => {
            if (currentTrailerSlug === d.slug) {
              vid.classList.remove("playing");
              vid.innerHTML = "";
              heroEl.classList.remove("trailer-focus");
            }
          }, 20000);
        } else if (bgUrl && currentTrailerSlug === d.slug) {
          vid.classList.add("playing");
          heroEl._tfTimer = setTimeout(() => heroEl.classList.add("trailer-focus"), 3600);
        } else {
          currentTrailerSlug = "";
          vid.classList.remove("playing");
          vid.innerHTML = "";
        }
      }

      const tags = [
        yr && `<span>${esc(yr)}</span>`,
        d.imdbRating && `<span style="color:var(--gold);font-weight:700">★ ${esc(d.imdbRating)}</span>`,
        d.genre && `<span>${esc(d.genre)}</span>`,
        langs.length && `<span>${esc(langs.slice(0, 3).join(" · "))}</span>`,
      ].filter(Boolean).join(`<span style="opacity:.4">•</span>`);
      if (meta) meta.innerHTML = tags || `<span>Featured Premiere</span>`;
      if (desc) desc.textContent = d.plot || "Stream cinema, web series, and anime with calibrated sound and instant quality switching.";
      const saved = inList("watchlist", d.slug);
      if (acts) {
        acts.innerHTML = `
          <a class="btn stark" href="/watch/${encodeURIComponent(d.slug)}">▶ Watch Now</a>
          <a class="btn glass" href="/m/${encodeURIComponent(d.slug)}/">More Info</a>
          <button type="button" class="icon-btn js-hero-wl ${saved ? "active" : ""}" data-slug="${esc(d.slug)}" title="${saved ? "In My List" : "Add to My List"}">${saved ? "✓" : "+"}</button>`;
        $(".js-hero-wl", acts).onclick = function () {
          const added = toggleListItem("watchlist", d);
          this.classList.toggle("active", added);
          this.textContent = added ? "✓" : "+";
          toast(added ? "Added to My List" : "Removed from My List");
        };
      }
      const muteBtn = $("#vmHeroMuteBtn");
      if (muteBtn) {
        muteBtn.style.display = d.trailer ? "grid" : "none";
        muteBtn.textContent = heroMuted ? "🔇" : "🔊";
        muteBtn.onclick = function () {
          const ifr = $("#vmHeroIframe");
          heroMuted = !heroMuted;
          if (ifr && ifr.contentWindow) {
            ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: heroMuted ? "mute" : "unMute", args: [] }), "*");
          }
          this.textContent = heroMuted ? "🔇" : "🔊";
        };
      }
    }

    const dots = $("#vmHeroDots");
    if (dots) {
      dots.innerHTML = baseItems.map((_, i) => `<button type="button" class="vm-dot ${i === 0 ? "active" : ""}" aria-label="Slide ${i + 1}"></button>`).join("");
      $$(".vm-dot", dots).forEach((btn, i) => { btn.onclick = () => { renderHero(i); resetHeroTimer(); }; });
    }
    const prevArrow = $("#vmHeroPrevBtn"), nextArrow = $("#vmHeroNextBtn");
    if (prevArrow) prevArrow.onclick = () => { renderHero(heroIdx - 1); resetHeroTimer(); };
    if (nextArrow) nextArrow.onclick = () => { renderHero(heroIdx + 1); resetHeroTimer(); };
    function resetHeroTimer() {
      clearInterval(heroTimer);
      heroTimer = setInterval(() => renderHero(heroIdx + 1), 9500);
    }
    heroEl.addEventListener("mouseenter", () => clearInterval(heroTimer));
    heroEl.addEventListener("mouseleave", resetHeroTimer);
    renderHero(0);
    resetHeroTimer();

    renderPersonalRails();
    initCarousels();
  }

  function renderPersonalRails() {
    const p = activeProf();
    const cwSec = $("#vmContinueSec"), cwRail = $("#vmContinueRail");
    if (cwSec && cwRail && (p.continueWatching || []).length) {
      cwSec.style.display = "";
      cwRail.innerHTML = p.continueWatching.map((it) => buildContinueCard(it)).join("");
    }
  }

  /* ── Separate Trending Experience ── */
  function initTrendingSection() {
    const tabsWrap = $("#vmTrendTabs"), rail = $("#vmTrendRail");
    if (!tabsWrap || !rail) return;
    const cache = new Map();

    tabsWrap.innerHTML = TRENDING_TABS.map((t, i) =>
      `<button type="button" class="vm-tab ${i === 0 ? "active" : ""}" data-id="${t.id}" data-url="${t.url}">${esc(t.label)}</button>`
    ).join("");

    async function loadTab(tabEl) {
      $$(".vm-tab", tabsWrap).forEach((b) => b.classList.toggle("active", b === tabEl));
      const url = tabEl.dataset.url;
      if (!cache.has(url)) {
        rail.innerHTML = Array.from({ length: 8 }, () => `<div class="vm-skel" style="min-width:190px"></div>`).join("");
        try {
          const data = await apiJson(url);
          cache.set(url, (data.items || []).slice(0, 10));
        } catch (_) {
          rail.innerHTML = `<div class="empty sm"><p>Unable to load trending titles right now.</p></div>`;
          return;
        }
      }
      const items = cache.get(url);
      rail.innerHTML = items.map((it, idx) => {
        const yr = it.year || extractYear(it.title);
        const baseClean = it.cleanTitle || cleanTitle(it.title);
        const saved = inList("watchlist", it.slug);
        return `<article class="vm-trend-card" data-slug="${esc(it.slug)}" data-title="${esc(it.title)}" data-poster="${esc(it.poster || "")}">
          <span class="vm-rank">${idx + 1}</span>
          <a href="/m/${encodeURIComponent(it.slug)}/" title="${esc(baseClean)}">
            <div class="poster">
              <img src="${esc(it.image || imgUrl(it.poster))}" alt="${esc(baseClean)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.src='/static/blank.svg'">
              <span class="pl">▶</span>
            </div>
            <h3>${esc(baseClean)}</h3>
            ${yr ? `<div class="vm-card-sub">${esc(yr)}</div>` : ""}
          </a>
          <div class="vm-card-acts">
            <button type="button" class="vm-mini-btn js-preview" data-slug="${esc(it.slug)}" title="More Info">ⓘ</button>
            <button type="button" class="vm-mini-btn js-wl ${saved ? "active" : ""}" data-slug="${esc(it.slug)}" title="My List">${saved ? "✓" : "+"}</button>
          </div>
        </article>`;
      }).join("");
    }

    tabsWrap.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".vm-tab");
      if (btn) loadTab(btn);
    });
    loadTab($(".vm-tab", tabsWrap));
  }

  /* ── Universal Trending Card Click Handler (OTT pages + Homepage) ── */
  function initTrendRailClicks() {
    document.addEventListener("click", (ev) => {
      if (ev.target.closest(".js-wl, .js-preview, a")) return;
      const card = ev.target.closest(".vm-trend-card");
      if (card && card.dataset.slug) {
        window.location.href = "/m/" + encodeURIComponent(card.dataset.slug) + "/";
      }
    });
  }

  /* ── Curated & Bespoke OTT Horizontal Carousels ── */
  function initCarousels() {
    const slots = {
      pre: $("#vmCarouselsPre"),
      mid: $("#vmCarouselsMid"),
      post: $("#vmCarouselsPost"),
      all: $("#vmCarousels"),
      ott: $("#vmOttShelves"),
    };
    if (!slots.pre && !slots.mid && !slots.post && !slots.all && !slots.ott) return;

    const p = activeProf();
    const recSeed = (p.history || [])[0] || (p.watchlist || [])[0];
    const recQuery = recSeed && (recSeed.genre ? String(recSeed.genre).split(/[,|/]/)[0].trim() : cleanTitle(recSeed.title).split(" ")[0]);
    const rows = CAROUSEL_ROWS.map((r) => {
      if (r.id === "recommended" && recQuery) {
        return Object.assign({}, r, {
          url: "/api/search?q=" + encodeURIComponent(recQuery) + "&limit=18",
          link: "/search?q=" + encodeURIComponent(recQuery),
        });
      }
      return r;
    });

    const renderSection = (r) => `
      <section class="vm-sec" data-url="${r.url}">
        <div class="vm-sec-hd">
          <div>
            ${r.kicker ? `<div class="vm-sec-kicker">${esc(r.kicker)}</div>` : ""}
            <h2 class="vm-sec-h">${esc(r.title)}</h2>
          </div>
          <a class="vm-sec-link" href="${r.link}">Explore All →</a>
        </div>
        <div class="vm-rail-wrap">
          <button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button>
          <div class="vm-carousel">${Array.from({ length: 7 }, () => `<div class="vm-skel"></div>`).join("")}</div>
          <button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button>
        </div>
      </section>`;

    if (slots.all) {
      slots.all.innerHTML = rows.map(renderSection).join("");
    } else {
      if (slots.pre) slots.pre.innerHTML = rows.filter((r) => r.slot === "pre").map(renderSection).join("");
      if (slots.mid) slots.mid.innerHTML = rows.filter((r) => r.slot === "mid").map(renderSection).join("");
      if (slots.post) slots.post.innerHTML = rows.filter((r) => r.slot === "post").map(renderSection).join("");
    }

    // Bespoke Provider Shelves (Prime Video / Apple TV+ 16:9 showcase, ZEE5 Regional, Crunchyroll Anime)
    if (slots.ott) {
      const ottSlug = slots.ott.dataset.ott || "";
      const extraMap = {
        "netflix": [{ title: "Hindi & Indian Hits on Netflix", kicker: "Regional & Dubbed", url: "/api/category/netflix?lang=hindi&page=1", link: "/c/netflix/?lang=hindi" }],
        "amazon-prime-video": [{ title: "Prime Widescreen Originals", kicker: "Cinema Showcase", wide: true, url: "/api/category/amazon-prime-video?page=1", link: "/c/amazon-prime-video/?type=movie" }, { title: "Telugu & South Hits on Prime", kicker: "Regional Cinema", url: "/api/category/amazon-prime-video?lang=telugu&page=1", link: "/c/amazon-prime-video/?lang=telugu" }],
        "apple-tv": [{ title: "Apple TV+ 4K Showcase", kicker: "Widescreen Originals", wide: true, url: "/api/category/apple-tv?page=1", link: "/c/apple-tv/" }],
        "zee5": [{ title: "ZEE5 Telugu Selection", kicker: "Telugu Originals & Cinema", url: "/api/category/zee5?lang=telugu&page=1", link: "/c/zee5/?lang=telugu" }, { title: "ZEE5 Hindi Blockbusters", kicker: "Bollywood & Series", url: "/api/category/zee5?lang=hindi&page=1", link: "/c/zee5/?lang=hindi" }],
        "jiohotstar": [{ title: "Action & Drama Spotlight", kicker: "JioHotstar Catalog", url: "/api/category/jiohotstar?q=action&page=1", link: "/c/jiohotstar/?q=action" }],
        "crunchyroll": [{ title: "Hindi Dubbed Anime", kicker: "Popular Dubs", url: "/api/category/crunchyroll?lang=hindi&page=1", link: "/c/crunchyroll/?lang=hindi" }],
      };
      (extraMap[ottSlug] || []).forEach((ex) => {
        slots.ott.insertAdjacentHTML("beforeend", `
          <section class="vm-sec" data-url="${ex.url}" data-wide="${ex.wide ? "1" : "0"}">
            <div class="vm-sec-hd"><div><div class="vm-sec-kicker">${esc(ex.kicker)}</div><h2 class="vm-sec-h">${esc(ex.title)}</h2></div><a class="vm-sec-link" href="${ex.link}">See All →</a></div>
            <div class="vm-rail-wrap"><button type="button" class="vm-rail-btn prev js-rail-scroll" aria-label="Scroll left">‹</button><div class="vm-carousel ${ex.wide ? "vm-rail-wide" : ""}">${Array.from({ length: 5 }, () => `<div class="vm-skel"></div>`).join("")}</div><button type="button" class="vm-rail-btn next js-rail-scroll" aria-label="Scroll right">›</button></div>
          </section>`);
      });
    }

    const containers = [slots.pre, slots.mid, slots.post, slots.all, slots.ott].filter(Boolean);

    // Lazy load rows with concurrency limit (2) so user clicks never wait
    const q = [];
    let running = 0;
    function pump() {
      while (running < 2 && q.length) {
        const sec = q.shift();
        running++;
        const rail = $(".vm-carousel", sec);
        const isWide = sec.dataset.wide === "1";
        apiJson(sec.dataset.url).then((d) => {
          const items = (d.items || []).slice(0, 18);
          if (!items.length) {
            sec.style.display = "none";
            return;
          }
          rail.innerHTML = items.map((it) => (isWide ? buildWideCard(it) : buildCard(it))).join("");
          syncCardButtons();
        }).catch(() => {
          sec.style.display = "none";
        }).finally(() => { running--; pump(); });
      }
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        q.push(en.target);
        pump();
      });
    }, { rootMargin: "220px" });
    containers.forEach((host) => $$(".vm-sec[data-url]", host).forEach((s) => io.observe(s)));
  }

  /* ── Detail Page Enhancements ── */
  function initDetailPage() {
    const d = window.__VM_DETAIL__;
    if (!d) return;
    recordHistory(d);
    setTimeout(() => warmStream(d.slug), 450);

    const wlBtn = $("#vmDetailWl");
    if (wlBtn) {
      const sync = () => {
        const s = inList("watchlist", d.slug);
        wlBtn.classList.toggle("in-list", s);
        wlBtn.textContent = s ? "✓ In Watchlist" : "+ Add to Watchlist";
      };
      sync();
      wlBtn.onclick = () => {
        const added = toggleListItem("watchlist", d);
        sync();
        toast(added ? "Added to Watchlist" : "Removed from Watchlist");
      };
    }

    const favBtn = $("#vmDetailFav");
    if (favBtn) {
      const sync = () => {
        const s = inList("favorites", d.slug);
        favBtn.classList.toggle("in-list", s);
        favBtn.textContent = s ? "♥ Favorited" : "♡ Favorite";
      };
      sync();
      favBtn.onclick = () => {
        const added = toggleListItem("favorites", d);
        sync();
        toast(added ? "Saved to Favorites" : "Removed from Favorites");
      };
    }

    const shareBtn = $("#vmDetailShare");
    if (shareBtn) {
      shareBtn.onclick = async () => {
        const url = location.href;
        if (navigator.share) {
          try { await navigator.share({ title: d.title, url }); return; } catch (_) {}
        }
        try {
          await navigator.clipboard.writeText(url);
          toast("Link copied to clipboard");
        } catch (_) {
          toast("Copy URL from browser bar");
        }
      };
    }

    const trBtn = $("#vmDetailTrailer");
    if (trBtn) trBtn.onclick = () => VMPreview.open(d.slug, d);

    // Screenshot Lightbox
    $$(".shots a").forEach((a) => {
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        const img = $("img", a);
        const modal = document.createElement("div");
        modal.className = "vm-modal open";
        modal.innerHTML = `<div class="vm-modal-card" style="max-width:960px"><div class="vm-modal-media"><button class="vm-modal-close">✕</button><img src="${esc(img ? img.src : a.href)}" style="object-fit:contain"></div></div>`;
        document.body.appendChild(modal);
        modal.onclick = (e2) => { if (e2.target === modal || e2.target.classList.contains("vm-modal-close")) modal.remove(); };
      });
    });

    // Similar movies carousel using real genre/title search
    const simRail = $("#vmSimilarRail");
    if (simRail) {
      const q = (d.genre || "").split(/[,|/]/)[0].trim() || (d.title || "").split(" ")[0];
      apiJson("/api/search?q=" + encodeURIComponent(q) + "&limit=16").then((res) => {
        const items = (res.items || []).filter((x) => x.slug !== d.slug).slice(0, 12);
        simRail.innerHTML = items.length ? items.map((it) => buildCard(it)).join("") : `<div class="empty sm"><p>No similar titles found yet.</p></div>`;
      }).catch(() => {});
    }
  }

  /* ── Search Page Advanced Filters ── */
  function initSearchFilters() {
    const bar = $("#vmSearchFilters"), grid = $(".grid");
    if (!bar || !grid) return;
    const cards = $$(".card", grid);
    const qualSel = $("#vmFiltQual"), typeSel = $("#vmFiltType"), langSel = $("#vmFiltLang"), sortSel = $("#vmFiltSort");
    function apply() {
      const q = qualSel.value, t = typeSel.value, l = langSel.value, s = sortSel.value;
      const list = cards.slice();
      if (s === "az") list.sort((a, b) => (a.dataset.title || "").localeCompare(b.dataset.title || ""));
      else if (s === "year") {
        const yr = (el) => parseInt(((el.dataset.title || "").match(/\b(19|20)\d{2}\b/) || ["0"])[0], 10);
        list.sort((a, b) => yr(b) - yr(a));
      }
      list.forEach((c) => {
        const title = (c.dataset.title || "").toLowerCase();
        let ok = true;
        if (q && !title.includes(q)) ok = false;
        if (t === "series" && !/season|episode|series|s\d{1,2}/i.test(title)) ok = false;
        if (t === "movie" && /season|episode|series/i.test(title)) ok = false;
        if (l && !title.includes(l)) ok = false;
        c.style.display = ok ? "" : "none";
        grid.appendChild(c);
      });
    }
    [qualSel, typeSel, langSel, sortSel].forEach((el) => el && el.addEventListener("change", apply));
  }

  /* ── Profile & Watchlist Hub Page ── */
  function initProfilePage() {
    const root = $("#vmProfilePage");
    if (!root) return;

    function render() {
      const p = activeProf();
      const profCards = Object.entries(state.profiles).map(([id, prof]) => `
        <div class="vm-prof-card ${id === state.activeProfile ? "active" : ""}" data-id="${esc(id)}">
          <div class="prof-ava" style="width:42px;height:42px;font-size:16px;background:linear-gradient(135deg,${prof.color},var(--gold))">${esc(prof.name.charAt(0).toUpperCase())}</div>
          <div><div style="font-weight:700">${esc(prof.name)}</div><div style="font-size:12px;color:var(--faint)">${(prof.watchlist || []).length} in Watchlist</div></div>
        </div>`).join("");

      root.innerHTML = `
        <div class="ph"><h1>Profiles &amp; Personalization</h1><p class="sub">Manage profiles, watchlist, continue watching, viewing history, and theme preferences.</p></div>
        <div class="vm-glass-panel" style="margin-bottom:28px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
            <h2 style="font-size:18px">Active Profile: ${esc(p.name)}</h2>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <input id="vmNewProfInp" placeholder="New profile name…" style="background:rgba(255,255,255,0.06);border:1px solid var(--line);border-radius:9px;padding:7px 12px;font-size:13px">
              <button type="button" class="btn watch sm" id="vmCreateProfBtn">+ Add Profile</button>
            </div>
          </div>
          <div class="vm-prof-grid">${profCards}</div>
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;padding-top:14px;border-top:1px solid var(--line)">
            <span style="font-size:13px;color:var(--dim);font-weight:600">Cinema Theme:</span>
            ${["crimson", "gold", "sapphire", "emerald"].map((th) => `<button type="button" class="vm-tab ${state.theme === th ? "active" : ""} js-theme" data-th="${th}">${th.toUpperCase()}</button>`).join("")}
            <label style="margin-left:auto;font-size:13px;color:var(--dim);display:flex;align-items:center;gap:7px">
              <input type="checkbox" id="vmAutoNextPref" ${p.prefs && p.prefs.autoNext !== false ? "checked" : ""}> Auto-play next episode
            </label>
          </div>
          <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;padding-top:12px;margin-top:12px;border-top:1px solid var(--line)">
            <label style="font-size:12.5px;color:var(--dim);display:flex;align-items:center;gap:7px">
              Preferred Audio:
              <select class="vm-select" id="vmProfLangSel" style="padding:5px 10px">
                ${["All", "Telugu", "Hindi", "Tamil", "English", "Malayalam", "Kannada"].map((lg) => `<option value="${lg}" ${(p.prefs && p.prefs.lang) === lg ? "selected" : ""}>${lg === "All" ? "Auto / Default" : lg}</option>`).join("")}
              </select>
            </label>
            <label style="font-size:12.5px;color:var(--dim);display:flex;align-items:center;gap:7px">
              <input type="checkbox" id="vmProfSubPref" ${p.prefs && p.prefs.subOn ? "checked" : ""}> Enable Subtitles by Default
            </label>
            <label style="font-size:12.5px;color:var(--dim);display:flex;align-items:center;gap:8px;margin-left:auto">
              Audio Boost: <b id="vmProfBoostVal" style="color:var(--gold)">${(p.prefs && p.prefs.boostPct) || 125}%</b>
              <input type="range" min="100" max="180" step="5" value="${(p.prefs && p.prefs.boostPct) || 125}" id="vmProfBoostRng" style="width:110px;accent-color:var(--acc)">
            </label>
          </div>
        </div>

        <section class="vm-sec"><div class="vm-sec-hd"><h2 class="vm-sec-h">Continue Watching</h2></div>
          ${(p.continueWatching || []).length ? `<div class="vm-carousel vm-rail-wide">${p.continueWatching.map((it) => buildContinueCard(it)).join("")}</div>` : `<div class="empty sm"><p>Start watching any movie or series to resume right where you left off.</p></div>`}
        </section>

        <section class="vm-sec"><div class="vm-sec-hd"><h2 class="vm-sec-h">Your Watchlist</h2></div>
          ${(p.watchlist || []).length ? `<div class="grid">${p.watchlist.map((it) => buildCard(it)).join("")}</div>` : `<div class="empty sm"><p>Your watchlist is empty. Tap + on any title to save it here.</p></div>`}
        </section>

        <section class="vm-sec"><div class="vm-sec-hd"><h2 class="vm-sec-h">Download History &amp; Queue</h2></div>
          ${(p.downloads || []).length ? `<div class="dl">${p.downloads.map((d, idx) => `<div class="dlrow">
            <span class="qi">${esc(d.q || "FILE")}</span>
            <span class="nm">${esc(d.title || d.slug)} <small style="color:var(--faint);display:block">${esc(d.label || "")}</small></span>
            <a class="go w" href="/watch/${encodeURIComponent(d.slug)}">▶ Play</a>
            <a class="go" href="${esc(d.url)}">↻ Re-Download</a>
            <button type="button" class="btn glass sm js-rm-dl" data-idx="${idx}">✕</button>
          </div>`).join("")}</div>` : `<div class="empty sm"><p>Movies or episodes you download will appear here for fast retry &amp; playback.</p></div>`}
        </section>

        <section class="vm-sec"><div class="vm-sec-hd"><h2 class="vm-sec-h">Favorites</h2></div>
          ${(p.favorites || []).length ? `<div class="grid">${p.favorites.map((it) => buildCard(it)).join("")}</div>` : `<div class="empty sm"><p>No favorites marked yet.</p></div>`}
        </section>

        <section class="vm-sec"><div class="vm-sec-hd"><h2 class="vm-sec-h">Recently Viewed</h2></div>
          ${(p.history || []).length ? `<div class="grid">${p.history.map((it) => buildCard(it)).join("")}</div>` : `<div class="empty sm"><p>Your recently viewed titles will appear here.</p></div>`}
        </section>`;

      $$(".vm-prof-card", root).forEach((el) => { el.onclick = () => { window.VMStore.switchProfile(el.dataset.id); render(); }; });
      $("#vmCreateProfBtn", root).onclick = () => {
        const v = $("#vmNewProfInp", root).value;
        if (window.VMStore.createProfile(v)) { toast("Profile created"); render(); }
      };
      $$(".js-theme", root).forEach((b) => { b.onclick = () => { applyTheme(b.dataset.th); render(); toast("Theme updated"); }; });
      $("#vmAutoNextPref", root).onchange = (e) => { p.prefs = p.prefs || {}; p.prefs.autoNext = e.target.checked; saveStore(); };
      const lSel = $("#vmProfLangSel", root), sChk = $("#vmProfSubPref", root), bRng = $("#vmProfBoostRng", root), bVal = $("#vmProfBoostVal", root);
      if (lSel) lSel.onchange = () => { p.prefs = p.prefs || {}; p.prefs.lang = lSel.value; saveStore(); toast("Preferred audio: " + lSel.value); };
      if (sChk) sChk.onchange = () => {
        p.prefs = p.prefs || {}; p.prefs.subOn = sChk.checked; saveStore();
        try { localStorage.setItem("vm_sub_on", sChk.checked ? "1" : "0"); } catch (_) {}
        toast(sChk.checked ? "Default subtitles ON" : "Default subtitles OFF");
      };
      if (bRng) bRng.oninput = () => {
        p.prefs = p.prefs || {}; p.prefs.boostPct = parseInt(bRng.value, 10); saveStore();
        if (bVal) bVal.textContent = p.prefs.boostPct + "%";
        try { localStorage.setItem("vm_aud_boost_pct", String(p.prefs.boostPct)); } catch (_) {}
      };
      $$(".js-rm-dl", root).forEach((b) => {
        b.onclick = () => { p.downloads.splice(parseInt(b.dataset.idx, 10), 1); saveStore(); render(); };
      });
    }
    render();
  }

  /* ── Discover Page OTT Strip (Server Rendered) ── */
  function initDiscoverPage() {
    // Portal strip rendered cleanly by server; nothing to overwrite.
  }

  /* ── Category & OTT Infinite Scroll + Deduplicated Load More ── */
  function initLoadMore() {
    const btn = $("#vmLoadMoreBtn");
    const grid = $("main .grid");
    if (!btn || !grid) return;
    let curPage = parseInt(btn.dataset.page || "1", 10);
    let maxPages = parseInt(btn.dataset.pages || "1", 10);
    const cat = btn.dataset.cat;
    const qsTail = btn.dataset.qs || "";
    const seenSlugs = new Set($$(".card[data-slug]", grid).map((el) => el.dataset.slug));
    let busy = false;

    async function loadNextPage() {
      if (busy || curPage >= maxPages) return;
      busy = true;
      const nextP = curPage + 1;
      btn.disabled = true;
      const origTxt = btn.textContent;
      btn.textContent = `Loading page ${nextP} of ${maxPages}…`;
      try {
        const u = `/api/category/${encodeURIComponent(cat)}?page=${nextP}` + (qsTail ? "&" + qsTail : "");
        const d = await apiJson(u);
        maxPages = Math.max(maxPages, d.pages || maxPages);
        const items = (d.items || []).filter((it) => it && it.slug && !seenSlugs.has(it.slug));
        items.forEach((it) => seenSlugs.add(it.slug));
        if (items.length) {
          grid.insertAdjacentHTML("beforeend", items.map((it) => buildCard(it)).join(""));
          syncCardButtons();
        }
        curPage = nextP;
        btn.dataset.page = String(curPage);
        if (curPage >= maxPages || !(d.items || []).length) {
          btn.textContent = `All ${seenSlugs.size} Titles Loaded`;
          btn.style.opacity = ".6";
          btn.disabled = true;
        } else {
          btn.disabled = false;
          btn.textContent = `Load More (${curPage}/${maxPages}) ↓`;
        }
      } catch (_) {
        btn.disabled = false;
        btn.textContent = origTxt || "Retry Load More ↓";
        toast("Could not load page " + nextP + " — tap to retry");
      } finally {
        busy = false;
      }
    }

    btn.onclick = loadNextPage;
    if (btn.dataset.infinite === "1" && "IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting && !busy && curPage < maxPages) loadNextPage();
        });
      }, { rootMargin: "400px" });
      io.observe(btn);
    }
  }

  /* ── Download Buttons & Native Android DownloadManager Integration ── */
  function recordDownload(entry) {
    const p = activeProf();
    p.downloads = (p.downloads || []).filter((x) => x.url !== entry.url);
    p.downloads.unshift(entry);
    if (p.downloads.length > 30) p.downloads.length = 30;
    saveStore();
  }

  function initDownloadButtons() {
    document.addEventListener("click", async (ev) => {
      const a = ev.target.closest('a[href^="/dl/"]');
      if (!a) return;
      const href = a.getAttribute("href");
      const row = a.closest(".dlrow");
      const qi = row ? ($(".qi", row)?.textContent || "FILE") : "HD";
      const nm = row ? ($(".nm", row)?.textContent || "") : "";
      const title = (window.__VM_DETAIL__ && window.__VM_DETAIL__.title) || ($("h1")?.textContent || href);
      const mSlug = href.match(/^\/dl\/([^/?]+)/);
      const slug = mSlug ? decodeURIComponent(mSlug[1]) : "";
      recordDownload({ slug, title, url: href, q: qi, label: nm, ts: Date.now() });

      if (window.VMNative && typeof window.VMNative.startDownload === "function") {
        ev.preventDefault();
        toast("Resolving high-speed download…");
        try {
          const jUrl = href + (href.includes("?") ? "&json=1" : "?json=1");
          const data = await apiJson(jUrl);
          if (data && data.ok && data.direct) {
            window.VMNative.startDownload(data.direct, data.filename || "VIVEK-MOVIES.mkv", title);
            toast("Download started: " + (data.filename || title));
            return;
          }
        } catch (_) {}
        location.href = href;
      } else {
        toast("Preparing direct file download…");
      }
    });
  }

  /* ── Android TV & Remote Control Spatial D-Pad Navigation ── */
  function initTvMode() {
    const tvBtn = $("#vmTvToggle");
    const isTvUa = /AFT|AndroidTV|GoogleTV|BRAVIA|SHIELD|MIBOX|SMART-TV|Tizen|Web0S/i.test(navigator.userAgent);
    const isNativeTv = !!(window.VMNative && typeof window.VMNative.isTv === "function" && window.VMNative.isTv());
    const stored = localStorage.getItem("vm_tv_mode");
    const applyTv = (on) => {
      document.body.classList.toggle("vm-tv-mode", !!on);
      if (tvBtn) tvBtn.classList.toggle("active", !!on);
      localStorage.setItem("vm_tv_mode", on ? "1" : "0");
    };
    const isTvParam = /[?&]tv=1\b/i.test(location.search || "");
    if (isTvParam || stored === "1" || (stored === null && (isTvUa || isNativeTv))) {
      applyTv(true);
    }
    if (tvBtn) {
      tvBtn.onclick = () => {
        const next = !document.body.classList.contains("vm-tv-mode");
        applyTv(next);
        toast(next ? "Android TV Remote Mode ON" : "Standard Web Mode ON");
      };
    }

    document.addEventListener("keydown", (ev) => {
      if (!document.body.classList.contains("vm-tv-mode")) return;
      if (/input|textarea|select/i.test(document.activeElement.tagName)) return;
      if (document.fullscreenElement && $("#vmPlayerShell")) return;
      const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] })[ev.key];
      if (!dir) {
        if (ev.key === "Backspace" || ev.key === "Escape") {
          const modal = $(".vm-modal.open");
          if (modal) { VMPreview.close(); ev.preventDefault(); }
        }
        return;
      }
      ev.preventDefault();
      const focusables = $$('a[href], button:not([disabled]), input:not([type="hidden"]), select').filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
      });
      if (!focusables.length) return;
      const cur = focusables.includes(document.activeElement) ? document.activeElement : focusables[0];
      const cr = cur.getBoundingClientRect();
      const cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
      let best = null, bestScore = Infinity;
      focusables.forEach((el) => {
        if (el === cur) return;
        const r = el.getBoundingClientRect();
        const ex = r.left + r.width / 2, ey = r.top + r.height / 2;
        const dx = ex - cx, dy = ey - cy;
        if (dir[0] * dx + dir[1] * dy <= 10) return;
        const perp = dir[0] !== 0 ? Math.abs(dy) : Math.abs(dx);
        const main = dir[0] !== 0 ? Math.abs(dx) : Math.abs(dy);
        const score = main + perp * 2.4;
        if (score < bestScore) { bestScore = score; best = el; }
      });
      if (best) {
        best.focus({ preventScroll: false });
        best.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      } else if (cur !== focusables[0]) {
        focusables[0].focus();
      }
    });
  }

  function initCardHoverPreview() {
    if ($("#vmPlayerShell") || (window.matchMedia && !window.matchMedia("(hover: hover) and (pointer: fine)").matches)) return;
    let dock = null, intentTimer = null, stopTimer = null, closeTimer = null, seq = 0, activeSlug = "";

    function ensureDock() {
      if (dock) return dock;
      dock = document.createElement("div");
      dock.id = "vmHoverPreview";
      dock.className = "vm-hover-prev";
      dock.innerHTML = `
        <div class="vm-hp-media"><img id="vmHpImg" src="/static/blank.svg" alt=""><div id="vmHpVid"></div><div class="vm-hp-scrim"></div><span class="vm-hp-badge" id="vmHpBadge">PREVIEW</span></div>
        <div class="vm-hp-body">
          <div class="vm-hp-title" id="vmHpTitle"></div>
          <div class="vm-hp-meta" id="vmHpMeta"></div>
          <div class="vm-hp-acts" id="vmHpActs"></div>
        </div>`;
      dock.addEventListener("mouseenter", () => clearTimeout(closeTimer));
      dock.addEventListener("mouseleave", () => scheduleClose(180));
      document.body.appendChild(dock);
      return dock;
    }

    function stop(hideOnly) {
      clearTimeout(intentTimer);
      clearTimeout(stopTimer);
      clearTimeout(closeTimer);
      seq++;
      activeSlug = "";
      if (dock) {
        dock.classList.remove("open");
        const vidBox = $("#vmHpVid", dock);
        if (vidBox) vidBox.innerHTML = "";
        if (!hideOnly) dock.style.left = "-9999px";
      }
    }

    function scheduleClose(ms) {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => stop(false), ms || 200);
    }

    async function showForCard(card) {
      const slug = card.dataset.slug;
      if (!slug || document.hidden || ($("#vmPreviewModal") && $("#vmPreviewModal").classList.contains("open"))) return;
      if (activeSlug === slug && dock && dock.classList.contains("open")) return;
      stop(true);
      const mySeq = ++seq;
      activeSlug = slug;
      // Guarantee single active preview across the page by clearing hero background iframe
      const hv = $("#vmHeroVideo");
      if (hv) { hv.classList.remove("playing"); hv.innerHTML = ""; }

      const el = ensureDock();
      const rect = card.getBoundingClientRect();
      const dw = 340, dh = 310;
      const left = Math.max(12, Math.min(window.innerWidth - dw - 12, rect.left + (rect.width - dw) / 2));
      const top = Math.max(68, Math.min(window.innerHeight - dh - 12, rect.top - 14));
      el.style.left = left + "px";
      el.style.top = top + "px";

      const fbTitle = cleanTitle(card.dataset.title || slug);
      const fbImg = imgUrl(card.dataset.poster || "") || "/static/blank.svg";
      $("#vmHpImg", el).src = fbImg;
      $("#vmHpVid", el).innerHTML = "";
      $("#vmHpBadge", el).textContent = "PREVIEW";
      $("#vmHpTitle", el).textContent = fbTitle;
      $("#vmHpMeta", el).innerHTML = `<span>Loading details…</span>`;
      $("#vmHpActs", el).innerHTML = `<a class="btn watch" href="/watch/${encodeURIComponent(slug)}">▶ Watch Now</a><a class="btn glass" href="/m/${encodeURIComponent(slug)}/">ⓘ More Info</a>`;
      el.classList.add("open");

      try {
        const d = await getMovieCached(slug);
        if (mySeq !== seq || !el.classList.contains("open") || document.hidden) return;
        const mTitle = d.cleanTitle || cleanTitle(d.title || slug);
        const yr = d.year || extractYear(d.title);
        const posterBg = (d.screenshots && d.screenshots.length) ? imgUrl(d.screenshots[0]) : (d.image || fbImg);
        $("#vmHpImg", el).src = posterBg;
        $("#vmHpTitle", el).textContent = mTitle;
        const metaParts = [
          yr && `<span>${esc(yr)}</span>`,
          d.genre && `<span>${esc(d.genre.split(",")[0])}</span>`,
          d.imdbRating && `<span class="rat">★ ${esc(d.imdbRating)}</span>`,
        ].filter(Boolean);
        $("#vmHpMeta", el).innerHTML = metaParts.join(`<span style="opacity:.4">•</span>`) || `<span>Featured Title</span>`;
        const hasWatch = Boolean((d.stream && d.stream.watch) || (d.episodes && d.episodes.length) || (d.downloads && d.downloads.length));
        const playHref = hasWatch ? `/watch/${encodeURIComponent(slug)}` : `/m/${encodeURIComponent(slug)}/`;
        $("#vmHpActs", el).innerHTML = `<a class="btn watch" href="${playHref}">▶ Watch Now</a><a class="btn glass" href="/m/${encodeURIComponent(slug)}/">ⓘ More Info</a>`;
        if (d.trailer) {
          const src = d.trailer + (d.trailer.includes("?") ? "&" : "?") + "autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&playsinline=1";
          $("#vmHpVid", el).innerHTML = `<iframe src="${esc(src)}" allow="autoplay;encrypted-media" title="20s Preview"></iframe>`;
          $("#vmHpBadge", el).textContent = "TRAILER · 20S";
          stopTimer = setTimeout(() => {
            if (mySeq !== seq || !dock) return;
            $("#vmHpVid", el).innerHTML = "";
            $("#vmHpBadge", el).textContent = "PREVIEW ENDED";
          }, 20000);
        } else {
          $("#vmHpBadge", el).textContent = "BACKDROP";
        }
      } catch (_) {}
    }

    document.addEventListener("pointerover", (ev) => {
      if (ev.pointerType && ev.pointerType !== "mouse") return;
      const card = ev.target.closest(".card[data-slug], .vm-trend-card[data-slug], .vm-wcard[data-slug]");
      if (!card || ev.target.closest(".vm-mini-btn")) return;
      clearTimeout(closeTimer);
      clearTimeout(intentTimer);
      intentTimer = setTimeout(() => showForCard(card), 550);
    });
    document.addEventListener("pointerout", (ev) => {
      const card = ev.target.closest(".card[data-slug], .vm-trend-card[data-slug], .vm-wcard[data-slug]");
      if (card && (!ev.relatedTarget || (!card.contains(ev.relatedTarget) && (!dock || !dock.contains(ev.relatedTarget))))) {
        clearTimeout(intentTimer);
        scheduleClose(220);
      }
    });
    window.addEventListener("scroll", () => { if (activeSlug) stop(false); }, { passive: true });
    window.VMHoverPreview = { stop };
  }

  /* ── Boot ── */
  document.addEventListener("DOMContentLoaded", () => {
    initChrome();
    initTvMode();
    initHome();
    if ($("#vmOttShelves") && !$("#vmHero")) initCarousels();
    initTrendingSection();
    initTrendRailClicks();
    initDetailPage();
    initSearchFilters();
    initProfilePage();
    initDiscoverPage();
    initLoadMore();
    initDownloadButtons();
    initCardHoverPreview();
  });
})();

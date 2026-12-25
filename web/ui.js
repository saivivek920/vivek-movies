/* ==========================================================================
   VIVEK CINEMA — UI, Studios, Search, Details, Playback & Router
   Zero legacy watermarks, AbortController cancellation, hardened Player.
   ========================================================================== */

const NATIVE = Boolean(window.VIVEK_NATIVE || window.VivekNative || location.hostname === 'app.vivek.local');
if (NATIVE) document.body.classList.add('is-native');

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const RECO_PREF_FALLBACK_AUDIO = [
  { val: 'original', label: 'Original Movie Language (Recommended)' },
  { val: 'Telugu', label: 'Telugu' },
  { val: 'Hindi', label: 'Hindi' },
  { val: 'Tamil', label: 'Tamil' },
  { val: 'English', label: 'English' },
  { val: 'Japanese', label: 'Japanese' },
];

async function annotateOttBadges(root, items, sig) {
  if (!root || !items || !items.length) return;
  const [provMap, badgeMap] = await Promise.all([
    typeof fetchWatchProviders === 'function' ? fetchWatchProviders(items.slice(0, 24), sig).catch(() => ({})) : Promise.resolve({}),
    typeof sync4kBadges === 'function' ? sync4kBadges(items.slice(0, 40), sig).catch(() => ({})) : Promise.resolve({}),
  ]);
  if (sig && sig.aborted) return;
  $$('.card[data-go]', root).forEach((card) => {
    const rawGo = String(card.dataset.go || '');
    const id = rawGo.split('/')[1];
    const key = rawGo.replace('/', ':');
    const box = $('.card__badges', card);
    if (!box) return;
    if (id && badgeMap[id] === '4K') {
      if (!box.querySelector('.chip--4k')) {
        box.innerHTML = `<span class="chip chip--4k">4K</span>` + box.innerHTML.replace(/<span class="chip chip--(?:4k|hd)">[^<]*<\/span>/g, '');
      } else {
        box.innerHTML = box.innerHTML.replace(/<span class="chip chip--hd">[^<]*<\/span>/g, '');
      }
      if (typeof refreshHeroQualChips === 'function') refreshHeroQualChips(root, id);
    }
    const hits = provMap[key];
    if (!hits || !hits.length || box.querySelector('.chip--ott')) return;
    const top = hits[0];
    const badge = document.createElement('span');
    badge.className = 'chip chip--ott';
    badge.style.setProperty('--ott', top.color || '#fff');
    badge.textContent = top.name;
    box.appendChild(badge);
  });
}

/* 1. Helpers --------------------------------------------------------------- */
const timers = [];
function later(fn, ms) {
  const id = setTimeout(fn, ms);
  timers.push(id);
  return id;
}
function clearTimers() {
  while (timers.length) clearTimeout(timers.pop());
}

function toast(message) {
  const wrap = $('#toasts');
  if (!wrap || !message) return;
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  wrap.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .28s ease, transform .28s ease';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 300);
  }, 2400);
}

function haptic(ms = 8) {
  if (NATIVE && window.VivekNative && window.VivekNative.haptic) {
    try {
      window.VivekNative.haptic();
    } catch {
      /* noop */
    }
    return;
  }
  if (navigator.vibrate) {
    try {
      navigator.vibrate(ms);
    } catch {
      /* noop */
    }
  }
}

function qualityChip(item) {
  const list = typeof Quality.getList === 'function' ? Quality.getList(item.id) : [];
  const tag = list[0] || Quality.get(item.id);
  if (!tag) return '';
  return `<span class="chip ${tag === '4K' ? 'chip--4k' : 'chip--hd'}">${esc(tag)}</span>`;
}

function qualBadgesHtml(id, { max = 4 } = {}) {
  const raw = typeof Quality.getList === 'function' ? Quality.getList(id) : [];
  const list = [];
  const seen = new Set();
  for (const item of raw) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const key = clean.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(clean);
  }
  const filtered = list.some((x) => x === '4K' || /^\d+p$/i.test(x))
    ? list.filter((x) => x !== 'HD' && x !== 'Standard Stream')
    : list;
  return filtered
    .slice(0, max)
    .map((q) => `<span class="chip ${q === '4K' ? 'chip--4k' : 'chip--hd'}">${esc(q)}</span>`)
    .join('');
}

function refreshHeroQualChips(root, id) {
  if (!root || !id) return;
  const el = $(`#heroQualChips[data-qid="${CSS.escape ? CSS.escape(String(id)) : String(id)}"]`, root);
  if (el) el.innerHTML = qualBadgesHtml(id, { max: 3 });
}

/* 2. Cards & Shelves ------------------------------------------------------- */
function posterCard(item, opts = {}) {
  const prog = opts.progress;
  const pct = prog && prog.d > 0 ? Math.min(100, Math.max(2, (prog.t / prog.d) * 100)) : 0;
  const poster = img(item.poster, 'w342') || img(item.backdrop, 'w500');
  const rank = opts.rank ? `<span class="card__rank" aria-hidden="true">${opts.rank}</span>` : '';
  const released = isTitleReleased(item);
  const badge = !released
    ? '<span class="chip chip--soon">Soon</span>'
    : qualityChip(item) || (opts.badge ? `<span class="chip ${opts.badge === '4K' ? 'chip--4k' : 'chip--hd'}">${esc(opts.badge)}</span>` : '');
  const sub = [item.year, item.rating ? `★ ${item.rating}` : ''].filter(Boolean).join(' · ');
  return `
    <article class="card ${opts.rank ? 'card--rank' : ''}" data-go="${esc(item.type)}/${item.id}" tabindex="0" role="button" aria-label="${esc(item.title)}">
      ${rank}
      <div class="card__frame">
        ${poster ? `<img src="${poster}" alt="${esc(item.title)}" loading="lazy" decoding="async" referrerpolicy="origin" />` : `<div class="card__fallback">${esc(item.title)}</div>`}
        <div class="card__badges">${badge}</div>
        ${released ? `<button class="card__play" type="button" data-play="${esc(item.type)}/${item.id}" aria-label="Play ${esc(item.title)}">${icon('play')}</button>` : ''}
        ${pct ? `<div class="card__progress"><i style="width:${pct}%"></i></div>` : ''}
      </div>
      <div class="card__body">
        <h3 class="card__title">${esc(item.title)}</h3>
        ${sub ? `<p class="card__sub">${esc(sub)}</p>` : ''}
      </div>
    </article>`;
}

function wideCard(item, opts = {}) {
  const prog = opts.progress;
  const pct = prog && prog.d > 0 ? Math.min(100, Math.max(2, (prog.t / prog.d) * 100)) : 0;
  const poster = img(item.backdrop, 'w780') || img(item.poster, 'w500');
  const released = isTitleReleased(item);
  const badge = !released
    ? '<span class="chip chip--soon">Soon</span>'
    : qualityChip(item) || (opts.badge ? `<span class="chip ${opts.badge === '4K' ? 'chip--4k' : 'chip--hd'}">${esc(opts.badge)}</span>` : '');
  const subParts = [];
  if (pct) {
    subParts.push(`${Math.round(pct)}% watched`);
    if (prog?.audioKey) subParts.push(prog.audioKey.split(':')[0].replace(/^\w/, (c) => c.toUpperCase()));
  }
  else {
    if (item.rating) subParts.push(`★ ${item.rating}`);
    if (item.year) subParts.push(item.year);
    subParts.push(item.type === 'tv' ? 'Series' : 'Film');
  }
  return `
    <article class="card card--wide ${pct ? 'card--cw' : ''}" data-go="${esc(item.type)}/${item.id}" tabindex="0" role="button" aria-label="${esc(item.title)}">
      <div class="card__frame">
        ${poster ? `<img src="${poster}" alt="${esc(item.title)}" loading="lazy" decoding="async" referrerpolicy="origin" />` : `<div class="card__fallback">${esc(item.title)}</div>`}
        <div class="card__badges">${badge}</div>
        ${released ? `<button class="card__play" type="button" data-play="${esc(item.type)}/${item.id}" ${prog?.season ? `data-season="${prog.season}"` : ''} ${prog?.episode ? `data-episode="${prog.episode}"` : ''} ${prog?.audioKey ? `data-audio="${esc(prog.audioKey)}"` : ''} aria-label="Play ${esc(item.title)}">${icon('play')}</button>` : ''}
        <div class="card__overlay">
          <h3>${esc(item.title)}</h3>
          <p>${subParts.map((p) => `<span>${esc(p)}</span>`).join('<i class="dot"></i>')}</p>
        </div>
        ${pct ? `<div class="card__progress"><i style="width:${pct}%"></i></div>` : ''}
      </div>
    </article>`;
}

function rowHTML(title, items, opts = {}) {
  if (!items || !items.length) return '';
  const cards = items
    .map((it, i) =>
      opts.wide
        ? wideCard(it, { badge: opts.badge })
        : posterCard(it, { rank: opts.ranked ? i + 1 : 0, badge: opts.badge }),
    )
    .join('');
  return `
    <section class="section">
      <div class="section__head">
        <h2 class="section__title">${opts.icon ? icon(opts.icon) : ''}${title}</h2>
        ${opts.more ? `<a class="section__more" href="${opts.more}">See All ${icon('chevronRight')}</a>` : ''}
      </div>
      ${opts.sub ? `<p class="section__sub">${esc(opts.sub)}</p>` : ''}
      <div class="row">
        <button class="row__nav row__nav--prev" type="button" data-scroll="-1" aria-label="Scroll left">${icon('chevronLeft')}</button>
        <div class="row__track">${cards}</div>
        <button class="row__nav row__nav--next" type="button" data-scroll="1" aria-label="Scroll right">${icon('chevronRight')}</button>
      </div>
    </section>`;
}

function gridHTML(items, opts = {}) {
  if (!items || !items.length) return emptyHTML('Nothing matched', 'Try a different filter or search for another title.');
  return `<div class="grid">${items.map((it) => posterCard(it, opts)).join('')}</div>`;
}

function emptyHTML(title, hint, action = '', ico = 'film') {
  return `<div class="empty">
    <span class="empty__ico">${icon(ico)}</span>
    <h3>${esc(title)}</h3>
    <p>${esc(hint)}</p>
    ${action}
  </div>`;
}

function skeletonRows(count = 3) {
  return Array.from({ length: count })
    .map(
      () => `<section class="section">
        <div class="section__head"><div class="sk" style="width:150px;height:16px"></div></div>
        <div class="sk--row">${Array.from({ length: 6 }).map(() => '<div class="sk sk--poster"></div>').join('')}</div>
      </section>`,
    )
    .join('');
}

function skeletonGrid(count = 12) {
  return `<div class="grid" style="padding-top:10px">${Array.from({ length: count })
    .map(() => '<div class="sk sk--poster"></div>')
    .join('')}</div>`;
}

function hydrateImages(root) {
  $$('img', root).forEach((node) => {
    if (node.complete && node.naturalWidth) node.classList.add('is-loaded');
  });
}

function bindRows(root) {
  $$('[data-scroll]', root).forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const track = btn.parentElement.querySelector('.row__track');
      if (!track) return;
      const dir = Number(btn.dataset.scroll) || 1;
      track.scrollBy({ left: dir * Math.max(track.clientWidth * 0.82, 240), behavior: 'smooth' });
    });
  });
  $$('.row', root).forEach((row) => {
    const track = $('.row__track', row);
    const prev = $('.row__nav--prev', row);
    const next = $('.row__nav--next', row);
    if (!track || !prev || !next) return;
    const sync = () => {
      prev.disabled = track.scrollLeft < 10;
      next.disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 10;
    };
    track.addEventListener('scroll', sync, { passive: true });
    sync();
  });
}

/* 3. Lightweight Single-Slide Hero Banner ---------------------------------- */
let heroItems = [];

function heroBackdropUrl(path) {
  return img(path, window.innerWidth < 768 ? 'w780' : 'w1280');
}

function heroHTML(items, eyebrowOverride) {
  const relSlides = (items || []).filter((x) => x.backdrop && isTitleReleased(x));
  const slides = (relSlides.length ? relSlides : (items || []).filter((x) => x.backdrop)).slice(0, 5);
  heroItems = slides;
  if (!slides.length) return '';
  return `
  <section class="hero" id="hero">
    <div class="hero__media">
      <img id="heroSlideImg" src="${heroBackdropUrl(slides[0].backdrop)}" alt="${esc(slides[0].title)}" class="is-active is-loaded" decoding="async" referrerpolicy="origin" />
    </div>
    <div class="hero__scrim"></div>
    <div class="hero__inner">
      <div class="hero__content" id="heroContent">${heroContentHTML(slides[0], eyebrowOverride)}</div>
    </div>
    <div class="hero__dots" id="heroDots">${slides
      .map((_, i) => `<button type="button" class="hero__dot ${i ? '' : 'is-active'}" data-slide-go="${i}" aria-label="Slide ${i + 1}"></button>`)
      .join('')}</div>
  </section>`;
}

function heroContentHTML(item, eyebrowOverride) {
  const prog = Progress.get({ type: item.type, id: item.id, season: 1, episode: 1 });
  const inList = MyList.has({ type: item.type, id: item.id });
  const gNames = genreTags(item.genres);
  const langName = item.lang ? (DISPLAY_LANG[item.lang] || item.lang.toUpperCase()) : '';
  const eyebrow = eyebrowOverride || (item.type === 'tv' ? 'Featured Series' : 'Featured Cinema');
  const released = isTitleReleased(item);
  const qChips = released ? qualBadgesHtml(item.id, { max: 3 }) : '<span class="chip chip--soon">Coming Soon</span>';

  return `
    <span class="hero__eyebrow"><i></i>${esc(eyebrow)}</span>
    <h1 class="hero__title">${esc(item.title)}</h1>
    <div class="hero__meta">
      ${item.year ? `<span>${esc(item.year)}</span>` : ''}
      ${gNames.length ? `<i class="dot"></i><span>${esc(gNames.join(' | '))}</span>` : ''}
      ${langName ? `<i class="dot"></i><span>${esc(langName)}</span>` : ''}
      ${item.rating ? `<i class="dot"></i><span class="chip chip--rating">${icon('star')} ${item.rating}</span>` : ''}
      ${released ? `<span id="heroQualChips" data-qid="${esc(item.id)}" style="display:contents">${qChips}</span>` : qChips}
    </div>
    <p class="hero__overview">${esc(item.overview || 'Stream now with adaptive quality and multi-language audio selection.')}</p>
    <div class="hero__actions">
      ${
        released
          ? `<button type="button" class="btn btn--primary" data-play="${esc(item.type)}/${item.id}" ${prog?.audioKey ? `data-audio="${esc(prog.audioKey)}"` : ''}>
              ${icon('play')} ${prog && prog.t > 15 ? 'RESUME' : 'PLAY NOW'}
            </button>`
          : `<button type="button" class="btn btn--glass" disabled aria-disabled="true">
              ${icon('clock')} COMING SOON
            </button>`
      }
      <a class="btn btn--glass" href="#/title/${esc(item.type)}/${item.id}">${icon('info')}<span>MORE INFO</span></a>
      <button type="button" class="iconbtn ${inList ? 'is-on' : ''}" data-mylist="${esc(item.type)}/${item.id}" aria-label="${inList ? 'Remove from My List' : 'Add to My List'}">
        ${icon(inList ? 'bookmarkFill' : 'plus')}
      </button>
    </div>`;
}

function bindHero(root, eyebrowOverride) {
  const hero = $('#hero', root);
  if (!hero || heroItems.length < 2) return () => {};
  const slideImg = $('#heroSlideImg', hero);
  const dots = $$('.hero__dot', hero);
  let index = 0;

  const show = (next) => {
    index = (next + heroItems.length) % heroItems.length;
    const item = heroItems[index];
    if (!item) return;
    if (slideImg) {
      slideImg.src = heroBackdropUrl(item.backdrop);
      slideImg.alt = item.title || '';
    }
    dots.forEach((d, i) => d.classList.toggle('is-active', i === index));
    const box = $('#heroContent', hero);
    if (box) box.innerHTML = heroContentHTML(item, eyebrowOverride);
  };

  dots.forEach((dot, i) =>
    dot.addEventListener('click', (ev) => {
      ev.stopPropagation();
      show(i);
      restart();
    }),
  );

  if (reduceMotion) return () => {};

  let timer = null;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(function tick() {
      if (!document.body.contains(hero)) return;
      if (!document.hidden && !Player.el) show(index + 1);
      timer = setTimeout(tick, 9000);
    }, 9000);
  };
  restart();

  let sx = 0;
  let sy = 0;
  hero.addEventListener('touchstart', (ev) => {
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
  }, { passive: true });
  hero.addEventListener('touchend', (ev) => {
    const dx = ev.changedTouches[0].clientX - sx;
    const dy = ev.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      show(index + (dx < 0 ? 1 : -1));
      restart();
    }
  }, { passive: true });

  return () => clearTimeout(timer);
}

/* 4. Data Queries ---------------------------------------------------------- */
const todayIsoStr = () => new Date().toISOString().slice(0, 10);

const LISTS = {
  trending: (sig) => tmdb('/trending/all/week', {}, sig),
  trendingDay: (sig) => tmdb('/trending/all/day', {}, sig),
  movies: (sig) => tmdb('/movie/popular', { page: 1 }, sig),
  moviesTop: (sig) => tmdb('/movie/top_rated', {}, sig),
  moviesNew: (sig) =>
    tmdb('/discover/movie', { 'primary_release_date.lte': todayIsoStr(), sort_by: 'primary_release_date.desc', 'vote_count.gte': 5, page: 1 }, sig),
  series: (sig) => tmdb('/tv/popular', {}, sig),
  anime: (sig) => tmdb('/discover/tv', { with_genres: 16, sort_by: 'popularity.desc', with_origin_country: 'JP', page: 1 }, sig),
  telugu: (sig) =>
    tmdb('/discover/movie', { with_original_language: 'te', 'primary_release_date.lte': todayIsoStr(), sort_by: 'popularity.desc', page: 1 }, sig),
  hindi: (sig) =>
    tmdb('/discover/movie', { with_original_language: 'hi', 'primary_release_date.lte': todayIsoStr(), sort_by: 'popularity.desc', page: 1 }, sig),
  tamil: (sig) =>
    tmdb('/discover/movie', { with_original_language: 'ta', 'primary_release_date.lte': todayIsoStr(), sort_by: 'popularity.desc', page: 1 }, sig),
};

const safe = (p) => p.catch(() => ({}));
const releasedList = (data) => normList(data).filter((x) => isTitleReleased(x));

function studioTilesHTML() {
  return `<div class="studios-strip">${PLATFORMS.map(
    (p) => `
    <a class="studio-tile" href="#/platform/${p.slug}" style="--hub-glow:${p.glow}">
      <span class="studio-tile__mark" style="color:${p.accent}">${esc(p.short)}</span>
      <span class="studio-tile__body">
        <span class="studio-tile__name">${esc(p.name.toUpperCase())}</span>
        <span class="studio-tile__meta">${esc(p.tag)}</span>
      </span>
    </a>`,
  ).join('')}</div>`;
}

/* 5. Fast Progressive Homepage --------------------------------------------- */
async function viewHome(sig) {
  const prefLang = Prefs.get().language || '';
  const historySeed = Progress.list()[0] || Object.values(MyList.all() || {})[0] || null;
  const snap = LS.get('vm.homeSnap', null);

  /* Critical Fold Only: 2 fast calls (or 0ms cache hit) */
  let [trending, trendingDay] = await Promise.all([
    safe(LISTS.trending(sig)),
    safe(LISTS.trendingDay(sig)),
  ]);

  let trendingItems = releasedList(trending);
  let dayItems = releasedList(trendingDay);

  if (trendingItems.length && dayItems.length) {
    LS.set('vm.homeSnap', { ts: Date.now(), trending, trendingDay });
  } else if (!trendingItems.length && snap && snap.trending) {
    trendingItems = releasedList(snap.trending);
    if (!dayItems.length && snap.trendingDay) dayItems = releasedList(snap.trendingDay);
  }
  if (!trendingItems.length) trendingItems = normList(trending);
  if (!dayItems.length) dayItems = normList(trendingDay);

  const continueList = Progress.list().filter((p) => p.d > 0 && p.t > 10 && p.t / p.d < 0.97);

  const continueRow = continueList.length
    ? `<section class="section">
        <div class="section__head">
          <h2 class="section__title">${icon('clock')}Continue Watching</h2>
          <a class="section__more" href="#/list">My List ${icon('chevronRight')}</a>
        </div>
        <div class="row">
          <button class="row__nav row__nav--prev" type="button" data-scroll="-1" aria-label="Scroll left">${icon('chevronLeft')}</button>
          <div class="row__track">${continueList
            .slice(0, 12)
            .map((p) =>
              wideCard(
                { id: p.id, type: p.type, title: p.title || 'Untitled', poster: p.poster, backdrop: p.backdrop, year: p.year, rating: p.rating },
                { progress: p },
              ),
            )
            .join('')}</div>
          <button class="row__nav row__nav--next" type="button" data-scroll="1" aria-label="Scroll right">${icon('chevronRight')}</button>
        </div>
      </section>`
    : '';

  const quickCats = `
    <div class="quick-cats" aria-label="Quick Categories">
      <a class="chipbtn is-active" href="#/">All</a>
      <a class="chipbtn chipbtn--4k" href="#/4k">4K UHD</a>
      <a class="chipbtn chipbtn--live" href="#/live"><span class="live-dot" aria-hidden="true"></span>Live TV</a>
      <a class="chipbtn" href="#/movies">Movies</a>
      <a class="chipbtn" href="#/series">Series</a>
      <a class="chipbtn" href="#/anime">Anime</a>
      <a class="chipbtn" href="#/browse?lang=te">Telugu</a>
      <a class="chipbtn" href="#/browse?lang=hi">Hindi</a>
      <a class="chipbtn" href="#/hubs">Studios</a>
    </div>`;

  const offlineBanner = !trendingItems.length
    ? `<div style="padding:calc(var(--header-h) + 28px) var(--gutter) 12px">${emptyHTML(
        'Connecting to VIVEK CINEMA...',
        'Server is waking up or mobile data is slow. Tap Retry to load the latest titles.',
        '<button type="button" class="btn btn--primary btn--sm" data-reload>Retry Now</button>',
        'refresh',
      )}</div>`
    : '';

  const html = `
    <div class="view--flush">
      ${trendingItems.length ? heroHTML(trendingItems) : offlineBanner}
      <main class="main">
        ${quickCats}
        ${rowHTML('Trending Now', trendingItems.slice(0, 14), { wide: true, icon: 'flame', more: '#/browse' })}
        ${rowHTML('Top 10 Today', dayItems.slice(0, 10), { ranked: true, icon: 'trend' })}
        ${continueRow}
        <section class="section">
          <div class="section__head">
            <h2 class="section__title">${icon('grid')}Explore Studios</h2>
            <a class="section__more" href="#/hubs">All Studios ${icon('chevronRight')}</a>
          </div>
          ${studioTilesHTML()}
        </section>
        <div id="homeMoreRows">${trendingItems.length ? skeletonRows(2) : ''}</div>
      </main>
    </div>`;

  let cleanupHero = null;
  return {
    html,
    flush: true,
    mount(root) {
      cleanupHero = bindHero(root);
      bindRows(root);
      hydrateImages(root);
      annotateOttBadges(root, [...trendingItems.slice(0, 14), ...dayItems.slice(0, 10)], sig);

      const warmHomeSeeds = [];
      const seenWarm = new Set();
      heroItems.slice(0, 3).forEach((it) => {
        if (!it || !isTitleReleased(it)) return;
        const k = `${it.type}:${it.id}`;
        if (seenWarm.has(k)) return;
        seenWarm.add(k);
        warmHomeSeeds.push({ type: it.type, id: it.id, season: 1, episode: 1, title: it.title, year: it.year, releaseDate: it.releaseDate });
      });
      if (typeof Progress?.list === 'function') {
        Progress.list().slice(0, 2).forEach((cw) => {
          if (!cw || !cw.id || !cw.type) return;
          const k = `${cw.type}:${cw.id}`;
          if (seenWarm.has(k)) return;
          seenWarm.add(k);
          warmHomeSeeds.push({ type: cw.type, id: cw.id, season: cw.season || 1, episode: cw.episode || 1, title: cw.title || '', year: cw.year || '' });
        });
      }
      warmHomeSeeds.forEach((seed, idx) => {
        setTimeout(() => {
          if (!sig.aborted) {
            resolveStreams(seed, { signal: sig })
              .then((res) => {
                if (!sig.aborted && res?.streams?.length) refreshHeroQualChips(root, seed.id);
              })
              .catch(() => {});
          }
        }, 180 + idx * 240);
      });

      /* Stream remaining shelves asynchronously without blocking Hero interactions */
      const moreWrap = $('#homeMoreRows', root);
      if (!moreWrap) return;

      Promise.all([
        safe(typeof fetch4kShelf === 'function' ? fetch4kShelf(sig) : Promise.resolve({})),
        safe(LISTS.movies(sig)),
        safe(LISTS.moviesNew(sig)),
        safe(LISTS.series(sig)),
        safe(LISTS.anime(sig)),
        safe(LISTS.telugu(sig)),
        safe(LISTS.hindi(sig)),
        safe(LISTS.tamil(sig)),
        safe(LISTS.moviesTop(sig)),
        historySeed ? safe(tmdb(`/${historySeed.type}/${historySeed.id}/recommendations`, {}, sig)) : Promise.resolve({}),
        safe(loadLiveChannels(sig)),
      ]).then(([shelf4k, movies, newReleases, series, anime, telugu, hindi, tamil, topMovies, recs, liveList]) => {
        if (sig.aborted || !document.body.contains(moreWrap)) return;
        const items4k = releasedList(shelf4k);
        items4k.forEach((x) => Quality.set(x.id, '4K'));
        const recItems = releasedList(recs);
        const madeForYou = recItems.length
          ? rowHTML(`Recommended · Because You Watched ${historySeed.title || 'Recently'}`, recItems.slice(0, 14), { icon: 'sparkles' })
          : rowHTML('Made for Your Screen', releasedList(topMovies).slice(0, 14), { icon: 'sparkles', more: '#/movies?sort=top' });

        const channels = Array.isArray(liveList) ? liveList : [];
        const liveHtml = channels.length ? homeLiveSectionHTML(channels) : '';

        const langStripHtml = `
          <section class="section">
            <div class="section__head">
              <h2 class="section__title">${icon('globe')}Browse by Language</h2>
              <a class="section__more" href="#/browse">Explore All ${icon('chevronRight')}</a>
            </div>
            <div class="lang-strip">
              ${BROWSE_LANGUAGES.map((l) => `<a class="lang-pill" href="#/browse?lang=${esc(l.code)}"><b>${esc(l.name)}</b><span>${esc(l.native)}</span></a>`).join('')}
            </div>
          </section>`;

        const collectionsHtml = `
          <section class="section">
            <div class="section__head">
              <h2 class="section__title">${icon('layers')}Iconic Franchises & Collections</h2>
              <a class="section__more" href="#/hubs">All Studios ${icon('chevronRight')}</a>
            </div>
            <div class="col-grid">
              ${COLLECTIONS.map((c) => `<a class="col-card" href="#/collection/${c.id}" style="background:${c.grad}">
                <span class="col-card__tag">${esc(c.tag)}</span>
                <span class="col-card__name">${esc(c.name)}</span>
              </a>`).join('')}
            </div>
          </section>`;

        moreWrap.innerHTML = [
          items4k.length ? rowHTML('4K Ultra HD · Cinema Picks', items4k.slice(0, 18), { wide: true, badge: '4K', icon: 'sparkles', more: '#/4k' }) : '',
          liveHtml,
          madeForYou,
          langStripHtml,
          rowHTML('Popular Movies', releasedList(movies).slice(0, 14), { more: '#/movies' }),
          rowHTML('New Releases', releasedList(newReleases).slice(0, 14), { more: '#/movies' }),
          collectionsHtml,
          rowHTML('Latest Series', releasedList(series).slice(0, 14), { more: '#/series' }),
          rowHTML('Popular Anime', releasedList(anime).slice(0, 14), { more: '#/anime' }),
          prefLang === 'hi'
            ? rowHTML('Hindi Hits', releasedList(hindi).slice(0, 14), { more: '#/browse?lang=hi' })
            : rowHTML('Telugu Hits', releasedList(telugu).slice(0, 14), { more: '#/browse?lang=te' }),
          prefLang === 'hi'
            ? rowHTML('Telugu Hits', releasedList(telugu).slice(0, 14), { more: '#/browse?lang=te' })
            : rowHTML('Hindi Cinema', releasedList(hindi).slice(0, 14), { more: '#/browse?lang=hi' }),
          rowHTML('Tamil Hits', releasedList(tamil).slice(0, 14), { more: '#/browse?lang=ta' }),
        ].join('');

        bindRows(moreWrap);
        if (channels.length) bindHomeLiveShelf(moreWrap, channels);
        hydrateImages(moreWrap);
        const batchBadgeItems = [
          ...releasedList(movies).slice(0, 14),
          ...releasedList(newReleases).slice(0, 14),
          ...releasedList(series).slice(0, 14),
          ...releasedList(telugu).slice(0, 14),
          ...releasedList(hindi).slice(0, 14),
        ];
        if (typeof sync4kBadges === 'function') {
          sync4kBadges(batchBadgeItems, sig).then((bMap) => {
            if (sig.aborted || !document.body.contains(moreWrap)) return;
            $$('.card[data-go]', moreWrap).forEach((card) => {
              const id = String(card.dataset.go || '').split('/')[1];
              if (bMap[id] === '4K') {
                const box = $('.card__badges', card);
                if (box) {
                  if (!box.querySelector('.chip--4k')) {
                    box.innerHTML = `<span class="chip chip--4k">4K</span>` + box.innerHTML.replace(/<span class="chip chip--(?:4k|hd)">[^<]*<\/span>/g, '');
                  } else {
                    box.innerHTML = box.innerHTML.replace(/<span class="chip chip--hd">[^<]*<\/span>/g, '');
                  }
                }
              }
            });
          });
        }
      });
    },
    unmount() {
      if (cleanupHero) cleanupHero();
    },
  };
}

async function view4k(params, sig) {
  const filter = (params.get('type') || '').toLowerCase();
  const page = Math.max(1, Number(params.get('page') || 1));
  const q = String(params.get('q') || '').trim();
  const data = await safe(typeof fetch4kShelf === 'function' ? fetch4kShelf({ page, type: filter, q }, sig) : Promise.resolve({}));
  const all = releasedList(data);
  all.forEach((x) => Quality.set(x.id, '4K'));
  const total4k = Number(data?.total4k || all.length || 69);
  const totalPages = Math.max(1, Number(data?.totalPages || 1));
  const baseHref = (p, t = filter, qStr = q) => {
    const sp = new URLSearchParams();
    if (t) sp.set('type', t);
    if (qStr) sp.set('q', qStr);
    if (p > 1) sp.set('page', String(p));
    const s = sp.toString();
    return s ? `#/4k?${s}` : '#/4k';
  };
  document.title = '4K Ultra HD Collection — VIVEK CINEMA';
  const html = `
    <div class="page">
      <div class="page__head" style="flex-wrap:wrap;gap:12px">
        <div>
          <h1 class="page__title">4K Ultra HD Collection</h1>
          <p class="page__sub">${total4k} verified 4K &amp; 2160p cinema titles (Page ${page} of ${totalPages})</p>
        </div>
        <form id="f4kSearch" style="display:flex;gap:8px;align-items:center">
          <input type="search" id="q4k" value="${esc(q)}" placeholder="Search all ${total4k} 4K titles..." class="input" style="min-width:210px;padding:7px 12px;border-radius:999px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff" />
          <button type="submit" class="btn btn--primary btn--sm">Search</button>
          ${q ? `<a class="btn btn--ghost btn--sm" href="${baseHref(1, filter, '')}">Clear</a>` : ''}
        </form>
      </div>
      <div class="chips" style="margin-bottom:14px">
        <a class="chipbtn ${!filter ? 'is-active' : ''}" href="${baseHref(1, '', q)}">All 4K (${total4k})</a>
        <a class="chipbtn ${filter === 'movie' ? 'is-active' : ''}" href="${baseHref(1, 'movie', q)}">Movies</a>
        <a class="chipbtn ${filter === 'tv' ? 'is-active' : ''}" href="${baseHref(1, 'tv', q)}">Series</a>
      </div>
      ${all.length ? gridHTML(all, { badge: '4K' }) : emptyHTML('No 4K titles found', q ? `No 4K archive match for "${esc(q)}".` : 'Try reloading in a moment.', `<a class="btn btn--primary btn--sm" href="#/4k">Reset 4K Catalog</a>`, 'film')}
      ${totalPages > 1 ? `
        <div style="display:flex;justify-content:center;gap:12px;margin:24px 0 8px;align-items:center">
          ${page > 1 ? `<a class="btn btn--ghost btn--sm" href="${baseHref(page - 1)}">&larr; Prev</a>` : ''}
          <span style="opacity:.75;font-size:13px">Page ${page} / ${totalPages}</span>
          ${page < totalPages ? `<a class="btn btn--primary btn--sm" href="${baseHref(page + 1)}">Next 4K Page &rarr;</a>` : ''}
        </div>
      ` : ''}
    </div>`;
  return {
    html,
    mount(root) {
      bindRows(root);
      hydrateImages(root);
      $('#f4kSearch', root)?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const val = ($('#q4k', root)?.value || '').trim();
        location.hash = baseHref(1, filter, val);
      });
    },
  };
}

/* 6. Browse Categories (Movies / Series / Anime) --------------------------- */
const GENRES_LIST = [
  { id: '', name: 'All Genres' },
  { id: '28', name: 'Action' },
  { id: '35', name: 'Comedy' },
  { id: '18', name: 'Drama' },
  { id: '27', name: 'Horror' },
  { id: '53', name: 'Thriller' },
  { id: '10749', name: 'Romance' },
  { id: '878', name: 'Sci-Fi' },
  { id: '16', name: 'Animation' },
  { id: '80', name: 'Crime' },
];

async function viewBrowse(kind, params, sig) {
  const genre = params.get('genre') || '';
  const page = Math.max(1, Number(params.get('page') || 1));
  const lang = params.get('lang') || '';
  const sort = params.get('sort') || '';

  const isTV = kind === 'series' || kind === 'anime';
  const path = isTV ? '/discover/tv' : '/discover/movie';
  const query = {
    page,
    include_adult: 'false',
    sort_by: sort === 'top' ? 'vote_average.desc' : sort === 'new' ? (isTV ? 'first_air_date.desc' : 'primary_release_date.desc') : 'popularity.desc',
  };
  if (sort === 'top') query['vote_count.gte'] = 250;
  if (genre) query.with_genres = genre;
  if (lang) query.with_original_language = lang;
  if (kind === 'anime') {
    query.with_genres = genre ? `${genre},16` : '16';
    query.with_origin_country = 'JP';
  }

  const data = await safe(tmdb(path, query, sig));
  const items = normList(data);
  const totalPages = Math.min(data.total_pages || 1, 500);
  const titles = { movies: 'Movies', series: 'Series', anime: 'Anime', browse: 'Explore Catalogue' };
  const base = `#/${kind === 'browse' ? 'browse' : kind}`;

  const chips = GENRES_LIST.map((g) => {
    const active = (g.id || '') === genre;
    const q = new URLSearchParams();
    if (g.id) q.set('genre', g.id);
    if (lang) q.set('lang', lang);
    if (sort) q.set('sort', sort);
    const href = `${base}${q.toString() ? `?${q}` : ''}`;
    return `<a class="chipbtn ${active ? 'is-active' : ''}" href="${href}">${g.name}</a>`;
  }).join('');

  const pageHref = (n) => {
    const q = new URLSearchParams();
    if (genre) q.set('genre', genre);
    if (lang) q.set('lang', lang);
    if (sort) q.set('sort', sort);
    if (n > 1) q.set('page', n);
    return `${base}${q.toString() ? `?${q}` : ''}`;
  };

  const langLabel = lang && DISPLAY_LANG[lang] ? `${DISPLAY_LANG[lang]} Cinema` : 'Curated from real trending and popularity indexes';

  const html = `
    <div class="page">
      <div class="page__head">
        <h1 class="page__title">${titles[kind] || 'Explore'}</h1>
        <p class="page__sub">${esc(langLabel)}</p>
      </div>
      <div class="chips">${chips}</div>
      <div class="filter-bar">
        <a class="sortchip ${!sort ? 'is-on' : ''}" href="${pageHref(1).replace(/&?sort=[^&]+/, '')}">Popular</a>
        <a class="sortchip ${sort === 'top' ? 'is-on' : ''}" href="${base}?${new URLSearchParams({ ...(genre ? { genre } : {}), ...(lang ? { lang } : {}), sort: 'top' })}">Top Rated</a>
        <a class="sortchip ${sort === 'new' ? 'is-on' : ''}" href="${base}?${new URLSearchParams({ ...(genre ? { genre } : {}), ...(lang ? { lang } : {}), sort: 'new' })}">Newest</a>
      </div>
      ${gridHTML(items)}
      ${
        items.length
          ? `<div class="pager">
              ${page > 1 ? `<a class="btn btn--glass btn--sm" href="${pageHref(page - 1)}">${icon('chevronLeft')} Previous</a>` : ''}
              <span class="pager__info">Page ${page} of ${totalPages}</span>
              ${page < totalPages ? `<a class="btn btn--glass btn--sm" href="${pageHref(page + 1)}">Next ${icon('chevronRight')}</a>` : ''}
            </div>`
          : ''
      }
    </div>`;

  return { html, mount: (root) => hydrateImages(root) };
}

/* 7. Studios Hub & Bespoke Studio Experiences ------------------------------ */
async function viewHubs(sig) {
  const trending = normList(await safe(LISTS.trending(sig))).slice(0, 14);
  const html = `
    <div class="page">
      <div class="page__head">
        <h1 class="page__title">Streaming Studios</h1>
        <p class="page__sub">Select any studio for its dedicated VIVEK CINEMA experience and verified catalogue.</p>
      </div>
      <div style="height:10px"></div>
      <div style="margin-inline:calc(-1 * var(--gutter))">${studioTilesHTML()}</div>
      <div style="height:26px"></div>
      <div style="margin-inline:calc(-1 * var(--gutter))">${rowHTML('Trending Across Studios', trending, { wide: true, icon: 'flame' })}</div>
    </div>`;
  return {
    html,
    mount(root) {
      bindRows(root);
      hydrateImages(root);
    },
  };
}

const STUDIO_RAILS = {
  netflix: [
    { title: 'Action & Adrenaline', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Romance & Love Stories', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Edge-of-Seat Thrillers', kind: 'movie', params: { with_genres: '53' }, icon: 'trend' },
    { title: 'Comedy Nights', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
    { title: 'Crime & Mystery Series', kind: 'tv', params: { with_genres: '80' }, icon: 'tv' },
    { title: 'Sci-Fi & Supernatural', kind: 'movie', params: { with_genres: '878' }, icon: 'sparkles' },
    { title: 'Horror & Chills', kind: 'movie', params: { with_genres: '27' }, icon: 'flame' },
  ],
  prime: [
    { title: 'Action Blockbusters', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Romance & Feel-Good', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Telugu & Hindi Cinema', kind: 'movie', params: { with_original_language: 'te|hi' }, icon: 'film' },
    { title: 'Suspense & Thrillers', kind: 'movie', params: { with_genres: '53' }, icon: 'trend' },
    { title: 'Comedy Central', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
    { title: 'Acclaimed Drama', kind: 'movie', params: { with_genres: '18' }, icon: 'sparkles' },
  ],
  jiohotstar: [
    { title: 'Action & Masala Hits', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Romance & Family Drama', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Hotstar Series & Specials', kind: 'tv', params: { sort_by: 'popularity.desc' }, icon: 'tv' },
    { title: 'Telugu & Tamil Favorites', kind: 'movie', params: { with_original_language: 'te|ta' }, icon: 'film' },
    { title: 'Thrillers & Crime', kind: 'movie', params: { with_genres: '53' }, icon: 'trend' },
    { title: 'Comedy Hits', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
  ],
  zee5: [
    { title: 'Action & Crime', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Romantic Hits', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Thrillers & Suspense', kind: 'movie', params: { with_genres: '53' }, icon: 'trend' },
    { title: 'Hindi & Regional Cinema', kind: 'movie', params: { with_original_language: 'hi|te|ta' }, icon: 'film' },
    { title: 'Comedy & Family', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
  ],
  sonyliv: [
    { title: 'Action & Adventure', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Gritty Thrillers & Mystery', kind: 'movie', params: { with_genres: '53' }, icon: 'trend' },
    { title: 'Romance & Drama', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Comedy & Entertainment', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
    { title: 'Binge Series', kind: 'tv', params: { sort_by: 'popularity.desc' }, icon: 'tv' },
  ],
  appletv: [
    { title: 'Sci-Fi & Visionary Worlds', kind: 'tv', params: { with_genres: '10765' }, icon: 'sparkles', wide: true },
    { title: 'Prestige Drama', kind: 'movie', params: { with_genres: '18' }, icon: 'film' },
    { title: 'Action & Thrillers', kind: 'movie', params: { with_genres: '28|53' }, icon: 'flame' },
    { title: 'Romance & Feel-Good', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Comedy Originals', kind: 'tv', params: { with_genres: '35' }, icon: 'tv' },
  ],
  hbomax: [
    { title: 'Action & Epics', kind: 'movie', params: { with_genres: '28' }, icon: 'flame', wide: true },
    { title: 'Romance & Relationships', kind: 'movie', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Crime & Prestige Thrillers', kind: 'tv', params: { with_genres: '80' }, icon: 'tv' },
    { title: 'Sci-Fi & Fantasy', kind: 'movie', params: { with_genres: '878' }, icon: 'sparkles' },
    { title: 'Comedy & Late Night', kind: 'movie', params: { with_genres: '35' }, icon: 'film' },
  ],
  crunchyroll: [
    { title: 'Shonen Action & Adventure', kind: 'tv', params: { with_genres: '10759' }, icon: 'flame', wide: true },
    { title: 'Romance & Slice of Life', kind: 'tv', params: { with_genres: '10749' }, icon: 'sparkles' },
    { title: 'Isekai & Fantasy Worlds', kind: 'tv', params: { with_genres: '10765' }, icon: 'sparkles' },
    { title: 'Mystery & Supernatural', kind: 'tv', params: { with_genres: '9648' }, icon: 'trend' },
    { title: 'Comedy Anime', kind: 'tv', params: { with_genres: '35' }, icon: 'tv' },
    { title: 'Drama & Emotional Arcs', kind: 'tv', params: { with_genres: '18' }, icon: 'film' },
  ],
};

const STUDIO_GENRES = [
  { id: '', tvId: '', name: 'All Genres' },
  { id: '28', tvId: '10759', name: 'Action' },
  { id: '10749', tvId: '10749', name: 'Romance' },
  { id: '53', tvId: '9648', name: 'Thriller' },
  { id: '35', tvId: '35', name: 'Comedy' },
  { id: '18', tvId: '18', name: 'Drama' },
  { id: '878', tvId: '10765', name: 'Sci-Fi' },
  { id: '80', tvId: '80', name: 'Crime' },
  { id: '27', tvId: '9648', name: 'Horror' },
];

async function viewPlatform(slug, sig) {
  const p = PLATFORMS.find((x) => x.slug === slug) || PLATFORMS[0];
  const isCrunchyroll = p.slug === 'crunchyroll';
  const defaultTab = isCrunchyroll ? 'tv' : 'movie';
  const baseQuery = {
    with_watch_providers: p.providers,
    watch_region: p.region,
    with_watch_monetization_types: 'flatrate',
    include_adult: 'false',
  };

  /* Critical fold: ONLY verified provider titles for this studio */
  const [spotMoviesRes, spotSeriesRes] = await Promise.all([
    safe(tmdb('/discover/movie', { ...baseQuery, sort_by: 'popularity.desc', page: 1 }, sig)),
    safe(tmdb('/discover/tv', { ...baseQuery, sort_by: 'popularity.desc', page: 1 }, sig)),
  ]);

  const spotMovies = normList(spotMoviesRes);
  const spotSeries = normList(spotSeriesRes);
  const heroPool = (isCrunchyroll ? spotSeries : [...spotMovies.slice(0, 3), ...spotSeries.slice(0, 2)]).filter((x) => x.backdrop);

  /* Bespoke top spotlight structure inspired by each OTT platform */
  let spotlightHtml = '';
  if (p.slug === 'netflix') {
    spotlightHtml = `
      ${rowHTML('Top 10 on Netflix Today', spotMovies.slice(0, 10), { ranked: true, icon: 'trend', badge: 'N' })}
      ${rowHTML('Popular Netflix Series', spotSeries.slice(0, 16), { wide: true, icon: 'tv', badge: 'SERIES' })}`;
  } else if (p.slug === 'prime') {
    spotlightHtml = `
      ${rowHTML('Top 10 in India on Prime Video', spotMovies.slice(0, 10), { ranked: true, icon: 'trend', badge: 'PRIME' })}
      ${rowHTML('Amazon Originals & Series', spotSeries.slice(0, 16), { wide: true, icon: 'tv' })}`;
  } else if (p.slug === 'jiohotstar') {
    spotlightHtml = `
      ${rowHTML('Trending on JioHotstar', spotMovies.slice(0, 14), { wide: true, icon: 'flame' })}
      ${rowHTML('Top 10 Today on Hotstar', spotMovies.slice(0, 10), { ranked: true, icon: 'trend' })}`;
  } else if (p.slug === 'appletv') {
    spotlightHtml = `
      ${rowHTML('Apple Originals · Featured Series', spotSeries.slice(0, 14), { wide: true, icon: 'sparkles', badge: 'TV+' })}
      ${rowHTML('Apple Original Films', spotMovies.slice(0, 16), { icon: 'film', badge: 'TV+' })}`;
  } else if (p.slug === 'hbomax') {
    spotlightHtml = `
      ${rowHTML('Top 10 Series on HBO Max', spotSeries.slice(0, 10), { ranked: true, icon: 'trend', badge: 'MAX' })}
      ${rowHTML('Featured Max Cinema', spotMovies.slice(0, 14), { wide: true, icon: 'film' })}`;
  } else if (p.slug === 'crunchyroll') {
    spotlightHtml = `
      ${rowHTML('Top 10 Anime on Crunchyroll', spotSeries.slice(0, 10), { ranked: true, icon: 'sparkles', badge: 'ANIME' })}
      ${rowHTML('Anime Feature Films', spotMovies.slice(0, 16), { wide: true, icon: 'film' })}`;
  } else {
    spotlightHtml = `
      ${rowHTML(`Top 10 on ${p.name}`, (spotMovies.length >= 6 ? spotMovies : spotSeries).slice(0, 10), { ranked: true, icon: 'trend' })}
      ${rowHTML(`Popular Series on ${p.name}`, spotSeries.slice(0, 16), { wide: true, icon: 'tv' })}`;
  }

  const studioSwitcher = `
    <nav class="studio-switcher" aria-label="Switch Studio">
      ${PLATFORMS.map(
        (st) => `<a class="studio-pill ${st.slug === p.slug ? 'is-active' : ''}" href="#/platform/${st.slug}" style="--studio:${st.accent}">${esc(st.name)}</a>`,
      ).join('')}
    </nav>`;

  const langChips = p.langs
    ? `<div class="studio-sorts" id="studioLangs" aria-label="Watch in Your Language">
        ${p.langs.map((l, idx) => `<button type="button" class="sortchip ${idx === 0 ? 'is-on' : ''}" data-lang="${l.code}">${esc(l.name)}</button>`).join('')}
      </div>`
    : '';

  const genreChips = `
    <div class="studio-sorts" id="studioGenres" aria-label="Filter ${esc(p.name)} by genre">
      ${STUDIO_GENRES.map((g, idx) => `<button type="button" class="sortchip ${idx === 0 ? 'is-on' : ''}" data-sgenre="${idx}">${esc(g.name)}</button>`).join('')}
    </div>`;

  const SORTS = [
    { id: 'popularity', label: 'Popular' },
    { id: 'rating', label: 'Top Rated' },
    { id: 'new', label: 'Newest' },
  ];

  const html = `
    <div class="page page--studio theme--${p.theme}" style="--studio:${p.accent};--studio-2:${p.accent2}">
      <header class="studio-hero">
        <div class="studio-hero__inner">
          <div class="studio-hero__brand">
            <span class="studio-hero__badge">${esc(p.mark)}</span>
            <div>
              <span class="studio-hero__eyebrow">${esc(p.eyebrow)}</span>
              <h1 class="studio-hero__title">${esc(p.name)}</h1>
              <p class="studio-hero__sub" id="studioCount">Verified ${esc(p.region)} catalogue · Strictly ${esc(p.name)} titles</p>
            </div>
          </div>
          <a class="btn btn--glass btn--sm" href="#/hubs">All Studios</a>
        </div>
      </header>

      ${studioSwitcher}

      ${heroPool.length ? `<div style="margin-inline:calc(-1 * var(--gutter));margin-bottom:8px">${heroHTML(heroPool, `${p.name} Spotlight`)}</div>` : ''}

      <div style="margin-inline:calc(-1 * var(--gutter))">
        ${spotlightHtml}
        <div id="studioGenreRows">${skeletonRows(2)}</div>
      </div>

      <div class="section__head" style="padding:26px 0 8px">
        <h2 class="section__title">${icon('grid')}Browse All on ${esc(p.name)}</h2>
      </div>

      <div class="studio-toolbar" id="studioToolbar">
        <div class="studio-controls-row">
          <div class="segmented" id="studioTabs" role="tablist">
            <button type="button" class="seg ${defaultTab === 'movie' ? 'is-on' : ''}" data-tab="movie">Movies</button>
            <button type="button" class="seg ${defaultTab === 'tv' ? 'is-on' : ''}" data-tab="tv">Series</button>
          </div>
          <div class="studio-sorts" id="studioSorts">
            ${SORTS.map((s) => `<button type="button" class="sortchip ${s.id === 'popularity' ? 'is-on' : ''}" data-sort="${s.id}">${s.label}</button>`).join('')}
          </div>
          <input type="search" id="studioSearch" class="studio-search" placeholder="Search within ${esc(p.name)}..." aria-label="Filter within ${esc(p.name)}" />
        </div>
        ${genreChips}
        ${langChips}
      </div>

      <div class="grid" id="studioGrid"></div>
      <div class="loadmore" id="studioLoad">
        <button type="button" class="btn btn--glass" id="studioMore">${icon('plus')} Load More</button>
        <span class="loadmore__hint" id="studioHint"></span>
      </div>
    </div>`;

  const state = { tab: defaultTab, sort: 'popularity', lang: '', genreIdx: 0, filterText: '', page: 0, total: 0, pages: 1, items: [], loading: false };
  const MAX_PAGES = 25;
  let ctrl = new AbortController();
  let cleanupHero = null;
  let io = null;

  return {
    html,
    mount(root) {
      cleanupHero = bindHero(root, `${p.name} Spotlight`);
      bindRows(root);
      hydrateImages(root);

      /* Stream studio-exclusive genre shelves (Action, Romance, Thriller, Comedy, Drama, etc.) */
      const genreWrap = $('#studioGenreRows', root);
      const railDefs = STUDIO_RAILS[p.slug] || STUDIO_RAILS.netflix;
      if (genreWrap) {
        Promise.all(
          railDefs.map((def) =>
            safe(tmdb(`/discover/${def.kind}`, { ...baseQuery, sort_by: 'popularity.desc', page: 1, ...def.params }, sig)).then((data) => ({
              def,
              items: normList(data).slice(0, 14),
            })),
          ),
        ).then((rails) => {
          if (sig.aborted || !document.body.contains(genreWrap)) return;
          genreWrap.innerHTML = rails
            .filter((r) => r.items.length > 0)
            .map((r) => rowHTML(r.def.title, r.items, { icon: r.def.icon, wide: Boolean(r.def.wide) }))
            .join('');
          bindRows(genreWrap);
          hydrateImages(genreWrap);
        });
      }

      const grid = $('#studioGrid', root);
      const hint = $('#studioHint', root);
      const more = $('#studioMore', root);
      const countEl = $('#studioCount', root);
      const loadWrap = $('#studioLoad', root);
      const searchEl = $('#studioSearch', root);

      const sortParam = () => {
        if (state.sort === 'rating') return 'vote_average.desc';
        if (state.sort === 'new') return state.tab === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc';
        return 'popularity.desc';
      };

      const fetchPage = async (page) => {
        const gObj = STUDIO_GENRES[state.genreIdx] || STUDIO_GENRES[0];
        const gCode = state.tab === 'tv' ? gObj.tvId : gObj.id;
        const params = {
          ...baseQuery,
          sort_by: sortParam(),
          page,
        };
        if (state.sort === 'rating') params['vote_count.gte'] = 100;
        if (state.lang) params.with_original_language = state.lang;
        if (gCode) params.with_genres = gCode;
        return (await tmdb(`/discover/${state.tab}`, params, ctrl.signal)) || {};
      };

      const renderFiltered = () => {
        const q = state.filterText.trim().toLowerCase();
        const visible = q ? state.items.filter((it) => it.title.toLowerCase().includes(q)) : state.items;
        grid.innerHTML = visible.length ? visible.map((it) => posterCard(it)).join('') : emptyHTML('No loaded matches', 'Try clearing filters or loading more pages.', '', 'search');
        hydrateImages(grid);
        if (countEl) {
          const noun = state.tab === 'tv' ? 'series' : 'movies';
          const totalTxt = state.total ? state.total.toLocaleString() : '—';
          countEl.textContent = `${totalTxt} ${noun} verified on ${p.name} (${p.region}) · ${state.items.length} loaded`;
        }
      };

      const loadNext = async () => {
        if (state.loading || state.page >= Math.min(state.pages, MAX_PAGES)) return;
        state.loading = true;
        if (more) more.disabled = true;
        if (hint) hint.textContent = 'Loading more titles...';
        try {
          const data = await fetchPage(state.page + 1);
          if (ctrl.signal.aborted) return;
          state.page += 1;
          state.total = data.total_results || state.total || 0;
          state.pages = Math.min(data.total_pages || 1, MAX_PAGES);
          const seen = new Set(state.items.map((x) => `${x.type}:${x.id}`));
          const items = normList(data).filter((it) => it.type === state.tab && !seen.has(`${it.type}:${it.id}`));
          state.items.push(...items);
          renderFiltered();
          const end = state.page >= state.pages;
          if (more) {
            more.style.display = end ? 'none' : '';
            more.disabled = false;
          }
          if (hint) hint.textContent = end ? 'All matching studio titles loaded.' : `Page ${state.page} of ${state.pages}`;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          if (more) {
            more.disabled = false;
            more.style.display = '';
          }
          if (hint) hint.textContent = 'Could not load — tap Load More to retry.';
        } finally {
          state.loading = false;
        }
      };

      const reset = async () => {
        ctrl.abort();
        ctrl = new AbortController();
        state.page = 0;
        state.items = [];
        state.total = 0;
        state.pages = 1;
        state.loading = false;
        grid.innerHTML = Array.from({ length: 12 }).map(() => '<div class="sk sk--poster"></div>').join('');
        if (more) more.style.display = 'none';
        await loadNext();
      };

      more?.addEventListener('click', () => loadNext());
      searchEl?.addEventListener('input', () => {
        state.filterText = searchEl.value || '';
        renderFiltered();
      });

      $$('#studioTabs .seg', root).forEach((btn) =>
        btn.addEventListener('click', () => {
          if (btn.dataset.tab === state.tab) return;
          state.tab = btn.dataset.tab;
          $$('#studioTabs .seg', root).forEach((b) => b.classList.toggle('is-on', b === btn));
          reset();
        }),
      );

      $$('#studioSorts .sortchip', root).forEach((btn) =>
        btn.addEventListener('click', () => {
          if (btn.dataset.sort === state.sort) return;
          state.sort = btn.dataset.sort;
          $$('#studioSorts .sortchip', root).forEach((b) => b.classList.toggle('is-on', b === btn));
          reset();
        }),
      );

      $$('#studioGenres .sortchip', root).forEach((btn) =>
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.sgenre || 0);
          if (idx === state.genreIdx) return;
          state.genreIdx = idx;
          $$('#studioGenres .sortchip', root).forEach((b) => b.classList.toggle('is-on', b === btn));
          reset();
        }),
      );

      $$('#studioLangs .sortchip', root).forEach((btn) =>
        btn.addEventListener('click', () => {
          state.lang = btn.dataset.lang || '';
          $$('#studioLangs .sortchip', root).forEach((b) => b.classList.toggle('is-on', b === btn));
          reset();
        }),
      );

      if ('IntersectionObserver' in window && loadWrap) {
        io = new IntersectionObserver(
          (entries) => {
            if (!document.body.contains(loadWrap)) {
              io.disconnect();
              return;
            }
            if (entries.some((e) => e.isIntersecting) && !state.filterText) loadNext();
          },
          { rootMargin: '600px 0px' },
        );
        io.observe(loadWrap);
      }

      reset();
    },
    unmount() {
      ctrl.abort();
      if (io) io.disconnect();
      if (cleanupHero) cleanupHero();
    },
  };
}

/* 8. Movie / Series Details Page ------------------------------------------- */
async function viewTitle(type, id, sig) {
  const data = await tmdb(
    `/${type}/${id}`,
    {
      append_to_response: 'credits,videos,images,similar,recommendations,external_ids,release_dates',
      include_video_language: VIDEO_LANG_QUERY,
      include_image_language: 'en,null',
    },
    sig,
  );
  if (!data || !data.id) throw new Error('Title not found');

  const title = data.title || data.name || 'Untitled';
  const originalTitle = data.original_title || data.original_name || '';
  const year = (data.release_date || data.first_air_date || '').slice(0, 4);
  const runtime =
    type === 'movie'
      ? fmtRuntime(data.runtime)
      : data.number_of_seasons
        ? `${data.number_of_seasons} season${data.number_of_seasons > 1 ? 's' : ''}`
        : '';
  const rating = data.vote_average ? Math.round(data.vote_average * 10) / 10 : 0;
  const genres = (data.genres || []).map((g) => g.name);
  const tag = Quality.get(data.id);
  const inList = MyList.has({ type, id: data.id });
  const trailer = pickBestTrailer(data.videos?.results, data);
  const related = (data.recommendations?.results?.length ? data.recommendations.results : data.similar?.results || [])
    .map(norm)
    .filter((x) => x && (x.poster || x.backdrop))
    .slice(0, 18);
  const cast = (data.credits?.cast || []).slice(0, 14);
  const director = (data.credits?.crew || []).find((c) => c.job === 'Director');
  const photos = (data.images?.backdrops || []).slice(0, 10);
  const imdbId = data.external_ids?.imdb_id || data.imdb_id || '';
  const collectionMeta = data.belongs_to_collection && data.belongs_to_collection.id ? data.belongs_to_collection : null;
  const resume = Progress.get({ type, id: data.id, season: 1, episode: 1 });
  const origLangCode = data.original_language || '';
  const spokenCodes = (data.spoken_languages || []).map((l) => l.iso_639_1).filter(Boolean);
  const released = isTitleReleased(data);
  const relDateRaw = effectiveReleaseDate(data) || data.release_date || data.first_air_date || '';
  const relDateFmt = relDateRaw ? fmtDate(relDateRaw) : '';
  const fmtMoney = (v) => (Number(v) > 0 ? `$${Number(v).toLocaleString('en-US')}` : '');
  const titleCtx = {
    type,
    id: data.id,
    season: 1,
    episode: 1,
    title,
    originalTitle,
    year,
    releaseDate: relDateRaw,
    status: data.status || '',
    originalLanguage: origLangCode,
    spokenLanguages: spokenCodes,
    imdbId,
  };

  const html = `
    <div class="detail">
      <div class="detail__bg">${data.backdrop_path ? `<img src="${img(data.backdrop_path, 'w1280')}" alt="" referrerpolicy="origin" />` : ''}</div>
      <div class="detail__inner">
        <div class="detail__top">
          <div class="detail__poster">${data.poster_path ? `<img src="${img(data.poster_path, 'w342')}" alt="${esc(title)}" referrerpolicy="origin" />` : ''}</div>
          <div class="detail__headline">
            <h1 class="detail__title">${esc(title)}</h1>
            ${data.tagline ? `<p class="detail__tagline">${esc(data.tagline)}</p>` : ''}
            <div class="detail__meta">
              ${rating ? `<span class="chip chip--rating">${icon('star')} ${rating}</span>` : ''}
              ${year ? `<span>${esc(year)}</span>` : ''}
              ${runtime ? `<span>${esc(runtime)}</span>` : ''}
              <span class="chip">${type === 'tv' ? 'Series' : 'Movie'}</span>
              ${imdbId ? `<a class="imdb-pill" href="https://www.imdb.com/title/${esc(imdbId)}/" target="_blank" rel="noopener noreferrer">IMDb</a>` : ''}
              ${released ? `<span id="detailQualChips" style="display:contents">${qualBadgesHtml(data.id, { max: 4 })}</span>` : '<span class="chip chip--soon">Coming Soon</span>'}
            </div>
          </div>
        </div>

        <div class="detail__actions">
          ${
            released
              ? `<button type="button" class="btn btn--primary" data-play="${esc(type)}/${data.id}" ${resume?.audioKey ? `data-audio="${esc(resume.audioKey)}"` : ''}>
                  ${icon('play')} ${resume && resume.t > 15 ? `Resume · ${fmtClock(resume.t)}` : type === 'tv' ? 'Watch S1 E1' : 'Watch Now'}
                </button>
                <button type="button" class="btn btn--glass" id="detailDownloadBtn" aria-label="Download options">
                  ${icon('download')} Download
                </button>`
              : `<button type="button" class="btn btn--glass" disabled aria-disabled="true">
                  ${icon('clock')} ${esc(relDateFmt ? `Releases ${relDateFmt}` : data.status || 'Coming Soon')}
                </button>
                ${relDateRaw ? `<div class="soon-countdown" id="soonCountdown" data-target="${esc(relDateRaw)}"></div>` : ''}`
          }
          <button type="button" class="iconbtn ${inList ? 'is-on' : ''}" data-mylist="${esc(type)}/${data.id}" aria-label="${inList ? 'Remove from My List' : 'Add to My List'}">
            ${icon(inList ? 'bookmarkFill' : 'plus')}
          </button>
          ${trailer ? `<button type="button" class="btn btn--glass" data-trailer="${esc(trailer.key)}">${icon('film')} Trailer</button>` : ''}
          <button type="button" class="iconbtn" data-share="${esc(type)}/${data.id}" aria-label="Share title">${icon('share')}</button>
        </div>

        <p class="detail__overview is-clamped" id="overview">${esc(data.overview || 'No synopsis available for this title yet.')}</p>
        <button type="button" class="detail__morebtn" id="overviewMore">Read more</button>

        <section class="detail__specs glass-panel" id="mediaSpecs" aria-label="Available Playback Streams">
          <div>
            <div class="spec-group__label">Available Audio Tracks</div>
            <div class="spec-pills" id="specAudio"><span class="spec-pill">Checking streams...</span></div>
          </div>
          <div>
            <div class="spec-group__label">Video Qualities</div>
            <div class="spec-pills" id="specQual"><span class="spec-pill">Checking streams...</span></div>
          </div>
          <div>
            <div class="spec-group__label">Subtitles</div>
            <div class="spec-pills" id="specSubs"><span class="spec-pill">Checking streams...</span></div>
          </div>
          <div>
            <div class="spec-group__label">Streaming On OTT</div>
            <div class="spec-pills" id="specProviders"><span class="spec-pill">Checking OTT...</span></div>
          </div>
        </section>

        <dl class="detail__facts">
          ${genres.length ? `<div class="fact"><dt>Genres</dt><dd>${esc(genres.join(' · '))}</dd></div>` : ''}
          ${director ? `<div class="fact"><dt>Director</dt><dd><a href="#/person/${director.id}" style="color:inherit;text-decoration:underline;text-underline-offset:3px">${esc(director.name)}</a></dd></div>` : ''}
          ${data.spoken_languages?.length ? `<div class="fact"><dt>Original Language</dt><dd>${esc(data.spoken_languages[0].english_name || data.spoken_languages[0].name)}</dd></div>` : ''}
          ${data.release_date || data.first_air_date ? `<div class="fact"><dt>Release Date</dt><dd>${esc(fmtDate(data.release_date || data.first_air_date) || year)}</dd></div>` : ''}
          ${data.status ? `<div class="fact"><dt>Status</dt><dd>${esc(data.status)}</dd></div>` : ''}
          ${fmtMoney(data.budget) ? `<div class="fact"><dt>Budget</dt><dd>${esc(fmtMoney(data.budget))}</dd></div>` : ''}
          ${fmtMoney(data.revenue) ? `<div class="fact"><dt>Box Office</dt><dd>${esc(fmtMoney(data.revenue))}</dd></div>` : ''}
        </dl>
      </div>

      ${type === 'tv' && data.seasons?.length ? `<div id="seasonBlock"></div>` : ''}
      ${
        cast.length
          ? `<section class="section" style="max-width:var(--maxw);margin-inline:auto">
              <div class="section__head"><h2 class="section__title">Cast & Stars</h2></div>
              <div class="cast">${cast
                .map(
                  (c) => `<a class="cast__item cast__item--link" href="#/person/${c.id}">
                    <div class="cast__pic">${c.profile_path ? `<img src="${img(c.profile_path, 'w185')}" alt="${esc(c.name)}" loading="lazy" referrerpolicy="origin" />` : ''}</div>
                    <div class="cast__name">${esc(c.name)}</div>
                    <div class="cast__role">${esc((c.character || '').split('/')[0])}</div>
                  </a>`,
                )
                .join('')}</div>
            </section>`
          : ''
      }
      ${
        photos.length
          ? `<section class="section" style="max-width:var(--maxw);margin-inline:auto">
              <div class="section__head"><h2 class="section__title">Photos & Stills</h2></div>
              <div class="photos-row">${photos
                .map(
                  (p) => `<button type="button" class="photo-thumb" data-photo="${esc(img(p.file_path, 'w1280'))}" aria-label="View still photo">
                    <img src="${img(p.file_path, 'w500')}" alt="" loading="lazy" referrerpolicy="origin" />
                  </button>`,
                )
                .join('')}</div>
            </section>`
          : ''
      }
      ${collectionMeta ? `<div id="collectionBlock" style="max-width:var(--maxw);margin-inline:auto"></div>` : ''}
      <div style="max-width:var(--maxw);margin-inline:auto">${related.length ? rowHTML('More Like This', related, {}) : ''}</div>
    </div>`;

  const detailCtrl = new AbortController();

  return {
    html,
    mount(root) {
      hydrateImages(root);
      bindRows(root);

      const ov = $('#overview', root);
      const more = $('#overviewMore', root);
      if (ov && more) {
        if (ov.scrollHeight <= ov.clientHeight + 4) more.style.display = 'none';
        more.addEventListener('click', () => {
          const clamped = ov.classList.toggle('is-clamped');
          more.textContent = clamped ? 'Read more' : 'Show less';
        });
      }

      if (type === 'tv' && data.seasons?.length) {
        mountSeasons(root, data, detailCtrl.signal);
      }

      /* Resolve real OTT streaming providers from TMDB */
      if (typeof fetchWatchProviders === 'function') {
        fetchWatchProviders([{ id: data.id, type }], detailCtrl.signal)
          .then((map) => {
            if (detailCtrl.signal.aborted) return;
            const provEl = $('#specProviders', root);
            const hits = map[`${type}:${data.id}`] || [];
            if (!provEl) return;
            provEl.innerHTML = hits.length
              ? hits
                  .map(
                    (h) =>
                      `<a class="spec-pill spec-pill--action" href="#/platform/${esc(h.slug)}" style="border-color:${esc(h.color)}">${esc(h.name)}</a>`,
                  )
                  .join('')
              : '<span class="spec-pill">Not listed on regional OTTs</span>';
          })
          .catch(() => {});
      }

      /* Show cached tracks/TMDB spoken languages immediately without triggering extractor scans while browsing */
      const applySpecMeta = (res) => {
        if (detailCtrl.signal.aborted) return;
        const streams = res?.streams || [];
        const audioEl = $('#specAudio', root);
        const qualEl = $('#specQual', root);
        const subsEl = $('#specSubs', root);

        if (!streams.length) {
          if (audioEl) audioEl.innerHTML = '<span class="spec-pill spec-pill--note">Audio information unavailable (tap Watch Now for fallback server)</span>';
          if (qualEl) qualEl.innerHTML = '<span class="spec-pill spec-pill--note">Unavailable until stream resolves</span>';
          if (subsEl) subsEl.innerHTML = '<span class="spec-pill">None detected</span>';
          return;
        }

        const groups = groupByAudio(streams, titleCtx);
        if (audioEl) {
          audioEl.innerHTML = groups.length
            ? groups
                .map(
                  (g) => `<button type="button" class="spec-pill spec-pill--action" data-play-lang="${esc(g.key)}">${icon('audio')}<span>${esc(g.region ? `${g.lang} (${g.region})` : g.lang)}</span></button>`,
                )
                .join('')
            : '<span class="spec-pill">Unavailable</span>';
          $$('[data-play-lang]', audioEl).forEach((btn) => {
            btn.addEventListener('click', () => startPlayback(type, data.id, 1, 1, btn.dataset.playLang));
          });
        }

        const heights = typeof normalizeQualityLabels === 'function'
          ? normalizeQualityLabels(streams)
          : [...new Set(streams.map((s) => s.quality).filter(Boolean))];
        if (qualEl) {
          qualEl.innerHTML = heights.length
            ? heights.map((q) => `<span class="spec-pill">${esc(q)}</span>`).join('')
            : '<span class="spec-pill">Standard Stream</span>';
        }

        const subSet = new Map();
        streams.forEach((s) => {
          (s.tracks || []).forEach((t) => {
            const name = t.label || t.lang || 'Subtitle';
            if (!subSet.has(name.toLowerCase())) subSet.set(name.toLowerCase(), name);
          });
        });
        if (subsEl) {
          subsEl.innerHTML = subSet.size
            ? [...subSet.values()].slice(0, 8).map((n) => `<span class="spec-pill">${esc(n)}</span>`).join('')
            : '<span class="spec-pill">No subtitles reported</span>';
        }

        if (heights.length) {
          if (typeof Quality.setList === 'function') Quality.setList(data.id, heights);
          else Quality.set(data.id, heights[0]);
          const qBox = $('#detailQualChips', root);
          if (qBox) qBox.innerHTML = qualBadgesHtml(data.id, { max: 4 });
        }
      };

      const verifyDetail4k = (res) => {
        if (!res?.streams?.length || detailCtrl.signal.aborted) return;
        const curList = typeof normalizeQualityLabels === 'function' ? normalizeQualityLabels(res.streams) : [];
        if (curList.includes('4K') || Quality.get(data.id) !== '4K' || typeof fetch4kStreamSources !== 'function') return;
        fetch4kStreamSources(titleCtx, detailCtrl.signal)
          .then((extra4k) => {
            if (detailCtrl.signal.aborted) return;
            const valid4k = (extra4k || []).filter((s) => s && s.url && (Number(s.height) >= 2000 || /4k|2160/i.test(String(s.quality || ''))));
            if (valid4k.length) {
              applySpecMeta({ ...res, streams: [...valid4k, ...res.streams] });
            } else {
              Quality.markNo4k(data.id, curList[0] || 'HD');
              const qBox = $('#detailQualChips', root);
              if (qBox) qBox.innerHTML = qualBadgesHtml(data.id, { max: 4 });
            }
          })
          .catch(() => {});
      };

      const cachedRes = released ? peekStreams(titleCtx) : null;
      if (!released) {
        const audioEl = $('#specAudio', root);
        const qualEl = $('#specQual', root);
        const subsEl = $('#specSubs', root);
        const whenTxt = relDateFmt ? `Releases ${relDateFmt}` : data.status || 'Not Yet Released';
        if (audioEl) audioEl.innerHTML = `<span class="spec-pill spec-pill--note">${esc(whenTxt)}</span>`;
        if (qualEl) qualEl.innerHTML = '<span class="spec-pill spec-pill--note">Streams unlock after release</span>';
        if (subsEl) subsEl.innerHTML = '<span class="spec-pill spec-pill--note">Pending release</span>';
      } else if (cachedRes) {
        applySpecMeta(cachedRes);
        verifyDetail4k(cachedRes);
      } else {
        const audioEl = $('#specAudio', root);
        const qualEl = $('#specQual', root);
        const subsEl = $('#specSubs', root);
        const tmdbLangs = [...new Set([origLangCode, ...spokenCodes].filter(Boolean))].map(
          (c) => DISPLAY_LANG[c] || c.toUpperCase(),
        );
        if (audioEl) {
          audioEl.innerHTML = tmdbLangs.length
            ? tmdbLangs.map((l) => `<span class="spec-pill">${esc(l)}</span>`).join('')
            : '<span class="spec-pill">Loads on Play</span>';
        }
        if (qualEl) {
          qualEl.innerHTML = '<span class="spec-pill spec-pill--note">Finding best stream...</span>';
        }
        if (subsEl) subsEl.innerHTML = '<span class="spec-pill">Checking subtitles...</span>';
        resolveStreams(titleCtx, { signal: detailCtrl.signal })
          .then((res) => {
            if (detailCtrl.signal.aborted) return;
            if (res && res.streams && res.streams.length) {
              applySpecMeta(res);
              verifyDetail4k(res);
              try {
                const groups = groupByAudio(res.streams, titleCtx);
                const pool = groups[0]?.streams || res.streams;
                const sorted = [...pool].sort((a, b) => (b.height || 0) - (a.height || 0));
                const pref = sorted.find((s) => s.url && !/\.m3u8(\?|$)/i.test(s.url) && (s.height || 0) <= 1080) || sorted[0];
                if (pref?.url && !Player.el) {
                  let pv = document.getElementById('vcPrefetchVid');
                  if (!pv) {
                    pv = document.createElement('video');
                    pv.id = 'vcPrefetchVid';
                    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
                    const slowConn = Boolean(conn?.saveData) || /^(slow-2g|2g)$/.test(String(conn?.effectiveType || '').toLowerCase());
                    pv.preload = slowConn ? 'metadata' : 'auto';
                    pv.muted = true;
                    pv.setAttribute('referrerpolicy', 'no-referrer');
                    pv.style.display = 'none';
                    document.body.appendChild(pv);
                  }
                  pv.src = pref.url;
                  pv.load();
                  const stopPrefetch = () => {
                    try {
                      pv.removeAttribute('src');
                      pv.load();
                      pv.remove();
                    } catch {}
                  };
                  detailCtrl.signal.addEventListener('abort', stopPrefetch, { once: true });
                }
              } catch {}
            } else {
              if (qualEl) qualEl.innerHTML = '<span class="spec-pill spec-pill--note">Archive fallback ready on Play</span>';
              if (subsEl) subsEl.innerHTML = '<span class="spec-pill">Tap Watch Now</span>';
            }
          })
          .catch(() => {
            if (detailCtrl.signal.aborted) return;
            if (qualEl) qualEl.innerHTML = '<span class="spec-pill spec-pill--note">Tap Watch Now to Play</span>';
          });
      }

      let countdownTimer = null;
      const cdEl = $('#soonCountdown', root);
      if (cdEl) {
        const targetMs = Date.parse(cdEl.dataset.target || '');
        const renderCd = () => {
          const left = targetMs - Date.now();
          if (!Number.isFinite(left) || left <= 0) {
            clearInterval(countdownTimer);
            cdEl.style.display = 'none';
            return;
          }
          const d = Math.floor(left / 86400000);
          const h = Math.floor((left / 3600000) % 24);
          const m = Math.floor((left / 60000) % 60);
          const s = Math.floor((left / 1000) % 60);
          const box = (val, lbl) => `<div class="cd-box"><span class="cd-val">${String(val).padStart(2, '0')}</span><span class="cd-lbl">${lbl}</span></div>`;
          cdEl.innerHTML = `${box(d, 'Days')}<span class="cd-sep">:</span>${box(h, 'Hrs')}<span class="cd-sep">:</span>${box(m, 'Min')}<span class="cd-sep">:</span>${box(s, 'Sec')}`;
        };
        renderCd();
        countdownTimer = setInterval(renderCd, 1000);
      }

      $('#detailDownloadBtn', root)?.addEventListener('click', () => {
        openDownloadModal(titleCtx);
      });

      $$('[data-photo]', root).forEach((btn) => {
        btn.addEventListener('click', () => openPhotoLightbox(btn.dataset.photo));
      });

      if (collectionMeta?.id) {
        const colWrap = $('#collectionBlock', root);
        if (colWrap) {
          tmdb(`/collection/${collectionMeta.id}`, {}, detailCtrl.signal)
            .then((col) => {
              if (detailCtrl.signal.aborted || !col || !Array.isArray(col.parts)) return;
              const parts = col.parts
                .filter((p) => Number(p.id) !== Number(data.id))
                .map((p) => norm({ ...p, media_type: 'movie' }))
                .filter((x) => x && (x.poster || x.backdrop));
              if (!parts.length) return;
              colWrap.innerHTML = rowHTML(`Part of ${col.name || collectionMeta.name}`, parts, { more: `#/collection/${collectionMeta.id}` });
              bindRows(colWrap);
              hydrateImages(colWrap);
            })
            .catch(() => {});
        }
      }

      if (!cast.length && imdbId && typeof fetchCinemeta === 'function') {
        fetchCinemeta(type, imdbId, detailCtrl.signal)
          .then((cm) => {
            if (detailCtrl.signal.aborted || !cm || !Array.isArray(cm.cast) || !cm.cast.length) return;
            const facts = $('.detail__facts', root);
            if (facts && !$('#cmCastFact', facts)) {
              const div = document.createElement('div');
              div.className = 'fact';
              div.id = 'cmCastFact';
              div.innerHTML = `<dt>Starring</dt><dd>${esc(cm.cast.slice(0, 6).join(', '))}</dd>`;
              facts.appendChild(div);
            }
          })
          .catch(() => {});
      }

      const tr = $('[data-trailer]', root);
      if (tr) {
        tr.addEventListener('click', () => {
          window.open(`https://www.youtube.com/watch?v=${tr.dataset.trailer}`, '_blank', 'noopener');
        });
      } else if (origLangCode && !VIDEO_LANG_QUERY.split(',').includes(origLangCode)) {
        tmdb(`/${type}/${id}/videos`, { include_video_language: `${origLangCode},en,null` }, detailCtrl.signal)
          .then((vr) => {
            if (detailCtrl.signal.aborted) return;
            const fbTrailer = pickBestTrailer(vr?.results, data);
            if (!fbTrailer) return;
            const actionsEl = $('.detail__actions', root);
            if (!actionsEl || $('[data-trailer]', actionsEl)) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn--glass';
            btn.dataset.trailer = fbTrailer.key;
            btn.innerHTML = `${icon('film')} Trailer`;
            btn.addEventListener('click', () => {
              window.open(`https://www.youtube.com/watch?v=${fbTrailer.key}`, '_blank', 'noopener');
            });
            const shareBtn = $('[data-share]', actionsEl);
            if (shareBtn) actionsEl.insertBefore(btn, shareBtn);
            else actionsEl.appendChild(btn);
          })
          .catch(() => {});
      }
    },
    unmount() {
      if (countdownTimer) clearInterval(countdownTimer);
      detailCtrl.abort();
    },
  };
}

function mountSeasons(root, data, sig) {
  const block = $('#seasonBlock', root);
  if (!block) return;
  const seasons = data.seasons.filter((s) => s.season_number > 0);
  if (!seasons.length) return;
  let active = seasons[0].season_number;

  block.innerHTML = `
    <section class="section" style="max-width:var(--maxw);margin-inline:auto">
      <div class="section__head">
        <h2 class="section__title">Episodes</h2>
        <span class="section__more" id="seasonLabel"></span>
      </div>
      <div class="chips" style="margin-inline:0;padding-inline:var(--gutter);margin-bottom:10px">
        ${seasons.map((s) => `<button type="button" class="chipbtn ${s.season_number === active ? 'is-active' : ''}" data-season="${s.season_number}">Season ${s.season_number}</button>`).join('')}
      </div>
      <div class="eps" id="epsList"><div class="sk" style="height:72px;width:300px"></div></div>
    </section>`;

  const list = $('#epsList', block);
  const label = $('#seasonLabel', block);

  const load = async (n) => {
    list.innerHTML = '<div class="sk" style="height:72px;width:300px"></div>';
    const s = await safe(tmdb(`/tv/${data.id}/season/${n}`, {}, sig));
    if (sig && sig.aborted) return;
    const eps = s.episodes || [];
    label.textContent = `${eps.length} episode${eps.length === 1 ? '' : 's'}`;
    list.innerHTML = eps.length
      ? eps
          .map((e) => {
            const epReleased = isTitleReleased(data, e.air_date);
            const prog = Progress.get({ type: 'tv', id: data.id, season: n, episode: e.episode_number });
            const pct = prog && prog.d ? Math.min(100, (prog.t / prog.d) * 100) : 0;
            if (!epReleased) {
              return `<div class="ep ep--unreleased" aria-disabled="true">
                <span class="ep__thumb">
                  ${e.still_path ? `<img src="${img(e.still_path, 'w300')}" alt="" loading="lazy" referrerpolicy="origin" />` : ''}
                </span>
                <span class="ep__body">
                  <span class="ep__no">Episode ${e.episode_number} · Upcoming</span>
                  <span class="ep__name">${esc(e.name || `Episode ${e.episode_number}`)}</span>
                  <span class="ep__meta">${e.air_date ? `Airs ${esc(fmtDate(e.air_date))}` : 'Coming Soon'}</span>
                </span>
              </div>`;
            }
            return `<div class="ep-wrap">
              <button type="button" class="ep" data-play="tv/${data.id}" data-season="${n}" data-episode="${e.episode_number}" data-air-date="${esc(e.air_date || '')}">
                <span class="ep__thumb">
                  ${e.still_path ? `<img src="${img(e.still_path, 'w300')}" alt="" loading="lazy" referrerpolicy="origin" />` : ''}
                  ${pct ? `<span class="card__progress" style="position:absolute;left:0;right:0;bottom:0"><i style="width:${pct}%"></i></span>` : ''}
                </span>
                <span class="ep__body">
                  <span class="ep__no">Episode ${e.episode_number}</span>
                  <span class="ep__name">${esc(e.name || `Episode ${e.episode_number}`)}</span>
                  <span class="ep__meta">${e.runtime ? `${e.runtime}m` : ''}${e.air_date ? ` · ${esc(fmtDate(e.air_date))}` : ''}</span>
                </span>
              </button>
              <button type="button" class="ep-dl-btn" data-ep-dl="${e.episode_number}" data-ep-season="${n}" aria-label="Download Episode ${e.episode_number}" title="Download S${n}E${e.episode_number}">${icon('download')}</button>
            </div>`;
          })
          .join('')
      : emptyHTML('No episodes yet', 'This season has no episode metadata yet.');
    hydrateImages(list);
    $$('[data-ep-dl]', list).forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openDownloadModal({
          type: 'tv',
          id: data.id,
          season: Number(btn.dataset.epSeason || n),
          episode: Number(btn.dataset.epDl || 1),
          title: data.title || data.name || 'Series',
          year: (data.first_air_date || '').slice(0, 4),
          releaseDate: data.first_air_date || '',
          originalLanguage: data.original_language || '',
        });
      });
    });
  };

  $$('[data-season]', block).forEach((btn) => {
    btn.addEventListener('click', () => {
      active = Number(btn.dataset.season);
      $$('[data-season]', block).forEach((b) => b.classList.toggle('is-active', b === btn));
      load(active);
    });
  });

  load(active);
}

function openPhotoLightbox(photoUrl) {
  if (!photoUrl) return;
  document.getElementById('vcPhotoModal')?.remove();
  const ov = document.createElement('div');
  ov.className = 'dl-overlay';
  ov.id = 'vcPhotoModal';
  ov.innerHTML = `<div style="position:relative;max-width:min(94vw,980px);width:100%;margin:auto">
    <button type="button" class="iconbtn" id="vcPhotoClose" style="position:absolute;top:10px;right:10px;z-index:2;background:rgba(0,0,0,0.65)" aria-label="Close photo">${icon('x')}</button>
    <img src="${esc(photoUrl)}" alt="Backdrop still" style="width:100%;border-radius:16px;display:block;max-height:85svh;object-fit:contain;box-shadow:0 24px 64px rgba(0,0,0,0.75)" referrerpolicy="origin" />
  </div>`;
  ov.addEventListener('click', (ev) => {
    if (ev.target === ov || ev.target.closest('#vcPhotoClose')) ov.remove();
  });
  document.body.appendChild(ov);
}

function buildVlcHref(rawUrl, chooseAny = true) {
  let abs = String(rawUrl || '').startsWith('/') ? `${SERVER_ORIGIN || location.origin}${rawUrl}` : String(rawUrl || '');
  if (!abs) return '';
  if (/\/api\/media\?m=/i.test(abs) && !/[?&]direct=1\b/i.test(abs)) {
    abs += '&direct=1';
  }
  if (/Android/i.test(navigator.userAgent) || NATIVE) {
    const scheme = abs.startsWith('http://') ? 'http' : 'https';
    const pkgPart = chooseAny ? 'action=android.intent.action.VIEW;' : 'package=org.videolan.vlc;';
    return `intent://${abs.replace(/^https?:\/\//i, '')}#Intent;${pkgPart}scheme=${scheme};type=video/*;end`;
  }
  return `vlc://${abs}`;
}

function openExternalVlc(rawOrStream, title = '', chooseAny = true) {
  let chosenUrl = '';
  if (rawOrStream && typeof rawOrStream === 'object') {
    const proxyUrl = String(rawOrStream.url || '');
    const extUrl = String(rawOrStream.extUrl || '');
    // Always route R2 / workers.dev through our 6-worker /api/media proxy with proper video MIME instead of raw attachment/throttled URLs
    const isSlowRawCloud = /r2\.cloudflarestorage\.com|\.workers\.dev\b/i.test(extUrl);
    chosenUrl = (isSlowRawCloud && /\/api\/media\?m=/i.test(proxyUrl)) ? proxyUrl : (extUrl || proxyUrl);
  } else {
    chosenUrl = String(rawOrStream || '');
  }
  let abs = String(chosenUrl || '').startsWith('/') ? `${SERVER_ORIGIN || location.origin}${chosenUrl}` : String(chosenUrl || '');
  if (!abs) return;
  if (/\/api\/media\?m=/i.test(abs) && !/[?&]direct=1\b/i.test(abs)) {
    abs += '&direct=1';
  }
  if (NATIVE && window.VivekNative) {
    try {
      if (chooseAny && typeof window.VivekNative.openChooser === 'function') {
        if (window.VivekNative.openChooser(abs, String(title || 'VIVEK CINEMA'))) return;
      }
      if (!chooseAny && typeof window.VivekNative.openExternal === 'function') {
        if (window.VivekNative.openExternal(abs, String(title || 'VIVEK CINEMA'))) return;
      }
    } catch {}
  }
  const href = buildVlcHref(abs, chooseAny);
  if (!href) return;
  if (/Android/i.test(navigator.userAgent) || NATIVE) window.location.href = href;
  else window.open(href, '_blank', 'noopener');
}

async function openDownloadModal(ctx, preloadedStreams = null) {
  if (!ctx) return;
  document.getElementById('vcDownloadModal')?.remove();
  const ctrl = new AbortController();
  const epTag = ctx.type === 'tv' ? ` S${String(ctx.season || 1).padStart(2, '0')}E${String(ctx.episode || 1).padStart(2, '0')}` : '';
  const fullLabel = `${ctx.title || 'VIVEK CINEMA'}${epTag}`;

  const ov = document.createElement('div');
  ov.className = 'dl-overlay';
  ov.id = 'vcDownloadModal';
  ov.innerHTML = `<div class="dl-sheet" role="dialog" aria-modal="true" aria-label="Download Options">
    <div class="dl-sheet__head">
      <div class="dl-sheet__title">${icon('download')}<span>Download ${esc(fullLabel)}</span></div>
      <button type="button" class="sheet__close" id="dlClose" aria-label="Close download drawer">${icon('x')}</button>
    </div>
    <div class="dl-tabs" id="dlTabs" hidden></div>
    <div class="dl-body" id="dlBody">
      <div style="text-align:center;padding:28px 12px;color:var(--txt-2);font-size:13.5px">Finding downloadable streams & sizes...</div>
    </div>
  </div>`;
  const close = () => {
    ctrl.abort();
    ov.remove();
  };
  ov.addEventListener('click', (ev) => {
    if (ev.target === ov || ev.target.closest('#dlClose')) close();
  });
  document.body.appendChild(ov);

  try {
    const [dlExtra, streamRes] = await Promise.all([
      typeof fetchDownloadSources === 'function' ? fetchDownloadSources(ctx, ctrl.signal).catch(() => []) : Promise.resolve([]),
      Array.isArray(preloadedStreams) && preloadedStreams.length
        ? Promise.resolve({ streams: preloadedStreams })
        : resolveStreams(ctx, { signal: ctrl.signal }).catch(() => ({ streams: [] })),
    ]);
    if (ctrl.signal.aborted) return;
    const seenUrls = new Set();
    const streams = [];
    for (const s of [...(dlExtra || []), ...(streamRes?.streams || [])]) {
      if (!s || !s.url || s.type === 'embed' || seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);
      streams.push(s);
    }
    const groups = groupByAudio(streams, ctx);
    const tabsEl = $('#dlTabs', ov);
    const bodyEl = $('#dlBody', ov);
    if (!groups.length) {
      bodyEl.innerHTML = `<div style="text-align:center;padding:26px 12px;color:var(--txt-2);font-size:13.5px">No direct download streams found for this title right now.</div>`;
      return;
    }
    let activeKey = groups[0].key;
    const renderRows = () => {
      if (groups.length > 1) {
        tabsEl.hidden = false;
        tabsEl.innerHTML = groups
          .map(
            (g) => `<button type="button" class="chipbtn ${g.key === activeKey ? 'is-active' : ''}" data-dl-tab="${esc(g.key)}">${esc(g.lang)} (${g.streams.length})</button>`,
          )
          .join('');
        $$('[data-dl-tab]', tabsEl).forEach((b) => {
          b.addEventListener('click', () => {
            activeKey = b.dataset.dlTab;
            renderRows();
          });
        });
      }
      const grp = groups.find((g) => g.key === activeKey) || groups[0];
      const list = [...(grp?.streams || [])].sort((a, b) => {
        const aDirect = a.type !== 'hls' ? 1 : 0;
        const bDirect = b.type !== 'hls' ? 1 : 0;
        if (bDirect !== aDirect) return bDirect - aDirect;
        return (b.height || 0) - (a.height || 0) || (b.size || 0) - (a.size || 0);
      });
      bodyEl.innerHTML = list
        .map((s) => {
          const is4k = (s.height || 0) >= 2000 || /4k|2160/i.test(String(s.quality || ''));
          const q = is4k ? '4K' : s.quality || (s.height ? `${s.height}p` : 'HD');
          const sz = fmtBytes(s.size);
          const fName = `${fullLabel}-${grp?.lang || 'Original'}-${q}`;
          const dlHref = buildDownloadUrl(s.url, fName);
          const vlcHref = buildVlcHref(s.url);
          const soundMeta = s.audioWarn ? 'DDP5.1 Surround (Best in VLC)' : 'AAC Crisp Audio';
          const ext = s.type === 'hls' ? '.ts' : /\.mkv(\?|$)/i.test(s.url) ? '.mkv' : '.mp4';
          return `<div class="dl-row">
            <div class="dl-row__info">
              <div class="dl-row__name">${is4k ? '<span class="chip chip--4k" style="margin-right:6px">4K</span>' : ''}${esc(q)} · ${esc(grp?.lang || s.label || 'Original')}</div>
              <div class="dl-row__meta">${s.type === 'hls' ? 'HLS (.ts)' : 'Direct File'} · ${esc(soundMeta)}${sz ? ` · ${esc(sz)}` : ''}</div>
            </div>
            <div class="dl-row__acts">
              <button type="button" class="btn btn--glass btn--sm" data-copy-url="${esc(dlHref.startsWith('/') ? `${location.origin}${dlHref}` : dlHref)}" title="Copy link">${icon('copy')}</button>
              <a class="btn btn--glass btn--sm" href="${esc(vlcHref)}" title="Open in VLC">${icon('external')}</a>
              <a class="btn btn--primary btn--sm" href="${esc(dlHref)}" target="_blank" rel="noopener noreferrer" download="${esc(fName)}${ext}">${icon('download')} Save</a>
            </div>
          </div>`;
        })
        .join('');

      $$('[data-copy-url]', bodyEl).forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(btn.dataset.copyUrl);
            toast('Download link copied');
          } catch {
            toast('Copy unavailable');
          }
        });
      });
    };
    renderRows();
  } catch (err) {
    if (err?.name === 'AbortError') return;
    const bodyEl = $('#dlBody', ov);
    if (bodyEl) bodyEl.innerHTML = `<div style="text-align:center;padding:24px;color:var(--txt-2)">Failed to load download links.</div>`;
  }
}

async function viewPerson(id, sig) {
  const person = await tmdb(`/person/${id}`, { append_to_response: 'combined_credits' }, sig);
  if (!person || !person.id) throw new Error('Person not found');
  document.title = `${person.name} — VIVEK CINEMA`;
  const creditsRaw = [...(person.combined_credits?.cast || []), ...(person.combined_credits?.crew || [])];
  const seen = new Set();
  const credits = creditsRaw
    .map((c) => norm(c))
    .filter((x) => {
      if (!x || !x.poster) return false;
      const k = `${x.type}:${x.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (b.rating || 0) - (a.rating || 0))
    .slice(0, 36);

  const html = `
    <div class="page">
      <div class="person-hero">
        <div class="person-hero__pic">
          ${person.profile_path ? `<img src="${img(person.profile_path, 'w342')}" alt="${esc(person.name)}" referrerpolicy="origin" />` : ''}
        </div>
        <div class="person-hero__body">
          <h1 class="page__title">${esc(person.name)}</h1>
          <p class="page__sub">
            ${person.known_for_department ? `${esc(person.known_for_department)}` : ''}
            ${person.birthday ? ` · Born ${esc(fmtDate(person.birthday))}` : ''}
            ${person.place_of_birth ? ` · ${esc(person.place_of_birth)}` : ''}
          </p>
          ${person.biography ? `<p class="detail__overview is-clamped" id="pBio" style="margin-top:10px">${esc(person.biography)}</p><button type="button" class="detail__morebtn" id="pBioMore">Read more</button>` : ''}
        </div>
      </div>
      <div class="section__head" style="padding-inline:0"><h2 class="section__title">Known For & Filmography</h2></div>
      ${gridHTML(credits)}
    </div>`;

  return {
    html,
    mount(root) {
      hydrateImages(root);
      const bio = $('#pBio', root);
      const more = $('#pBioMore', root);
      if (bio && more) {
        if (bio.scrollHeight <= bio.clientHeight + 4) more.style.display = 'none';
        more.addEventListener('click', () => {
          const c = bio.classList.toggle('is-clamped');
          more.textContent = c ? 'Read more' : 'Show less';
        });
      }
    },
  };
}

async function viewCollection(id, sig) {
  const col = await tmdb(`/collection/${id}`, {}, sig);
  if (!col || !col.id) throw new Error('Collection not found');
  document.title = `${col.name} — VIVEK CINEMA`;
  const parts = (col.parts || [])
    .map((p) => norm({ ...p, media_type: 'movie' }))
    .filter((x) => x && (x.poster || x.backdrop))
    .sort((a, b) => String(a.releaseDate || a.year || '9999').localeCompare(String(b.releaseDate || b.year || '9999')));

  const html = `
    <div class="page">
      ${
        col.backdrop_path
          ? `<div class="hub-hero" style="background:linear-gradient(180deg,rgba(8,10,16,.45),rgba(8,10,16,.96)),url('${img(col.backdrop_path, 'w1280')}') center/cover;margin-bottom:20px;border-radius:18px;padding:28px 22px">
              <div class="col-card__tag">Franchise Collection · ${parts.length} Titles</div>
              <h1 class="page__title" style="margin-top:4px">${esc(col.name)}</h1>
              ${col.overview ? `<p class="page__sub" style="max-width:72ch">${esc(col.overview)}</p>` : ''}
            </div>`
          : `<div class="page__head"><h1 class="page__title">${esc(col.name)}</h1>${col.overview ? `<p class="page__sub">${esc(col.overview)}</p>` : ''}</div>`
      }
      ${gridHTML(parts)}
    </div>`;

  return {
    html,
    mount: (root) => hydrateImages(root),
  };
}

/* 9. Search, Filters & My List --------------------------------------------- */
async function viewSearch(params, sig) {
  const q = (params.get('q') || '').trim();
  const typeFilter = params.get('type') || 'all';
  const langFilter = params.get('lang') || '';
  const genreFilter = params.get('genre') || '';

  const recents = LS.get('vc.recents', []);
  if (q && !recents.includes(q)) {
    LS.set('vc.recents', [q, ...recents].slice(0, 8));
  }

  let items = [];
  if (q) {
    const data = await safe(tmdb('/search/multi', { query: q, include_adult: 'false' }, sig));
    items = normList(data).filter((x) => x.type === 'movie' || x.type === 'tv');
    if (typeFilter === 'movie' || typeFilter === 'tv') {
      items = items.filter((x) => x.type === typeFilter);
    } else if (typeFilter === 'anime') {
      items = items.filter((x) => x.genres.includes(16));
    }
    if (langFilter) items = items.filter((x) => x.lang === langFilter);
    if (genreFilter) items = items.filter((x) => x.genres.includes(Number(genreFilter)));
  }

  const popularTrends = !q ? releasedList(await safe(LISTS.trendingDay(sig))).slice(0, 12) : [];

  const updateSearchUrl = (nextQ, nextType, nextLang, nextGenre) => {
    const qs = new URLSearchParams();
    if (nextQ) qs.set('q', nextQ);
    if (nextType && nextType !== 'all') qs.set('type', nextType);
    if (nextLang) qs.set('lang', nextLang);
    if (nextGenre) qs.set('genre', nextGenre);
    location.hash = `#/search${qs.toString() ? `?${qs}` : ''}`;
  };

  const html = `
    <div class="page">
      <div class="page__head">
        <h1 class="page__title">${q ? `Search · "${esc(q)}"` : 'Search VIVEK CINEMA'}</h1>
        <p class="page__sub">${q ? `${items.length} matching title${items.length === 1 ? '' : 's'}` : 'Find movies, series, anime, actors, or regional cinema.'}</p>
      </div>

      <div class="filter-bar">
        <input id="pageSearchInput" type="search" class="studio-search" value="${esc(q)}" placeholder="Type a movie, series, anime, or person..." aria-label="Search titles" />
        <select id="searchType" class="filter-select" aria-label="Filter by type">
          <option value="all" ${typeFilter === 'all' ? 'selected' : ''}>All Types</option>
          <option value="movie" ${typeFilter === 'movie' ? 'selected' : ''}>Movies</option>
          <option value="tv" ${typeFilter === 'tv' ? 'selected' : ''}>Series</option>
          <option value="anime" ${typeFilter === 'anime' ? 'selected' : ''}>Anime</option>
        </select>
        <select id="searchLang" class="filter-select" aria-label="Filter by language">
          <option value="">All Languages</option>
          ${Object.entries(DISPLAY_LANG).slice(0, 8).map(([code, name]) => `<option value="${code}" ${langFilter === code ? 'selected' : ''}>${name}</option>`).join('')}
        </select>
        <select id="searchGenre" class="filter-select" aria-label="Filter by genre">
          ${GENRES_LIST.map((g) => `<option value="${g.id}" ${genreFilter === g.id ? 'selected' : ''}>${g.name}</option>`).join('')}
        </select>
      </div>

      ${
        !q && recents.length
          ? `<div class="chips" aria-label="Recent searches">
              ${recents.map((r) => `<a class="chipbtn" href="#/search?q=${encodeURIComponent(r)}">${esc(r)}</a>`).join('')}
            </div>`
          : ''
      }

      <div style="height:12px"></div>
      ${
        q
          ? items.length
            ? gridHTML(items)
            : emptyHTML('No matches found', `No results matched "${q}" with the selected filters.`, '<a class="btn btn--glass btn--sm" href="#/search">Reset Search</a>', 'search')
          : popularTrends.length
            ? `<div style="margin-inline:calc(-1 * var(--gutter))">${rowHTML('Trending Searches Today', popularTrends, { icon: 'flame' })}</div>`
            : ''
      }
    </div>`;

  let debounce = null;
  return {
    html,
    mount(root) {
      bindRows(root);
      hydrateImages(root);
      const inp = $('#pageSearchInput', root);
      const tp = $('#searchType', root);
      const lg = $('#searchLang', root);
      const gn = $('#searchGenre', root);

      const trigger = () => updateSearchUrl(inp.value.trim(), tp.value, lg.value, gn.value);
      inp?.addEventListener('input', () => {
        clearTimeout(debounce);
        debounce = setTimeout(trigger, 480);
      });
      [tp, lg, gn].forEach((sel) => sel?.addEventListener('change', trigger));
    },
    unmount() {
      clearTimeout(debounce);
    },
  };
}

async function viewList() {
  const saved = Object.values(MyList.all() || {});
  const cont = Progress.list().filter((p) => p.d > 0 && p.t > 10 && p.t / p.d < 0.97);
  const html = `
    <div class="page">
      <div class="page__head" style="display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px">
        <div>
          <h1 class="page__title">My List &amp; History</h1>
          <p class="page__sub">${saved.length} saved · ${cont.length} in progress</p>
        </div>
        ${cont.length ? `<button type="button" class="btn btn--glass btn--sm" id="clearHistoryBtn">${icon('trash')} Clear History</button>` : ''}
      </div>
      ${
        cont.length
          ? `<div class="section__head" style="padding-inline:0;margin-top:4px"><h2 class="section__title">${icon('clock')}Continue Watching</h2></div>
             <div class="hist-list">
               ${cont
                 .slice(0, 18)
                 .map((p) => {
                   const pct = p.d > 0 ? Math.min(99, Math.max(2, Math.round((p.t / p.d) * 100))) : 0;
                   const pic = p.backdrop || p.poster;
                   const epMeta = p.type === 'tv' ? `S${p.season || 1}·E${p.episode || 1} · ` : '';
                   return `<div class="hist-item">
                     <div class="hist-item__thumb" data-play="${esc(p.type)}/${p.id}" data-season="${p.season || 1}" data-episode="${p.episode || 1}" data-audio="${esc(p.audioKey || '')}">
                       ${pic ? `<img src="${img(pic, 'w342')}" alt="${esc(p.title || '')}" referrerpolicy="origin" />` : ''}
                     </div>
                     <div class="hist-item__meta" data-go="${esc(p.type)}/${p.id}">
                       <b>${esc(p.title || 'Untitled')}</b>
                       <span>${epMeta}${fmtClock(p.t)} / ${fmtClock(p.d)}</span>
                       <div class="hist-item__bar"><i style="width:${pct}%"></i></div>
                     </div>
                     <button type="button" class="hist-item__rm" data-rm-hist="${esc(p.type)}:${p.id}:${p.season || 1}:${p.episode || 1}" aria-label="Remove from history" title="Remove">${icon('x')}</button>
                   </div>`;
                 })
                 .join('')}
             </div>`
          : ''
      }
      <div style="height:18px"></div>
      ${saved.length ? gridHTML(saved) : emptyHTML('Your list is empty', 'Tap + on any movie or series to bookmark it here.', '<a class="btn btn--primary btn--sm" href="#/">Explore Titles</a>', 'bookmark')}
    </div>`;
  return {
    html,
    mount(root) {
      bindRows(root);
      hydrateImages(root);
      $('#clearHistoryBtn', root)?.addEventListener('click', () => {
        Progress.clear();
        toast('Watch history cleared');
        renderRoute();
      });
      root.querySelectorAll('[data-rm-hist]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const [t, id, s, e] = String(btn.dataset.rmHist || '').split(':');
          Progress.remove({ type: t, id, season: Number(s) || 1, episode: Number(e) || 1 });
          toast('Removed from history');
          renderRoute();
        });
      });
    },
  };
}

/* 9b. Live TV Channels Hub & Home Shelf ------------------------------------ */
function channelCardHTML(c, compact = false) {
  const init = esc(channelInitials(c.name));
  const sub = [c.bucket || c.cat, c.lang].filter(Boolean).join(' · ');
  return `
    <button type="button" class="ch-card ${compact ? 'ch-card--compact' : ''}" data-live="${esc(c.id)}" aria-label="Watch ${esc(c.name)} Live">
      <span class="ch-card__thumb">
        ${
          c.logo
            ? `<img src="${esc(c.logo)}" alt="${esc(c.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
            : `<span class="ch-card__initials">${init}</span>`
        }
        <span class="ch-card__badge"><i></i>LIVE</span>
      </span>
      <span class="ch-card__name">${esc(c.name)}</span>
      ${sub ? `<span class="ch-card__meta">${esc(sub)}</span>` : ''}
    </button>`;
}

function pickHomeLiveChannels(channels, cat = 'Featured') {
  const list = Array.isArray(channels) ? channels : [];
  if (cat === 'Telugu' || cat === 'Hindi' || cat === 'Tamil' || cat === 'English') {
    const byLang = list.filter((c) => String(c.lang || '').toLowerCase() === cat.toLowerCase());
    return byLang.sort((a, b) => (b.logo ? 1 : 0) - (a.logo ? 1 : 0)).slice(0, 18);
  }
  if (cat !== 'Featured') {
    const byBucket = list.filter((c) => String(c.bucket || '').toLowerCase() === cat.toLowerCase());
    return byBucket.sort((a, b) => (b.logo ? 1 : 0) - (a.logo ? 1 : 0)).slice(0, 18);
  }
  const mix = ['Sports', 'News', 'Movies', 'Entertainment', 'Music'];
  const out = [];
  const seen = new Set();
  mix.forEach((b) => {
    list
      .filter((c) => c.bucket === b && c.logo && !seen.has(c.id))
      .slice(0, 4)
      .forEach((c) => {
        if (out.length < 18) {
          seen.add(c.id);
          out.push(c);
        }
      });
  });
  return out;
}

function homeLiveSectionHTML(channels) {
  const cats = ['Featured', 'Sports', 'News', 'Movies', 'Entertainment', 'Music', 'Telugu', 'Hindi'];
  const items = pickHomeLiveChannels(channels, 'Featured');
  return `
    <section class="section" id="homeLiveSection">
      <div class="section__head">
        <h2 class="section__title">${icon('radio')}Live TV Channels</h2>
        <a class="section__more" href="#/live">All ${channels.length} Channels ${icon('chevronRight')}</a>
      </div>
      <div class="chips live-pills" role="tablist" aria-label="Live Channel Categories">
        ${cats
          .map(
            (cat, i) =>
              `<button type="button" class="chipbtn ${i === 0 ? 'is-active' : ''}" data-live-home-cat="${esc(cat)}">${cat === 'Featured' ? 'All Live' : esc(cat)}</button>`,
          )
          .join('')}
      </div>
      <div class="row">
        <button class="row__nav row__nav--prev" type="button" data-scroll="-1" aria-label="Scroll left">${icon('chevronLeft')}</button>
        <div class="row__track" id="homeLiveTrack">
          ${items.map((c) => channelCardHTML(c, true)).join('')}
        </div>
        <button class="row__nav row__nav--next" type="button" data-scroll="1" aria-label="Scroll right">${icon('chevronRight')}</button>
      </div>
    </section>`;
}

function bindHomeLiveShelf(root, channels) {
  const sec = $('#homeLiveSection', root);
  if (!sec) return;
  const track = $('#homeLiveTrack', sec);
  const btns = $$('[data-live-home-cat]', sec);
  btns.forEach((btn) => {
    btn.addEventListener('click', () => {
      btns.forEach((b) => b.classList.toggle('is-active', b === btn));
      const picked = pickHomeLiveChannels(channels, btn.dataset.liveHomeCat || 'Featured');
      if (track) {
        track.innerHTML = picked.map((c) => channelCardHTML(c, true)).join('');
        track.scrollTo({ left: 0, behavior: 'auto' });
      }
    });
  });
}

async function startLivePlayback(channelId) {
  let channels = [];
  try {
    channels = await loadLiveChannels();
  } catch {
    channels = [];
  }
  const ch = channels.find((c) => c.id === channelId);
  if (!ch || !ch.urls || !ch.urls.length) {
    toast('Channel stream not found');
    return;
  }
  openPlayer({
    type: 'live',
    id: ch.id,
    title: ch.name,
    category: ch.bucket || ch.cat || 'Live',
    lang: ch.lang || '',
    year: `${ch.bucket || ch.cat || 'Live'} · ${ch.lang || 'TV'} · LIVE`,
    poster: ch.logo || '',
    backdrop: ch.logo || '',
    liveUrls: ch.urls,
  });
}

async function viewLive(params, sig, directId = '') {
  const channels = await safe(loadLiveChannels(sig));
  if (sig.aborted) return { html: '', mount() {} };

  const list = Array.isArray(channels) ? channels : [];
  if (!list.length) {
    return {
      html: `<div class="page" style="padding-top:40px">${emptyHTML('Live TV Unavailable', 'Channel guide could not be loaded right now. Please try again.', '<button type="button" class="btn btn--primary btn--sm" data-reload>Retry</button>', 'radio')}</div>`,
      mount() {},
    };
  }

  let activeBucket = params.get('bucket') || 'All';
  let activeLang = params.get('lang') || 'All';
  let queryTerm = params.get('q') || '';
  let limit = 120;

  const buckets = liveBucketCounts(list);
  const langCounts = new Map();
  list.forEach((c) => {
    const l = c.lang || 'Other';
    langCounts.set(l, (langCounts.get(l) || 0) + 1);
  });
  const languages = Array.from(langCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  const quickLangs = ['All', 'Telugu', 'Hindi', 'English', 'Tamil', 'Malayalam', 'Kannada'].filter(
    (l) => l === 'All' || langCounts.has(l),
  );

  const html = `
    <div class="page">
      <div class="live-head-row">
        <div>
          <h1 class="page__title" style="display:flex;align-items:center;gap:10px">
            <span class="live-dot" style="width:10px;height:10px" aria-hidden="true"></span> Live TV
          </h1>
          <p class="page__sub" id="liveSub">${list.length} live channels across Sports, News, Movies, Music &amp; Regional</p>
        </div>
        <label class="live-search" aria-label="Search live channels">
          ${icon('search')}
          <input type="search" id="liveSearchInput" placeholder="Search channel, sports, news..." value="${esc(queryTerm)}" />
        </label>
      </div>

      <div class="chips" id="liveBucketBar" style="margin-inline:calc(-1 * var(--gutter));padding-inline:var(--gutter)" role="tablist" aria-label="Live TV Categories">
        <button type="button" class="chipbtn ${activeBucket === 'All' ? 'is-active' : ''}" data-live-bucket="All">All (${list.length})</button>
        ${buckets
          .map(
            (b) =>
              `<button type="button" class="chipbtn ${activeBucket === b.bucket ? 'is-active' : ''}" data-live-bucket="${esc(b.bucket)}">${esc(b.bucket)} (${b.count})</button>`,
          )
          .join('')}
      </div>

      <div class="filter-bar" style="margin-top:10px">
        <div class="chips" id="liveLangBar" style="margin:0;padding:0">
          ${quickLangs
            .map(
              (l) =>
                `<button type="button" class="chipbtn ${activeLang === l ? 'is-active' : ''}" data-live-lang="${esc(l)}">${l === 'All' ? 'All Languages' : esc(l)}</button>`,
            )
            .join('')}
        </div>
        <select class="filter-select" id="liveLangSelect" aria-label="Filter channel language">
          <option value="All">All Languages (${languages.length})</option>
          ${languages.map((l) => `<option value="${esc(l)}" ${activeLang === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}
        </select>
      </div>

      <div class="channel-grid" id="liveGrid"></div>
      <div id="liveMoreBox" style="display:flex;justify-content:center;margin-top:20px"></div>
    </div>`;

  return {
    html,
    mount(root) {
      const grid = $('#liveGrid', root);
      const moreBox = $('#liveMoreBox', root);
      const subEl = $('#liveSub', root);
      const searchEl = $('#liveSearchInput', root);
      const langSel = $('#liveLangSelect', root);

      const render = () => {
        const q = queryTerm.trim().toLowerCase();
        const filtered = list.filter((c) => {
          if (activeBucket !== 'All' && c.bucket !== activeBucket) return false;
          if (activeLang !== 'All' && String(c.lang || '').toLowerCase() !== activeLang.toLowerCase()) return false;
          if (q && !`${c.name} ${c.cat} ${c.bucket} ${c.lang}`.toLowerCase().includes(q)) return false;
          return true;
        });

        if (subEl) subEl.textContent = `Showing ${filtered.length} of ${list.length} channels`;
        if (!filtered.length) {
          grid.innerHTML = `<div style="grid-column:1/-1">${emptyHTML('No channels match', 'Try clearing filters or choosing another language.', '', 'radio')}</div>`;
          moreBox.innerHTML = '';
          return;
        }
        const visible = filtered.slice(0, limit);
        grid.innerHTML = visible.map((c) => channelCardHTML(c, false)).join('');
        moreBox.innerHTML =
          filtered.length > limit
            ? `<button type="button" class="btn btn--glass btn--sm" id="liveShowMore">Show More (${filtered.length - limit} remaining)</button>`
            : '';
        $('#liveShowMore', moreBox)?.addEventListener('click', () => {
          limit += 120;
          render();
        });
      };

      $$('[data-live-bucket]', root).forEach((btn) => {
        btn.addEventListener('click', () => {
          activeBucket = btn.dataset.liveBucket || 'All';
          limit = 120;
          $$('[data-live-bucket]', root).forEach((b) => b.classList.toggle('is-active', b === btn));
          render();
        });
      });

      const setLang = (val) => {
        activeLang = val || 'All';
        limit = 120;
        if (langSel) langSel.value = activeLang;
        $$('[data-live-lang]', root).forEach((b) => b.classList.toggle('is-active', b.dataset.liveLang === activeLang));
        render();
      };

      $$('[data-live-lang]', root).forEach((btn) => {
        btn.addEventListener('click', () => setLang(btn.dataset.liveLang));
      });
      langSel?.addEventListener('change', () => setLang(langSel.value));

      let deb = null;
      searchEl?.addEventListener('input', () => {
        clearTimeout(deb);
        deb = setTimeout(() => {
          queryTerm = searchEl.value || '';
          limit = 120;
          render();
        }, 120);
      });

      render();

      if (directId) {
        const decodedId = decodeURIComponent(directId);
        startLivePlayback(decodedId);
      }
    },
  };
}

/* 10. Fixed Catalogue Fallback (splits $$$ groups & skips recaps/share pages) */
async function resolveFromCatalogue(ctx, signal = null) {
  if (!CFG.CMS) return [];
  try {
    let title = ctx.title || '';
    let orig = ctx.originalTitle || '';
    let targetYear = Number(String(ctx.year || ctx.releaseDate || '').slice(0, 4)) || 0;
    if (!title) {
      const d = await tmdb(`/${ctx.type}/${ctx.id}`, {}, signal).catch(() => null);
      title = d ? d.title || d.name || '' : '';
      orig = d ? d.original_title || d.original_name || '' : '';
      if (!targetYear) targetYear = Number(String(d?.release_date || d?.first_air_date || '').slice(0, 4)) || 0;
    }
    const queries = [title, orig].map((s) => String(s || '').trim()).filter(Boolean);
    const seenQ = new Set();

    for (const q of queries) {
      if (seenQ.has(q.toLowerCase())) continue;
      seenQ.add(q.toLowerCase());
      if (signal && signal.aborted) return [];

      const ctrl = new AbortController();
      const abortRelay = () => ctrl.abort();
      signal?.addEventListener?.('abort', abortRelay, { once: true });
      const tid = setTimeout(() => ctrl.abort(), 4500);
      let res;
      try {
        res = await apiFetch(`${CFG.CMS}?ac=detail&wd=${encodeURIComponent(q)}`, { signal: ctrl.signal });
      } finally {
        clearTimeout(tid);
        signal?.removeEventListener?.('abort', abortRelay);
      }
      if (!res.ok) continue;
      const json = await res.json();
      const rows = (json && json.list ? json.list : []).filter((r) => !/解说|预告|teaser/i.test(String(r.vod_name || '')));
      if (!rows.length) continue;

      const cleanStr = (v) => String(v || '').replace(/\[[^\]]*\]|\([^)]*\)/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const target = cleanStr(q);
      if (!target) continue;
      const row = rows.find((r) => {
        const candYear = Number(String(r.vod_year || r.vod_pubdate || '').slice(0, 4)) || 0;
        if (targetYear >= 1900 && candYear >= 1900 && Math.abs(targetYear - candYear) >= 2) return false;
        return [r.vod_name, r.vod_en].some((n) => cleanStr(n) === target);
      });
      if (!row) continue;

      const playFroms = String(row.vod_play_from || '').split('$$$');
      const playGroups = String(row.vod_play_url || '').split('$$$');

      /* Prefer m3u8/HLS group over web share groups */
      let chosenGroup = '';
      for (let gi = 0; gi < playGroups.length; gi += 1) {
        const grp = playGroups[gi] || '';
        const frm = playFroms[gi] || '';
        if (/m3u8/i.test(frm) || /\.m3u8(\?|$)/i.test(grp)) {
          chosenGroup = grp;
          break;
        }
      }
      if (!chosenGroup) chosenGroup = playGroups[0] || '';

      const parts = chosenGroup
        .split('#')
        .map((p) => p.split('$'))
        .filter((p) => p.length >= 2 && /^https?:\/\//i.test(p[1]) && !/\/share\//i.test(p[1]));
      if (!parts.length) continue;

      const idx = ctx.type === 'tv' ? Math.max(0, (Number(ctx.episode) || 1) - 1) : 0;
      const pick = parts[Math.min(idx, parts.length - 1)];
      const url = pick[1];
      if (!url) continue;

      return [
        {
          url,
          type: /\.m3u8(\?|$)/i.test(url) ? 'hls' : 'mp4',
          label: 'Original',
          quality: 'HD',
          height: 720,
          tracks: [],
          provider: 'Archive HLS',
        },
      ];
    }
    return [];
  } catch {
    return [];
  }
}

const ATMOS_PROFILES = [
  { id: 'atmos_bal', label: 'Dolby Atmos Pure (Best)', desc: 'Smooth balanced cinema volume, deep mass beats & clear warm voices', gainPct: '+115%', gain: 1.14, sub: 2.8, punch: 1.6, mud: -2.6, voice: 1.4, air: 0.9, width: 1.14, midLift: 1.03, wet3d: 0.11, thresh: -22, ratio: 1.55, bypass: false },
  { id: 'atmos_max', label: 'Dolby Atmos Theater Punch', desc: 'Extra deep bass punch & wide theater stage without harshness', gainPct: '+125%', gain: 1.22, sub: 3.5, punch: 2.1, mud: -2.9, voice: 1.6, air: 1.1, width: 1.18, midLift: 1.04, wet3d: 0.14, thresh: -21, ratio: 1.75, bypass: false },
  { id: 'voice', label: 'Crystal Dialogue + Smooth', desc: 'Clear forward dialogue with gentle, smooth background beats', gainPct: '+110%', gain: 1.10, sub: 1.2, punch: 1.0, mud: -2.8, voice: 2.4, air: 0.9, width: 1.06, midLift: 1.05, wet3d: 0.06, thresh: -23, ratio: 1.8, bypass: false },
  { id: 'off', label: 'Original Audio', desc: 'Pure uncolored source audio without spatial DSP', gainPct: '100%', gain: 1.0, sub: 0, punch: 0, mud: 0, voice: 0, air: 0, width: 1.0, midLift: 1.0, wet3d: 0, thresh: -6, ratio: 1.0, bypass: true },
];

const AtmosAudio = {
  ctx: null,
  nodesByEl: new WeakMap(),
  chains: new Set(),
  gestureHooked: false,

  getMode() {
    const m = String(Prefs.get()?.soundMode || 'atmos_bal');
    return ATMOS_PROFILES.some((p) => p.id === m) ? m : 'atmos_bal';
  },

  getProfile() {
    const m = this.getMode();
    return ATMOS_PROFILES.find((p) => p.id === m) || ATMOS_PROFILES[0];
  },

  getModeLabel() {
    return this.getProfile().label;
  },

  setMode(modeId) {
    Prefs.set({ soundMode: modeId });
    this.applyProfileAll();
  },

  isCorsSafe(url) {
    const u = String(url || '');
    if (!u || u.startsWith('data:') || u.startsWith('blob:')) return true;
    if (u.startsWith('/')) return true;
    return Boolean(typeof SERVER_ORIGIN === 'string' && SERVER_ORIGIN && u.startsWith(SERVER_ORIGIN + '/'));
  },

  hookGestureUnlock() {
    if (this.gestureHooked || typeof document === 'undefined') return;
    this.gestureHooked = true;
    const unlock = () => {
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            this.ctx = new AC({ latencyHint: 'playback' });
            this.bindCtxState(this.ctx);
          }
        }
        if (this.ctx && this.ctx.state !== 'running') {
          Promise.resolve(this.ctx.resume()).catch(() => {});
        }
      } catch {}
    };
    ['pointerdown', 'touchstart', 'keydown'].forEach((ev) => {
      document.addEventListener(ev, unlock, { capture: true, passive: true });
    });
  },

  bindCtxState(ctx) {
    if (!ctx || ctx._vcStateBound) return;
    ctx._vcStateBound = true;
    ctx.addEventListener('statechange', () => {
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        const playing = [...document.querySelectorAll('video, audio')].some((m) => !m.paused && !m.ended);
        if (playing) Promise.resolve(ctx.resume()).catch(() => {});
      }
    });
  },

  ensureCtx() {
    this.hookGestureUnlock();
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC({ latencyHint: 'playback' });
      this.bindCtxState(this.ctx);
    }
    if (this.ctx.state !== 'running') {
      Promise.resolve(this.ctx.resume()).catch(() => {});
    }
    return this.ctx;
  },

  resume() {
    try {
      if (this.ctx && this.ctx.state !== 'running') {
        Promise.resolve(this.ctx.resume()).catch(() => {});
      }
    } catch {}
  },

  applyProfileToChain(ch) {
    if (!this.ctx || !ch) return;
    const p = this.getProfile();
    const t = this.ctx.currentTime;
    // Server-mastered /api/audio streams already carry bass/EQ/comp -> apply only gentle 3D Haas stage & headroom without stacking EQ
    const srv = Boolean(ch.serverMastered) && !p.bypass;
    const eqScale = srv ? 0.15 : 1.0;
    const hpFreq = p.bypass ? 10 : 32;
    const sub = p.sub * eqScale;
    const punch = p.punch * eqScale;
    const mud = p.mud * eqScale;
    const voice = p.voice * eqScale;
    const air = p.air * eqScale;
    const width = p.bypass ? 1.0 : (srv ? 1 + (p.width - 1) * 0.35 : p.width);
    const midLift = p.bypass ? 1.0 : (srv ? 1 + (p.midLift - 1) * 0.25 : p.midLift);
    const wet3d = p.bypass ? 0 : (srv ? p.wet3d * 0.5 : p.wet3d);
    const dry3d = p.bypass ? 1.0 : Math.max(0.80, 1.0 - wet3d * 0.45);
    const gain = p.bypass ? 1.0 : (srv ? Math.max(1.0, 1 + (p.gain - 1) * 0.18) : p.gain);
    const ratio = srv ? Math.max(1.0, 1 + (p.ratio - 1) * 0.25) : p.ratio;
    const thresh = srv ? Math.max(-13, p.thresh + 6) : p.thresh;

    ch.hp.frequency.setTargetAtTime(hpFreq, t, 0.04);
    ch.eqSub.gain.setTargetAtTime(sub, t, 0.04);
    ch.eqPunch.gain.setTargetAtTime(punch, t, 0.04);
    ch.eqMud.gain.setTargetAtTime(mud, t, 0.04);
    ch.eqVoice.gain.setTargetAtTime(voice, t, 0.04);
    ch.eqAir.gain.setTargetAtTime(air, t, 0.04);

    ch.midGain.gain.setTargetAtTime(midLift, t, 0.04);
    ch.sideGain.gain.setTargetAtTime(width, t, 0.04);
    ch.sideDry.gain.setTargetAtTime(dry3d, t, 0.04);
    ch.sideWet.gain.setTargetAtTime(wet3d, t, 0.04);

    ch.comp.threshold.setTargetAtTime(thresh, t, 0.04);
    ch.comp.ratio.setTargetAtTime(ratio, t, 0.04);
    ch.boost.gain.setTargetAtTime(gain, t, 0.04);
  },

  applyProfileAll() {
    this.chains.forEach((ch) => {
      try { this.applyProfileToChain(ch); } catch {}
    });
  },

  attach(el, srcUrl = '') {
    if (!el) return;
    if (!this.isCorsSafe(srcUrl)) {
      if (!this.nodesByEl.has(el) && el.hasAttribute('crossorigin')) {
        el.removeAttribute('crossorigin');
      }
      return;
    }
    const isSrvMaster = /\/api\/audio\b/i.test(String(srcUrl || ''));
    try {
      if (!this.nodesByEl.has(el)) {
        el.crossOrigin = 'anonymous';
        const ctx = this.ensureCtx();
        if (!ctx) return;
        const src = ctx.createMediaElementSource(el);

        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 34;
        hp.Q.value = 0.707;

        const eqSub = ctx.createBiquadFilter();
        eqSub.type = 'lowshelf';
        eqSub.frequency.value = 58;

        const eqPunch = ctx.createBiquadFilter();
        eqPunch.type = 'peaking';
        eqPunch.frequency.value = 105;
        eqPunch.Q.value = 1.25;

        const eqMud = ctx.createBiquadFilter();
        eqMud.type = 'peaking';
        eqMud.frequency.value = 260;
        eqMud.Q.value = 1.35;

        const eqVoice = ctx.createBiquadFilter();
        eqVoice.type = 'peaking';
        eqVoice.frequency.value = 1950;
        eqVoice.Q.value = 0.95;

        const eqAir = ctx.createBiquadFilter();
        eqAir.type = 'highshelf';
        eqAir.frequency.value = 11500;
        eqAir.channelCount = 2;
        eqAir.channelCountMode = 'explicit';

        /* Center-Locked Mid/Side + 8.5ms Haas 3D Spatializer (Zero phase smear on center voice or kick beats) */
        const splitter = ctx.createChannelSplitter(2);
        const merger = ctx.createChannelMerger(2);
        const midL = ctx.createGain();
        const midR = ctx.createGain();
        midL.gain.value = 0.5;
        midR.gain.value = 0.5;
        const midGain = ctx.createGain();

        const sideL = ctx.createGain();
        const sideR = ctx.createGain();
        sideL.gain.value = 0.5;
        sideR.gain.value = -0.5;
        const sideGain = ctx.createGain();
        const sideDry = ctx.createGain();
        const sideDelay = ctx.createDelay(0.05);
        sideDelay.delayTime.value = 0.0085;
        const sideWet = ctx.createGain();

        const sToL = ctx.createGain();
        const sToR = ctx.createGain();
        sToL.gain.value = 1.0;
        sToR.gain.value = -1.0;

        const comp = ctx.createDynamicsCompressor();
        comp.knee.value = 24;
        comp.attack.value = 0.028;
        comp.release.value = 0.24;

        const boost = ctx.createGain();

        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -2.0;
        limiter.knee.value = 12;
        limiter.ratio.value = 4;
        limiter.attack.value = 0.008;
        limiter.release.value = 0.16;

        src.connect(hp);
        hp.connect(eqSub);
        eqSub.connect(eqPunch);
        eqPunch.connect(eqMud);
        eqMud.connect(eqVoice);
        eqVoice.connect(eqAir);
        eqAir.connect(splitter);

        splitter.connect(midL, 0);
        splitter.connect(midR, 1);
        midL.connect(midGain);
        midR.connect(midGain);
        midGain.connect(merger, 0, 0);
        midGain.connect(merger, 0, 1);

        splitter.connect(sideL, 0);
        splitter.connect(sideR, 1);
        sideL.connect(sideGain);
        sideR.connect(sideGain);
        sideGain.connect(sideDry);
        sideGain.connect(sideDelay);
        sideDelay.connect(sideWet);
        sideDry.connect(sToL);
        sideDry.connect(sToR);
        sideWet.connect(sToL);
        sideWet.connect(sToR);
        sToL.connect(merger, 0, 0);
        sToR.connect(merger, 0, 1);

        merger.connect(comp);
        comp.connect(boost);
        boost.connect(limiter);
        limiter.connect(ctx.destination);

        const ch = {
          hp, eqSub, eqPunch, eqMud, eqVoice, eqAir,
          midGain, sideGain, sideDry, sideWet,
          comp, boost, limiter,
          serverMastered: isSrvMaster,
        };
        this.nodesByEl.set(el, ch);
        this.chains.add(ch);
        this.applyProfileToChain(ch);
      } else {
        const ch = this.nodesByEl.get(el);
        if (ch) ch.serverMastered = isSrvMaster;
        this.resume();
        this.applyProfileToChain(ch);
      }
    } catch {
      /* gracefully fall back to native element audio */
    }
  },
};
AtmosAudio.hookGestureUnlock();

/* 11. Hardened Professional Video Player ----------------------------------- */
const Player = {
  el: null,
  video: null,
  hls: null,
  ctx: null,
  streams: [],
  current: null,
  hideTimer: null,
  saveTimer: null,
  watchdogTimer: null,
  subNodes: [],
  sheetOpen: false,
  locked: false,
  mini: false,
  fitMode: 1,
  zoom: 1,
  brightness: 100,
  loadSeq: 0,
  loadCtrl: null,
  stallTimer: null,
  triedForceRefresh: false,
  triedCatalogueFallback: false,
  mp4NetRetries: 0,
  hlsNetRetries: 0,
  hlsMediaRetries: 0,

  open(ctx) {
    this.close();
    this.loadSeq += 1;
    this.ctx = ctx;
    this.audioKey = ctx.preferredAudioKey || '';
    this.userMuted = false;
    this.badUrls = new Set();
    this.fallbackCount = 0;
    this.triedForceRefresh = false;
    this.triedCatalogueFallback = false;
    this.mp4NetRetries = 0;
    ensureHls();
    this.activeSub = 'off';
    this.activeSubNode = null;
    this.activeSubMeta = null;
    this.subSeq = 0;
    this.locked = false;
    this.mini = false;
    this.fitMode = 1;
    this.zoom = 1;
    this.brightness = 100;

    const root = document.createElement('div');
    root.className = `player show-controls${ctx.type === 'live' ? ' is-live' : ''}`;
    root.id = 'playerRoot';
    root.innerHTML = `
      <div class="player__stage" id="pstage">
        <video id="pvideo" playsinline webkit-playsinline preload="auto" x5-playsinline referrerpolicy="no-referrer"></video>
        <iframe id="pframe" class="player__iframe" hidden allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
        <div class="pbuf-spin" aria-hidden="true"><div class="spinner"></div></div>
        <div class="player__tap" id="ptap">
          <div class="player__tapzone player__tapzone--l" id="pzl">${icon('rw10')}<span>-10s</span></div>
          <div class="player__tapzone player__tapzone--r" id="pzr">${icon('ff10')}<span>+10s</span></div>
        </div>

        <div class="pmini" id="pmini" aria-label="Minimized Player">
          <div class="pmini__top">
            <button type="button" class="pmini__btn" id="pminiExpand" aria-label="Expand player" title="Expand">${icon('expand')}</button>
            <button type="button" class="pmini__btn" id="pminiClose" aria-label="Close mini player" title="Close">${icon('x')}</button>
          </div>
          <div class="pmini__bottom">
            <span class="pmini__title">${esc(ctx.title)}</span>
            <button type="button" class="pmini__btn" id="pminiPlay" aria-label="Play or Pause">${icon('play')}</button>
          </div>
        </div>

        <div class="player__overlay" id="poverlay">
          <div class="player__overlay-inner">
            <div class="spinner"></div>
            <h3>${ctx.type === 'live' ? 'Tuning Live Channel...' : 'Connecting stream...'}</h3>
            <p id="poverlayMsg">${esc(ctx.title)}</p>
          </div>
        </div>

        <div class="player__resume" id="presume" style="display:none">${icon('clock')}<span></span></div>

        <div class="pflash" id="pflash" aria-hidden="true">
          <div class="pflash__brand">VIVEK CINEMA</div>
          <div class="pflash__title" id="pflashTitle"></div>
          <div class="pflash__sub" id="pflashSub"></div>
        </div>

        <button type="button" class="player__unlock" id="punlock" hidden aria-label="Unlock player controls">
          ${icon('unlock')} <span>Tap to Unlock</span>
        </button>

        <div class="pc" id="pcontrols">
          <div class="pc__top">
            <button type="button" class="pcbtn" id="pback" aria-label="Minimize to mini player" title="Minimize">${icon('minimize')}</button>
            <div class="pc__title">
              <b>${esc(ctx.title)}</b>
              <span id="psub">${ctx.type === 'tv' ? `Season ${ctx.season || 1} · Episode ${ctx.episode || 1}` : esc(ctx.year || 'VIVEK CINEMA')}</span>
            </div>
            <button type="button" class="pcbtn pcbtn--label" id="pserver" aria-label="Switch stream server" title="Switch Server"><span>SVR</span></button>
            <button type="button" class="pcbtn" id="plock" aria-label="Lock screen touches" title="Lock Controls">${icon('lock')}</button>
            ${ctx.type === 'tv' || ctx.type === 'live' ? `<button type="button" class="pcbtn" id="pnext" aria-label="${ctx.type === 'live' ? 'Next channel' : 'Next episode'}" title="${ctx.type === 'live' ? 'Next Channel' : 'Next Episode'}">${icon('forward')}</button>` : ''}
            <button type="button" class="pcbtn" id="psettings" aria-label="Playback settings" title="Settings">${icon('settings')}</button>
            <button type="button" class="pcbtn" id="pcloseFull" aria-label="Close player" title="Close">${icon('x')}</button>
          </div>

          <div class="pc__center" aria-label="Playback Transport">
            <button type="button" class="pcbtn pcbtn--center-side" id="prwCenter" aria-label="Rewind 10 seconds">${icon('rw10')}</button>
            <button type="button" class="pcbtn pcbtn--hero" id="pplayCenter" aria-label="Play or Pause">${icon('play')}</button>
            <button type="button" class="pcbtn pcbtn--center-side" id="pffCenter" aria-label="Forward 10 seconds">${icon('ff10')}</button>
          </div>

          <div class="pc__bottom">
            <div class="pc__mob-meta">
              <span class="pc__time pc__time--mob" id="ptimeMob"><b>0:00</b> / 0:00</span>
            </div>
            <div class="pc__bar" id="pbar" role="slider" aria-label="Seek timeline">
              <div class="pc__bar-track">
                <div class="pc__buffered" id="pbuf"></div>
                <div class="pc__played" id="pplayed"></div>
              </div>
              <div class="pc__thumb" id="pthumb"></div>
              <div class="pc__bubble" id="pbubble">0:00</div>
            </div>
            <div class="pc__row">
              <button type="button" class="pcbtn pcbtn--big" id="pplay" aria-label="Play or Pause">${icon('play')}</button>
              <button type="button" class="pcbtn" id="prw" aria-label="Rewind 10 seconds">${icon('rw10')}</button>
              <button type="button" class="pcbtn" id="pff" aria-label="Forward 10 seconds">${icon('ff10')}</button>
              <span class="pc__time" id="ptime"><b>0:00</b> / 0:00</span>

              <div class="pc__volwrap">
                <button type="button" class="pcbtn" id="pmute" aria-label="Mute or Unmute">${icon('volume')}</button>
                <input type="range" class="pc__vol" id="pvol" min="0" max="1" step="0.05" value="1" aria-label="Volume level" />
              </div>

              <span class="pc__spacer"></span>

              <button type="button" class="pcbtn" id="psubs" aria-label="Subtitles" title="Subtitles">${icon('subtitle')}</button>
              <button type="button" class="pcbtn pcbtn--label" id="paudio" aria-label="Audio track" title="Audio"><span id="paudioTag">AUD</span></button>
              <button type="button" class="pcbtn pcbtn--label" id="psound" aria-label="Dolby Atmos sound" title="Dolby Atmos Sound"><span id="psoundTag">ATMOS</span></button>
              <button type="button" class="pcbtn pcbtn--label" id="pquality" aria-label="Video quality" title="Quality"><span id="pqualityTag">HD</span></button>
              <button type="button" class="pcbtn" id="pfit" aria-label="Toggle screen fit" title="Fit / Fill Screen">${icon('fit')}</button>
              <button type="button" class="pcbtn" id="ppip" aria-label="Picture in Picture" title="Picture in Picture">${icon('pip')}</button>
              <button type="button" class="pcbtn pcbtn--fs" id="pfull" aria-label="Fullscreen and Rotate" title="Fullscreen">${icon('fullscreen')}</button>
            </div>
          </div>
        </div>

        <div class="sheet" id="psheet" role="dialog" aria-modal="true" aria-label="Playback Settings">
          <div class="sheet__head">
            <span class="sheet__title" id="psheetTitle">Playback Settings</span>
            <button type="button" class="sheet__close" id="psheetClose" aria-label="Close settings">${icon('x')}</button>
          </div>
          <div class="optlist" id="psheetBody"></div>
        </div>
      </div>`;

    document.body.appendChild(root);
    document.body.classList.add('is-locked');
    this.el = root;
    this.video = $('#pvideo', root);
    this.iframe = $('#pframe', root);
    this.applyVideoTransform();
    this.bind();
    this.syncFullscreenIcon();
    this.load(this.loadSeq);
  },

  minimize() {
    if (!this.el || this.mini) return;
    this.mini = true;
    if (this.sheetOpen) this.closeSheet();
    if (this.locked) this.setLock(false);
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && (fsEl === this.el || fsEl.contains(this.el))) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* noop */
    }
    this.el.classList.remove('is-fullscreen', 'is-rotated-fs');
    this.el.classList.add('is-mini');
    this.el.style.height = '';
    this.el.style.top = '';
    this.el.style.removeProperty('--fs-w');
    this.el.style.removeProperty('--fs-h');
    document.body.classList.remove('is-locked');
    const mt = $('.pmini__title', this.el);
    if (mt && this.ctx?.title) mt.textContent = this.ctx.title;
  },

  expand() {
    if (!this.el || !this.mini) return;
    this.mini = false;
    this.el.classList.remove('is-mini');
    document.body.classList.add('is-locked');
    this.vpHandler?.();
    this.showControls();
    if (!playerPushed) {
      history.pushState({ vp: 1 }, '', location.hash);
      playerPushed = true;
    }
  },

  close() {
    this.loadSeq += 1;
    if (this.loadCtrl) {
      this.loadCtrl.abort();
      this.loadCtrl = null;
    }
    this.saveProgress(true);
    clearInterval(this.saveTimer);
    clearInterval(this.bufHealthTimer);
    clearTimeout(this.watchdogTimer);
    clearTimeout(this.stallTimer);
    clearTimeout(this.hideTimer);
    clearTimeout(this.flashTimer);
    this.saveTimer = null;
    this.bufHealthTimer = null;
    this.watchdogTimer = null;
    this.stallTimer = null;
    this.hideTimer = null;
    this.flashTimer = null;
    this.cleanupSwapVid?.();
    this.cleanupCompAv?.();
    const pv = document.getElementById('vcPrefetchVid');
    if (pv) {
      try { pv.removeAttribute('src'); pv.load(); pv.remove(); } catch {}
    }

    if (this.keyHandler) {
      document.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }
    if (this.visHandler) {
      document.removeEventListener('visibilitychange', this.visHandler);
      this.visHandler = null;
    }
    if (this.pointerUpHandler) {
      window.removeEventListener('pointerup', this.pointerUpHandler);
      this.pointerUpHandler = null;
    }
    if (this.fsHandler) {
      document.removeEventListener('fullscreenchange', this.fsHandler);
      document.removeEventListener('webkitfullscreenchange', this.fsHandler);
      this.fsHandler = null;
    }
    if (this.vpHandler) {
      window.removeEventListener('resize', this.vpHandler);
      window.removeEventListener('orientationchange', this.vpHandler);
      window.visualViewport?.removeEventListener('resize', this.vpHandler);
      window.visualViewport?.removeEventListener('scroll', this.vpHandler);
      this.vpHandler = null;
    }

    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && (fsEl === this.el || fsEl.contains(this.el))) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* noop */
    }

    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        /* noop */
      }
      this.hls = null;
    }
    this.current = null;
    const vid = this.video;
    this.video = null;
    if (this.iframe) {
      try {
        this.iframe.src = 'about:blank';
        this.iframe.remove();
      } catch {}
      this.iframe = null;
    }
    if (vid) {
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {
        /* noop */
      }
    }
    this.subNodes.forEach((n) => {
      try {
        URL.revokeObjectURL(n.src);
      } catch {
        /* noop */
      }
    });
    this.subNodes = [];
    if (this.el) this.el.remove();
    this.el = null;
    this.sheetOpen = false;
    this.locked = false;
    this.mini = false;
    document.body.classList.remove('is-locked');
  },

  async load(seq) {
    const ctx = this.ctx;
    if (ctx.type === 'live') {
      const rawUrls = Array.isArray(ctx.liveUrls) ? ctx.liveUrls : [];
      this.streams = rawUrls.map((u, idx) => ({
        url: u,
        type: /\.m3u8(\?|$)/i.test(u) || !/\.mp4(\?|$)/i.test(u) ? 'hls' : 'mp4',
        label: ctx.lang || 'Live',
        quality: idx === 0 ? 'LIVE' : `LIVE ${idx + 1}`,
        height: 1080,
        tracks: [],
        provider: ctx.category || 'Live TV',
        isMirror: idx > 0,
      }));
      if (!this.streams.length) {
        this.fail('Channel offline', 'No live stream URL is available for this channel right now.');
        return;
      }
      this.playStream(this.streams[0]);
      return;
    }
    this.loadCtrl = new AbortController();
    try {
      if (!isTitleReleased(ctx, ctx.airDate)) {
        const dt = ctx.releaseDate || '';
        const when = dt ? `releases on ${fmtDate(dt)}` : `is currently ${ctx.status || 'in production'}`;
        this.fail('Not Yet Released', `${ctx.title} ${when} and isn't available to stream yet.`, '', { allowRetry: false });
        return;
      }
      const needMeta = !ctx.status || !ctx.releaseDate || !ctx.originalLanguage || (ctx.type === 'movie' && !ctx.raw?.release_dates);
      const metaPromise = needMeta
        ? safe(tmdb(`/${ctx.type}/${ctx.id}`, ctx.type === 'movie' ? { append_to_response: 'release_dates' } : {}, this.loadCtrl.signal))
        : Promise.resolve(null);
      const applyMeta = (meta) => {
        if (!meta || !meta.id) return false;
        ctx.title = meta.title || meta.name || ctx.title;
        ctx.originalTitle = meta.original_title || meta.original_name || ctx.originalTitle || '';
        ctx.originalLanguage = meta.original_language || ctx.originalLanguage || '';
        ctx.spokenLanguages = (meta.spoken_languages || []).map((l) => l.iso_639_1).filter(Boolean);
        ctx.poster = meta.poster_path || ctx.poster || '';
        ctx.backdrop = meta.backdrop_path || ctx.backdrop || '';
        ctx.releaseDate = effectiveReleaseDate(meta) || meta.release_date || meta.first_air_date || ctx.releaseDate || '';
        ctx.status = meta.status || ctx.status || '';
        ctx.raw = meta;
        if (this.el) {
          const bEl = $('.pc__title b', this.el);
          if (bEl) bEl.textContent = ctx.title;
          const mEl = $('.pmini__title', this.el);
          if (mEl) mEl.textContent = ctx.title;
          this.updateAudioLabel?.();
        }
        return !isTitleReleased(meta, ctx.airDate);
      };

      const res = await resolveStreams(ctx, { force: false, signal: this.loadCtrl.signal });
      if (seq !== this.loadSeq || !this.el) return;
      const earlyMeta = await Promise.race([metaPromise, Promise.resolve(null)]);
      if (applyMeta(earlyMeta) || !isTitleReleased(ctx, ctx.airDate) || res.unreleased) {
        const dt = effectiveReleaseDate(earlyMeta) || earlyMeta?.release_date || earlyMeta?.first_air_date || res.release_date || ctx.releaseDate || '';
        const st = earlyMeta?.status || ctx.status || 'in production';
        const when = dt ? `releases on ${fmtDate(dt)}` : `is currently ${st}`;
        this.fail('Not Yet Released', `${ctx.title} ${when} and isn't available to stream yet.`, '', { allowRetry: false });
        return;
      }
      if (needMeta) {
        metaPromise.then((lateMeta) => {
          if (seq !== this.loadSeq || !this.el) return;
          if (applyMeta(lateMeta)) {
            try { this.video?.pause(); } catch {}
            const dt = lateMeta?.release_date || lateMeta?.first_air_date || ctx.releaseDate || '';
            const st = lateMeta?.status || ctx.status || 'in production';
            const when = dt ? `releases on ${fmtDate(dt)}` : `is currently ${st}`;
            this.fail('Not Yet Released', `${ctx.title} ${when} and isn't available to stream yet.`, '', { allowRetry: false });
          }
        });
      }
      this.streams = res.streams || [];
      if (!this.streams.length && !res.unreleased) {
        const retryRes = await resolveStreams(ctx, { force: true, signal: this.loadCtrl.signal }).catch(() => null);
        if (seq !== this.loadSeq || !this.el) return;
        if (retryRes?.unreleased) {
          this.fail('Not Yet Released', `${ctx.title} isn't available to stream yet.`, '', { allowRetry: false });
          return;
        }
        this.streams = retryRes?.streams || [];
      }
      if (!this.streams.length) {
        this.streams = await resolveFromCatalogue(ctx, this.loadCtrl.signal);
      }
      if (!this.streams.length && ctx.type !== 'live' && typeof fetch4kStreamSources === 'function') {
        this.tried4kFallback = true;
        this.streams = await fetch4kStreamSources(ctx, this.loadCtrl.signal).catch(() => []);
      }
      if (seq !== this.loadSeq || !this.el) return;
      if (!this.streams.length) {
        const recentCut = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
        let epAirDate = ctx.airDate ? String(ctx.airDate).slice(0, 10) : '';
        if (ctx.type === 'tv' && !epAirDate) {
          const epDet = await safe(tmdb(`/tv/${ctx.id}/season/${ctx.season || 1}/episode/${ctx.episode || 1}`, {}, this.loadCtrl.signal));
          epAirDate = epDet?.air_date ? String(epDet.air_date).slice(0, 10) : '';
        }
        if (ctx.type === 'tv' && epAirDate && epAirDate >= recentCut) {
          this.fail(
            'New Episode Pending Mirror Upload',
            `${ctx.title} Episode ${ctx.episode || 1} (${fmtDate(epAirDate)}) just released and upstream servers haven't uploaded it yet. Earlier episodes are ready to stream.`,
          );
          return;
        }
        this.fail('No playable stream found', 'None of the upstream servers returned a working video for this title right now.');
        return;
      }
      const pv = document.getElementById('vcPrefetchVid');
      if (pv) {
        try { pv.pause(); pv.remove(); } catch {}
      }
      this.playStream(this.pickDefault());
      if (ctx.type !== 'live' && typeof fetch4kStreamSources === 'function' && !(this.streams || []).some((s) => (s.height || 0) >= 2000 || /4k|2160/i.test(String(s.quality || '')))) {
        fetch4kStreamSources(ctx, this.loadCtrl.signal).then((extra) => {
          if (seq !== this.loadSeq || !this.el) return;
          const seenUrls = new Set((this.streams || []).map((s) => s.url));
          let added4k = false;
          if (Array.isArray(extra)) {
            for (const s of extra) {
              if (s && s.url && !seenUrls.has(s.url)) {
                seenUrls.add(s.url);
                this.streams.push(s);
                if ((s.height || 0) >= 2000 || /4k|2160/i.test(String(s.quality || ''))) added4k = true;
              }
            }
          }
          if (added4k) {
            Quality.set(ctx.id, '4K');
            this.updateQualityLabel?.();
          } else if (typeof Quality.markNo4k === 'function') {
            const topNon4k = (this.streams || [])[0];
            const bestTag = topNon4k ? qualityTag(topNon4k.height, topNon4k.quality) : 'HD';
            Quality.markNo4k(ctx.id, bestTag || 'HD');
          }
        }).catch(() => {});
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (seq === this.loadSeq && this.el) {
        this.fail('Connection problem', 'Stream lookup failed. Check your connection and try again.');
      }
    }
  },

  pickDefault() {
    const groups = groupByAudio(this.streams || [], this.ctx);
    let pool = this.streams || [];
    const prefLang = String(Prefs.get()?.audio || '').toLowerCase();
    const targetKey = this.audioKey || (prefLang && prefLang !== 'auto' ? prefLang : '');
    if (targetKey) {
      const exact = groups.find((g) => g.key === targetKey || g.lang.toLowerCase() === targetKey);
      if (exact && exact.streams.length) pool = exact.streams;
      else if (groups[0]?.streams?.length) pool = groups[0].streams;
    } else if (groups[0]?.streams?.length) {
      pool = groups[0].streams;
    }

    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    const saveData = Boolean(conn?.saveData);

    /* Always default to crisp working sound + 4K when available, else 1080p (no auto-smoother downgrade) */
    const scoreStream = (s) => {
      const h = Number(s.height) || 0;
      const is4k = h >= 2000 || /(^|\b)(4k|uhd|2160p?)(\b|$)/i.test(String(s.quality || ''));
      let sc = s.isMirror ? -500 : 0;
      if (s.type === 'embed') sc -= 500;
      sc += s.audioWarn ? -6000 : 5000;
      if (is4k) sc += saveData ? 1500 : 4000;
      else if (h >= 1080) sc += 3000;
      else if (h >= 720) sc += 2000;
      else if (h >= 480) sc += 1000;
      else sc += h;
      if (s.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url || '') || /\/api\/hls\?/i.test(s.url || '')) sc += 120;
      return sc;
    };
    return [...pool].sort((a, b) => scoreStream(b) - scoreStream(a))[0] || this.streams[0];
  },

  async playStream(stream, opts = {}) {
    const video = this.video;
    if (!video || !stream) return;
    const seqAtStart = this.loadSeq;
    const keep = opts.keep || null;
    this.current = stream;
    const detectedAudioKey = audioInfo(stream, this.ctx).key;
    if (opts.keepAudio && opts.keepAudio !== 'original') {
      this.audioKey = opts.keepAudio;
    } else if (detectedAudioKey && detectedAudioKey !== 'original') {
      this.audioKey = detectedAudioKey;
    } else if (!this.audioKey) {
      this.audioKey = detectedAudioKey;
    }
    this.hlsNetRetries = 0;
    this.hlsMediaRetries = 0;
    this.mp4NetRetries = 0;
    clearTimeout(this.watchdogTimer);
    clearTimeout(this.stallTimer);
    this.el?.classList.remove('is-buffering');

    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        /* noop */
      }
      this.hls = null;
    }

    this.cleanupSwapVid?.();
    this.cleanupCompAv?.();
    if (this.iframe) {
      this.iframe.hidden = true;
      if (stream.type !== 'embed') {
        try { this.iframe.src = 'about:blank'; } catch {}
      }
    }
    this.el?.classList.remove('is-embed');
    video.style.display = '';

    if (stream.type === 'embed') {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {}
      video.style.display = 'none';
      this.el?.classList.add('is-embed');
      const overlay = $('#poverlay', this.el);
      if (overlay) overlay.style.display = 'none';
      if (this.iframe) {
        this.iframe.hidden = false;
        let embedSrc = stream.url;
        if (/youtube\.com\/embed\//i.test(embedSrc) && !/[?&]origin=/i.test(embedSrc) && typeof location !== 'undefined' && /^https?:\/\//i.test(location.origin || '')) {
          embedSrc += (embedSrc.includes('?') ? '&' : '?') + 'origin=' + encodeURIComponent(location.origin);
        }
        this.iframe.src = embedSrc;
      }
      this.updateQualityLabel();
      this.updateAudioLabel();
      toast(`Playing Official ${stream.quality || 'HD'} Stream`);
      return;
    }

    const psubEl = this.el && $('#psub', this.el);
    if (psubEl && this.ctx?.type === 'tv') {
      psubEl.textContent = stream.isMultiEpPack && stream.packRange
        ? `Season ${this.ctx.season || 1} · Pack Ep ${stream.packRange}`
        : `Season ${this.ctx.season || 1} · Episode ${this.ctx.episode || 1}`;
      if (stream.isMultiEpPack && stream.packRange && !keep) {
        toast(`Playing Ep ${stream.packRange} Pack`);
      }
    }
    const is4kInput = (stream.height || 0) >= 2000 || /4k|2160/i.test(String(stream.quality || ''));
    const hasSurroundWarn = Boolean(stream.audioWarn || stream.audioCodec === 'eac3');
    let compStream = null;
    if (stream.compAudioUrl) {
      compStream = { url: stream.compAudioUrl, type: 'audio', label: stream.label || '' };
    } else if (hasSurroundWarn) {
      compStream = this.pickCompanionAacStream?.(stream, this.audioKey) || null;
      if (!compStream && /\/api\/media\?m=([^&]+)/i.test(stream.url || '')) {
        const mTok = String(stream.url).match(/\/api\/media\?m=([^&]+)/i)?.[1];
        if (mTok) compStream = { url: `${SERVER_ORIGIN}/api/audio?m=${mTok}&at=0`, type: 'audio', label: stream.label || '' };
      }
      if (!compStream && is4kInput) {
        const aacBest = this.pickBestAacStream?.();
        if (aacBest && aacBest.url !== stream.url) {
          stream = aacBest;
          this.current = stream;
          toast(`Playing ${aacBest.quality || 'HD'} AAC for in-app sound`);
        }
      }
    }
    this.stallHistory = [];
    this.stallSamples = [];
    this.stallStartedAt = 0;
    this.hlsSoftRecovered = false;
    this.lastCheckedPos = -1;
    this.prevRunwaySec = -1;
    this.runwayDrains = 0;
    this.lastPosAdvancedAt = Date.now();
    this.ignoreStallUntil = Date.now() + 8000;

    const overlay = $('#poverlay', this.el);
    if (!keep && overlay) {
      overlay.style.display = '';
      const msg = $('#poverlayMsg', overlay);
      if (msg) msg.textContent = `Loading ${stream.quality || 'stream'}...`;
    }

    /* Watchdog only fires on true dead streams, never on transient slow mobile downloads */
    const startLimitMs = is4kInput ? 32000 : compStream ? 26000 : 22000;
    const savedOnOpen = !keep && this.ctx ? Progress.get(this.ctx) : null;
    const initSeekSec = keep ? (keep.time || 0) : (savedOnOpen?.t > 10 && (!savedOnOpen.d || savedOnOpen.t / savedOnOpen.d <= 0.96) ? savedOnOpen.t : 0);
    if (compStream) {
      this.mountCompAudio(video, compStream, initSeekSec);
    } else {
      video.muted = Boolean(this.userMuted);
      AtmosAudio.attach(video, stream.url);
    }
    this.watchdogTimer = setTimeout(() => {
      if (
        this.video &&
        this.current === stream &&
        !this.video.paused &&
        this.video.readyState < 2 &&
        (!this.video.buffered || this.video.buffered.length === 0) &&
        (this.video.currentTime === 0 || Date.now() - (this.lastPosAdvancedAt || 0) > startLimitMs)
      ) {
        this.fallback();
      }
    }, startLimitMs);

    const onReady = () => {
      clearTimeout(this.stallTimer);
      if (this.video && this.video.readyState >= 3) this.el?.classList.remove('is-buffering');
      else this.el?.classList.add('is-buffering');
      this.hideOverlay();
      this.updateQualityLabel?.();
      if (!this.video) return;
      if (!keep) {
        this.restore();
        return;
      }
      try {
        if (keep.rate && keep.rate !== 1) this.video.playbackRate = keep.rate;
        this.userMuted = Boolean(keep.muted);
        this.video.muted = this.compAv ? true : this.userMuted;
        if (this.compAv) this.compAv.muted = this.userMuted;
        this.video.currentTime = keep.time;
      } catch {
        /* noop */
      }
      this.ignoreStallUntil = Date.now() + 3000;
      if (keep.playing) {
        AtmosAudio.resume();
        Promise.resolve(this.video.play()).catch(() => this.showControls());
      } else this.showControls(true);
    };
    const clearConnectUi = () => {
      if (seqAtStart !== this.loadSeq || !this.el) return;
      this.hideOverlay();
      if (this.video && this.video.readyState >= 3) this.el.classList.remove('is-buffering');
    };
    video.addEventListener('loadedmetadata', onReady, { once: true });
    video.addEventListener('loadeddata', clearConnectUi, { once: true });
    video.addEventListener('canplay', clearConnectUi, { once: true });
    video.addEventListener('resize', () => {
      if (seqAtStart === this.loadSeq && this.current === stream) this.updateQualityLabel?.();
    });

    const isHls = stream.type === 'hls' || /\.m3u8(\?|$)/i.test(stream.url) || /\/api\/hls\?/i.test(stream.url);
    const HlsCtor = isHls ? await ensureHls() : null;
    if (seqAtStart !== this.loadSeq || !this.video || this.current !== stream) return;

    if (isHls && HlsCtor && HlsCtor.isSupported()) {
      const hls = new HlsCtor({
        capLevelToPlayerSize: false,
        startPosition: keep?.time > 0 ? keep.time : -1,
        maxBufferLength: 16,
        maxMaxBufferLength: 36,
        maxBufferHole: 0.6,
        highBufferWatchdogPeriod: 2,
        nudgeMaxRetry: 6,
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 22,
        startFragPrefetch: true,
        abrEwmaDefaultEstimate: 5500000,
        abrBandWidthFactor: 0.90,
        abrBandWidthUpFactor: 0.75,
        fragLoadingTimeOut: 14000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 350,
        manifestLoadingTimeOut: 12000,
        manifestLoadingMaxRetry: 4,
      });
      this.hls = hls;
      hls.loadSource(stream.url);
      hls.attachMedia(video);
      hls.on(HlsCtor.Events.LEVEL_SWITCHED, () => {
        if (seqAtStart === this.loadSeq && this.current === stream) this.updateQualityLabel?.();
      });
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        if (this.activeSub === 'off') {
          try { hls.subtitleTrack = -1; hls.subtitleDisplay = false; } catch {}
        }
        /* Lock or start cleanly at requested tier, using actual widescreen pixel bounds */
        if (Array.isArray(hls.levels) && hls.levels.length && stream.height) {
          const wantH = Number(stream.height) || 0;
          const levelTier = (lv) => {
            const w = Number(lv?.width) || 0;
            const h = Number(lv?.height) || 0;
            return (w >= 3200 || h >= 1800) ? 2160 : (w >= 1600 || h >= 900) ? 1080 : (w >= 1000 || h >= 600) ? 720 : (w >= 780 || h >= 420) ? 480 : 360;
          };
          let bestIdx = hls.levels.findIndex((lv) => levelTier(lv) === wantH);
          if (bestIdx < 0) {
            let bestDiff = 99999;
            hls.levels.forEach((lv, i) => {
              const d = Math.abs(levelTier(lv) - wantH);
              if (d < bestDiff) { bestDiff = d; bestIdx = i; }
            });
            /* If browser omitted unplayable codec tier (e.g. hvc1 1080p), sync accurate playable resolution */
            if (bestIdx >= 0) {
              const actualTier = levelTier(hls.levels[bestIdx]);
              if (actualTier && actualTier !== wantH) {
                stream.height = actualTier;
                stream.quality = actualTier >= 2000 ? '4K' : `${actualTier}p`;
                if (this.ctx?.id && typeof Quality?.setList === 'function') {
                  Quality.setList(this.ctx.id, normalizeQualityLabels(this.streams || []));
                }
                this.updateQualityLabel?.();
              }
            }
          }
          if (bestIdx >= 0) {
            try {
              hls.startLevel = bestIdx;
              if (opts.lockQuality || hls.levels.length === 1) {
                hls.currentLevel = bestIdx;
                hls.nextLevel = bestIdx;
              }
            } catch {}
          }
        }
        const wantLang = String(this.audioKey || this.ctx?.preferredAudioKey || '').split(':')[0].trim().toLowerCase();
        if (wantLang && Array.isArray(hls.audioTracks) && hls.audioTracks.length > 1) {
          const codeHint = typeof LANG_CODES === 'object' && LANG_CODES[wantLang] ? LANG_CODES[wantLang].toLowerCase() : '';
          const matchTrack = (with51) => hls.audioTracks.findIndex((tr) => {
            const tn = String(tr.name || '').toLowerCase();
            const tl = String(tr.lang || '').toLowerCase();
            const is51 = /\(5\.1\)|\b5\.1\b/i.test(tn);
            if (!with51 && is51) return false;
            return tn === wantLang || tn.startsWith(wantLang + ' ') || (codeHint && tl === codeHint);
          });
          let tIdx = matchTrack(false);
          if (tIdx < 0) tIdx = matchTrack(true);
          if (tIdx >= 0 && hls.audioTrack !== tIdx) {
            try { hls.audioTrack = tIdx; } catch {}
          }
        }
        this.updateAudioLabel();
        if (!keep) {
          AtmosAudio.resume();
          Promise.resolve(video.play()).catch(() => this.showControls());
        }
      });
      hls.on(HlsCtor.Events.ERROR, (_e, d) => {
        if (!d) return;
        if (!d.fatal) {
          if (d.details === 'bufferStalledError' || d.details === 'fragLoadTimeOut') {
            this.recordBuffering?.(1800);
          }
          return;
        }
        if (d.type === HlsCtor.ErrorTypes.NETWORK_ERROR && this.hlsNetRetries < 2) {
          this.hlsNetRetries += 1;
          hls.startLoad();
          return;
        }
        if (d.type === HlsCtor.ErrorTypes.MEDIA_ERROR && this.hlsMediaRetries < 2) {
          this.hlsMediaRetries += 1;
          hls.recoverMediaError();
          return;
        }
        try {
          hls.destroy();
        } catch {
          /* noop */
        }
        this.hls = null;
        this.fallback();
      });
    } else {
      video.preload = 'auto';
      video.src = stream.url;
      video.load();
      if (!keep) {
        AtmosAudio.resume();
        Promise.resolve(video.play()).catch(() => this.showControls());
      }
    }

    this.attachTracks(stream);
    this.updateQualityLabel();
    this.updateAudioLabel();
    this.applyVideoTransform();
    clearInterval(this.saveTimer);
    this.saveTimer = setInterval(() => this.saveProgress(), 5000);
  },

  audioMenu() {
    return groupByAudio(this.streams || [], this.ctx);
  },

  activeGroup() {
    const groups = this.audioMenu();
    return groups.find((g) => g.key === this.audioKey) || groups[0] || null;
  },

  switchStream(stream, note, sub, opts = {}) {
    const video = this.video;
    if (!video || !stream) return;
    const sameUrl = stream.url === this.current?.url;
    const sameComp = (stream.compAudioUrl || '') === (this.current?.compAudioUrl || '');
    const sameQuality = !opts.lockQuality || Number(stream.height || 0) === Number(this.current?.height || 0);
    if (sameUrl && sameComp && sameQuality && !(opts.lockQuality && this.hls && Array.isArray(this.hls.levels) && this.hls.levels.length > 1)) return;

    const prevAudioKey = this.audioKey;
    const newAudioKey = audioInfo(stream, this.ctx).key;
    if (!opts.preserveAudio || !prevAudioKey || prevAudioKey === 'original') {
      this.audioKey = newAudioKey;
    }

    /* Instant in-place HLS resolution switch on same master URL (no rebuffer or connecting spinner) */
    if (sameUrl && sameComp && opts.lockQuality && this.hls && Array.isArray(this.hls.levels) && this.hls.levels.length > 1 && stream.height) {
      const wantH = Number(stream.height) || 0;
      const lvIdx = this.hls.levels.findIndex((lv) => {
        const w = Number(lv?.width) || 0;
        const h = Number(lv?.height) || 0;
        const tH = (w >= 3200 || h >= 1800) ? 2160 : (w >= 1600 || h >= 900) ? 1080 : (w >= 1000 || h >= 600) ? 720 : (w >= 780 || h >= 420) ? 480 : 360;
        return tH === wantH;
      });
      if (lvIdx >= 0) {
        this.current = stream;
        this.hls.currentLevel = lvIdx;
        this.hls.nextLevel = lvIdx;
        this.updateQualityLabel?.();
        this.brandFlash(note || 'Quality Switched', sub || stream.quality || '');
        return;
      }
    }

    /* Zero-reload instant swap when multi-audio MKV switches between Hindi/Tamil/Telugu on same video URL */
    if (sameUrl && !opts.lockQuality) {
      this.current = stream;
      this.cleanupCompAv?.();
      if (stream.compAudioUrl) {
        this.mountCompAudio(video, { url: stream.compAudioUrl, type: 'audio', label: stream.label || '' }, Math.floor(video.currentTime || 0));
      } else {
        video.muted = Boolean(this.userMuted);
      }
      this.updateAudioLabel?.();
      this.saveProgress(true);
      this.brandFlash(note || 'Audio Switched', sub || stream.quality || '');
      return;
    }

    const keep = {
      time: video.currentTime || 0,
      playing: !video.paused && !video.ended,
      rate: video.playbackRate || 1,
      muted: this.compAv ? Boolean(this.userMuted) : video.muted,
    };
    this.playStream(stream, { keep, keepAudio: opts.preserveAudio ? prevAudioKey : '', lockQuality: Boolean(opts.lockQuality) });
    this.saveProgress(true);
    this.brandFlash(note || 'Stream Switched', sub || stream.quality || '');
  },

  brandFlash(title, sub) {
    const node = this.el && $('#pflash', this.el);
    if (!node) return;
    const t = $('#pflashTitle', node);
    const s = $('#pflashSub', node);
    if (t) t.textContent = title || '';
    if (s) s.textContent = sub || '';
    node.classList.remove('is-on');
    void node.offsetWidth;
    node.classList.add('is-on');
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => node.classList.remove('is-on'), 2200);
  },

  cleanupSwapVid() {
    clearTimeout(this.swapTimer);
    this.swapTimer = null;
    if (this.swapVid) {
      try {
        this.swapVid.removeAttribute('src');
        this.swapVid.load();
        this.swapVid.remove();
      } catch {
        /* noop */
      }
      this.swapVid = null;
    }
  },

  cleanupCompAv() {
    if (this.compSyncCleanup) {
      try { this.compSyncCleanup(); } catch {}
      this.compSyncCleanup = null;
    }
    if (this.compHls) {
      try { this.compHls.destroy(); } catch {}
      this.compHls = null;
    }
    if (this.compAv) {
      try {
        this.compAv.pause();
        this.compAv.removeAttribute('src');
        this.compAv.load();
        this.compAv.remove();
      } catch {
        /* noop */
      }
      this.compAv = null;
    }
  },

  pickCompanionAacStream(stream4k, overrideKey = '') {
    const cands = (this.streams || []).filter(
      (s) => s && s.url && s.url !== stream4k?.url && !s.audioWarn && s.audioCodec !== 'eac3' && !/[?&]mp4=1\b/.test(s.url) && (s.height || 0) < 2000 && (!this.badUrls || !this.badUrls.has(s.url)),
    );
    if (!cands.length) return null;
    const rawPref = overrideKey || this.audioKey || audioInfo(stream4k, this.ctx).key || '';
    const wantKey = String(rawPref).split(':')[0].trim().toLowerCase();
    const score = (s) => {
      const h = Number(s.height) || 720;
      const isHls = s.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url) || /\/api\/hls\?/i.test(s.url);
      let sc = 0;
      const lbl = String(s.label || '').toLowerCase();
      if (wantKey && wantKey !== 'original' && (audioInfo(s, this.ctx).key === wantKey || lbl.includes(wantKey))) sc += 5000;
      if (isHls) sc += 2000;
      if (h === 480 || h === 360) sc += 600;
      else if (h === 720) sc += 250;
      else if (h >= 1080) sc -= 150;
      if (s.size && s.size > 1500 * 1024 * 1024) sc -= 350;
      if (!s.isMirror) sc += 50;
      return sc;
    };
    return [...cands].sort((a, b) => score(b) - score(a))[0] || null;
  },

  pickBestAacStream() {
    const cands = (this.streams || []).filter(
      (s) => s && s.url && !s.audioWarn && s.audioCodec !== 'eac3' && (s.height || 0) < 2000 && (!this.badUrls || !this.badUrls.has(s.url)),
    );
    if (!cands.length) return null;
    const wantKey = String(this.audioKey || '').split(':')[0].trim().toLowerCase();
    return [...cands].sort((a, b) => {
      const am = wantKey && audioInfo(a, this.ctx).key === wantKey ? 1 : 0;
      const bm = wantKey && audioInfo(b, this.ctx).key === wantKey ? 1 : 0;
      if (am !== bm) return bm - am;
      return (b.height || 0) - (a.height || 0);
    })[0] || null;
  },

  /**
   * Synchronously mute primary video and gesture-unlock a lightweight <audio> companion element.
   */
  mountCompAudio(video, compStream, initSeekSec = 0) {
    if (!this.el || !video || !compStream?.url) return null;
    video.muted = true;
    const isDirect = /\/api\/audio\b/i.test(compStream.url || '') || compStream.type === 'audio';
    const preAv = document.createElement('audio');
    preAv.id = 'pCompAv';
    preAv.preload = 'auto';
    preAv.muted = Boolean(this.userMuted);
    preAv.volume = Math.max(0.05, Number(video.volume ?? 1));
    AtmosAudio.attach(preAv, compStream.url);
    if (!isDirect) {
      preAv.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    }
    this.el.appendChild(preAv);
    this.compAv = preAv;
    if (!isDirect) Promise.resolve(preAv.play()).catch(() => {});
    this.attachCompanionAv?.(video, compStream, this.loadSeq, preAv, initSeekSec);
    return preAv;
  },

  async attachCompanionAv(video, compStream, seqAtStart, preAv = null, initSeekSec = 0) {
    if (!this.el || !video || !compStream?.url) return;
    const compAv = preAv || document.createElement('audio');
    if (!preAv) {
      compAv.id = 'pCompAv';
      compAv.preload = 'auto';
      compAv.muted = Boolean(this.userMuted);
      compAv.volume = Math.max(0.05, Number(video.volume ?? 1));
      AtmosAudio.attach(compAv, compStream.url);
      this.el.appendChild(compAv);
      this.compAv = compAv;
    } else {
      AtmosAudio.attach(compAv, compStream.url);
    }

    const isStale = () => seqAtStart !== this.loadSeq || this.compAv !== compAv || this.video !== video;
    const isDirectAdts = /\/api\/audio\b/i.test(compStream.url || '') || compStream.type === 'audio';
    const baseAudioUrl = String(compStream.url || '').replace(/([?&])ss=[^&]*/g, '').replace(/[?&]$/, '');
    let compBaseSec = isDirectAdts ? Math.max(0, Math.round((Number(initSeekSec) || 0) * 10) / 10) : 0;
    let lastReloadedAt = 0;
    let lastSnapAt = 0;
    let loadingDirect = false;
    let pausedForAudio = false;
    let waitDirectTimer = null;
    let verifiedCut = false;
    let waitPauseTimer = null;

    const effectiveCompTime = () => (isDirectAdts ? (compBaseSec + (compAv.currentTime || 0)) : (compAv.currentTime || 0));

    const resumeHeldVideo = () => {
      clearTimeout(waitDirectTimer);
      if (isStale()) return;
      if (pausedForAudio) {
        pausedForAudio = false;
        const aTime = effectiveCompTime();
        if (isDirectAdts && video.readyState >= 1 && Math.abs((video.currentTime || 0) - aTime) > 0.22) {
          try {
            video.currentTime = aTime;
            lastSnapAt = Date.now();
          } catch {}
        }
        Promise.resolve(video.play()).catch(() => {});
      }
    };

    const loadDirectAudioAt = (sec, holdVideo = false) => {
      if (isStale()) return;
      const s = Math.max(0, Math.round((Number(sec) || 0) * 10) / 10);
      compBaseSec = s;
      lastReloadedAt = Date.now();
      loadingDirect = true;
      clearTimeout(waitDirectTimer);
      if (holdVideo && !video.paused && !video.ended) {
        pausedForAudio = true;
        try { video.pause(); } catch {}
        waitDirectTimer = setTimeout(() => {
          loadingDirect = false;
          resumeHeldVideo();
        }, 9500);
      }
      const sep = baseAudioUrl.includes('?') ? '&' : '?';
      compAv.muted = Boolean(this.userMuted);
      compAv.volume = Math.max(0.05, Number(video.volume ?? 1));
      compAv.playbackRate = video.playbackRate || 1;
      compAv.src = s > 0.3 ? `${baseAudioUrl}${sep}ss=${s.toFixed(1)}` : baseAudioUrl;
      compAv.load();
      Promise.resolve(compAv.play()).catch(() => {});
    };

    const checkCutParity = () => {
      if (isStale() || verifiedCut || isDirectAdts) return;
      if (Number.isFinite(video.duration) && Number.isFinite(compAv.duration) && video.duration > 30 && compAv.duration > 30) {
        verifiedCut = true;
        if (Math.abs(video.duration - compAv.duration) > 4.5) {
          const curM = String(this.current?.url || '').match(/\/api\/media\?m=([^&]+)/i)?.[1];
          if (curM) {
            this.cleanupCompAv();
            this.attachCompanionAv(video, { url: `${SERVER_ORIGIN}/api/audio?m=${curM}&at=0`, type: 'audio', label: this.current?.label || '' }, seqAtStart, null, video.currentTime || 0);
            return;
          }
          this.cleanupCompAv();
          const aac = this.pickBestAacStream();
          if (aac) {
            toast('4K cut differs — playing synced 1080p AAC');
            this.switchStream(aac, `Synced: ${aac.quality || 'HD'}`, '');
          }
        }
      }
    };

    const syncSnap = (shouldPlay) => {
      if (isStale()) return;
      clearTimeout(waitPauseTimer);
      compAv.muted = Boolean(this.userMuted);
      compAv.volume = Math.max(0.05, Number(video.volume ?? 1));
      const target = Math.max(0, video.currentTime || 0);
      if (isDirectAdts) {
        if (loadingDirect || compAv.readyState < 2) {
          if (shouldPlay && !video.paused && !pausedForAudio) {
            pausedForAudio = true;
            try { video.pause(); } catch {}
            clearTimeout(waitDirectTimer);
            waitDirectTimer = setTimeout(() => {
              loadingDirect = false;
              resumeHeldVideo();
            }, 9500);
          }
          return;
        }
        const curPos = effectiveCompTime();
        if (Math.abs(curPos - target) > 8.5 && Date.now() - lastReloadedAt > 8000) {
          loadDirectAudioAt(target, !video.paused);
          return;
        }
        if (Math.abs(curPos - target) > 0.14 && video.readyState >= 1 && Date.now() - lastSnapAt > 1200) {
          try {
            video.currentTime = curPos;
            lastSnapAt = Date.now();
          } catch {}
        }
      } else if (Math.abs((compAv.currentTime || 0) - target) > 0.25 && compAv.readyState >= 1) {
        try { compAv.currentTime = target; } catch {}
      }
      compAv.playbackRate = video.playbackRate || 1;
      if (shouldPlay && compAv.readyState >= 2) {
        Promise.resolve(compAv.play()).catch(() => {});
      }
    };

    const onPlay = () => syncSnap(true);
    const onPlaying = () => syncSnap(true);
    const onPause = () => {
      clearTimeout(waitPauseTimer);
      if (!isStale() && !pausedForAudio) compAv.pause();
    };
    const onWaiting = () => {
      clearTimeout(waitPauseTimer);
      waitPauseTimer = setTimeout(() => {
        if (!isStale() && !pausedForAudio && video.readyState < 3) compAv.pause();
      }, 1100);
    };
    const onSeeking = () => {
      clearTimeout(waitPauseTimer);
      if (!isStale()) compAv.pause();
    };
    const onSeeked = () => {
      if (isStale()) return;
      if (isDirectAdts) {
        if (Date.now() - lastSnapAt < 700) return;
        const target = Math.max(0, video.currentTime || 0);
        if (Math.abs(effectiveCompTime() - target) > 3.5) {
          loadDirectAudioAt(target, !video.paused);
          return;
        }
      }
      syncSnap(!video.paused);
    };
    const onRate = () => { if (!isStale()) compAv.playbackRate = video.playbackRate || 1; };
    const onMetaV = () => checkCutParity();
    const onAudioReady = () => {
      if (isStale()) return;
      loadingDirect = false;
      compAv.muted = Boolean(this.userMuted);
      compAv.volume = Math.max(0.05, Number(video.volume ?? 1));
      resumeHeldVideo();
      if (isDirectAdts && !video.paused) {
        const aTime = effectiveCompTime();
        if (video.readyState >= 1 && Math.abs((video.currentTime || 0) - aTime) > 0.14 && Date.now() - lastSnapAt > 1200) {
          try {
            video.currentTime = aTime;
            lastSnapAt = Date.now();
          } catch {}
        }
      }
      if (!video.paused) Promise.resolve(compAv.play()).catch(() => {});
    };
    const onMetaC = () => {
      checkCutParity();
      if (!loadingDirect && !video.paused) syncSnap(true);
    };
    const onCanPlayC = () => onAudioReady();
    const onPlayingC = () => onAudioReady();
    const onTime = () => {
      if (isStale() || video.paused || pausedForAudio) return;
      clearTimeout(waitPauseTimer);
      if (compAv.readyState < 2) return;
      if (compAv.paused) {
        Promise.resolve(compAv.play()).catch(() => {});
        return;
      }
      const baseRate = video.playbackRate || 1;
      const aPos = effectiveCompTime();
      const drift = (video.currentTime || 0) - aPos;
      if (isDirectAdts) {
        if (!loadingDirect && Math.abs(drift) > 8.5 && Date.now() - lastReloadedAt > 8000) {
          loadDirectAudioAt(video.currentTime || 0, true);
          return;
        }
        if (Math.abs(drift) > 0.28 && compAv.currentTime > 0.4 && Date.now() - lastSnapAt > 2500 && video.readyState >= 1) {
          try {
            video.currentTime = aPos;
            lastSnapAt = Date.now();
          } catch {}
          return;
        }
        if (compAv.playbackRate !== baseRate) {
          compAv.playbackRate = baseRate;
        }
        return;
      }
      if (Math.abs(drift) > 0.35) {
        try { compAv.currentTime = video.currentTime; } catch {}
      } else if (Math.abs(drift) > 0.06) {
        compAv.playbackRate = baseRate * (drift > 0 ? 1.02 : 0.98);
      } else if (compAv.playbackRate !== baseRate) {
        compAv.playbackRate = baseRate;
      }
    };
    const onErrC = () => {
      if (isStale()) return;
      loadingDirect = false;
      resumeHeldVideo();
      /* Last resort: convert video URL's audio via /api/audio stereo MP3 instead of losing 4K */
      const curM = String(this.current?.url || '').match(/\/api\/media\?m=([^&]+)/i)?.[1];
      if (!isDirectAdts && curM) {
        this.cleanupCompAv();
        this.attachCompanionAv(video, { url: `${SERVER_ORIGIN}/api/audio?m=${curM}&at=0`, type: 'audio', label: this.current?.label || '' }, seqAtStart, null, video.currentTime || 0);
        return;
      }
      this.cleanupCompAv();
      const aac = this.pickBestAacStream();
      if (aac && aac.url !== this.current?.url) this.switchStream(aac, `Audio Fallback: ${aac.quality || 'HD'}`, '');
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('seeking', onSeeking);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ratechange', onRate);
    video.addEventListener('loadedmetadata', onMetaV);
    video.addEventListener('timeupdate', onTime);
    compAv.addEventListener('loadedmetadata', onMetaC);
    compAv.addEventListener('canplay', onCanPlayC);
    compAv.addEventListener('playing', onPlayingC);
    compAv.addEventListener('error', onErrC);

    this.compSyncCleanup = () => {
      clearTimeout(waitPauseTimer);
      clearTimeout(waitDirectTimer);
      pausedForAudio = false;
      loadingDirect = false;
      video.removeEventListener('play', onPlay);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ratechange', onRate);
      video.removeEventListener('loadedmetadata', onMetaV);
      video.removeEventListener('timeupdate', onTime);
    };

    if (isDirectAdts) {
      loadDirectAudioAt(compBaseSec, !video.paused);
      return;
    }

    const isCompHls = compStream.type === 'hls' || /\.m3u8(\?|$)/i.test(compStream.url) || /\/api\/hls\?/i.test(compStream.url);
    const HlsCtor = isCompHls ? await ensureHls() : null;
    if (isStale()) return;
    if (isCompHls && HlsCtor && HlsCtor.isSupported()) {
      /* Extract pure stereo AAC audio-only sub-playlist (#EXT-X-MEDIA:TYPE=AUDIO) so <audio> downloads ~25KB/s & zero video! */
      let hlsSource = compStream.url;
      let usedPureAudio = false;
      try {
        const mr = await fetch(compStream.url);
        if (isStale()) return;
        if (mr.ok) {
          const mtxt = await mr.text();
          if (isStale()) return;
          const wantLang = String(this.audioKey || this.ctx?.preferredAudioKey || '').split(':')[0].trim().toLowerCase();
          const codeHint = typeof LANG_CODES === 'object' && LANG_CODES[wantLang] ? LANG_CODES[wantLang].toLowerCase() : '';
          const audioLines = mtxt.split(/\r?\n/).filter((l) => l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO') && /URI="([^"]+)"/.test(l));
          if (audioLines.length) {
            const pickLine = (langReq, stereoOnly) => audioLines.find((l) => {
              const nm = (l.match(/NAME="([^"]+)"/)?.[1] || '').toLowerCase();
              const lg = (l.match(/LANGUAGE="([^"]+)"/)?.[1] || '').toLowerCase();
              const ch = l.match(/CHANNELS="(\d+)"/)?.[1] || '';
              if (stereoOnly && (ch === '6' || /5\.1/i.test(nm))) return false;
              if (!langReq) return true;
              return nm === langReq || nm.startsWith(langReq + ' ') || (codeHint && lg === codeHint);
            });
            const chosenLine =
              pickLine(wantLang, true) ||
              pickLine(wantLang, false) ||
              pickLine('', true) ||
              audioLines[0];
            const uriM = chosenLine?.match(/URI="([^"]+)"/);
            if (uriM && uriM[1]) {
              hlsSource = uriM[1].startsWith('/') ? `${SERVER_ORIGIN}${uriM[1]}` : uriM[1];
              usedPureAudio = true;
            }
          }
        }
      } catch {}
      if (isStale()) return;
      const chls = new HlsCtor({
        startLevel: 0,
        capLevelToPlayerSize: false,
        maxBufferLength: 16,
        maxMaxBufferLength: 28,
        enableWorker: true,
        startFragPrefetch: true,
        abrEwmaDefaultEstimate: 500000,
        fragLoadingMaxRetry: 4,
      });
      this.compHls = chls;
      chls.loadSource(hlsSource);
      chls.attachMedia(compAv);
      chls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        if (isStale()) return;
        if (!usedPureAudio) {
          try {
            chls.startLevel = 0;
            chls.currentLevel = 0;
            chls.loadLevel = 0;
            chls.autoLevelCapping = 0;
          } catch {}
          const wantLang = String(this.audioKey || this.ctx?.preferredAudioKey || '').split(':')[0].trim().toLowerCase();
          if (wantLang && Array.isArray(chls.audioTracks) && chls.audioTracks.length > 1) {
            const codeHint = typeof LANG_CODES === 'object' && LANG_CODES[wantLang] ? LANG_CODES[wantLang].toLowerCase() : '';
            const matchTrack = (with51) => chls.audioTracks.findIndex((tr) => {
              const tn = String(tr.name || '').toLowerCase();
              const tl = String(tr.lang || '').toLowerCase();
              const is51 = /\(5\.1\)|\b5\.1\b/i.test(tn);
              if (!with51 && is51) return false;
              return tn === wantLang || tn.startsWith(wantLang + ' ') || (codeHint && tl === codeHint);
            });
            let tIdx = matchTrack(false);
            if (tIdx < 0) tIdx = matchTrack(true);
            if (tIdx >= 0 && chls.audioTrack !== tIdx) {
              try { chls.audioTrack = tIdx; } catch {}
            }
          }
        }
        syncSnap(!video.paused);
      });
      chls.on(HlsCtor.Events.ERROR, (_e, d) => { if (d?.fatal) onErrC(); });
    } else if (/\/api\/media\?m=([^&]+)/i.test(compStream.url || '')) {
      const mTok = String(compStream.url).match(/\/api\/media\?m=([^&]+)/i)?.[1];
      if (mTok) {
        this.cleanupCompAv();
        this.attachCompanionAv(video, { url: `${SERVER_ORIGIN}/api/audio?m=${mTok}&at=0`, type: 'audio', label: compStream.label || '' }, seqAtStart, null, video.currentTime || 0);
        return;
      }
      compAv.src = compStream.url;
      compAv.load();
    } else {
      compAv.src = compStream.url;
      compAv.load();
    }
  },

  toggleMute() {
    if (!this.video) return false;
    if (this.compAv) {
      this.userMuted = !this.userMuted;
      this.compAv.muted = this.userMuted;
      this.video.muted = true;
    } else {
      this.userMuted = !this.video.muted;
      this.video.muted = this.userMuted;
    }
    const muteBtn = this.el && $('#pmute', this.el);
    if (muteBtn) muteBtn.innerHTML = icon(this.userMuted ? 'mute' : 'volume');
    return this.userMuted;
  },

  setVolume(vol) {
    if (!this.video) return;
    const v = Math.max(0, Math.min(1, Number(vol) || 0));
    this.video.volume = v;
    this.userMuted = v === 0;
    if (this.compAv) {
      this.compAv.volume = v;
      this.compAv.muted = this.userMuted;
      this.video.muted = true;
    } else {
      this.video.muted = this.userMuted;
    }
    const muteBtn = this.el && $('#pmute', this.el);
    if (muteBtn) muteBtn.innerHTML = icon(this.userMuted ? 'mute' : 'volume');
  },

  async fallback() {
    if (!this.el || !this.video || !this.current) return;
    this.cleanupSwapVid?.();
    this.cleanupCompAv?.();
    clearTimeout(this.watchdogTimer);
    clearTimeout(this.stallTimer);
    this.el.classList.remove('is-buffering');
    const video = this.video;
    const failedStream = this.current;
    const failedH = failedStream.height || 1080;
    const time = video.currentTime > 3 ? video.currentTime : 0;
    const keep = time ? { time, playing: !video.paused, rate: video.playbackRate || 1, muted: this.compAv ? this.userMuted : video.muted } : null;

    this.badUrls = this.badUrls || new Set();
    if (failedStream?.url) this.badUrls.add(failedStream.url);
    this.fallbackCount = (this.fallbackCount || 0) + 1;
    if (this.fallbackCount > 4) {
      this.fail(
        'Unable to play this stream smoothly',
        'Checked multiple servers but playback stayed stalled on the current connection.',
        this.current?.url || '',
      );
      return;
    }

    const pickCandidate = (pool, minH = 0) => {
      const candidates = pool.filter(
        (s) => s && s.url && !this.badUrls.has(s.url) && !s.audioWarn && (s.height || 0) >= minH,
      );
      const anyPool = candidates.length
        ? candidates
        : pool.filter((s) => s && s.url && !this.badUrls.has(s.url) && (s.height || 0) >= minH);
      if (!anyPool.length) return null;
      anyPool.sort((a, b) => {
        const aDiffProv = a.provider !== failedStream.provider ? 1 : 0;
        const bDiffProv = b.provider !== failedStream.provider ? 1 : 0;
        if (aDiffProv !== bDiffProv) return bDiffProv - aDiffProv;
        const aSame = (a.height || 0) >= failedH ? 1 : 0;
        const bSame = (b.height || 0) >= failedH ? 1 : 0;
        if (aSame !== bSame) return bSame - aSame;
        const aOrig = !a.isMirror ? 1 : 0;
        const bOrig = !b.isMirror ? 1 : 0;
        if (aOrig !== bOrig) return bOrig - aOrig;
        return (b.height || 0) - (a.height || 0);
      });
      return anyPool[0];
    };

    const group = this.activeGroup();
    let next =
      pickCandidate((group && group.streams) || [], failedH) ||
      pickCandidate((group && group.streams) || [], 0) ||
      pickCandidate(this.streams || [], failedH) ||
      pickCandidate(this.streams || [], 0);

    /* Mint fresh signed URLs once if cached links timed out / expired — never re-add already failed URLs */
    if (!next && !this.triedForceRefresh) {
      this.triedForceRefresh = true;
      try {
        const fresh = await resolveStreams(this.ctx, { force: true, signal: this.loadCtrl?.signal });
        if (!this.el) return;
        const freshList = (fresh?.streams || []).filter((s) => s && s.url && !this.badUrls.has(s.url));
        if (freshList.length) {
          freshList.forEach((s) => {
            if (!this.streams.some((x) => x.url === s.url)) this.streams.push(s);
          });
          next = pickCandidate(freshList, failedH) || pickCandidate(freshList, 0);
        }
      } catch {
        /* continue to catalogue fallback */
      }
    }

    if (!next && !this.tried4kFallback && this.ctx?.type !== 'live' && typeof fetch4kStreamSources === 'function') {
      this.tried4kFallback = true;
      const extra4k = await fetch4kStreamSources(this.ctx, this.loadCtrl?.signal).catch(() => []);
      if (!this.el) return;
      (extra4k || []).forEach((s) => {
        if (s && s.url && !this.streams.some((x) => x.url === s.url)) this.streams.push(s);
      });
      next = pickCandidate(this.streams || []);
    }

    if (!next && !this.triedCatalogueFallback && isTitleReleased(this.ctx, this.ctx?.airDate)) {
      this.triedCatalogueFallback = true;
      const archive = await resolveFromCatalogue(this.ctx, this.loadCtrl?.signal);
      if (!this.el) return;
      archive.forEach((a) => {
        if (!this.streams.some((s) => s.url === a.url)) this.streams.push(a);
      });
      next = pickCandidate(this.streams || []);
    }

    if (next) {
      toast(`Switching server (${next.quality || 'HD'})...`);
      this.playStream(next, { keep });
      return;
    }

    this.fail(
      'Unable to play this stream',
      'All available primary and mirror servers timed out or rejected playback.',
      this.current?.url || '',
    );
  },

  fail(title, message, url, opts = {}) {
    const overlay = this.el && $('#poverlay', this.el);
    if (!overlay) return;
    const allowRetry = opts.allowRetry !== false;
    overlay.style.display = '';
    overlay.innerHTML = `<div class="player__overlay-inner">
      ${icon(allowRetry ? 'alert' : 'clock')}
      <h3>${esc(title)}</h3>
      <p>${esc(message)}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:6px">
        ${allowRetry ? `<button type="button" class="btn btn--primary btn--sm" id="pretry">${icon('refresh')} Retry</button>` : ''}
        ${url ? `<a class="btn btn--glass btn--sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('download')} Direct Link</a>` : ''}
        <button type="button" class="btn btn--glass btn--sm" id="pexit">Back</button>
      </div>
    </div>`;
    $('#pretry', overlay)?.addEventListener('click', () => {
      const ctx = this.ctx;
      this.close();
      Player.open(ctx);
    });
    $('#pexit', overlay)?.addEventListener('click', () => closePlayerUI());
    this.showControls(true);
  },

  hideOverlay() {
    const overlay = this.el && $('#poverlay', this.el);
    if (overlay) overlay.style.display = 'none';
  },

  async attachTracks(stream) {
    const video = this.video;
    if (!video) return;
    $$('track', video).forEach((t) => t.remove());
    this.subNodes.forEach((n) => {
      try {
        if (n.src && n.src.startsWith('blob:')) URL.revokeObjectURL(n.src);
      } catch {
        /* noop */
      }
    });
    this.subNodes = [];
    this.activeSubNode = null;
    Array.from(video.textTracks || []).forEach((tt) => {
      tt.mode = 'disabled';
    });

    const tracks = Array.isArray(stream?.tracks) ? stream.tracks : [];
    const btn = $('#psubs', this.el);
    if (!tracks.length) {
      if (btn) btn.style.opacity = '0.45';
      this.activeSub = 'off';
      return;
    }
    if (btn) btn.style.opacity = '1';

    /* Only keep subtitles active across quality/audio switches if user explicitly enabled one */
    if (typeof this.activeSub === 'number') {
      const want = this.activeSubMeta;
      let targetIdx = this.activeSub;
      if (want) {
        const byMatch = tracks.findIndex(
          (tr) =>
            (want.lang && String(tr.lang || '').toLowerCase() === String(want.lang).toLowerCase()) ||
            (want.label && String(tr.label || '').toLowerCase() === String(want.label).toLowerCase()),
        );
        if (byMatch >= 0) targetIdx = byMatch;
      }
      if (tracks[targetIdx]) {
        await this.applySubtitle(targetIdx);
        return;
      }
      this.activeSub = 'off';
    }
  },

  async applySubtitle(mode) {
    const video = this.video;
    if (!video) return;
    const seq = ++this.subSeq;
    Array.from(video.textTracks || []).forEach((tt) => {
      tt.mode = 'disabled';
    });
    $$('track[data-vc-sub]', video).forEach((node) => node.remove());
    this.subNodes.forEach((n) => {
      try {
        if (n.src && n.src.startsWith('blob:')) URL.revokeObjectURL(n.src);
      } catch {
        /* noop */
      }
    });
    this.subNodes = [];
    this.activeSubNode = null;

    if (mode === 'off') {
      this.activeSub = 'off';
      this.activeSubMeta = null;
      if (this.hls) {
        try { this.hls.subtitleTrack = -1; } catch {}
      }
      return;
    }

    const tracks = this.current?.tracks || [];
    const t = tracks[mode];
    if (!t || !t.url) {
      this.activeSub = 'off';
      this.activeSubMeta = null;
      toast('Selected subtitle is unavailable');
      return;
    }

    this.activeSub = mode;
    this.activeSubMeta = { label: t.label, lang: t.lang };
    const url = await subtitleUrl(t.url);
    if (seq !== this.subSeq || !this.video || !this.el) {
      if (url && url.startsWith('blob:')) {
        try { URL.revokeObjectURL(url); } catch {}
      }
      return;
    }
    if (!url) {
      this.activeSub = 'off';
      this.activeSubMeta = null;
      toast(`Unable to load ${t.label || 'subtitle'}`);
      return;
    }

    const track = document.createElement('track');
    track.setAttribute('data-vc-sub', String(mode));
    track.kind = 'subtitles';
    track.label = t.label || t.lang || `Subtitle ${mode + 1}`;
    track.srclang = String(t.lang || 'en').slice(0, 8);
    track.default = false;
    track.src = url;

    const activateOnlyThis = () => {
      if (!this.video || seq !== this.subSeq) return;
      Array.from(this.video.textTracks || []).forEach((tt) => {
        tt.mode = tt === track.track ? 'showing' : 'disabled';
      });
    };
    track.addEventListener('load', activateOnlyThis, { once: true });
    video.appendChild(track);
    this.subNodes.push(track);
    this.activeSubNode = track;
    activateOnlyThis();
    queueMicrotask(activateOnlyThis);
    toast(`Subtitles: ${track.label}`);
  },

  restore() {
    const ctx = this.ctx;
    const prog = Progress.get(ctx);
    const video = this.video;
    if (!video || !prog || !prog.t || prog.t < 10) return;
    if (prog.d && prog.t / prog.d > 0.96) return;
    const seek = () => {
      if (!this.video) return;
      try {
        this.video.currentTime = prog.t;
      } catch {
        /* noop */
      }
      this.flashResume(prog.t);
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata', seek, { once: true });
  },

  flashResume(t) {
    const chip = this.el && $('#presume', this.el);
    if (!chip) return;
    chip.style.display = '';
    $('span', chip).textContent = `Resumed from ${fmtClock(t)}`;
    setTimeout(() => {
      if (chip) chip.style.display = 'none';
    }, 3200);
  },

  saveProgress(force = false) {
    const video = this.video;
    const ctx = this.ctx;
    if (!video || !ctx || ctx.type === 'live') return;
    const t = video.currentTime;
    const d = video.duration;
    if (!Number.isFinite(t) || t < 3 || !Number.isFinite(d) || d <= 0) return;
    if (!force && t === this.lastSaved) return;
    this.lastSaved = t;
    Progress.set(ctx, {
      id: ctx.id,
      type: ctx.type,
      title: ctx.title,
      poster: ctx.poster || '',
      backdrop: ctx.backdrop || '',
      year: ctx.year || '',
      rating: ctx.rating || 0,
      season: ctx.season || 1,
      episode: ctx.episode || 1,
      audioKey: this.audioKey || ctx.preferredAudioKey || '',
      t,
      d,
    });
  },

  showControls(sticky = false) {
    const el = this.el;
    if (!el) return;
    el.classList.add('show-controls');
    if (this._syncTimeline) this._syncTimeline();
    clearTimeout(this.hideTimer);
    if (sticky || this.sheetOpen || (this.video && this.video.paused)) return;
    this.hideTimer = setTimeout(() => {
      if (!this.sheetOpen && this.video && !this.video.paused && this.el) {
        this.el.classList.remove('show-controls');
      }
    }, 3200);
  },

  toggleControls() {
    if (!this.el) return;
    if (this.sheetOpen) {
      this.closeSheet();
      return;
    }
    if (this.el.classList.contains('show-controls')) {
      clearTimeout(this.hideTimer);
      this.el.classList.remove('show-controls');
    } else {
      this.showControls();
    }
  },

  seekBy(delta) {
    const video = this.video;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + delta));
    this.showControls();
  },

  togglePlay() {
    const video = this.video;
    if (!video) return;
    if (video.paused) {
      AtmosAudio.resume();
      Promise.resolve(video.play()).catch(() => {});
    } else video.pause();
  },

  applyVideoTransform() {
    if (!this.el || !this.video) return;
    this.el.classList.toggle('is-cover', this.fitMode === 1);
    this.el.classList.toggle('is-original', this.fitMode === 2);
    this.video.style.transform = this.zoom !== 1 ? `scale(${this.zoom})` : '';
    this.video.style.filter = this.brightness !== 100 ? `brightness(${this.brightness}%)` : '';
  },

  openSheet(title, items, extraHtml = '') {
    const sheet = $('#psheet', this.el);
    const body = $('#psheetBody', this.el);
    if (!sheet || !body) return;
    $('#psheetTitle', this.el).textContent = title;
    body.innerHTML =
      items
        .map(
          (it, i) => `<button type="button" class="opt ${it.active ? 'is-active' : ''}" data-opt="${i}">
            <span>${esc(it.label)}${it.sub ? `<span class="opt__sub">${esc(it.sub)}</span>` : ''}</span>
            <span>${it.right ? esc(it.right) : ''}</span>
          </button>`,
        )
        .join('') + extraHtml;

    $$('[data-opt]', body).forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = items[Number(btn.dataset.opt)];
        if (item && item.keepOpen) {
          item.run();
          return;
        }
        this.closeSheet();
        if (item && item.run) item.run();
      });
    });
    this.sheetOpen = true;
    sheet.classList.add('is-open');
    this.showControls(true);
  },

  closeSheet() {
    const sheet = this.el && $('#psheet', this.el);
    if (sheet) sheet.classList.remove('is-open');
    this.sheetOpen = false;
    this.showControls();
  },

  updateQualityLabel() {
    const tag = this.el && $('#pqualityTag', this.el);
    const btn = this.el && $('#pquality', this.el);
    if (!btn || !this.current) return;
    const vw = Number(this.video?.videoWidth || 0);
    const vh = Number(this.video?.videoHeight || 0);
    const actualTag =
      vw >= 3200 || vh >= 1800
        ? '4K'
        : vw >= 1600 || vh >= 900
          ? '1080p'
          : vw >= 1000 || vh >= 600
            ? '720p'
            : vw >= 780 || vh >= 420
              ? '480p'
              : vh > 0 || vw > 0
                ? '360p'
                : '';
    if (actualTag && this.current.type !== 'embed') {
      const actualH = actualTag === '4K' ? 2160 : (parseInt(actualTag, 10) || 0);
      if (this.current.quality !== actualTag) {
        this.current.quality = actualTag;
        if (actualH) this.current.height = actualH;
        if (this.ctx?.id && typeof Quality?.setList === 'function') {
          if (actualTag !== '4K' && Quality.get(this.ctx.id) === '4K' && !(this.streams || []).some((s) => (s.height || 0) >= 2000)) {
            Quality.markNo4k?.(this.ctx.id, actualTag);
          }
          Quality.setList(this.ctx.id, normalizeQualityLabels(this.streams || []));
        }
      }
    }
    const label = actualTag || this.current.quality || (this.current.height ? `${this.current.height}p` : 'HD');
    const is4k = vw >= 3200 || vh >= 1800 || (!vh && !vw && ((this.current.height || 0) >= 2000 || /4k|uhd|2160/i.test(String(label))));
    if (tag) tag.textContent = is4k ? '4K' : String(label);
    btn.title = `Quality: ${is4k ? '4K' : label}`;
  },

  updateSoundLabel() {
    const btn = this.el && $('#psound', this.el);
    const tag = this.el && $('#psoundTag', this.el);
    if (!btn) return;
    const mode = AtmosAudio.getMode();
    if (tag) tag.textContent = mode === 'off' ? 'STD' : 'ATMOS';
    btn.classList.toggle('is-active', mode !== 'off');
    btn.title = `Sound: ${AtmosAudio.getModeLabel()}`;
  },

  updateAudioLabel() {
    const btn = this.el && $('#paudio', this.el);
    const tag = this.el && $('#paudioTag', this.el);
    if (!btn) return;
    const groups = this.audioMenu();
    const group = this.activeGroup();
    if (tag) tag.textContent = group ? langCode(group.lang) : 'AUD';
    btn.title = group ? `Audio: ${group.lang}` : 'Audio';
  },

  syncFullscreenIcon() {
    const el = this.el;
    if (!el) return;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement || el.classList.contains('is-fullscreen'));
    const btn = $('#pfull', el);
    if (btn) {
      btn.innerHTML = icon(isFs ? 'fullscreenExit' : 'fullscreen');
      btn.classList.toggle('is-active', isFs);
      btn.setAttribute('aria-label', isFs ? 'Exit fullscreen' : 'Fullscreen and Rotate');
      btn.title = isFs ? 'Exit Fullscreen' : 'Fullscreen';
    }
  },

  setLock(state) {
    const el = this.el;
    if (!el) return;
    this.locked = Boolean(state);
    el.classList.toggle('is-screen-locked', this.locked);
    const unlockBtn = $('#punlock', el);
    if (unlockBtn) unlockBtn.hidden = !this.locked;
    if (this.locked) {
      if (this.sheetOpen) this.closeSheet();
      el.classList.remove('show-controls');
      clearTimeout(this.hideTimer);
      toast('Screen locked');
    } else {
      this.showControls();
      toast('Screen unlocked');
    }
  },

  cycleFit() {
    this.fitMode = (this.fitMode + 1) % 3;
    this.applyVideoTransform();
    const names = ['Fit to Screen', 'Fill Screen (Cover)', 'Original Size'];
    this.brandFlash(names[this.fitMode], 'Aspect Mode');
  },

  bind() {
    const el = this.el;
    const video = this.video;
    const stage = $('#pstage', el);

    $('#pback', el).addEventListener('click', (ev) => {
      ev.stopPropagation();
      minimizePlayerUI();
    });
    $('#pcloseFull', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closePlayerUI();
    });
    $('#pminiExpand', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.expand();
    });
    $('#pminiClose', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closePlayerUI();
    });
    $('#pminiPlay', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.togglePlay();
    });
    stage.addEventListener('click', (ev) => {
      if (this.mini && !ev.target.closest('.pmini__btn, .pchrome, .pcbtn')) {
        this.expand();
      }
    });

    $('#pplay', el).addEventListener('click', () => this.togglePlay());
    $('#pplayCenter', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.togglePlay();
    });
    $('#prw', el).addEventListener('click', () => this.seekBy(-10));
    $('#pff', el).addEventListener('click', () => this.seekBy(10));
    $('#prwCenter', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.seekBy(-10);
    });
    $('#pffCenter', el)?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.seekBy(10);
    });
    $('#plock', el)?.addEventListener('click', () => this.setLock(true));
    $('#punlock', el)?.addEventListener('click', () => this.setLock(false));
    $('#pfit', el)?.addEventListener('click', () => this.cycleFit());
    $('#pnext', el)?.addEventListener('click', () => this.playNext());
    $('#pserver', el)?.addEventListener('click', () => this.serverSheet());
    $('#psettings', el).addEventListener('click', () => this.settingsSheet());

    /* Desktop Volume & PiP */
    const muteBtn = $('#pmute', el);
    const volSlider = $('#pvol', el);
    muteBtn?.addEventListener('click', () => { this.toggleMute(); });
    volSlider?.addEventListener('input', () => { this.setVolume(volSlider.value); });
    $('#ppip', el)?.addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else if (document.pictureInPictureEnabled && video.requestPictureInPicture) await video.requestPictureInPicture();
        else toast('Picture-in-Picture unavailable on this browser');
      } catch {
        toast('Picture-in-Picture unavailable');
      }
    });

    /* Double-tap seek & tap controls */
    const tap = $('#ptap', el);
    let tapTimer = null;
    let lastZone = '';
    let lastAt = 0;
    tap.addEventListener('click', (ev) => {
      if (this.locked) {
        const u = $('#punlock', el);
        if (u) {
          u.classList.add('is-pulse');
          setTimeout(() => u.classList.remove('is-pulse'), 450);
        }
        return;
      }
      const rect = tap.getBoundingClientRect();
      const rot = el.classList.contains('is-rotated-fs');
      const span = rot ? rect.height : rect.width;
      const pos = rot ? ev.clientY - rect.top : ev.clientX - rect.left;
      const zone = pos < span * 0.3 ? 'l' : pos > span * 0.7 ? 'r' : 'c';
      const now = Date.now();
      if (zone !== 'c' && zone === lastZone && now - lastAt < 340) {
        clearTimeout(tapTimer);
        this.seekBy(zone === 'l' ? -10 : 10);
        const zn = $(zone === 'l' ? '#pzl' : '#pzr', el);
        zn.classList.remove('is-flash');
        void zn.offsetWidth;
        zn.classList.add('is-flash');
        haptic();
        lastZone = '';
        return;
      }
      lastZone = zone;
      lastAt = now;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => this.toggleControls(), zone === 'c' ? 180 : 320);
    });

    /* Seek Progress Bar */
    const bar = $('#pbar', el);
    let dragging = false;
    const ratioFrom = (ev) => {
      const rect = bar.getBoundingClientRect();
      const p = ev.touches ? ev.touches[0] : ev;
      if (el.classList.contains('is-rotated-fs')) {
        return Math.min(1, Math.max(0, (p.clientY - rect.top) / (rect.height || 1)));
      }
      return Math.min(1, Math.max(0, (p.clientX - rect.left) / (rect.width || 1)));
    };
    const preview = (ratio) => {
      const d = video.duration || 0;
      $('#pbubble', el).textContent = fmtClock(ratio * d);
      $('#pbubble', el).style.left = `${ratio * 100}%`;
      $('#pthumb', el).style.left = `${ratio * 100}%`;
      $('#pplayed', el).style.width = `${ratio * 100}%`;
    };
    bar.addEventListener('pointerdown', (ev) => {
      if (!video.duration || this.locked) return;
      dragging = true;
      bar.classList.add('is-drag');
      this.showControls(true);
      preview(ratioFrom(ev));
      ev.preventDefault();
    });
    bar.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      preview(ratioFrom(ev));
      ev.preventDefault();
    });
    this.pointerUpHandler = (ev) => {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove('is-drag');
      const ratio = ratioFrom(ev);
      if (video.duration) video.currentTime = ratio * video.duration;
      this.showControls();
    };
    window.addEventListener('pointerup', this.pointerUpHandler);
    bar.addEventListener('mousemove', (ev) => {
      if (dragging || !video.duration) return;
      const ratio = ratioFrom(ev);
      $('#pbubble', el).textContent = fmtClock(ratio * video.duration);
      $('#pbubble', el).style.left = `${ratio * 100}%`;
    });

    /* Quick Settings Buttons */
    $('#pquality', el).addEventListener('click', () => this.qualitySheet());
    $('#psubs', el).addEventListener('click', () => this.subSheet());
    $('#paudio', el).addEventListener('click', () => this.audioSheet());
    $('#psound', el)?.addEventListener('click', () => {
      AtmosAudio.resume();
      this.soundSheet();
    });
    $('#pfull', el).addEventListener('click', () => toggleFullscreen(el, stage));
    $('#psheetClose', el).addEventListener('click', () => this.closeSheet());
    this.updateSoundLabel();
    try {
      video.textTracks?.addEventListener?.('addtrack', (ev) => {
        if (!this.el || !ev?.track) return;
        const allowed = ev.track === this.activeSubNode?.track;
        if (this.activeSub === 'off' || !allowed) ev.track.mode = 'disabled';
      });
    } catch {
      /* ignore */
    }

    /* Sync Player cleanly to mobile visualViewport & handle CSS rotated landscape fallback */
    const syncViewport = () => {
      if (!this.el) return;
      if (this.mini) {
        this.el.classList.remove('is-rotated-fs');
        this.el.style.removeProperty('--fs-w');
        this.el.style.removeProperty('--fs-h');
        this.el.style.height = '';
        this.el.style.top = '';
        return;
      }
      const vv = window.visualViewport;
      const vw = vv ? vv.width : window.innerWidth;
      const vh = vv ? vv.height : window.innerHeight;
      const isFs = this.el.classList.contains('is-fullscreen');
      if (isFs && vh > vw && vw > 120) {
        this.el.classList.add('is-rotated-fs');
        this.el.style.setProperty('--fs-w', `${Math.round(vh)}px`);
        this.el.style.setProperty('--fs-h', `${Math.round(vw)}px`);
        this.el.style.top = '';
        this.el.style.height = '';
        return;
      }
      this.el.classList.remove('is-rotated-fs');
      this.el.style.removeProperty('--fs-w');
      this.el.style.removeProperty('--fs-h');
      const inNativeFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (inNativeFs) {
        this.el.style.top = '';
        this.el.style.height = '';
        return;
      }
      this.el.style.top = vv && vv.offsetTop ? `${Math.round(vv.offsetTop)}px` : '';
      if (vh > 180) this.el.style.height = `${Math.round(vh)}px`;
    };
    this.vpHandler = syncViewport;
    syncViewport();
    window.addEventListener('resize', this.vpHandler, { passive: true });
    window.addEventListener('orientationchange', this.vpHandler, { passive: true });
    window.visualViewport?.addEventListener('resize', this.vpHandler, { passive: true });
    window.visualViewport?.addEventListener('scroll', this.vpHandler, { passive: true });

    /* Sync symbol + landscape orientation on browser fullscreenchange */
    this.fsHandler = () => {
      const nativeFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      el.classList.toggle('is-fullscreen', nativeFs);
      if (!nativeFs) {
        el.classList.remove('is-rotated-fs');
        try {
          screen.orientation?.unlock?.();
        } catch {
          /* noop */
        }
      }
      syncViewport();
      this.syncFullscreenIcon();
    };
    document.addEventListener('fullscreenchange', this.fsHandler);
    document.addEventListener('webkitfullscreenchange', this.fsHandler);

    const playedEl = $('#pplayed', el);
    const thumbEl = $('#pthumb', el);
    const bufEl = $('#pbuf', el);
    const timeEl = $('#ptime', el);
    const timeMobEl = $('#ptimeMob', el);
    const playBtn = $('#pplay', el);
    const playCenterBtn = $('#pplayCenter', el);
    const miniPlayBtn = $('#pminiPlay', el);
    let lastPlayState = null;
    let lastPct = -1;
    let lastBufPct = -1;
    let lastClockKey = '';
    let lastUpNextCheck = 0;

    const syncTimeline = (force = false) => {
      if (!this.el || !this.video || dragging) return;
      if (!force && !el.classList.contains('show-controls')) return;
      const d = video.duration || 0;
      const ct = video.currentTime || 0;
      const pct = d ? Math.round((ct / d) * 1000) / 10 : 0;
      if (force || pct !== lastPct) {
        lastPct = pct;
        if (playedEl) playedEl.style.width = `${pct}%`;
        if (thumbEl) thumbEl.style.left = `${pct}%`;
      }
      const clockKey = `${Math.floor(ct)}/${Math.floor(d)}`;
      if (force || clockKey !== lastClockKey) {
        lastClockKey = clockKey;
        const clockHtml = `<b>${fmtClock(ct)}</b> / ${fmtClock(d)}`;
        if (timeEl) timeEl.innerHTML = clockHtml;
        if (timeMobEl) timeMobEl.innerHTML = clockHtml;
      }
      if (bufEl && d && video.buffered.length) {
        const end = video.buffered.end(video.buffered.length - 1);
        const bufPct = Math.round((end / d) * 1000) / 10;
        if (force || bufPct !== lastBufPct) {
          lastBufPct = bufPct;
          bufEl.style.width = `${bufPct}%`;
        }
      }
    };
    this._syncTimeline = () => syncTimeline(true);

    const syncPlayIcons = (playing) => {
      if (lastPlayState === playing) return;
      lastPlayState = playing;
      const html = icon(playing ? 'pause' : 'play');
      if (playBtn) playBtn.innerHTML = html;
      if (playCenterBtn) playCenterBtn.innerHTML = html;
      if (miniPlayBtn) miniPlayBtn.innerHTML = html;
    };

    const clearStall = () => {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
      this.stallStartedAt = 0;
      el.classList.remove('is-buffering');
    };

    const recoverOrFallback = () => {
      if (this.hls && !this.hlsSoftRecovered) {
        this.hlsSoftRecovered = true;
        this.stallStartedAt = Date.now();
        this.ignoreStallUntil = Date.now() + 4000;
        try { this.hls.startLoad(); } catch {}
        return;
      }
      this.fallback();
    };

    const armStallWatchdog = () => {
      if (!this.el || video.paused || video.ended) return;
      el.classList.add('is-buffering');
      const now = Date.now();
      const activeStream = this.current;
      const is4kCur = (activeStream?.height || 0) >= 2000 || /4k|2160/i.test(String(activeStream?.quality || ''));
      const stallLimitMs = is4kCur ? 24000 : 20000;
      if (now >= (this.ignoreStallUntil || 0) && !this.stallStartedAt) {
        this.stallStartedAt = now;
      }
      if (this.stallTimer) return;
      const stuckAt = video.currentTime;
      this.stallTimer = setTimeout(() => {
        this.stallTimer = null;
        if (!this.el || !this.video || this.current !== activeStream || video.paused) return;
        if (Math.abs(video.currentTime - stuckAt) < 0.35 && video.readyState < 3) {
          recoverOrFallback();
        }
      }, stallLimitMs);
    };

    clearInterval(this.bufHealthTimer);
    this.bufHealthTimer = setInterval(() => {
      if (!this.el || !this.video || video.paused || video.ended || dragging) return;
      AtmosAudio.resume();
      const now = Date.now();
      const ct = video.currentTime || 0;
      if (this.lastCheckedPos < 0 || Math.abs(ct - this.lastCheckedPos) >= 0.08) {
        this.lastCheckedPos = ct;
        this.lastPosAdvancedAt = now;
        this.stallStartedAt = 0;
        return;
      }
      if (now < (this.ignoreStallUntil || 0)) return;
      if (video.readyState < 3) {
        armStallWatchdog();
      }
      const is4kCur = (this.current?.height || 0) >= 2000 || /4k|2160/i.test(String(this.current?.quality || ''));
      const stallLimitMs = is4kCur ? 24000 : 20000;
      if (this.stallStartedAt && now - this.stallStartedAt >= stallLimitMs) {
        this.stallStartedAt = 0;
        clearTimeout(this.stallTimer);
        this.stallTimer = null;
        recoverOrFallback();
      }
    }, 1000);

    /* Single Video Event Pipeline */
    video.addEventListener('playing', () => {
      clearTimeout(this.watchdogTimer);
      clearStall();
      this.lastPosAdvancedAt = Date.now();
      this.hideOverlay();
    });
    video.addEventListener('canplay', () => {
      clearStall();
    });
    video.addEventListener('seeking', () => {
      this.stallStartedAt = 0;
      this.ignoreStallUntil = Date.now() + 2500;
    });
    video.addEventListener('seeked', () => {
      this.stallStartedAt = 0;
      this.lastCheckedPos = video.currentTime || 0;
      this.lastPosAdvancedAt = Date.now();
      this.ignoreStallUntil = Date.now() + 2000;
      syncTimeline(true);
    });
    video.addEventListener('waiting', armStallWatchdog);
    video.addEventListener('stalled', armStallWatchdog);
    video.addEventListener('play', () => {
      AtmosAudio.resume();
      syncPlayIcons(true);
      this.lastPosAdvancedAt = Date.now();
      this.showControls();
    });
    video.addEventListener('pause', () => {
      this.stallStartedAt = 0;
      clearStall();
      syncPlayIcons(false);
      this.showControls(true);
      this.saveProgress(true);
    });
    video.addEventListener('timeupdate', () => {
      if (!el.classList.contains('is-buffering') || video.readyState >= 3) clearStall();
      syncTimeline(false);
      const now = Date.now();
      if (now - lastUpNextCheck >= 1000) {
        lastUpNextCheck = now;
        this.maybeUpNext();
      }
    });
    video.addEventListener('progress', () => {
      if (!el.classList.contains('show-controls') || !bufEl || !video.duration || !video.buffered.length) return;
      const end = video.buffered.end(video.buffered.length - 1);
      const bufPct = Math.round((end / video.duration) * 1000) / 10;
      if (bufPct !== lastBufPct) {
        lastBufPct = bufPct;
        bufEl.style.width = `${bufPct}%`;
      }
    });
    video.addEventListener('ended', () => {
      clearStall();
      this.saveProgress(true);
      if (this.ctx && this.ctx.type === 'tv' && Prefs.get().autoplayNext !== false) this.playNext();
      else this.showControls(true);
    });
    video.addEventListener('error', () => {
      clearStall();
      if (this.hls) return;
      const errCode = video.error?.code || 0;
      const cur = this.current;
      if (errCode === 2 && cur && this.mp4NetRetries < 2) {
        this.mp4NetRetries += 1;
        const resumeT = video.currentTime > 2 ? video.currentTime : 0;
        const wasPlaying = !video.paused;
        setTimeout(() => {
          if (!this.el || !this.video || this.current !== cur) return;
          this.video.load();
          if (resumeT) {
            this.video.addEventListener('loadedmetadata', () => { try { this.video.currentTime = resumeT; } catch {} }, { once: true });
          }
          if (wasPlaying) Promise.resolve(this.video.play()).catch(() => {});
        }, 350);
        return;
      }
      this.fallback();
    });

    this.visHandler = () => {
      if (document.hidden) this.saveProgress(true);
    };
    document.addEventListener('visibilitychange', this.visHandler);

    this.keyHandler = (ev) => {
      if (!this.el) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      const k = ev.key;
      if (k === 'Escape') {
        if (!this.mini) minimizePlayerUI();
      } else if (k === ' ' || k === 'k') {
        ev.preventDefault();
        this.togglePlay();
      } else if (k === 'ArrowRight') this.seekBy(10);
      else if (k === 'ArrowLeft') this.seekBy(-10);
      else if (k === 'f') toggleFullscreen(el, stage);
      else if (k === 'm') {
        const isM = this.toggleMute();
        toast(isM ? 'Muted' : 'Sound on');
      }
    };
    document.addEventListener('keydown', this.keyHandler);
    this.showControls();
  },

  settingsSheet() {
    const group = this.activeGroup();
    const audioName = group ? (group.region ? `${group.lang} (${group.region})` : group.lang) : 'Original';
    const subCount = (this.current?.tracks || []).length;
    const subLabel = this.activeSub === 'off' ? 'Off' : this.current?.tracks?.[this.activeSub]?.label || (subCount ? 'On' : 'Unavailable');
    const curQual = this.current?.quality || 'Auto';
    const has4kOpt = (this.streams || []).some((s) => s && !s.isMirror && ((s.height || 0) >= 2000 || /4k|2160/i.test(String(s.quality || ''))));
    const on4k = (this.current?.height || 0) >= 2000 || /4k|2160/i.test(curQual);
    const qualLabel = !on4k && has4kOpt ? `${curQual} (4K Ready)` : curQual;
    const fitNames = ['Contain (Fit)', 'Cover (Fill)', 'Original'];
    const rate = this.video?.playbackRate || 1;

    this.openSheet(
      'Playback Settings',
      [
        { label: 'Server / Source', right: `${this.current?.provider || 'Primary'} ›`, keepOpen: true, run: () => this.serverSheet() },
        { label: 'Audio Track', right: `${audioName} ›`, keepOpen: true, run: () => this.audioSheet() },
        { label: 'Dolby Atmos Sound', right: `${AtmosAudio.getModeLabel()} ›`, keepOpen: true, run: () => this.soundSheet() },
        { label: 'Subtitles', right: `${subLabel} ›`, keepOpen: true, run: () => this.subSheet() },
        { label: 'Video Quality', right: `${qualLabel} ›`, keepOpen: true, run: () => this.qualitySheet() },
        { label: 'Playback Speed', right: `${rate === 1 ? 'Normal' : rate + 'x'} ›`, keepOpen: true, run: () => this.speedSheet() },
        { label: 'Screen Fit', right: `${fitNames[this.fitMode]} ›`, keepOpen: true, run: () => this.fitSheet() },
        { label: 'Zoom Level', right: `${this.zoom}x ›`, keepOpen: true, run: () => this.zoomSheet() },
        ...(this.ctx && this.ctx.type !== 'live'
          ? [{ label: 'Download Options', right: 'MP4 ›', run: () => openDownloadModal(this.ctx, this.streams) }]
          : []),
        ...(this.current?.url
          ? [
              {
                label: 'Open in Any Player (MX / Nova / VLC)',
                right: 'Chooser ›',
                run: () => {
                  try { this.video?.pause(); } catch {}
                  openExternalVlc(this.current, this.ctx?.title || '', true);
                },
              },
              {
                label: 'Open in VLC Player',
                right: 'External ›',
                run: () => {
                  try { this.video?.pause(); } catch {}
                  openExternalVlc(this.current, this.ctx?.title || '', false);
                },
              },
            ]
          : []),
      ],
      `<div class="sheet__slider-row">
        <span style="font-size:12.5px;font-weight:600;color:var(--txt-2)">Brightness <b id="pbrightVal" style="color:#fff">${this.brightness}%</b></span>
        <input type="range" id="pbrightRange" min="60" max="200" step="5" value="${this.brightness}" aria-label="Video brightness" />
      </div>`,
    );

    const slider = $('#pbrightRange', this.el);
    slider?.addEventListener('input', () => {
      this.brightness = Number(slider.value);
      const val = $('#pbrightVal', this.el);
      if (val) val.textContent = `${this.brightness}%`;
      this.applyVideoTransform();
    });
  },

  async refreshStreamsFromServer() {
    if (!this.ctx || this.ctx.type === 'live') return;
    toast('Fetching fresh backup mirrors...');
    try {
      const res = await resolveStreams(this.ctx, { force: true, signal: this.loadCtrl?.signal });
      if (res?.streams?.length) {
        this.streams = res.streams;
        const pick = this.pickInitialStream(res.streams);
        if (pick) {
          this.switchStream(pick, 'Fresh Server Ready', pick.quality || 'HD');
          return;
        }
      }
      toast('No additional mirrors available right now');
    } catch {
      toast('Could not refresh streams right now');
    }
  },

  serverSheet() {
    if (this.ctx?.type === 'live') {
      const liveItems = (this.streams || []).map((s, idx) => ({
        label: s.quality || `Feed ${idx + 1}`,
        sub: s.provider || 'Live TV',
        active: Boolean(this.current && this.current.url === s.url),
        run: () => this.switchStream(s, `Feed ${idx + 1}`, 'Live'),
      }));
      this.openSheet('Live Feeds', liveItems.length ? liveItems : [{ label: 'Primary Live Feed', active: true, run: () => {} }]);
      return;
    }
    const items = [];
    const seen = new Set();
    (this.streams || []).forEach((s) => {
      const prov = s.provider || 'VIVEK Stream';
      const lbl = `${prov} · ${s.quality || 'HD'}${s.label && s.label !== 'Original' ? ` (${s.label.replace(/^Audio\s*-\s*/i, '')})` : ''}`;
      if (seen.has(s.url)) return;
      seen.add(s.url);
      items.push({
        label: lbl,
        sub: s.type === 'hls' ? 'Adaptive HLS' : 'Direct Fast Stream',
        active: Boolean(this.current && this.current.url === s.url),
        run: () => this.switchStream(s, `Server: ${prov}`, s.quality || ''),
      });
    });
    items.push({
      label: 'Refresh / Try Cloud R2 Backup',
      sub: 'Force fresh multi-source lookup',
      active: false,
      run: () => this.refreshStreamsFromServer(),
    });
    this.openSheet('Stream Servers & Mirrors', items);
  },

  qualitySheet() {
    const group = this.activeGroup();
    const activeLangWord = String(group?.lang || '').split(/[\s(/]/)[0].toLowerCase();
    const byQuality = new Map();
    const qRank = (s, langMatches) => {
      const isHls = s.type === 'hls' || /\.m3u8(\?|$)/i.test(s.url || '') || /\/api\/hls\?/i.test(s.url || '');
      const isMkv = /\.mkv(?:\?|$)/i.test(s.url || '');
      return (langMatches ? 500 : 0) + (s.audioWarn ? -250 : 250) + (s.isMirror ? -100 : 100) + (isHls ? 60 : isMkv ? -20 : 40);
    };
    const pushQ = (s, fromOtherGroup = false) => {
      if (!s || !s.url) return;
      const h = Number(s.height) || 0;
      const is4k = h >= 2000 || /4k|2160/i.test(String(s.quality || ''));
      const qKey = is4k ? '4K' : (h ? `${h}p` : String(s.quality || 'HD'));
      const langMatches = Boolean(activeLangWord && String(s.label || '').toLowerCase().includes(activeLangWord));
      const rank = qRank(s, langMatches);
      const prev = byQuality.get(qKey);
      if (!prev || rank > prev.rank) {
        byQuality.set(qKey, { stream: s, qKey, is4k, h: is4k ? 2160 : h, fromOtherGroup, langMatches, rank });
      }
    };
    const groupList = (group ? group.streams : [...this.streams]).filter((s) => s && s.url);
    groupList.sort((a, b) => (b.height || 0) - (a.height || 0)).forEach((s) => pushQ(s, false));

    /* Only show 4K Ultra HD in Video Quality menu when a verified 4K stream resolved */
    const all4k = (this.streams || [])
      .filter((s) => s && s.url && !s.isMirror && ((s.height || 0) >= 2000 || /4k|2160/i.test(String(s.quality || ''))))
      .sort((a, b) => (a.audioWarn ? 1 : 0) - (b.audioWarn ? 1 : 0));
    if (all4k.length && !byQuality.has('4K')) {
      const lang4k = all4k.find((s) => activeLangWord && String(s.label || '').toLowerCase().includes(activeLangWord)) || all4k[0];
      pushQ(lang4k, true);
    }

    const canOpenAndroidExt = Boolean(NATIVE || /Android/i.test(navigator.userAgent || ''));
    const list = [...byQuality.values()].sort((a, b) => b.h - a.h);
    const items = [];
    list.forEach(({ stream: s, qKey, is4k, fromOtherGroup }) => {
      const label = is4k ? '4K (2160p UHD)' : (s.quality || qKey);
      const langNote = s.label && s.label !== 'Original' ? s.label.replace(/^Audio\s*-\s*/i, '') : (group?.lang || '');
      const sub = is4k
        ? `Ultra HD · Plays in-app${langNote ? ` (${langNote})` : ''}`
        : fromOtherGroup
          ? `HD · ${s.label || 'Cloud'}`
          : `${s.type === 'hls' ? 'Adaptive HLS' : 'Direct Stream'}${group?.lang ? ` · ${group.lang}` : ''}`;
      items.push({
        label,
        sub,
        active: Boolean(this.current && (this.current.url === s.url || (is4k && /4k|2160/i.test(String(this.current.quality || ''))))),
        run: () => {
          this.switchStream(s, `Quality: ${label}`, '', { preserveAudio: true, lockQuality: true });
        },
      });
      if (is4k && canOpenAndroidExt && s.type !== 'embed') {
        items.push({
          label: '4K · Open in Any Player',
          sub: `MX Player / VLC / Nova / MPV${langNote ? ` (${langNote})` : ''}`,
          active: false,
          run: () => {
            try { this.video?.pause(); } catch {}
            toast('Choose any player to play 4K...');
            openExternalVlc(s, this.ctx?.title || '', true);
          },
        });
      }
    });
    if (!items.length) items.push({ label: 'Standard Stream', active: true, run: () => {} });
    this.openSheet('Video Quality', items);
  },

  subSheet() {
    const tracks = this.current?.tracks || [];
    const items = [{ label: 'Off', active: this.activeSub === 'off', run: () => this.applySubtitle('off') }];
    const indexed = [];
    const seen = new Set();
    tracks.forEach((t, i) => {
      if (!t || !t.url) return;
      const lbl = t.label || t.lang || `Subtitle ${i + 1}`;
      const k = `${String(t.lang || '').toLowerCase()}|${lbl.toLowerCase()}`;
      if (seen.has(k)) return;
      seen.add(k);
      const priority = /^en/i.test(String(t.lang || '')) || /\benglish\b/i.test(lbl)
        ? 0
        : /^(te|hi|ta|ml|kn)\b/i.test(String(t.lang || '')) || /\b(telugu|hindi|tamil|malayalam|kannada)\b/i.test(lbl)
          ? 1
          : 2;
      indexed.push({ i, lbl, priority });
    });
    indexed.sort((a, b) => a.priority - b.priority || a.i - b.i);
    indexed.forEach(({ i, lbl }) => {
      items.push({
        label: lbl,
        active: this.activeSub === i,
        run: () => this.applySubtitle(i),
      });
    });
    if (!tracks.length) items.push({ label: 'No subtitles available', active: false, run: () => {} });
    this.openSheet('Subtitles', items);
  },

  audioSheet() {
    const groups = this.audioMenu();
    const current = this.activeGroup();
    const curIs4k = (this.current?.height || 0) >= 2000 || /4k|2160/i.test(String(this.current?.quality || ''));
    const curIsHls = Boolean(this.hls && Array.isArray(this.hls.audioTracks) && this.hls.audioTracks.length > 1);
    const items = groups.map((g) => {
      const best = g.streams[0] || {};
      return {
        label: g.region ? `${g.lang} (${g.region})` : g.lang,
        sub: `${[...new Set(g.streams.map((s) => s.quality).filter(Boolean))].join(', ') || 'Stream'}${best.height ? ` · up to ${best.height}p` : ''}`,
        active: Boolean(current && g.key === current.key),
        run: () => {
          const wantKey = String(g.key || '').split(':')[0].trim().toLowerCase();
          /* 1) Zero-reload in-place HLS audio track switch if active HLS already carries this language */
          if (curIsHls && wantKey) {
            const codeHint = typeof LANG_CODES === 'object' && LANG_CODES[wantKey] ? LANG_CODES[wantKey].toLowerCase() : '';
            const findHlsIdx = (with51) => this.hls.audioTracks.findIndex((tr) => {
              const tn = String(tr.name || '').toLowerCase();
              const tl = String(tr.lang || '').toLowerCase();
              if (!with51 && /\(5\.1\)|\b5\.1\b/i.test(tn)) return false;
              return tn === wantKey || tn.startsWith(wantKey + ' ') || (codeHint && tl === codeHint);
            });
            let hIdx = findHlsIdx(false);
            if (hIdx < 0) hIdx = findHlsIdx(true);
            if (hIdx >= 0) {
              try { this.hls.audioTrack = hIdx; } catch {}
              this.audioKey = g.key;
              this.updateAudioLabel();
              this.saveProgress(true);
              this.brandFlash(`Audio: ${g.lang}`, this.current?.quality || 'HLS');
              return;
            }
          }
          /* 2) Keep 4K video playing smoothly & swap companion <audio> track when a matching companion exists */
          if (curIs4k && this.compAv && this.video) {
            const compForLang = this.pickCompanionAacStream(this.current, g.key);
            if (compForLang && (audioInfo(compForLang, this.ctx).key === g.key || String(compForLang.label || '').toLowerCase().includes(wantKey))) {
              this.audioKey = g.key;
              this.cleanupCompAv?.();
              this.mountCompAudio(this.video, compForLang, Math.floor(this.video.currentTime || 0));
              this.updateAudioLabel();
              this.saveProgress(true);
              this.brandFlash(`Audio: ${g.lang}`, '4K Ultra HD');
              return;
            }
          }
          const target = closestQuality(g, this.current?.height || 1080);
          if (!target) return;
          this.audioKey = g.key;
          this.switchStream(target, `Audio: ${g.lang}`, target.quality || '');
          this.saveProgress(true);
        },
      };
    });

    const hlsTracks = (this.hls && this.hls.audioTracks) || [];
    if (hlsTracks.length > 1 && groups.length <= 1) {
      hlsTracks.forEach((t, i) => {
        items.push({
          label: t.name || t.lang || `Track ${i + 1}`,
          sub: 'HLS audio track',
          active: this.hls.audioTrack === i,
          run: () => {
            this.hls.audioTrack = i;
            const tName = String(t.name || t.lang || '').replace(/\([^)]*\)/g, '').trim();
            if (tName) this.audioKey = tName.toLowerCase();
            this.updateAudioLabel();
            this.saveProgress(true);
            this.brandFlash(`Audio: ${t.name || t.lang}`, 'HLS Audio Track');
          },
        });
      });
    }

    if (!items.length) items.push({ label: 'Original Audio', sub: 'Single audio source for this title', active: true, run: () => {} });
    this.openSheet(`Audio (${items.length})`, items);
  },

  speedSheet() {
    const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
    this.openSheet(
      'Playback Speed',
      rates.map((r) => ({
        label: r === 1 ? 'Normal (1x)' : `${r}x`,
        active: this.video && this.video.playbackRate === r,
        run: () => {
          if (this.video) this.video.playbackRate = r;
        },
      })),
    );
  },

  fitSheet() {
    const modes = ['Contain (Fit to Screen)', 'Cover (Fill Screen)', 'Original Size'];
    this.openSheet(
      'Screen Fit',
      modes.map((label, idx) => ({
        label,
        active: this.fitMode === idx,
        run: () => {
          this.fitMode = idx;
          this.applyVideoTransform();
          toast(label);
        },
      })),
    );
  },

  zoomSheet() {
    const levels = [1, 1.25, 1.5, 2];
    this.openSheet(
      'Zoom Level',
      levels.map((z) => ({
        label: `${z}x`,
        active: this.zoom === z,
        run: () => {
          this.zoom = z;
          this.applyVideoTransform();
          toast(`Zoom ${z}x`);
        },
      })),
    );
  },

  soundSheet() {
    const curMode = AtmosAudio.getMode();
    this.openSheet(
      'Dolby Atmos Sound Engine',
      ATMOS_PROFILES.map((p) => ({
        label: p.label,
        sub: p.desc,
        right: p.gainPct,
        active: curMode === p.id,
        run: () => {
          AtmosAudio.setMode(p.id);
          this.updateSoundLabel?.();
          this.brandFlash(p.label, 'Spatial Audio Active');
        },
      })),
    );
  },

  async playNext() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.type === 'live') {
      const list = await safe(loadLiveChannels());
      if (!Array.isArray(list) || !list.length) return;
      const curIdx = list.findIndex((c) => c.id === ctx.id);
      const nextCh = list[(curIdx + 1) % list.length];
      if (nextCh) startLivePlayback(nextCh.id);
      return;
    }
    if (ctx.type !== 'tv') return;
    openPlayer({ ...ctx, episode: (ctx.episode || 1) + 1, episodeTitle: '', airDate: '' }, { push: false });
  },

  maybeUpNext() {
    const ctx = this.ctx;
    const video = this.video;
    if (!ctx || ctx.type !== 'tv' || !video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    if (video.currentTime < video.duration - 45 || $('#pupnext', this.el)) return;
    const box = document.createElement('div');
    box.className = 'upnext';
    box.id = 'pupnext';
    box.innerHTML = `
      ${ctx.backdrop ? `<img src="${img(ctx.backdrop, 'w300')}" alt="" referrerpolicy="origin" />` : ''}
      <div class="upnext__body">
        <span class="upnext__label">Up Next</span>
        <span class="upnext__name">Episode ${(ctx.episode || 1) + 1}</span>
        <button type="button" class="upnext__go" id="upnextGo">Play Now</button>
      </div>`;
    $('#pstage', this.el).appendChild(box);
    $('#upnextGo', box).addEventListener('click', () => this.playNext());
  },
};

function toggleFullscreen(el, stage) {
  const doc = document;
  const target = el || stage;
  const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
  const active = Boolean(fsEl || target?.classList?.contains('is-fullscreen'));

  if (active) {
    target?.classList?.remove('is-fullscreen', 'is-rotated-fs');
    if (fsEl) {
      (doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc)?.catch?.(() => {});
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* noop */
    }
    Player.vpHandler?.();
    Player.syncFullscreenIcon();
    return;
  }

  target?.classList?.add('is-fullscreen');
  Player.syncFullscreenIcon();

  const req = target?.requestFullscreen || target?.webkitRequestFullscreen;
  if (req) {
    try {
      const p = req.call(target, { navigationUI: 'hide' });
      if (p && p.catch) p.catch(() => req.call(target)?.catch?.(() => {}));
    } catch {
      try {
        req.call(target);
      } catch {
        /* fallback CSS fullscreen already active */
      }
    }
  }

  /* Auto-rotate phone screen to landscape when entering fullscreen */
  try {
    const lockP = screen.orientation?.lock?.('landscape');
    if (lockP && lockP.catch) {
      lockP.catch(() => screen.orientation?.lock?.('landscape-primary')?.catch?.(() => {}));
    }
  } catch {
    /* noop */
  }

  if (NATIVE && window.VivekNative && window.VivekNative.immersive) {
    try {
      window.VivekNative.immersive();
    } catch {
      /* noop */
    }
  }

  Player.vpHandler?.();
  setTimeout(() => Player.vpHandler?.(), 160);
}

/* Player History Stack Integration */
let playerPushed = false;
let ignoreNextPop = false;
function openPlayer(ctx, { push = true } = {}) {
  if (Player.el) Player.close();
  if (push) {
    history.pushState({ vp: 1 }, '', location.hash);
    playerPushed = true;
  }
  Player.open(ctx);
}

function minimizePlayerUI() {
  if (!Player.el) return;
  if (playerPushed) {
    playerPushed = false;
    ignoreNextPop = true;
    history.back();
  }
  Player.minimize();
}

function closePlayerUI() {
  if (playerPushed) {
    playerPushed = false;
    ignoreNextPop = true;
    history.back();
  }
  Player.close();
}

/* 12. Hash Router & Navigation --------------------------------------------- */
const viewRoot = () => $('#view');
const scrollMem = new Map();
let navFromPop = false;
let activeRouteCtrl = null;
let activeUnmount = null;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  return { path, params: new URLSearchParams(query || ''), parts: path.split('/').filter(Boolean) };
}

function setActiveTab(path) {
  $$('.topnav__link').forEach((link) => {
    const target = (link.getAttribute('href') || '').replace(/^#/, '');
    const isHub = target === '/hubs' && path.startsWith('/platform');
    link.classList.toggle('is-active', target === path || isHub || (target !== '/' && path.startsWith(target)));
  });
  $$('.tabbar__item').forEach((link) => {
    const target = link.dataset.tab || '/';
    const isHub = target === '/hubs' && path.startsWith('/platform');
    link.classList.toggle('is-active', target === path || isHub || (target !== '/' && path.startsWith(target)));
  });
}

async function renderRoute() {
  if (Player.el && !Player.mini) {
    playerPushed = false;
    Player.minimize();
  }
  if (!Player.el || Player.mini) document.body.classList.remove('is-locked');

  const { path, params, parts } = parseHash();
  const root = viewRoot();
  if (!root) return;

  if (activeRouteCtrl) activeRouteCtrl.abort();
  if (activeUnmount) {
    try {
      activeUnmount();
    } catch {
      /* noop */
    }
    activeUnmount = null;
  }
  activeRouteCtrl = new AbortController();
  const sig = activeRouteCtrl.signal;

  clearTimers();
  setActiveTab('/' + (parts[0] || ''));
  document.title = 'VIVEK CINEMA — Stream Without Limits';

  const savedY = navFromPop ? scrollMem.get(location.hash || '#/') || 0 : 0;
  navFromPop = false;

  const isHome = !parts[0] || parts[0] === 'home';
  root.classList.toggle('view--flush', isHome);
  root.innerHTML = isHome
    ? `<div class="hero" style="min-height:min(72svh,560px)"><div class="sk" style="position:absolute;inset:14px;border-radius:22px"></div></div>${skeletonRows(3)}`
    : `<div class="page">${skeletonGrid(12)}</div>`;
  window.scrollTo({ top: 0, behavior: 'auto' });

  let view;
  try {
    if (isHome) view = await viewHome(sig);
    else if (parts[0] === '4k') view = await view4k(params, sig);
    else if (parts[0] === 'movies') view = await viewBrowse('movies', params, sig);
    else if (parts[0] === 'series') view = await viewBrowse('series', params, sig);
    else if (parts[0] === 'anime') view = await viewBrowse('anime', params, sig);
    else if (parts[0] === 'live') view = await viewLive(params, sig, parts[1] || '');
    else if (parts[0] === 'browse') view = await viewBrowse(params.get('type') === 'tv' ? 'series' : 'movies', params, sig);
    else if (parts[0] === 'hubs') view = await viewHubs(sig);
    else if (parts[0] === 'platform') view = await viewPlatform(parts[1] || 'netflix', sig);
    else if (parts[0] === 'title') view = await viewTitle(parts[1] === 'tv' ? 'tv' : 'movie', parts[2], sig);
    else if (parts[0] === 'person') view = await viewPerson(parts[1], sig);
    else if (parts[0] === 'collection') view = await viewCollection(parts[1], sig);
    else if (parts[0] === 'search') view = await viewSearch(params, sig);
    else if (parts[0] === 'list') view = await viewList();
    else {
      view = {
        html: `<div class="page" style="padding-top:40px">${emptyHTML('Page Not Found', 'This route does not exist on VIVEK CINEMA.', '<a class="btn btn--primary btn--sm" href="#/">Back Home</a>', 'info')}</div>`,
        mount() {},
      };
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    view = {
      html: `<div class="page" style="padding-top:40px">${emptyHTML('Failed to Load', 'Check your network connection and retry.', '<button type="button" class="btn btn--primary btn--sm" data-reload>Retry</button>', 'alert')}</div>`,
      mount() {},
    };
  }

  if (sig.aborted) return;
  root.innerHTML = view.html;
  root.classList.toggle('view--flush', Boolean(view.flush));
  if (view.mount) view.mount(root);
  if (view.unmount) activeUnmount = view.unmount;
  hydrateImages(root);

  if (savedY > 0) requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: 'auto' }));
}

function bindClicks(root) {
  let lastPrefKey = '';
  const warmPointerTarget = (target) => {
    const playEl = target?.closest?.('[data-play]');
    const cardEl = !playEl ? target?.closest?.('[data-go]') : null;
    const rawSpec = playEl?.dataset?.play || cardEl?.dataset?.go || '';
    if (!rawSpec || !rawSpec.includes('/')) return;
    const [type, rawId] = rawSpec.split('/');
    const id = Number(rawId);
    if (!type || !id || (type !== 'movie' && type !== 'tv')) return;
    const season = Number(playEl?.dataset?.season || playEl?.dataset?.s || 1);
    const episode = Number(playEl?.dataset?.episode || playEl?.dataset?.e || 1);
    const k = `${type}:${id}:${season}:${episode}`;
    if (k === lastPrefKey) return;
    lastPrefKey = k;
    const seed = itemMetaCache.get(`${type}:${id}`);
    if (seed && !isTitleReleased(seed)) return;
    const title = seed?.title || cardEl?.querySelector('.card__title, .card__overlay h3')?.textContent || document.querySelector('.detail__title, .hero__title')?.textContent || '';
    resolveStreams({ type, id, season, episode, title, year: seed?.year || '', releaseDate: seed?.releaseDate || '' }).catch(() => {});
  };
  root.onpointerdown = (ev) => warmPointerTarget(ev.target);

  root.onclick = (ev) => {
    const reload = ev.target.closest('[data-reload]');
    if (reload) {
      renderRoute();
      return;
    }

    const liveBtn = ev.target.closest('[data-live]');
    if (liveBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      startLivePlayback(liveBtn.dataset.live);
      return;
    }

    const playBtn = ev.target.closest('[data-play]');
    if (playBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const [type, id] = playBtn.dataset.play.split('/');
      const season = Number(playBtn.dataset.season || playBtn.dataset.s || 1);
      const episode = Number(playBtn.dataset.episode || playBtn.dataset.e || 1);
      const prefAudio = playBtn.dataset.audio || '';
      startPlayback(type, Number(id), season, episode, prefAudio, playBtn);
      return;
    }

    const listBtn = ev.target.closest('[data-mylist]');
    if (listBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const [type, id] = listBtn.dataset.mylist.split('/');
      const card = listBtn.closest('.card');
      const item = {
        id: Number(id),
        type,
        title:
          card?.querySelector('.card__title')?.textContent ||
          document.querySelector('.detail__title')?.textContent ||
          document.querySelector('.hero__title')?.textContent ||
          'Saved Title',
        poster:
          card?.querySelector('img')?.getAttribute('src') ||
          document.querySelector('.detail__poster img')?.getAttribute('src') ||
          document.querySelector('.hero__media img')?.getAttribute('src') ||
          '',
        year: '',
        rating: 0,
      };
      const added = MyList.toggle(item);
      listBtn.classList.toggle('is-on', added);
      listBtn.innerHTML = icon(added ? 'bookmarkFill' : 'plus');
      toast(added ? 'Saved to My List' : 'Removed from My List');
      haptic();
      return;
    }

    const shareBtn = ev.target.closest('[data-share]');
    if (shareBtn) {
      ev.preventDefault();
      const link = `${location.origin}/#/title/${shareBtn.dataset.share}`;
      if (navigator.share) navigator.share({ title: 'VIVEK CINEMA', url: link }).catch(() => {});
      else navigator.clipboard?.writeText(link).then(() => toast('Link copied')).catch(() => toast(link));
      return;
    }

    const card = ev.target.closest('[data-go]');
    if (card && !ev.target.closest('[data-play]') && !ev.target.closest('[data-mylist]')) {
      location.hash = `#/title/${card.dataset.go}`;
    }
  };

  root.onkeydown = (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const card = ev.target.closest?.('[data-go]');
    if (card) {
      ev.preventDefault();
      location.hash = `#/title/${card.dataset.go}`;
    }
  };
}

function startPlayback(type, id, season = 1, episode = 1, preferredAudioKey = '', triggerEl = null) {
  const cachedDetail =
    peekTmdb(`/${type}/${id}`, { append_to_response: 'credits,videos,images,similar,recommendations,external_ids,release_dates', include_video_language: VIDEO_LANG_QUERY, include_image_language: 'en,null' }) ||
    peekTmdb(`/${type}/${id}`, { append_to_response: 'credits,videos,similar,recommendations', include_video_language: VIDEO_LANG_QUERY }) ||
    peekTmdb(`/${type}/${id}`, { append_to_response: 'credits,videos,similar,recommendations' }) ||
    peekTmdb(`/${type}/${id}`, type === 'movie' ? { append_to_response: 'release_dates' } : {});
  const listSeed = itemMetaCache.get(`${type}:${id}`) || null;
  if (cachedDetail && !isTitleReleased(cachedDetail)) {
    const dt = effectiveReleaseDate(cachedDetail) || cachedDetail.release_date || cachedDetail.first_air_date || '';
    toast(dt ? `Releases ${fmtDate(dt)} — Not available to stream yet` : 'Not yet released');
    location.hash = `#/title/${type}/${id}`;
    return;
  }
  if (!cachedDetail && listSeed && !isTitleReleased(listSeed)) {
    const dt = effectiveReleaseDate(listSeed) || listSeed.releaseDate || '';
    toast(dt ? `Releases ${fmtDate(dt)} — Not available to stream yet` : 'Not yet released');
    location.hash = `#/title/${type}/${id}`;
    return;
  }
  const domCard = triggerEl?.closest?.('.card');
  const domTitle =
    cachedDetail?.title ||
    cachedDetail?.name ||
    listSeed?.title ||
    domCard?.querySelector('.card__title, .card__overlay h3')?.textContent ||
    triggerEl?.closest?.('.hero')?.querySelector('.hero__title')?.textContent ||
    document.querySelector('.detail__title')?.textContent ||
    'Loading...';

  const savedProg = Progress.get({ type, id, season, episode });
  const resolvedAudioKey = preferredAudioKey || triggerEl?.dataset?.audio || savedProg?.audioKey || '';
  const effDate = effectiveReleaseDate(cachedDetail) || effectiveReleaseDate(listSeed) || cachedDetail?.release_date || cachedDetail?.first_air_date || listSeed?.releaseDate || '';
  const ctx = {
    type,
    id,
    season,
    episode,
    airDate: triggerEl?.dataset?.airDate || '',
    preferredAudioKey: resolvedAudioKey,
    title: domTitle,
    originalTitle: cachedDetail?.original_title || cachedDetail?.original_name || listSeed?.originalTitle || '',
    originalLanguage: cachedDetail?.original_language || listSeed?.lang || '',
    spokenLanguages: (cachedDetail?.spoken_languages || []).map((l) => l.iso_639_1).filter(Boolean),
    poster: cachedDetail?.poster_path || listSeed?.poster || '',
    backdrop: cachedDetail?.backdrop_path || listSeed?.backdrop || '',
    releaseDate: effDate,
    status: cachedDetail?.status || listSeed?.status || '',
    year: effDate.slice(0, 4),
    rating: cachedDetail?.vote_average ? Math.round(cachedDetail.vote_average * 10) / 10 : listSeed?.rating || 0,
    votes: cachedDetail?.vote_count ?? listSeed?.votes ?? -1,
    raw: cachedDetail || listSeed?.raw || null,
  };

  /* Open Player IMMEDIATELY on tap (0ms perceived latency) */
  openPlayer(ctx);

  /* Enrich title/backdrop in background without delaying playback */
  if (!cachedDetail) {
    tmdb(`/${type}/${id}`, type === 'movie' ? { append_to_response: 'release_dates' } : {})
      .then((d) => {
        if (!d || !Player.el || !Player.ctx || Player.ctx.id !== id) return;
        Player.ctx.title = d.title || d.name || Player.ctx.title;
        Player.ctx.originalTitle = d.original_title || d.original_name || '';
        Player.ctx.originalLanguage = d.original_language || '';
        Player.ctx.spokenLanguages = (d.spoken_languages || []).map((l) => l.iso_639_1).filter(Boolean);
        Player.ctx.poster = d.poster_path || '';
        Player.ctx.backdrop = d.backdrop_path || '';
        Player.ctx.releaseDate = effectiveReleaseDate(d) || d.release_date || d.first_air_date || '';
        Player.ctx.status = d.status || '';
        Player.ctx.year = (Player.ctx.releaseDate || '').slice(0, 4);
        Player.ctx.votes = d.vote_count ?? -1;
        Player.ctx.raw = d;
        if (!isTitleReleased(d)) {
          try { Player.video?.pause(); } catch {}
          const dt = Player.ctx.releaseDate;
          const when = dt ? `releases on ${fmtDate(dt)}` : `is currently ${d.status || 'Upcoming'}`;
          Player.fail('Not Yet Released', `${Player.ctx.title} ${when} and isn't available to stream yet.`, '', { allowRetry: false });
          return;
        }
        const titleEl = $('.pc__title b', Player.el);
        const miniTitleEl = $('.pmini__title', Player.el);
        if (titleEl) titleEl.textContent = Player.ctx.title;
        if (miniTitleEl) miniTitleEl.textContent = Player.ctx.title;
      })
      .catch(() => {});
  }
}

/* 13. Header, Profile Modal & Boot ----------------------------------------- */
function openProfileModal() {
  const modal = $('#profileModal');
  const body = $('#profileModalBody');
  if (!modal || !body) return;
  const prefs = Prefs.get();

  body.innerHTML = `
    <div>
      <label class="spec-group__label" for="prefAudio">Default Audio Preference</label>
      <select id="prefAudio" class="filter-select" style="width:100%">
        ${RECO_PREF_FALLBACK_AUDIO.map((a) => `<option value="${esc(a.val)}" ${prefs.audio === a.val ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}
      </select>
    </div>
    <div>
      <label class="spec-group__label" for="prefRegion">Featured Home Regional Spotlight</label>
      <select id="prefRegion" class="filter-select" style="width:100%">
        <option value="" ${prefs.language === '' ? 'selected' : ''}>Telugu &amp; Pan-Indian Spotlight</option>
        <option value="hi" ${prefs.language === 'hi' ? 'selected' : ''}>Hindi Priority Spotlight</option>
      </select>
    </div>
    <label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:600;cursor:pointer">
      <span>Autoplay Next Episode</span>
      <input type="checkbox" id="prefAuto" ${prefs.autoplayNext ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent-hi)" />
    </label>
    <button type="button" class="btn btn--primary" id="savePrefsBtn">Save Preferences</button>
    ${
      !NATIVE
        ? `<div style="border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:8px">
            <span class="spec-group__label" style="margin:0">VIVEK CINEMA Android App</span>
            <a class="btn btn--glass btn--sm" href="/VIVEK-CINEMA.apk" download="VIVEK-CINEMA.apk">${icon('download')} Download VIVEK-CINEMA.apk</a>
          </div>`
        : ''
    }`;

  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');

  $('#savePrefsBtn', body).addEventListener('click', () => {
    Prefs.set({
      audio: $('#prefAudio', body).value,
      language: $('#prefRegion', body).value,
      autoplayNext: $('#prefAuto', body).checked,
    });
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    toast('Preferences saved');
    renderRoute();
  });
}

function bindHeader() {
  const header = $('#topbar');
  const form = $('#searchForm');
  const input = $('#searchInput');
  const clear = $('#searchClear');
  const modal = $('#profileModal');

  const onScroll = () => header?.classList.toggle('is-stuck', window.scrollY > 18);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  form?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) {
      form.classList.add('is-open');
      header?.classList.add('is-searching');
      input.focus();
      return;
    }
    location.hash = `#/search?q=${encodeURIComponent(q)}`;
    input.blur();
  });

  clear?.addEventListener('click', () => {
    input.value = '';
    input.focus();
  });

  input?.addEventListener('focus', () => {
    form.classList.add('is-open');
    header?.classList.add('is-searching');
  });
  input?.addEventListener('blur', () => {
    if (!input.value) {
      form.classList.remove('is-open');
      header?.classList.remove('is-searching');
    }
  });

  $('#profileBtn')?.addEventListener('click', openProfileModal);
  $$('[data-modal-close]', modal).forEach((el) =>
    el.addEventListener('click', () => {
      modal.hidden = true;
      modal.setAttribute('aria-hidden', 'true');
    }),
  );

  /* Ensure header/tabbar links minimize expanded player instead of killing mini playback */
  $$('#topbar a, #tabbar a, #foot a').forEach((a) =>
    a.addEventListener('click', () => {
      if (Player.el && !Player.mini) {
        playerPushed = false;
        Player.minimize();
      }
    }),
  );

  document.addEventListener('keydown', (ev) => {
    if (ev.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      ev.preventDefault();
      form.classList.add('is-open');
      input.focus();
    }
  });
}

function boot() {
  bindHeader();

  /* Single capture-phase click/image delegation bound ONCE for lifetime of app */
  const rootEl = viewRoot();
  if (rootEl) {
    bindClicks(rootEl);
    rootEl.addEventListener(
      'load',
      (ev) => {
        if (ev.target && ev.target.tagName === 'IMG') ev.target.classList.add('is-loaded');
      },
      true,
    );
    rootEl.addEventListener(
      'error',
      (ev) => {
        const imgNode = ev.target;
        if (!imgNode || imgNode.tagName !== 'IMG') return;
        const rawSrc = imgNode.getAttribute('src') || '';
        if (!imgNode.dataset.fbTried && rawSrc.startsWith('https://image.tmdb.org/t/p/')) {
          imgNode.dataset.fbTried = '1';
          const rel = rawSrc.slice('https://image.tmdb.org/t/p'.length);
          imgNode.referrerPolicy = 'origin';
          imgNode.src = SERVER_ORIGIN + '/img' + rel;
          return;
        }
        imgNode.style.opacity = '0';
        const thumb = imgNode.closest('.ch-card__thumb');
        if (thumb && !thumb.querySelector('.ch-card__initials')) {
          const fb = document.createElement('span');
          fb.className = 'ch-card__initials';
          fb.textContent = channelInitials(imgNode.getAttribute('alt') || 'TV');
          thumb.appendChild(fb);
          return;
        }
        const frame = imgNode.closest('.card__frame');
        if (frame && !frame.querySelector('.card__fallback')) {
          const fb = document.createElement('div');
          fb.className = 'card__fallback';
          fb.textContent = imgNode.getAttribute('alt') || 'Artwork unavailable';
          frame.appendChild(fb);
        }
      },
      true,
    );
  }

  window.addEventListener('hashchange', () => renderRoute());
  window.addEventListener('popstate', () => {
    if (ignoreNextPop) {
      ignoreNextPop = false;
      return;
    }
    if (Player.el && !Player.mini) {
      playerPushed = false;
      Player.minimize();
      return;
    }
    navFromPop = true;
  });

  let saveScrollTimer = null;
  window.addEventListener('scroll', () => {
    clearTimeout(saveScrollTimer);
    saveScrollTimer = setTimeout(() => {
      if (!Player.el || Player.mini) scrollMem.set(location.hash || '#/', window.scrollY);
    }, 120);
  }, { passive: true });

  if (!location.hash) history.replaceState(null, '', '#/');
  renderRoute();
  window.__vivekReady = true;

  if (NATIVE && window.VivekNative && window.VivekNative.ready) {
    try {
      window.VivekNative.ready();
    } catch {
      /* noop */
    }
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

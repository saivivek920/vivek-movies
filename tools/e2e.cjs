const { chromium } = require('playwright');
const fs = require('fs');

const SITE = process.env.SITE || 'https://vivekott-8d2m.web.zaka.live';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));

  const out = { steps: [] };
  const step = (name, ok, extra) => {
    out.steps.push({ name, ok, extra: extra ?? null });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`);
  };

  // 1. Home
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.poster-card', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const heroTitle = await page.locator('h1').first().innerText().catch(() => '');
  step('home hero title', heroTitle.length > 1, heroTitle.slice(0, 40));

  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 1400);
    await page.waitForTimeout(1200);
  }
  const cardInfo = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.poster-card'));
    const imgs = cards.map((c) => c.querySelector('img')).filter(Boolean);
    const ok = imgs.filter((i) => i.naturalWidth > 0).length;
    return { cards: cards.length, imgs: imgs.length, ok };
  });
  step('shelves cards loaded', cardInfo.cards > 20 && cardInfo.ok > 10, cardInfo);
  await page.screenshot({ path: '/tmp/vm-home-desktop.png' });

  // 2. Detail
  await page.goto(`${SITE}/#/movie/299534`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 20000 });
  await page.waitForTimeout(2000);
  const detailTitle = await page.locator('h1').first().innerText();
  step('detail title', detailTitle.length > 1, detailTitle);
  const detailSections = await page.evaluate(
    () => /top cast/i.test(document.body.innerText) && /watch now/i.test(document.body.innerText),
  );
  step('detail sections', detailSections);
  await page.screenshot({ path: '/tmp/vm-detail-desktop.png' });

  // 3. Watch
  await page.goto(`${SITE}/#/watch/movie/1402181`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 45000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('video');
    return v && v.readyState >= 2 && v.videoWidth > 0;
  }, { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const videoInfo = await page.evaluate(() => {
    const v = document.querySelector('video');
    const selects = Array.from(document.querySelectorAll('select')).map((s) => Array.from(s.options).map((o) => o.textContent));
    return {
      hasVideo: Boolean(v),
      readyState: v ? v.readyState : -1,
      videoWidth: v ? v.videoWidth : 0,
      currentTime: v ? Math.round(v.currentTime * 10) / 10 : 0,
      duration: v ? Math.round(v.duration) : 0,
      selects,
    };
  });
  step('watch video loaded', videoInfo.readyState >= 2 && videoInfo.videoWidth > 0, videoInfo);
  await page.locator('button[aria-label="Play"]').first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3500);
  const playState = await page.evaluate(() => {
    const v = document.querySelector('video');
    return { t: v ? Math.round(v.currentTime * 10) / 10 : 0, paused: v ? v.paused : true, rs: v ? v.readyState : -1 };
  });
  step('watch video plays (time advances)', playState.t > 0.3, playState);
  await page.screenshot({ path: '/tmp/vm-watch-desktop.png' });

  // quality switch keeps position
  if (videoInfo.hasVideo) {
    await page.evaluate(() => { const v = document.querySelector('video'); if (v) v.currentTime = 20; });
    await page.waitForTimeout(1500);
    const before = await page.evaluate(() => { const v = document.querySelector('video'); return v ? v.currentTime : 0; });
    const qSel = await page.locator('select[aria-label="Video quality"]').first();
    const optCount = await qSel.locator('option').count();
    if (optCount > 1) {
      const val = await qSel.locator('option').nth(1).getAttribute('value');
      await qSel.selectOption(val);
      await page.waitForFunction(() => {
        const v = document.querySelector('video');
        return v && v.readyState >= 2;
      }, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2500);
    }
    const after = await page.evaluate(() => { const v = document.querySelector('video'); return { t: v ? v.currentTime : 0, rs: v ? v.readyState : -1, w: v ? v.videoWidth : 0 }; });
    step('quality switch keeps position', Math.abs(after.t - before) < 25 && after.rs >= 2, { before: Math.round(before), after: Math.round(after.t), rs: after.rs, w: after.w, optCount });
  }

  // 4. Search
  await page.goto(`${SITE}/#/search`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.fill('input[type="search"]', 'pushpa');
  await page.waitForTimeout(3500);
  const searchCount = await page.locator('.poster-card').count();
  step('search results', searchCount > 0, { count: searchCount });

  // 5. Browse
  await page.goto(`${SITE}/#/browse?type=movie&genre=28`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const browseCount = await page.locator('.poster-card').count();
  step('browse results', browseCount > 0, { count: browseCount });

  // 6. Mobile
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await mob.newPage();
  await mp.goto(SITE, { waitUntil: 'domcontentloaded' });
  await mp.waitForTimeout(3000);
  const overflow = await mp.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  step('mobile no h-scroll', overflow.scrollW <= overflow.innerW + 2, overflow);
  await mp.screenshot({ path: '/tmp/vm-home-mobile.png' });

  out.errors = errors.slice(0, 10);
  console.log('CONSOLE_ERRORS', JSON.stringify(out.errors));
  await browser.close();
  const failed = out.steps.filter((s) => !s.ok).length;
  fs.writeFileSync('/tmp/vm-e2e.json', JSON.stringify(out, null, 2));
  console.log(`SUMMARY ${out.steps.length - failed}/${out.steps.length} passed`);
})();

// Live TV smoke test: channel grid + real HLS playback in headless Chromium
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://127.0.0.1:4181';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`${BASE}/#/live`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const cards = await page.locator('a[href^="#/live/"]').count();
  const heading = await page.locator('h1').first().innerText().catch(() => '');
  console.log('LIVE_PAGE', heading, 'cards=', cards);
  await page.screenshot({ path: '/tmp/vm-live-list.png' });

  // pick the first channel and verify the player actually loads media
  const href = await page.locator('a[href^="#/live/"]').first().getAttribute('href');
  console.log('OPEN', href);
  await page.goto(`${BASE}/${href}`, { waitUntil: 'domcontentloaded' });
  let state = null;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    state = await page.evaluate(() => {
      const v = document.querySelector('video');
      if (!v) return null;
      return { src: v.currentSrc || v.src, ready: v.readyState, err: v.error ? v.error.code : null, w: v.videoWidth, h: v.videoHeight, t: v.currentTime, net: v.networkState };
    });
    if (state && (state.ready >= 2 || state.err)) break;
  }
  console.log('PLAYER', JSON.stringify(state));
  await page.screenshot({ path: '/tmp/vm-live-player.png' });
  console.log('PAGE_ERRORS', errors.slice(0, 5));
  await browser.close();
})();

// Local end-to-end check of the watch page: source resolution, playback, audio/quality
// selectors and the automatic mirror failover.
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:4179';

async function videoState(page) {
  return page.evaluate(() => {
    const v = document.querySelector('video');
    return {
      has: Boolean(v),
      rs: v ? v.readyState : -1,
      w: v ? v.videoWidth : 0,
      t: v ? Math.round(v.currentTime * 10) / 10 : 0,
      paused: v ? v.paused : true,
      src: v ? (v.currentSrc || '').slice(0, 90) : '',
      selects: Array.from(document.querySelectorAll('select')).map((s) => ({
        label: s.getAttribute('aria-label'),
        options: Array.from(s.options).map((o) => o.textContent),
      })),
      info: Array.from(document.querySelectorAll('p'))
        .map((p) => p.textContent || '')
        .find((t) => /sources found/.test(t)) || '',
    };
  });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));

  console.log('--- case 1: normal playback');
  await page.goto(`${BASE}/#/watch/movie/693134`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const v = document.querySelector('video');
    return v && v.readyState >= 2 && v.videoWidth > 0;
  }, { timeout: 90000 }).catch(() => {});
  let st = await videoState(page);
  console.log('loaded', JSON.stringify(st));
  await page.locator('button[aria-label="Play"]').first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(4000);
  st = await videoState(page);
  console.log('playing', JSON.stringify({ t: st.t, paused: st.paused, rs: st.rs, w: st.w }));
  await page.screenshot({ path: '/tmp/vm-watch-new.png' });

  console.log('--- case 2: first streams aborted -> auto failover');
  const page2 = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  let blocked = 0;
  await page2.route(/bcdnt|hakunaymatata|cloudfront|akamai|.mp4|.m3u8/, async (route) => {
    const u = route.request().url();
    if (blocked < 3 && /^https?:\/\//.test(u) && !u.includes('127.0.0.1')) {
      blocked += 1;
      return route.abort();
    }
    return route.continue();
  });
  await page2.goto(`${BASE}/#/watch/movie/693134`, { waitUntil: 'domcontentloaded' });
  await page2.waitForFunction(() => {
    const v = document.querySelector('video');
    return v && v.readyState >= 2 && v.videoWidth > 0;
  }, { timeout: 90000 }).catch(() => {});
  await page2.waitForTimeout(2500);
  const st2 = await videoState(page2);
  console.log('failover', JSON.stringify({ blocked, rs: st2.rs, w: st2.w, info: st2.info, src: st2.src }));
  await page2.screenshot({ path: '/tmp/vm-watch-failover.png' });

  console.log('pageerrors', JSON.stringify(errs));
  await browser.close();
})();

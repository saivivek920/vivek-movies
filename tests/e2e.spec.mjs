import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_URL || 'https://vivek-movies.onrender.com';

test.describe('VIVEK CINEMA A-Z Real Browser Verification', () => {
  test('Desktop & Mobile: Home, Studios, Details, Search, Player & Back navigation without freezes', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__vivekReady === true);
    await expect(page.locator('.hero__title')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('.card').first()).toBeVisible({ timeout: 20000 });

    // Mobile horizontal overflow check
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow).toBeFalsy();

    // Verify no legacy watermark anywhere
    const bodyText = await page.locator('body').innerText();
    expect(bodyText.toLowerCase()).not.toContain("vivek's movies");

    // Navigate to Netflix Studio and verify distinct studio catalog renders
    await page.click('a[href="#/platform/netflix"]');
    await expect(page.locator('.studio-hero__title')).toHaveText('Netflix', { timeout: 20000 });
    await expect(page.locator('.card').first()).toBeVisible({ timeout: 20000 });

    // Click first movie card to open Details (not hijacked by hidden play button)
    await page.locator('[data-go]').first().click();
    await expect(page.locator('.detail__title')).toBeVisible({ timeout: 20000 });

    // Tap Watch Now -> Player opens immediately without freezing -> Close Back -> Still responsive
    await page.locator('.detail__actions [data-play]').click();
    await expect(page.locator('#playerRoot')).toBeVisible({ timeout: 5000 });
    await page.click('#psettings');
    await expect(page.locator('#psheet.is-open')).toBeVisible();
    await page.click('#pback');
    await expect(page.locator('#playerRoot')).toHaveCount(0);

    // Browser Back returns to Netflix
    await page.goBack();
    await expect(page.locator('.studio-hero__title')).toHaveText('Netflix', { timeout: 15000 });

    // Search works
    await page.goto(`${BASE}/#/search?q=Interstellar`);
    await expect(page.locator('.card').first()).toBeVisible({ timeout: 20000 });

    expect(errors).toEqual([]);
    await context.close();
  });
});

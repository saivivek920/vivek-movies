import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery } from '../src/lib/router.ts';
import { PLATFORMS, HOME_SECTIONS, REGIONAL_SHELVES } from '../src/lib/tmdb.ts';
import { SingleflightCache } from '../server/cache.mjs';

describe('Navigation, Cache & Repeated Stress Reliability', () => {
  it('builds deterministic clean query strings for Back/Forward routes', () => {
    const q1 = buildQuery({ type: 'movie', genre: '28', page: '2' });
    assert.equal(q1, '?type=movie&genre=28&page=2');
    const q2 = buildQuery({ type: '', genre: undefined, page: null });
    assert.equal(q2, '');
  });

  it('bounds SingleflightCache memory during 500 rapid provider/movie switches', async () => {
    const cache = new SingleflightCache({ maxEntries: 100, defaultTtlMs: 60_000 });
    for (let i = 0; i < 500; i++) {
      await cache.getOrLoad(`route:${i % 150}`, 60_000, async () => ({ id: i }));
    }
    assert.ok(cache.map.size <= 100);
    assert.equal(cache.stats.errors, 0);
  });

  it('provides distinct OTT platform configs and real regional availability settings', () => {
    const slugs = PLATFORMS.map((p) => p.slug);
    assert.deepEqual(slugs, [
      'netflix',
      'prime-video',
      'jiohotstar',
      'zee5',
      'sonyliv',
      'apple-tv',
      'hbo-max',
      'crunchyroll',
    ]);
    assert.ok(HOME_SECTIONS.some((s) => s.key === 'trending-today'));
    assert.ok(HOME_SECTIONS.some((s) => s.key === 'top-10-today'));
    assert.ok(REGIONAL_SHELVES.some((s) => s.key === 'l-telugu'));
    assert.ok(REGIONAL_SHELVES.some((s) => s.key === 'l-hindi'));
  });
});

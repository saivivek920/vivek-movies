/**
 * Bounded LRU + TTL cache with singleflight request deduplication.
 * Prevents cache stampedes when thousands of concurrent clients request the same key.
 */
export class SingleflightCache {
  constructor({ maxEntries = 2000, defaultTtlMs = 5 * 60 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
    this.map = new Map();
    this.inflight = new Map();
    this.stats = { hits: 0, misses: 0, coalesced: 0, errors: 0 };
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
  }

  async getOrLoad(key, ttlMs, loader) {
    const hit = this.get(key);
    if (hit !== undefined) {
      this.stats.hits += 1;
      return { value: hit, cached: true };
    }

    const pending = this.inflight.get(key);
    if (pending) {
      this.stats.coalesced += 1;
      const value = await pending;
      return { value, cached: true };
    }

    this.stats.misses += 1;
    const promise = (async () => {
      try {
        const value = await loader();
        if (value !== undefined) {
          this.set(key, value, ttlMs);
        }
        return value;
      } catch (err) {
        this.stats.errors += 1;
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    const value = await promise;
    return { value, cached: false };
  }

  summary() {
    const total = this.stats.hits + this.stats.misses + this.stats.coalesced;
    return {
      entries: this.map.size,
      inflight: this.inflight.size,
      hits: this.stats.hits,
      coalesced: this.stats.coalesced,
      misses: this.stats.misses,
      errors: this.stats.errors,
      hitRatio: total > 0 ? Number(((this.stats.hits + this.stats.coalesced) / total).toFixed(4)) : 1,
    };
  }
}

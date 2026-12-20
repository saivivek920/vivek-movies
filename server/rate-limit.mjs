/**
 * Lightweight per-IP token bucket rate limiter with bounded state table.
 */
export class RateLimiter {
  constructor({ rpm = 600, burst = 120, maxBuckets = 50000 } = {}) {
    this.refillPerMs = rpm / 60000;
    this.burst = burst;
    this.maxBuckets = maxBuckets;
    this.buckets = new Map();
  }

  allow(ip) {
    const now = Date.now();
    let bucket = this.buckets.get(ip);
    if (!bucket) {
      if (this.buckets.size >= this.maxBuckets) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      bucket = { tokens: this.burst - 1, last: now };
      this.buckets.set(ip, bucket);
      return { ok: true, remaining: Math.floor(bucket.tokens) };
    }

    const elapsed = Math.max(0, now - bucket.last);
    bucket.tokens = Math.min(this.burst, bucket.tokens + elapsed * this.refillPerMs);
    bucket.last = now;

    if (bucket.tokens < 1) {
      return { ok: false, remaining: 0, retryAfterSec: Math.ceil((1 - bucket.tokens) / (this.refillPerMs * 1000)) };
    }
    bucket.tokens -= 1;
    return { ok: true, remaining: Math.floor(bucket.tokens) };
  }
}

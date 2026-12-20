import os from 'node:os';

/**
 * Sliding-window request metrics & latency percentile collector (P50 / P95 / P99).
 */
export class MetricsCollector {
  constructor() {
    this.startedAt = Date.now();
    this.totalRequests = 0;
    this.totalErrors = 0;
    this.rateLimited = 0;
    this.upstreamRequests = 0;
    this.upstreamErrors = 0;
    this.bytesSent = 0;
    this.samples = [];
    this.maxSamples = 4096;
  }

  record({ status, durationMs, bytes = 0 }) {
    this.totalRequests += 1;
    this.bytesSent += bytes;
    if (status >= 500) this.totalErrors += 1;
    if (status === 429) this.rateLimited += 1;
    if (this.samples.length >= this.maxSamples) {
      this.samples.shift();
    }
    this.samples.push(durationMs);
  }

  percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  snapshot(cacheStats = {}) {
    const sorted = this.samples.slice().sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const mem = process.memoryUsage();
    const uptimeSec = Math.max(1, (Date.now() - this.startedAt) / 1000);
    return {
      uptimeSec: Math.round(uptimeSec),
      requests: {
        total: this.totalRequests,
        errors5xx: this.totalErrors,
        rateLimited: this.rateLimited,
        rpsAvg: Number((this.totalRequests / uptimeSec).toFixed(2)),
        errorRate: this.totalRequests > 0 ? Number((this.totalErrors / this.totalRequests).toFixed(5)) : 0,
      },
      latencyMs: {
        avg: sorted.length ? Number((sum / sorted.length).toFixed(2)) : 0,
        p50: this.percentile(sorted, 50),
        p95: this.percentile(sorted, 95),
        p99: this.percentile(sorted, 99),
      },
      upstream: {
        requests: this.upstreamRequests,
        errors: this.upstreamErrors,
      },
      caches: cacheStats,
      system: {
        rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
        cpus: os.cpus().length,
      },
      bytesSent: this.bytesSent,
    };
  }
}

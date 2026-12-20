# VIVEK MOVIES — Infrastructure, CDN & 20,000 Concurrent Viewers Architecture

## 1. Security & Secrets Hygiene
- **Zero Frontend Secrets:** `TMDB_API_KEY` is never bundled in `dist/`. All metadata requests route through `/api/tmdb/*` on the backend (`server/index.mjs`), which validates endpoints against an allowlist and injects the key server-side.
- **Subtitle SSRF Protection:** `/api/subs` validates remote subtitle hosts and re-serves WebVTT with `Access-Control-Allow-Origin: *`, preventing cross-origin `<track>` failures without disabling CDN MP4 playback.
- **Authentication & Sync:** User profile sessions (`/api/auth/*`) use `scrypt` salted passcode hashing and HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookies (`SESSION_SECRET`).
- **HTTP Hardening:** Every response includes `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and token-bucket rate limiting (`RATE_LIMIT_RPM`, `RATE_LIMIT_BURST`).

## 2. Caching & Request Deduplication
- **Singleflight Coalescing (`server/cache.mjs`):** Concurrent cache misses for the same TMDB endpoint or stream resolver ID share a single upstream HTTP call. 10,000 simultaneous homepage requests produce 1 upstream TMDB call per shelf.
- **Pre-Compressed Static & JSON Buffers:** Frequently accessed SPA assets and cached JSON payloads store pre-gzipped `Buffer`s in memory for zero-GC hot-path responses.
- **Upstream Keep-Alive Pooling:** Persistent `https.Agent({ keepAlive: true, maxSockets: 256 })` avoids TLS handshake overhead across upstream metadata and resolver calls.

## 3. Capacity Planning for 20,000 Concurrent Viewers
Do **not** serve production video segments through the application server. Application servers handle catalog metadata, telemetry, auth, and signed playback resolution; **edge CDNs** deliver HLS/DASH segments (`.ts`, `.m4s`, `.mp4`).

### Bandwidth Estimate
Assuming a typical OTT ABR bitrate mix (40% 720p @ 2.5 Mbps, 45% 1080p @ 5.0 Mbps, 10% 360p @ 0.7 Mbps, 5% 4K @ 15 Mbps):
- Weighted average bitrate ≈ **4.07 Mbps** per viewer
- `20,000 × 4.07 Mbps` ≈ **81.4 Gbps** sustained CDN edge egress (peak ~**100 Gbps** at 5 Mbps average)
- With a 97% CDN edge cache hit ratio on immutable 2–6s segments, origin shield egress drops to **2.4–3.0 Gbps**.

### Required Production Topology (for 20k Viewers / 10k Interactions)
| Layer | Role | Recommended Sizing |
|---|---|---|
| **Edge CDN** | HLS/DASH segments, posters, static `dist/` | Multi-CDN (Cloudflare / CloudFront / Fastly), 100 Gbps+ edge capacity, Origin Shield enabled |
| **API / App Tier** | `server/index.mjs` (`/api/tmdb/*`, `/api2/*`, `/api/stats`, `/api/auth/*`) | 4–8 stateless container replicas behind Nginx/Envoy L7 load balancer |
| **Shared Cache & Pub/Sub** | Shared TMDB/resolver cache, distributed rate limiting, viewer telemetry | Redis Cluster (2+ shards, 4 GB RAM each) |
| **User Database** | Watchlist, Continue Watching, History, User profiles | Managed PostgreSQL 16 + PgBouncer connection pooling (100–200 pooled connections) |
| **Observability** | Latency P50/P95/P99, cache hit ratio, segment failure rate | `/api/metrics` scraped by Prometheus + Grafana |

## 4. Running Load Tests
1. Start the production server:
   ```bash
   LOAD_TEST_KEY=staging-secret PORT=4178 npm start
   ```
2. Run interaction load test (100–500 VUs local calibrated, or `STAGE_MODE=full10k` on distributed runners):
   ```bash
   k6 run -e BASE_URL=http://127.0.0.1:4178 -e LOAD_TEST_KEY=staging-secret loadtests/k6-interactions.js
   ```
3. Run synthetic HLS streaming test (`STAGE_MODE=calibrated` or `STAGE_MODE=full20k` on distributed runners):
   ```bash
   k6 run -e BASE_URL=http://127.0.0.1:4178 -e LOAD_TEST_KEY=staging-secret loadtests/k6-streaming-20k.js
   ```

# VIVEK MOVIES — STATUS (v4.0)

- **Brand:** VIVEK MOVIES — Powered by VIVEK
- **Stack:** React 19 + TypeScript + Vite 8 + Tailwind CSS v3 + hls.js 1.5.20 + Hardened Node.js API/Proxy Server (`server/index.mjs`)
- **Live Local Server:** `http://127.0.0.1:4178`

## Architecture & Improvements Delivered

1. **Security & Server-Side API Layer (`server/`):**
   - Moved `TMDB_API_KEY` completely out of frontend bundles into server-side `/api/tmdb/*` proxy (`TMDB_API_KEY` env var) with strict path validation.
   - Added bounded LRU+TTL `SingleflightCache` (`server/cache.mjs`) so concurrent misses share a single upstream request, plus pre-gzipped static/JSON response caching, Keep-Alive upstream pooling, and per-IP token-bucket rate limiting (`server/rate-limit.mjs`).
   - Added CORS-safe WebVTT/SRT subtitle proxy (`/api/subs`) with host allowlist validation.
   - Added `scrypt` + HMAC-SHA256 user profile sync (`/api/auth/login`, `/api/auth/me`, `/api/auth/sync`, `/api/auth/logout`).
   - Added real-time telemetry (`/api/telemetry/heartbeat`, `/api/stats`, `/api/stats/stream`) and `/api/metrics` observability.
   - Added authorized synthetic multi-audio/multi-bitrate HLS stream (`/api/test-stream/*`) for testing.

2. **OTT Platforms Hub & Regional Availability Fix:**
   - Fixed TMDB provider IDs and watch regions (e.g., JioHotstar `2336|122` in `IN`, ZEE5 `232` in `IN`, SonyLIV `237` in `IN`, Prime Video `119|9` in `IN`, Netflix `8` in `IN`, Apple TV+ `350` in `US`, HBO Max `1899` in `US`, Crunchyroll `283` in `US`).
   - Added dedicated glassmorphic OTT hub cards (`src/components/OttPlatformsHub.tsx`) and dedicated provider catalog page (`#/platform/:slug`, `src/pages/PlatformCatalog.tsx`) with Trending, Originals, Popular Movies/Series, search-within-provider, genre/language/sort filters, Load More, and numbered pagination.

3. **Advanced Video Player (`src/components/Player.tsx` & `src/pages/Watch.tsx`):**
   - Eliminated `<Player key={active.url}>` remounting on audio/quality switches so playback time, play/pause state, speed, volume, fullscreen, and matching subtitle language persist seamlessly across switches.
   - Added HLS ABR level switching (`hls.levels`), HLS internal audio track switching (`hls.audioTracks`), CORS-safe Blob subtitle loading, Screen Fit (`Contain`/`Cover`/`Original`), Video Zoom (`1x`–`2x` with drag-to-pan), Brightness slider, and stall recovery fixes.

## Verified Checks & Measured Results

- **TypeScript (`tsc -b`), Production Build (`vite build`), and ESLint (`eslint src/`):** Clean (0 errors, 0 warnings).
- **Automated Tests (`node --test tests/server.test.mjs tests/sources.test.ts`):** 14/14 passing.
- **Leaked Secret Scan:** Confirmed `TMDB_API_KEY` does not appear in `dist/`.
- **Load Tests (`k6` & `wrk` against local staging server on ARM64):**
  - `k6` Interactions (up to 500 VUs): 24,024 requests, 804.73 RPS, 0.00% errors, client median 98.42 ms, p95 546.43 ms.
  - `k6` Synthetic HLS Streaming (up to 400 VUs): 38,004 requests, 1,657.34 RPS, 1.3 GB transferred (58 MB/s), 0.00% segment failures.
  - `wrk` Concurrency (500 connections, 4 threads, 10s): 13,321 requests, 1,324.93 RPS, 0 connect/read/write errors.
  - Server `/api/metrics` across 37,846 requests: 0 5xx errors, server P50 0.46 ms, P95 0.86 ms, P99 2.39 ms, TMDB cache hit ratio 99.98% (2 upstream calls for 8,010 requests), 94 MB RSS.

## Known Scope & Production Requirements

- Headless Chromium/Playwright browser E2E was not executed locally because no Chromium binary is installed in this Android environment.
- Scaling to 10,000 simultaneous interactions / 20,000 concurrent viewers (~80–100 Gbps video egress) requires external multi-CDN edge caching, multi-replica API containers, Redis, and PostgreSQL + PgBouncer (see `docs/INFRASTRUCTURE_AND_CAPACITY.md`).

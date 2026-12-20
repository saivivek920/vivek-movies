# VIVEK MOVIES — Powered by VIVEK

Next-generation cinematic OTT streaming platform built with React 19, TypeScript, Vite, Tailwind CSS, hls.js, and a hardened Node.js API/proxy backend.

## Architecture Highlights

- **Server-Side API & Security (`server/index.mjs`):**
  - Proxies TMDB metadata through `/api/tmdb/*` so `TMDB_API_KEY` never ships in frontend bundles.
  - Reverse-proxies playback extractors (`/api2/`, `/api3/`) and subtitles (`/api/subs`) with Keep-Alive pooling, singleflight request deduplication, bounded LRU+TTL caching, and token-bucket rate limiting.
  - Serves pre-compressed static `dist/` assets with `ETag`, `Cache-Control`, HTTP `Range` support, and security headers.
  - Provides real-time viewer telemetry (`/api/telemetry/heartbeat`, `/api/stats`, `/api/stats/stream`), scrypt + HMAC-SHA256 user profile sync (`/api/auth/*`), health/latency metrics (`/api/health`, `/api/metrics`), and an authorized synthetic multi-audio/multi-bitrate HLS stream (`/api/test-stream/*`).
- **Glass OTT Streaming Hubs (`#/platforms`, `#/platform/:slug`):**
  - Dedicated regional catalogs for **Netflix**, **Amazon Prime Video**, **JioHotstar**, **ZEE5**, **SonyLIV**, **Apple TV+**, **HBO Max**, and **Crunchyroll** with Trending, Originals, Movies/Series filters, Genre/Language/Sort controls, Search-within-provider, Load More, and numbered pagination.
- **Advanced Video Player (`src/components/Player.tsx`):**
  - Preserves playback position, play/pause state, speed, volume, fullscreen, and matching subtitle language across in-place quality and audio switches without unmounting the player.
  - Supports multi-source audio language switching, HLS internal `audioTracks` + `levels` ABR switching, CORS-safe WebVTT/SRT subtitle Blob loading, Fit/Cover/Original screen modes, 1x–2x zoom with drag-to-pan, brightness slider, Picture-in-Picture, and keyboard/TV shortcuts.

## Quick Start

```bash
npm install
npm run build
PORT=4178 npm start
```

Open `http://127.0.0.1:4178`. See `.env.example` for environment variables and `docs/INFRASTRUCTURE_AND_CAPACITY.md` for production CDN & scaling guidance.

## Testing & Verification

```bash
npm test                                  # Unit + backend integration tests (node --test)
k6 run loadtests/k6-interactions.js       # Concurrent API & UI interaction benchmark
k6 run loadtests/k6-streaming-20k.js      # Synthetic multi-audio/bitrate HLS benchmark
```

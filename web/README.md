# VIVEK CINEMA

Next-generation responsive OTT streaming discovery platform & player built with Vanilla ES2020, frosted glassmorphism CSS, bundled `hls.js`, and lightweight proxy routes.

```
web/
├── index.html            # Shell (glass header, profile modal, bottom nav, footer)
├── style.css             # Obsidian-crimson glassmorphism design system + responsive layouts
├── core.js               # Bounded LRU TMDB cache, Prefs/Progress/MyList stores, mirror/VOD resolvers
├── ui.js                 # Home, Browse, Studio experiences, Detail specs, Search, hardened Player
├── hls.min.js            # Bundled HLS playback engine
├── favicon.svg           # VIVEK CINEMA V-shield SVG emblem
├── manifest.webmanifest  # Standalone PWA manifest
├── .api-proxy            # Proxy endpoints for Zaka / reverse-proxy hosts
├── hd-engine.mjs         # Unified multi-audio HLS, 4K R2/mirror resolver & 13k catalog index
├── hd-index.json.gz      # Compact gzipped 13k-title & 4K badge lookup index
├── hd-4k-shelf.json.gz   # Verified released 4K UHD showcase index
├── live.json             # Protected Live TV channel directory
└── dev-server.mjs        # Production/dev server, HMAC media/HLS proxies & chunked download relay
```

## Run Locally

```bash
node dev-server.mjs
```

Opens at `http://127.0.0.1:8099` with static serving + protected `/api2/`, `/api3/`, `/api/hls`, `/api/hls-dl`, `/api/media`, `/api/download-sources`, `/api/4k-shelf`, `/api/hd-badges`, and `/api/subs/vtt` endpoints.

## Highlights

- **4K UHD Catalog & Smart Badges:** Paginated & searchable 4K Ultra HD collection (`#/4k`) across 1,750+ 4K titles with dynamic 4K badge detection and online + download 4K support.
- **Fast Sub-2s Start, Multi-Audio & Hybrid 4K Playback:** Parallelized release verification, 850ms movie 4K hedge with full page-1 4K shelf cache warming, wake-resilient client retries, `fetch4kStreamSources` fallback before empty/stream failure, tuned large-file buffering watchdogs, and `pointerdown` prefetch minimize cold start and false-failure delays. Automatically splits multi-audio MKVs via `ffprobe` (`url` + Stereo 2.0 MP3 `/api/audio?at=N` with DPL-II limiter, `0.35s` E-AC-3 seek preroll + `afade` + fractional `ss` lockstep sync), discovers MovieBox regional dub siblings (`Telugu`/`Hindi`/`Tamil`/`Malayalam`) via `detail-rec` + search merge, signs all `bcdn*.hakunaymatata.com` streams cleanly, shows real playing `videoHeight` resolutions (`4K`/`1080p`/`720p`) and syncs resolved TV badges, parses inline HDHub4u TV episode blocks, extracts JS-injected `pixeldrain.(com|dev)` `/u/<id>` links into `/api/file/<id>?download` and filters `workers.dev` quota mirrors via 1MB chunk probes, supports zero-reload in-place HLS/MKV audio switching, plays browser-compatible `4K` (AAC/HLS) smoothly in-app, and launches surround `4K` (`DDP5.1`/MKV) into **VLC** or **any external Android player** (`VivekNative.openExternal` / `openChooser` & `intent://`) via direct presigned R2/Pixeldrain `extUrl` or `/api/media?m=...&direct=1` (`256KB` chunked `pipeParallelR2` pipelining with 75s worker token TTLs), running on Railway US-West AWS (`us-west2-aws`) with automatic Singapore Edge (`asia-southeast1`) `/api/media`, `/api/hls`, and `/api/edge/extract` failover.
- **Resilient Direct Downloads:** Resolved 4K/1080p/720p/480p direct cloud files with automatic mid-stream Range resume and HLS-to-TS download support.
- **Strict Title, Type & Year Matching:** Enforces symmetric core-word matching, strict Movie-vs-TV isolation, year validation, and filtering of unvalidated upstream `mb2`/`MovieBoxV2` matches across HDHub4u, Movies4u, MovieBox (`detail-rec`), and WatchAnimeWorld so franchise titles (`Dune`, `Dune: Part Two`, `Dune: Part Three`, `Dune: Prophecy`) and single-word titles (`King`, `The King`) never play unrelated movies or series.
- **Unified Playback Settings:** Audio track selector, subtitle selector, resolution menu (`4K`/`1080p`/`720p`/`480p`), server switcher, speed, screen fit, zoom, and brightness control.

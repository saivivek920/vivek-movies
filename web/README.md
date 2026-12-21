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
└── dev-server.mjs        # Local Node preview server & CORS-safe proxy
```

## Run Locally

```bash
node dev-server.mjs
```

Opens at `http://127.0.0.1:8099` with static serving + reverse proxies for `/api/provide/vod/`, `/api2/`, `/api3/`, and `/api/subs/vtt`.

## Highlights

- **Bespoke Studio Themes:** Distinct experiences for Netflix, Prime Video, JioHotstar, ZEE5, SonyLIV, Apple TV+, HBO Max, and Crunchyroll with per-studio spotlight rows, language chips, filtering, and pagination.
- **Hardened Multi-Mirror Playback:** Extracts primary and backup CDN mirrors, recovers recoverable HLS errors, enforces a 14s startup watchdog fallback, splits `$$$` multi-group VOD streams properly (preferring direct `.m3u8` over `/share/` links), and converts SRT cues to CORS-safe WebVTT Blobs.
- **Unified Playback Settings:** Audio track selector, subtitle selector, clean resolution menu (`2160p`/`1080p`/`720p`/`480p`/`360p`), speed, Contain/Cover/Original screen fit, 1x–2x zoom, and brightness control.

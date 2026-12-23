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
- **Fast Sub-2s Start & Multi-Audio 4K Playback:** Parallelized release verification, 850ms movie 4K hedge with full page-1 4K shelf cache warming, wake-resilient client retries, and `pointerdown` prefetch minimize cold start delays. Automatically splits multi-audio MKVs via `ffprobe` (`Url` + `/api/audio?at=N&acopy=1` keeping full HTTP `206` duration & seeking), streams `4K` R2 MKVs with instant-TTFB `256KB` packet forwarding, pairs `4K` surround or secondary MKV audio tracks onto a gesture-unlocked `<audio>` element (`#EXT-X-MEDIA` stereo extraction or `/api/audio` AAC ADTS with seek sync — zero offscreen `<video>` suspension and zero `&mp4=1` `1 min` duration bugs), supports zero-reload in-place HLS/4K audio switching, and filters quota-exceeded/pack 4K mirrors automatically.
- **Resilient Direct Downloads:** Resolved 4K/1080p/720p/480p direct cloud files with automatic mid-stream Range resume and HLS-to-TS download support.
- **Unified Playback Settings:** Audio track selector, subtitle selector, resolution menu (`4K`/`1080p`/`720p`/`480p`), server switcher, speed, screen fit, zoom, and brightness control.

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

- **4K UHD Catalog & Verified Badges:** Paginated & searchable 4K Ultra HD collection (`#/4k`) across verified released titles, dynamically downgrading stale `4K` badges via `Quality.markNo4k` whenever resolved streams lack playable `4K`.
- **Fast Sub-2s Start, Multi-Audio & Dolby Atmos Theater Sound:** Parallelized release verification, 850ms movie 4K hedge, wake-resilient retries, and `pointerdown` prefetch minimize cold start and false-failure delays. Automatically splits multi-audio / DD5.1 MKVs via `ffprobe` (`url` + 320kbps Stereo AAC/MP3 `/api/audio?at=N` with Dolby Pro Logic II / spatial EQ / stereo widener / upward compressor / `-1.2dB` safety limiter, `0.35s` seek preroll + `afade` + fractional `ss` lockstep sync) alongside a real-time Web Audio **Dolby Atmos DSP** engine (`Atmos Max` +200% gain, `Atmos Theater`, `Dialogue Boost`, `Original`) controllable from the player bar. Detects both `videoWidth` and `videoHeight` so cinema-aspect `1080p` (`1920x800`) and `4K` (`3840x1600`) streams always display accurate quality labels, pins `hls.js` levels cleanly to the selected tier (`1080p`/`720p`) with same-tier server fallback before stepping down, signs `bcdn*.hakunaymatata.com` URLs, and launches surround `4K` (`DDP5.1`/MKV) into **VLC** or external Android players on native Android while keeping browser playback smooth on web.
- **Resilient Direct Downloads:** Resolved 4K/1080p/720p/480p direct cloud files with automatic mid-stream Range resume and HLS-to-TS download support.
- **Strict Title, Type & Year Matching:** Enforces symmetric core-word matching, strict Movie-vs-TV isolation, year validation, and filtering of unvalidated upstream `mb2`/`MovieBoxV2` matches across HDHub4u, Movies4u, MovieBox (`detail-rec`), and WatchAnimeWorld so franchise titles (`Dune`, `Dune: Part Two`, `Dune: Part Three`, `Dune: Prophecy`) and single-word titles (`King`, `The King`) never play unrelated movies or series.
- **Unified Playback Settings:** Audio track selector, **Dolby Atmos Sound** selector (`#psound`), subtitle selector, resolution menu (`4K`/`1080p`/`720p`/`480p`), server switcher, speed, screen fit, zoom, and brightness control.

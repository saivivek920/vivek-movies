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
- **Fast Sub-2s Start, Multi-Audio, 4K Any-Player & Mass Balanced Dolby Atmos Audio:** Parallelized release verification, 350ms primary/secondary resolver hedge, early `hls.min.js` preload, `OPTIONS` `Range` CORS preflight support, 90s cached + streaming-piped `/api/hls` playlists/segments (`content-encoding` safe, preserving lower adaptive ABR tiers alongside `targetH`), 6-worker sliding-window `/api/media` (`4x` for Pixeldrain, `6x` for R2/workers including FFmpeg audio reads), soft `hls.startLoad()` stall recovery, and bounded same-language-first `fallback()` (max 4 distinct servers, never clearing `badUrls` into endless loops) eliminate "Connecting stream..." delays and "Switching server..." loops. Automatically splits multi-audio / DD5.1 MKVs via `ffprobe` (`url` + 320kbps Stereo MP3 `/api/audio?at=N` and 256kbps AAC remux sharing `buildStudioAfChain`) alongside a 6-band Web Audio **Dolby Atmos Mass** DSP engine (`Dolby Atmos Mass (Best)` default, `Dolby Atmos Extreme Bass`, `Crystal Dialogue + Punch`, `Original`) with center-locked `8.5ms` Haas 3D wrap-around depth, `statechange` + watchdog auto-resume, strict same-origin `isCorsSafe`, global first-tap `AudioContext` unlock, and soft companion drift smoothing (`1100ms` stall grace / `8.5s` reload floor) so audio never cuts out mid-playback. Detects both `videoWidth` and `videoHeight` for accurate `1080p`/`4K` labels, signs `bcdn*.hakunaymatata.com` URLs, streams `4K` smoothly **in-app**, and opens external `4K`/HD playback in **any Android player** (MX Player, VLC, Nova, MPV, System Player) via Android Chooser.
- **Resilient Direct Downloads:** Resolved 4K/1080p/720p/480p direct cloud files with automatic mid-stream Range resume and HLS-to-TS download support.
- **Strict Title, Type & Year Matching:** Enforces symmetric core-word matching, strict Movie-vs-TV isolation, year validation, and filtering of unvalidated upstream `mb2`/`MovieBoxV2` matches across HDHub4u, Movies4u, MovieBox (`detail-rec`), and WatchAnimeWorld so franchise titles (`Dune`, `Dune: Part Two`, `Dune: Part Three`, `Dune: Prophecy`) and single-word titles (`King`, `The King`) never play unrelated movies or series.
- **Unified Playback Settings:** Audio track selector, **Dolby Atmos Sound** selector (`#psound`), subtitle selector, resolution menu (`4K`/`1080p`/`720p`/`480p`), server switcher, speed, screen fit, zoom, and brightness control.

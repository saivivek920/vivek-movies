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

- **4K UHD Catalog & Verified Exact Quality Badges:** Paginated & searchable 4K Ultra HD collection (`#/4k`) across verified released titles, dynamically downgrading stale `4K` or mislabeled badges via `Quality.markNo4k` and `updateQualityLabel`, persisting normalized deduplicated available quality lists (`Quality.setList`, supporting `4K`, `1080p`, `720p`, `480p`, `360p`), accurately detecting `360p`/`480p`/`720p`/`1080p` widescreen crop heights in `inferHlsVariantHeight`, and pinning exact chosen tiers in `rewriteHlsPlaylist` so `1080p` never silently drops to `720p` via ABR.
- **Fast Sub-2s Start, Multi-Audio, 4K Any-Player & Smooth Distortion-Free Dolby Atmos Audio:** Parallelized release verification, 350ms primary/secondary resolver hedge, early `hls.min.js` preload, `OPTIONS` `Range` CORS preflight support, 90s cached + streaming-piped `/api/hls` playlists/segments, 6-worker sliding-window `/api/media` (`R2`, `Pixeldrain`, and Cloudflare Workers), soft `hls.startLoad()` stall recovery, and bounded same-language-first `fallback()` eliminate buffering and server loops. Server `buildStudioAfChain` (`alimiter=limit=0.86`, `260Hz` mud cut, balanced `makeup=1.35`, zero `softclip` saturation) and a linear, WaveShaper-free 6-band Web Audio **Dolby Atmos Pure** DSP engine (`Dolby Atmos Pure (Best)` default `+115%`, `Dolby Atmos Theater Punch` `+125%`, `Crystal Dialogue + Smooth` `+110%`, `Original`) deliver smooth, comfortable volume with deep mass beats and zero clipping or disturbance.
- **Series Episode Isolation & Classic Full-Movie Playback:** Decodes `&amp;` HTML entities on HubCloud/HubDrive `/box/` links to resolve Cloudflare R2 before Pixeldrain (`E01–E68`), strips script blocks and validates `pStart..pEnd` episode bounds to isolate single-episode `Part-Timers` streams (`E01–E60`) from multi-episode MKV packs (`isMultiEpPack`) while preventing earlier bundles from leaking into unreleased episodes (`E69+`), fixes pre-2023 movie lookup in `extractVerifiedMbFallback`, parses multi-resolution `mdisk` posts (`Magadheera` `1080p`/`720p`/`480p`), races `ZAKA_HOST` on `/api2/` & `/api3/` upstream rate-limits, and includes runtime-verified official YouTube full-movie embed playback (`resolveOfficialYoutubeMovie`) for classic Indian titles (`Mirchi`, `Athadu`, `Dookudu`) when direct MP4/HLS extractors return empty.
- **Resilient Direct Downloads:** Resolved 4K/1080p/720p/480p direct cloud files with automatic mid-stream Range resume and HLS-to-TS download support (embed streams excluded from file downloads).
- **Strict Title, Type & Year Matching:** Enforces symmetric core-word matching, strict Movie-vs-TV isolation, year validation (preventing homonym year collisions like `2016` vs `2026`), and filtering of unvalidated upstream `mb2`/`MovieBoxV2` matches across HDHub4u (`new19.hdhub4u.cl`), Movies4u (`movies4u.fan`/`fast`), MovieBox, and WatchAnimeWorld.
- **Unified Playback Settings:** Audio track selector, **Dolby Atmos Sound** selector (`#psound`), subtitle selector, resolution menu (`4K`/`1080p`/`720p`/`480p`), server switcher, speed, screen fit, zoom, and brightness control.

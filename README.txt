HDHub4u — full source (live mirror + JSON API)
================================================

A single-file Python server that mirrors the real catalogue of
new18.hdhub4u.cl and exposes it both as an HTML site and a JSON API.

Nothing is pre-baked or faked: listings, genres, posters, plots, cast,
screenshots, trailers, "Watch Online" links and every per-quality download
button are read live from the original site and cached locally in SQLite.

  Home / browse      real latest releases, real genre pages, real paging
  Detail page        real title, poster, plot, cast, director, pills,
                     trailer, screenshots, watch link, download rows
  Watch              in-site HLS player (hls.js) — never redirects out
  Download           click = file starts. Resolves the freshest signed
                     link, then streams the bytes with the real filename
  Search             local index of the real catalogue (instant)
  JSON API           everything above, CORS enabled


────────────────────────────────────────────────────────────────────
REQUIREMENTS
────────────────────────────────────────────────────────────────────
Python 3.8 or newer. Standard library only.
No pip. No node. No build step. No database server.


────────────────────────────────────────────────────────────────────
RUN IT
────────────────────────────────────────────────────────────────────
    python3 server.py 8888          # -> http://YOUR_IP:8888/

Any port below 1024 needs root:

    sudo python3 server.py 98       # -> http://YOUR_IP:98/

Port can also come from the environment:

    PORT=8888 python3 server.py

Open the port in your VPS firewall / security group, e.g.:

    sudo ufw allow 8888/tcp


────────────────────────────────────────────────────────────────────
RUN 24/7 (systemd)
────────────────────────────────────────────────────────────────────
    sudo cp deploy/hdhub4u-98.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now hdhub4u-98
    sudo systemctl status hdhub4u-98

Logs:

    journalctl -u hdhub4u-98 -f

(Edit the unit first if you want a port other than 98.)


────────────────────────────────────────────────────────────────────
CONFIG (environment variables)
────────────────────────────────────────────────────────────────────
  PORT       port to listen on (default 98)
  MAXPAGES   how many catalogue pages the background indexer sweeps for
             search (default 900, ~14,000 titles). Lower it on a small
             box, e.g. MAXPAGES=200.

  Example:  MAXPAGES=300 python3 server.py 8888


────────────────────────────────────────────────────────────────────
WHAT'S IN THE BOX
────────────────────────────────────────────────────────────────────
  server.py            the whole application (HTTP server, scraper,
                       cache, HTML renderer, HLS proxy, JSON API)
  static/style.css     site styling
  static/favicon.svg   icon
  static/blank.svg     poster placeholder
  data/catalog.db      pre-seeded catalogue: 13,071 titles, 288 cached
                       listing/detail pages, real posters + metadata
  data/img/            local copies of posters (fast, no hotlink dependency)
  deploy/              systemd unit
  verify.py            quick smoke test (health, home, search)
  verify_final.py      end-to-end check incl. playback + download
  README.txt           this file


────────────────────────────────────────────────────────────────────
FIRST RUN
────────────────────────────────────────────────────────────────────
The database ships pre-seeded, so search and browsing work on the very
first request. A background worker keeps sweeping the catalogue to stay
current — that only needs outbound network access to the source site.


────────────────────────────────────────────────────────────────────
JSON API
────────────────────────────────────────────────────────────────────
Base:  http://YOUR_IP:8888
CORS is open (Access-Control-Allow-Origin: *), so any app or front-end
can call these directly.

  /api                                       self-documenting endpoint list
  /api/health                                status + how many titles indexed
  /api/categories                            all genres with slugs
  /api/home?page=1                           latest releases, 30 per page
  /api/category/<slug>?page=1                one genre
  /api/search?q=pushpa&limit=60              search the real index
  /api/movie/<slug>                          everything for one title
  /api/qualities/<slug>                      just the quality ladder + sizes
  /api/stream/<slug>[?ep=1]                  302 -> in-site player
                                             (&json=1 -> real m3u8 + referer
                                              + ready proxied playlist URL)
  /api/download/<slug>?q=1080p[&ep=2]        302 -> instant file download
  /api/file/<slug>?q=1080p[&ep=2]            parsed JSON: direct link, size,
                                             full hop chain
  /api/resolve?u=<download page url>         unwrap any single link
  /hls?u=<m3u8>&r=<referer>                 HLS proxy (playlists rewritten,
                                             segments streamed, CORS open)
  /watch/<slug>[?ep=1]                       player page (never redirects out)
  /dl/<slug>?i=0[&ep=2]                      instant download endpoint

Examples
  /api/search?q=pushpa&limit=2
  /api/movie/pushpa-the-rise-part-1-2021-hindi-webrip-full-movie
  /api/download/pushpa-the-rise-part-1-2021-hindi-webrip-full-movie?q=1080p
  /api/file/pushpa-the-rise-part-1-2021-hindi-webrip-full-movie?q=720p
  /api/stream/dexter-resurrection-season-2-webrip-hindi-full-series?ep=1

Notes on the two important ones
  /api/file    walks upload page -> hubcloud -> cdn and returns the final
               direct file plus every hop. Series work the same way with
               &ep=N. If the host is only an ad gateway and has no file,
               the response reports "player" / "kind":"player" so your
               client can fall back to the player.
  /api/download 302s straight into the file. The server fetches the
               freshest signed URL and streams it with the real filename,
               so the CDN's short-lived links never produce a dead click.


────────────────────────────────────────────────────────────────────
HOW IT WORKS (short version)
────────────────────────────────────────────────────────────────────
* Everything is cached in data/catalog.db (SQLite, tables: posts, pages,
  details, meta). Reads are lock-guarded; the crawler writes in the
  background.
* Detail pages are parsed once and cached; every download row keeps the
  original host URL, its quality label and its size tag.
* Watch: the player page seals/unseals the source's playing address,
  proxies the m3u8 through /hls so the browser never hits the origin
  cross-origin, and rewrites playlist segment URLs on the fly.
* Download: resolve chain (upload page -> host -> cdn) with a hard time
  budget, then a range-based relay so the browser gets a normal,
  resumable file download with the correct name. If the direct link
  can't be resolved in time, it falls back to streaming the HLS, so a
  click always produces a file.
* Posters are proxied through /img and stored in data/img, so the site
  doesn't depend on hotlink permissions.


────────────────────────────────────────────────────────────────────
TROUBLESHOOTING
────────────────────────────────────────────────────────────────────
Port already in use
    ss -lntp | grep 8888      # find the PID, stop it, or pick another port

Can't reach it from outside
    - check the port is open in ufw AND your VPS provider firewall
    - confirm it's listening:  ss -lntp | grep 8888

Search feels empty on a fresh box
    The indexer is still sweeping. /api/health shows the live count.

Detail page slow on first hit for a brand-new title
    Expected: it's fetching and parsing that title live, then it's cached.

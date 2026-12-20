// Local preview server: serves dist/ and reverse-proxies the resolver prefixes the same way
// the deployed site's .api-proxy lines do. Only used for local end-to-end testing.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4178);
// Local preview server: serves dist/ and reverse-proxies the resolver prefixes the same way
const MIRROR = process.env.MIRROR || '';
const ROUTES = MIRROR
  ? { '/api2/': `${MIRROR}/api2/`, '/api3/': `${MIRROR}/api3/` }
  : {
      '/api2/': 'https://embed.reelsdownload.online/api/cinemaos-extract',
      '/api3/': 'https://embed.reelsdownload.online/api/stream',
    };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

http
  .createServer((req, res) => {
    const url = req.url || '/';
    const route = Object.keys(ROUTES).find((p) => url.startsWith(p));
    if (route) {
      const upstream = ROUTES[route] + url.slice(route.length);
      const u = new URL(upstream);
      const preq = https.request(
        { hostname: u.hostname, path: u.pathname + u.search, method: req.method, headers: { ...req.headers, host: u.hostname } },
        (pres) => {
          res.writeHead(pres.statusCode || 502, pres.headers);
          pres.pipe(res);
        },
      );
      preq.on('error', () => {
        res.writeHead(502);
        res.end('upstream error');
      });
      req.pipe(preq);
      return;
    }
    let file = path.join(ROOT, decodeURIComponent(url.split('?')[0]));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(ROOT, 'index.html');
    }
    const stat = fs.statSync(file);
    const contentType = TYPES[path.extname(file)] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      const start = match && match[1] ? Number(match[1]) : 0;
      const end = match && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'content-type': contentType,
        'content-length': end - start + 1,
        'content-range': `bytes ${start}-${end}/${stat.size}`,
        'accept-ranges': 'bytes',
      });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': stat.size,
      'accept-ranges': 'bytes',
    });
    fs.createReadStream(file).pipe(res);
  })
  .listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`local serve on http://${process.env.HOST || '127.0.0.1'}:${PORT}`));

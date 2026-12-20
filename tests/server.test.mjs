import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.mjs';

let server;
let baseUrl;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe('VIVEK MOVIES Backend Server', () => {
  it('serves health endpoint with security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'vivek-movies');
  });

  it('serves SPA HTML with ETag and 304 caching', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /VIVEK MOVIES/);
    const etag = res.headers.get('etag');
    assert.ok(etag);

    const res304 = await fetch(`${baseUrl}/`, { headers: { 'If-None-Match': etag } });
    assert.equal(res304.status, 304);
  });

  it('validates TMDB proxy allowlist and blocks traversal', async () => {
    const bad = await fetch(`${baseUrl}/api/tmdb/trending/%252e%252e/account`);
    assert.equal(bad.status, 400);

    const badEndpoint = await fetch(`${baseUrl}/api/tmdb/account/123`);
    assert.equal(badEndpoint.status, 400);
  });

  it('validates resolver parameters on /api2/ and /api3/', async () => {
    const badType = await fetch(`${baseUrl}/api2/?type=bad&tmdb_id=123`);
    assert.equal(badType.status, 400);

    const badId = await fetch(`${baseUrl}/api3/?type=movie&tmdb_id=abc`);
    assert.equal(badId.status, 400);
  });

  it('blocks SSRF targets on subtitle proxy /api/subs', async () => {
    const ssrf = await fetch(`${baseUrl}/api/subs?url=${encodeURIComponent('http://127.0.0.1:8080/secret')}`);
    assert.equal(ssrf.status, 400);
  });

  it('supports profile auth, signed session cookie, and watchlist/progress sync', async () => {
    const username = `tester_${Date.now()}`;
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, passcode: '9988' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.user.username, username);
    assert.ok(loginData.token);

    const syncRes = await fetch(`${baseUrl}/api/auth/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({
        watchlist: [{ id: 693134, media_type: 'movie', title: 'Dune: Part Two', poster: null, backdrop: null, year: '2024', rating: 8.2 }],
        preferredLang: 'te',
      }),
    });
    assert.equal(syncRes.status, 200);
    const synced = await syncRes.json();
    assert.equal(synced.user.watchlist.length, 1);
    assert.equal(synced.user.preferredLang, 'te');

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    });
    const me = await meRes.json();
    assert.equal(me.user.username, username);
    assert.equal(me.user.watchlist[0].id, 693134);
  });

  it('tracks real-time telemetry heartbeats without fabricated numbers', async () => {
    const sid = `test-sid-${Date.now()}`;
    const hb = await fetch(`${baseUrl}/api/telemetry/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: sid,
        mode: 'watching',
        mediaType: 'movie',
        mediaId: 693134,
        title: 'Dune: Part Two',
        quality: '1080p',
        audio: 'Telugu',
      }),
    });
    assert.equal(hb.status, 200);

    const statsRes = await fetch(`${baseUrl}/api/stats`);
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.ok(stats.currentlyWatching >= 1);
    assert.ok(stats.totalActiveSessions >= 1);
    assert.ok(stats.liveByTitle.some((m) => m.mediaId === 693134));
    assert.ok(stats.mostWatched.length >= 1);

    await fetch(`${baseUrl}/api/telemetry/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid }),
    });
  });

  it('generates and serves multi-audio multi-bitrate synthetic HLS stream with Range support', async () => {
    const masterRes = await fetch(`${baseUrl}/api/test-stream/master.m3u8`);
    assert.equal(masterRes.status, 200);
    const masterText = await masterRes.text();
    assert.match(masterText, /#EXTM3U/);
    assert.match(masterText, /NAME="English"/);
    assert.match(masterText, /NAME="Hindi"/);
    assert.match(masterText, /RESOLUTION=1280x720/);
    assert.match(masterText, /RESOLUTION=640x360/);

    const segRes = await fetch(`${baseUrl}/api/test-stream/v720_000.ts`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(segRes.status, 206);
    const chunk = await segRes.arrayBuffer();
    assert.equal(chunk.byteLength, 1024);

    const vttRes = await fetch(`${baseUrl}/api/test-stream/subs_en.vtt`);
    assert.equal(vttRes.status, 200);
    const vttText = await vttRes.text();
    assert.match(vttText, /^WEBVTT/);
  });

  it('exposes real request latency percentiles and cache metrics', async () => {
    const res = await fetch(`${baseUrl}/api/metrics`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.requests.total >= 1);
    assert.ok(typeof body.latencyMs.p50 === 'number');
    assert.ok(typeof body.latencyMs.p95 === 'number');
    assert.ok(typeof body.latencyMs.p99 === 'number');
  });

  it('returns 429 with Retry-After cleanly when rate limit burst is exceeded', async () => {
    const results = await Promise.all(
      Array.from({ length: 800 }, () => fetch(`${baseUrl}/api/health`)),
    );
    const limited = results.find((r) => r.status === 429);
    assert.ok(limited);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  });
});

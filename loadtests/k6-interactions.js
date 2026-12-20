import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4178';
const STAGE_MODE = __ENV.STAGE_MODE || 'calibrated'; // 'calibrated' for single-device, 'full10k' for distributed staging

export const errorRate = new Rate('http_errors');

export const options =
  STAGE_MODE === 'full10k'
    ? {
        stages: [
          { duration: '30s', target: 1000 },
          { duration: '45s', target: 2000 },
          { duration: '1m', target: 5000 },
          { duration: '1m', target: 10000 },
          { duration: '30s', target: 0 },
        ],
        thresholds: {
          http_req_failed: ['rate<0.02'],
          http_req_duration: ['p(95)<500', 'p(99)<1200'],
        },
      }
    : {
        // Local single-device progressive verification up to 500 concurrent VUs
        stages: [
          { duration: '5s', target: 100 },
          { duration: '8s', target: 250 },
          { duration: '10s', target: 500 },
          { duration: '5s', target: 0 },
        ],
        thresholds: {
          http_req_failed: ['rate<0.01'],
          http_req_duration: ['p(95)<250'],
        },
      };

const PLATFORMS = ['netflix', 'prime-video', 'jiohotstar', 'zee5', 'sonyliv', 'crunchyroll'];

export default function () {
  const headers = __ENV.LOAD_TEST_KEY ? { 'X-Load-Test-Key': __ENV.LOAD_TEST_KEY } : {};

  // 1. Homepage shell + cached trending catalog + real-time stats
  const homeRes = http.get(`${BASE}/`, { headers });
  check(homeRes, { 'home 200': (r) => r.status === 200 });
  errorRate.add(homeRes.status >= 400);

  const trendingRes = http.get(`${BASE}/api/tmdb/trending/all/week?language=en-US`, { headers });
  check(trendingRes, { 'tmdb trending 200': (r) => r.status === 200 });
  errorRate.add(trendingRes.status >= 400);

  const statsRes = http.get(`${BASE}/api/stats`, { headers });
  check(statsRes, { 'stats 200': (r) => r.status === 200 });
  errorRate.add(statsRes.status >= 400);

  // 2. OTT Platform catalog & visit telemetry
  const slug = PLATFORMS[__VU % PLATFORMS.length];
  const jioRes = http.get(
    `${BASE}/api/tmdb/discover/movie?include_adult=false&language=en-US&page=1&sort_by=popularity.desc&watch_region=IN&with_watch_providers=2336%7C122`,
    { headers },
  );
  check(jioRes, { 'ott catalog 200': (r) => r.status === 200 });
  errorRate.add(jioRes.status >= 400);

  const platRes = http.post(
    `${BASE}/api/telemetry/platform`,
    JSON.stringify({ slug }),
    { headers: { ...headers, 'Content-Type': 'application/json' } },
  );
  check(platRes, { 'platform telemetry 200': (r) => r.status === 200 });
  errorRate.add(platRes.status >= 400);

  // 3. Player heartbeat
  const hbRes = http.post(
    `${BASE}/api/telemetry/heartbeat`,
    JSON.stringify({
      sessionId: `k6-vu-${__VU}`,
      mode: 'watching',
      mediaType: 'movie',
      mediaId: 693134,
      title: 'Dune: Part Two',
      platform: slug,
      quality: '1080p',
      audio: 'English',
    }),
    { headers: { ...headers, 'Content-Type': 'application/json' } },
  );
  check(hbRes, { 'heartbeat 200': (r) => r.status === 200 });
  errorRate.add(hbRes.status >= 400);

  sleep(0.2);
}

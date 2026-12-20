import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:4178';
const STAGE_MODE = __ENV.STAGE_MODE || 'calibrated';

export const segmentFailRate = new Rate('segment_failures');
export const manifestDuration = new Trend('manifest_startup_ms');

export const options =
  STAGE_MODE === 'full20k'
    ? {
        stages: [
          { duration: '1m', target: 5000 },
          { duration: '2m', target: 10000 },
          { duration: '2m', target: 20000 },
          { duration: '1m', target: 0 },
        ],
        thresholds: {
          segment_failures: ['rate<0.01'],
          manifest_startup_ms: ['p(95)<400'],
        },
      }
    : {
        stages: [
          { duration: '5s', target: 150 },
          { duration: '10s', target: 400 },
          { duration: '5s', target: 0 },
        ],
        thresholds: {
          segment_failures: ['rate<0.01'],
        },
      };

export default function () {
  const headers = __ENV.LOAD_TEST_KEY ? { 'X-Load-Test-Key': __ENV.LOAD_TEST_KEY } : {};

  // 1. Master playlist startup
  const master = http.get(`${BASE}/api/test-stream/master.m3u8`, { headers });
  manifestDuration.add(master.timings.duration);
  const okMaster = check(master, { 'master 200': (r) => r.status === 200 });
  segmentFailRate.add(!okMaster);

  // 2. Variant + audio playlist + subtitle VTT
  const responses = http.batch([
    ['GET', `${BASE}/api/test-stream/v720.m3u8`, null, { headers }],
    ['GET', `${BASE}/api/test-stream/a_en.m3u8`, null, { headers }],
    ['GET', `${BASE}/api/test-stream/subs_en.vtt`, null, { headers }],
  ]);
  for (const r of responses) {
    segmentFailRate.add(r.status !== 200);
  }

  // 3. Video + audio TS segments
  const segs = http.batch([
    ['GET', `${BASE}/api/test-stream/v720_000.ts`, null, { headers }],
    ['GET', `${BASE}/api/test-stream/a_en_000.ts`, null, { headers }],
  ]);
  for (const s of segs) {
    segmentFailRate.add(s.status !== 200);
  }

  sleep(0.25);
}

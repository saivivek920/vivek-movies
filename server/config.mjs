import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');
export const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

export const CONFIG = {
  host: process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1'),
  port: Number(process.env.PORT || 4178),
  tmdbApiKey: process.env.TMDB_API_KEY || '0cf86c54213b53cde3a962cefaa89d90',
  tmdbBase: 'https://api.themoviedb.org/3',
  upstreamCinemaOs: process.env.UPSTREAM_CINEMAOS || 'https://embed.reelsdownload.online/api/cinemaos-extract',
  upstreamStream: process.env.UPSTREAM_STREAM || 'https://embed.reelsdownload.online/api/stream',
  upstreamSubsHost: 'embed.reelsdownload.online',
  sessionSecret: process.env.SESSION_SECRET || 'vivek-movies-dev-secret-change-in-prod',
  rateLimitRpm: Number(process.env.RATE_LIMIT_RPM || 2400),
  rateLimitBurst: Number(process.env.RATE_LIMIT_BURST || 400),
  loadTestBypassKey: process.env.LOAD_TEST_KEY || '',
  enableCluster: process.env.ENABLE_CLUSTER === '1',
};

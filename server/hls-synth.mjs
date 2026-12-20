import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates and caches an authorized synthetic multi-variant HLS + multi-audio
 * + WebVTT test stream using ffmpeg (when present) for E2E verification and
 * high-concurrency synthetic streaming benchmarks without hitting third-party CDNs.
 */
export class SyntheticHlsAssets {
  constructor(cacheDir) {
    this.dir = path.join(cacheDir, 'synth-hls');
    this.ready = false;
    this.initPromise = null;
  }

  async ensureReady() {
    if (this.ready) return true;
    if (this.initPromise) return this.initPromise;
    this.initPromise = Promise.resolve().then(() => {
      try {
        const masterPath = path.join(this.dir, 'master.m3u8');
        if (fs.existsSync(masterPath) && fs.existsSync(path.join(this.dir, 'v720_000.ts'))) {
          this.ready = true;
          return true;
        }
        fs.mkdirSync(this.dir, { recursive: true });

        // Generate 2 video variants (720p + 360p) + 2 distinct audio tracks (English 440Hz, Hindi 660Hz)
        // using ffmpeg synthetic sources so HLS audio & quality switching are truly testable.
        execFileSync(
          'ffmpeg',
          [
            '-y',
            '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=12',
            '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=12',
            '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=12',
            '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100:duration=12',
            '-map', '0:v', '-c:v:0', 'libx264', '-preset', 'ultrafast', '-g', '48', '-keyint_min', '48', '-b:v:0', '1200k',
            '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
            '-hls_segment_filename', path.join(this.dir, 'v720_%03d.ts'),
            path.join(this.dir, 'v720.m3u8'),
            '-map', '1:v', '-c:v:0', 'libx264', '-preset', 'ultrafast', '-g', '48', '-keyint_min', '48', '-b:v:0', '450k',
            '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
            '-hls_segment_filename', path.join(this.dir, 'v360_%03d.ts'),
            path.join(this.dir, 'v360.m3u8'),
            '-map', '2:a', '-c:a:0', 'aac', '-b:a:0', '96k',
            '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
            '-hls_segment_filename', path.join(this.dir, 'a_en_%03d.ts'),
            path.join(this.dir, 'a_en.m3u8'),
            '-map', '3:a', '-c:a:0', 'aac', '-b:a:0', '96k',
            '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
            '-hls_segment_filename', path.join(this.dir, 'a_hi_%03d.ts'),
            path.join(this.dir, 'a_hi.m3u8'),
          ],
          { stdio: 'ignore', timeout: 30000 },
        );

        const master = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="a_en.m3u8"',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hi",DEFAULT=NO,AUTOSELECT=YES,URI="a_hi.m3u8"',
          '#EXT-X-STREAM-INF:BANDWIDTH=1350000,RESOLUTION=1280x720,CODECS="avc1.42e01e,mp4a.40.2",AUDIO="aud"',
          'v720.m3u8',
          '#EXT-X-STREAM-INF:BANDWIDTH=560000,RESOLUTION=640x360,CODECS="avc1.42e01e,mp4a.40.2",AUDIO="aud"',
          'v360.m3u8',
          '',
        ].join('\n');
        fs.writeFileSync(masterPath, master);

        const vttEn = [
          'WEBVTT',
          '',
          '00:00:00.200 --> 00:00:05.000',
          'VIVEK MOVIES — Synthetic HD Test Stream (English)',
          '',
          '00:00:05.200 --> 00:00:11.500',
          'Adaptive bitrate and multi-audio verified.',
          '',
        ].join('\n');
        fs.writeFileSync(path.join(this.dir, 'subs_en.vtt'), vttEn);

        const vttHi = [
          'WEBVTT',
          '',
          '00:00:00.200 --> 00:00:05.000',
          'VIVEK MOVIES — सिंथेटिक स्ट्रीम (Hindi)',
          '',
          '00:00:05.200 --> 00:00:11.500',
          'ऑडियो और सबटाइटल जांच सफल।',
          '',
        ].join('\n');
        fs.writeFileSync(path.join(this.dir, 'subs_hi.vtt'), vttHi);

        this.ready = true;
        return true;
      } catch {
        this.ready = false;
        return false;
      }
    });
    return this.initPromise;
  }

  resolveFile(relName) {
    const clean = path.basename(relName);
    if (!clean || clean.includes('..')) return null;
    const full = path.join(this.dir, clean);
    if (!full.startsWith(this.dir) || !fs.existsSync(full)) return null;
    return full;
  }
}

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  audioLabel,
  expandSources,
  pickPreferredAudioKey,
  type Source,
} from '../src/lib/sources.ts';
import { findPlatform, PLATFORMS } from '../src/lib/tmdb.ts';

describe('Stream Source & OTT Provider Logic', () => {
  const sampleSources: Source[] = [
    {
      id: 's-pt',
      provider: 'CinemaOS',
      label: 'Delta - Portuguese (BR)',
      quality: '1080p',
      height: 1080,
      kind: 'mp4',
      url: 'https://cdn.example.com/pt_1080.mp4',
      alt: ['https://mirror.example.com/pt_1080.mp4'],
      tracks: [{ label: 'English', lang: 'en', url: 'https://subs.example.com/en.vtt' }],
      verified: true,
      latency: 110,
    },
    {
      id: 's-te',
      provider: 'CinemaOS',
      label: 'Eta - Telugu',
      quality: '1080p',
      height: 1080,
      kind: 'mp4',
      url: 'https://cdn.example.com/te_1080.mp4',
      alt: [],
      tracks: [],
      verified: true,
      latency: 140,
    },
    {
      id: 's-hi',
      provider: 'CinemaOS',
      label: 'Gamma - Hindi',
      quality: '720p',
      height: 720,
      kind: 'mp4',
      url: 'https://cdn.example.com/hi_720.mp4',
      alt: [],
      tracks: [],
      verified: true,
      latency: 130,
    },
  ];

  it('extracts clean audio language labels', () => {
    assert.equal(audioLabel(sampleSources[0]), 'Portuguese (BR)');
    assert.equal(audioLabel(sampleSources[1]), 'Telugu');
  });

  it('selects preferred audio language instead of blindly taking Portuguese', () => {
    assert.equal(pickPreferredAudioKey(sampleSources, 'te', 'en'), 'CinemaOS::Telugu');
    assert.equal(pickPreferredAudioKey(sampleSources, 'hi', 'en'), 'CinemaOS::Hindi');
  });

  it('expands primary URL and mirrors in priority order', () => {
    const candidates = expandSources(sampleSources);
    assert.equal(candidates.length, 4);
    assert.equal(candidates[0].url, 'https://cdn.example.com/pt_1080.mp4');
    assert.equal(candidates[1].url, 'https://mirror.example.com/pt_1080.mp4');
  });

  it('configures accurate regional OTT provider identifiers including JioHotstar, ZEE5, SonyLIV, and Crunchyroll', () => {
    assert.equal(PLATFORMS.length, 8);
    const jh = findPlatform('jiohotstar');
    assert.ok(jh);
    assert.equal(jh.region, 'IN');
    assert.match(jh.ids, /2336/);

    const zee = findPlatform('zee5');
    assert.equal(zee?.region, 'IN');
    assert.equal(zee?.ids, '232');

    const cr = findPlatform('crunchyroll');
    assert.equal(cr?.ids, '283');
  });
});

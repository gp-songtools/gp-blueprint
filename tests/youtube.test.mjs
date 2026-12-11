import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTrackFromMeta,
  extractYouTubeUrls,
  matchesTrack,
  rankAlternateVideos,
  resolveAlternateYouTubeVideos,
  parseDurationInput,
  formatDurationInput,
  lookupTrackDuration,
} from '../src/youtube.js';

test('parseTrackFromMeta infers missing artist and song and strips Topic/VEVO/official suffixes', () => {
  assert.deepEqual(
    parseTrackFromMeta({ title: 'One More Time', author: 'Daft Punk - Topic' }),
    { artist: 'Daft Punk', song: 'One More Time' },
  );
  assert.deepEqual(
    parseTrackFromMeta({ title: 'Daft Punk - One More Time (Official Video)', author: 'DaftPunkVEVO' }),
    { artist: 'Daft Punk', song: 'One More Time' },
  );
  assert.deepEqual(
    parseTrackFromMeta({ title: 'Other - Song', author: 'Other' }, { artist: 'Typed Artist', song: 'Typed Song' }),
    { artist: 'Typed Artist', song: 'Typed Song' },
  );
});

test('extractYouTubeUrls normalizes, deduplicates, strips trailing punctuation, and excludes rejected URL', () => {
  const raw = [
    'Try https://music.youtube.com/watch?v=AAAAAAAAAAA,',
    'or https://youtu.be/BBBBBBBBBBB.',
    'Duplicate: https://www.youtube.com/watch?v=BBBBBBBBBBB',
    'Valid 2: https://www.youtube.com/watch?v=CCCCCCCCCCC)',
  ].join('\n');
  assert.deepEqual(
    extractYouTubeUrls(raw, { excludeUrl: 'https://www.youtube.com/watch?v=AAAAAAAAAAA' }),
    [
      'https://www.youtube.com/watch?v=BBBBBBBBBBB',
      'https://www.youtube.com/watch?v=CCCCCCCCCCC',
    ],
  );
});

test('matchesTrack accepts matching track titles and rejects unrelated videos', () => {
  assert.equal(matchesTrack({ title: 'Daft Punk - One More Time (Official Audio)', author: 'Daft Punk' }, { artist: 'Daft Punk', song: 'One More Time' }), true);
  assert.equal(matchesTrack({ title: 'Cooking Pasta Tutorial', author: 'Chef Channel' }, { artist: 'Daft Punk', song: 'One More Time' }), false);
});

test('rankAlternateVideos prefers Official Audio/Video over Topic tracks, covers, and live clips', () => {
  const ranked = rankAlternateVideos([
    { url: 'u1', title: 'One More Time', author: 'Daft Punk - Topic' },
    { url: 'u2', title: 'One More Time (Acoustic Cover)', author: 'Random Guitarist' },
    { url: 'u3', title: 'Daft Punk - One More Time (Official Audio)', author: 'Daft Punk' },
    { url: 'u4', title: 'Daft Punk - One More Time (Live at Coachella)', author: 'Fan' },
  ]);
  assert.deepEqual(ranked.map((r) => r.url), ['u3', 'u4', 'u2', 'u1']);
});

test('resolveAlternateYouTubeVideos uses oEmbed + Gemini google_search grounding and verifies candidates', async () => {
  const origFetch = globalThis.fetch;
  let searchBody = null;
  globalThis.fetch = async (url, init = {}) => {
    const s = String(url);
    if (s.includes('youtube.com/oembed')) {
      if (s.includes('AAAAAAAAAAA')) {
        return new Response(JSON.stringify({ title: 'One More Time', author_name: 'Daft Punk - Topic' }), { status: 200 });
      }
      if (s.includes('BBBBBBBBBBB')) {
        return new Response('Not Found', { status: 404 }); // hallucinated / private
      }
      if (s.includes('CCCCCCCCCCC')) {
        return new Response(JSON.stringify({ title: 'Daft Punk - One More Time (Official Video)', author_name: 'Daft Punk' }), { status: 200 });
      }
      if (s.includes('DDDDDDDDDDD')) {
        return new Response(JSON.stringify({ title: 'Unrelated Cat Video', author_name: 'Cats' }), { status: 200 });
      }
    }
    if (s.includes(':generateContent')) {
      searchBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: [
                'https://www.youtube.com/watch?v=AAAAAAAAAAA', // rejected original
                'https://www.youtube.com/watch?v=BBBBBBBBBBB', // 404
                'https://www.youtube.com/watch?v=CCCCCCCCCCC', // real official video
                'https://www.youtube.com/watch?v=DDDDDDDDDDD', // unrelated
              ].join('\n'),
            }],
          },
        }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Unexpected', { status: 500 });
  };

  try {
    const results = await resolveAlternateYouTubeVideos({
      apiKey: 'test-key',
      model: 'gemini-3-flash',
      rejectedUrl: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
      artist: 'Daft Punk',
      song: '', // intentionally empty: should infer "One More Time" via oEmbed
    });
    assert.deepEqual(searchBody.tools, [{ google_search: {} }]);
    assert.match(searchBody.contents[0].parts[0].text, /One More Time/);
    assert.deepEqual(results, [{
      url: 'https://www.youtube.com/watch?v=CCCCCCCCCCC',
      title: 'Daft Punk - One More Time (Official Video)',
      author: 'Daft Punk',
    }]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('parseDurationInput and formatDurationInput handle m:ss, raw seconds, and invalid values', () => {
  assert.equal(parseDurationInput('3:45'), 225);
  assert.equal(parseDurationInput('05:20'), 320);
  assert.equal(parseDurationInput('210'), 210);
  assert.equal(parseDurationInput('3:75'), 0);
  assert.equal(parseDurationInput(''), 0);
  assert.equal(parseDurationInput('abc'), 0);
  assert.equal(formatDurationInput(320), '5:20');
  assert.equal(formatDurationInput(0), '');
});

test('lookupTrackDuration infers title from oEmbed and matches duration via iTunes Search API', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes('youtube.com/oembed')) {
      return new Response(JSON.stringify({ title: 'One More Time', author_name: 'Daft Punk - Topic' }), { status: 200 });
    }
    if (s.includes('itunes.apple.com/search')) {
      return new Response(JSON.stringify({
        results: [
          { trackName: 'Unrelated Song', artistName: 'Other', trackTimeMillis: 180000 },
          { trackName: 'One More Time', artistName: 'Daft Punk', trackTimeMillis: 320357 },
        ],
      }), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  };
  try {
    const hit = await lookupTrackDuration({ youtubeUrl: 'https://www.youtube.com/watch?v=AAAAAAAAAAA' });
    assert.deepEqual(hit, { durationSec: 320, title: 'One More Time', artist: 'Daft Punk' });
  } finally {
    globalThis.fetch = origFetch;
  }
});

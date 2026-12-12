// ACE-Step prompt, lyrics and duration helpers. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SongSpec as S, specWrite, canSaveAce, ACE_SECTION } from '../src/spec.js';
import { parseSunoText } from '../src/gemini.js';
import { aceLyrics, aceDuration } from '../src/lyrics.js';

test('parseSunoText returns the @@ACE tags separately', () => {
  const p = parseSunoText('@@STYLE\nfolk\n@@MOZART\nA brief\n@@ACE\nindie folk, 2010s, warm, 89 BPM, Ab minor\n@@TEMPO\nbpm: 89\nkey: Ab minor\n@@END\n', true);
  assert.equal(p.ace, 'indie folk, 2010s, warm, 89 BPM, Ab minor');
  assert.equal(p.mozart, 'A brief');
  assert.equal(parseSunoText('@@STYLE\nfolk\n@@END\n', true).ace, '');
});

test('aceLyrics converts pipe, colon and bare section tags and leaves lyric lines alone', () => {
  const src = '[CHORUS|euphoric|full band]\nOne more night out\n[Verse 1: sparse, bass-driven]\n[PRE-CHORUS]\n[VERSE 1]\nSing [this] line: now';
  assert.equal(aceLyrics(src), '[Chorus - euphoric, full band]\nOne more night out\n[Verse 1 - sparse, bass-driven]\n[Pre-Chorus]\n[Verse 1]\nSing [this] line: now');
  assert.equal(aceLyrics(''), '');
});

test('aceDuration sums seconds + 10 and clamps to 60-600', () => {
  assert.equal(aceDuration([{ seconds: 30 }, { seconds: 100 }]), 140);
  assert.equal(aceDuration([{ seconds: 20 }]), 60);
  assert.equal(aceDuration([{ seconds: 900 }]), 600);
  assert.equal(aceDuration([{ seconds: 0 }, {}]), 0);
  assert.equal(aceDuration([]), 0);
});

test('specWrite works with the vendored library and only writes the ACE section when it exists', () => {
  const doc = S.parse ? S.parse('') : S.create?.();
  assert.doesNotThrow(() => specWrite(doc, { style: 'folk', ace: 'folk, warm', sections: [] }, { used: [] }));
  assert.equal(!!S.section(doc, ACE_SECTION), canSaveAce);
});

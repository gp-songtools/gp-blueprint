// Audio-only runs: no artist, title or MusicAtlas; a clip without words gets a structure from its genre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, parseSunoText } from '../src/gemini.js';

const clip = (o = {}) => buildPrompt({ artist: '', song: '', topic: '', lyrics: '', hasAudio: true, ...o });

test('a clip alone asks for a genre structure when it has no sung words', () => {
  const p = clip();
  assert.match(p, /build your own complete song structure/);
  assert.match(p, /Only when that genre is normally instrumental/);
  assert.match(p, /^vocals: <yes if/m);
});

test('a topic always gets sung sections', () => {
  const p = clip({ topic: 'rain' });
  assert.match(p, /must have sung sections/);
  assert.doesNotMatch(p, /Only when that genre is normally instrumental/);
});

test('a title without an artist never reaches Gemini', () => {
  assert.doesNotMatch(clip({ song: 'My Demo Title' }), /My Demo Title/);
});

test('named artists and pasted lyrics keep their own structure rules', () => {
  const blocks = [{ name: '', lines: ['a b'], syl: [2], ends: ['b'] }];
  for (const p of [clip({ artist: 'Some Artist' }), clip({ lyrics: 'a b', blocks }), buildPrompt({ artist: 'Some Artist' })]) {
    assert.doesNotMatch(p, /build your own complete song structure|^vocals:/m);
  }
});

test('parseSunoText reads whether the clip had words', () => {
  const t = (v) => parseSunoText(`@@TEMPO\nbpm: 90\nkey: A minor\n${v}@@END`, true);
  assert.equal(t('vocals: no\n').noVocals, true);
  assert.equal(t('vocals: yes\n').noVocals, false);
  assert.equal(t('').noVocals, false);
  assert.equal(t('vocals: no\n').key, 'A minor');
});

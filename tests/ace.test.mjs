// ACE-Step prompt, lyrics and duration helpers. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SongSpec as S, specWrite, canSaveAce, ACE_SECTION } from '../src/spec.js';
import { parseSunoText, buildPrompt } from '../src/gemini.js';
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
  assert.equal(aceLyrics('[CHORUS|euphoric|soaring belted vocals|full band|explosive lift|wide reverb|arena mix]\nla'), '[Chorus - euphoric, soaring belted vocals]\nla');
});

test('aceLyrics uses Gemini\'s ACE-Step tags in order when there is one per section, else converts', () => {
  const src = '[INTRO|calm|guitar]\n\n[VERSE 1|soft|male vocal]\nline one\n\n[CHORUS|big|layered|drums]\nline two';
  const tags = ['[Intro - ambient]', '[Verse 1 - sparse]', '[Chorus - explosive]'];
  assert.equal(aceLyrics(src, tags), '[Intro - ambient]\n\n[Verse 1 - sparse]\nline one\n\n[Chorus - explosive]\nline two');
  assert.equal(aceLyrics(src, tags.slice(0, 2)), '[Intro - calm, guitar]\n\n[Verse 1 - soft, male vocal]\nline one\n\n[Chorus - big, layered]\nline two');
  const p = parseSunoText('@@ACE\nfolk, warm\n@@ACETAGS\n[Intro - ambient]\nnot a tag\n[Chorus]\n@@LYRICS\n[INTRO]\n@@END\n', true);
  assert.deepEqual(p.aceTags, ['[Intro - ambient]', '[Chorus]']);
  assert.match(buildPrompt({ artist: 'X', song: '', topic: '', lyrics: '', blocks: [], reference: '' }), /@@STRUCTURE[\s\S]*@@ACETAGS[\s\S]*@@LYRICS/);
  assert.match(buildPrompt({ artist: 'X', song: '', topic: '', lyrics: '', blocks: [], reference: '' }), /Never put tempo, BPM, key/);
});

test('aceDuration sums seconds + 10 and clamps to 60-600', () => {
  assert.equal(aceDuration([{ seconds: 30 }, { seconds: 100 }]), 140);
  assert.equal(aceDuration([{ seconds: 20 }]), 60);
  assert.equal(aceDuration([{ seconds: 900 }]), 600);
  assert.equal(aceDuration([{ seconds: 0 }, {}]), 0);
  assert.equal(aceDuration([]), 0);
});

test('aceDuration uses the lyrics when they need more time than the structure', () => {
  const lyr = '[VERSE 1|calm]\n' + Array(40).fill('a line').join('\n') + '\n\n[CHORUS]\nhook';
  // 41 sung lines at 120 BPM: 4 s each = 164 s, plus a 16 s instrumental intro = 180 s, + 10
  assert.equal(aceDuration([{ seconds: 16, lines: 0 }, { seconds: 60, lines: 40 }, { seconds: 10, lines: 1 }], lyr, '120'), 190);
  // the structure wins when it is longer
  assert.equal(aceDuration([{ seconds: 300, lines: 4 }], 'a\nb\nc\nd', 120), 310);
  // slow and fast tempos stay within 3-6 s a line; no tempo means 4 s
  assert.equal(aceDuration([], Array(20).fill('x').join('\n'), 60), 130);
  assert.equal(aceDuration([], Array(20).fill('x').join('\n'), 200), 70);
  assert.equal(aceDuration([], Array(20).fill('x').join('\n')), 90);
});

test('specWrite works with the vendored library and only writes the ACE section when it exists', () => {
  const doc = S.parse ? S.parse('') : S.create?.();
  assert.doesNotThrow(() => specWrite(doc, { style: 'folk', ace: 'folk, warm', sections: [] }, { used: [] }));
  assert.equal(!!S.section(doc, ACE_SECTION), canSaveAce);
});

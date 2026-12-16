// The Gemini prompt asks for named, era-accurate gear and a plain-words mix, never technical numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../src/gemini.js';

test('style, stems and loop ask for era-accurate named gear and a plain-words mix', () => {
  const p = buildPrompt({ artist: 'Some Artist', song: 'Some Song' });
  const style = p.slice(p.indexOf('@@STYLE'), p.indexOf('@@MOZART'));
  assert.match(style, /true to the era/);
  assert.match(style, /at most three or four named pieces/);
  assert.match(style, /never use technical numbers such as sample rate, bit depth or LUFS/);
  assert.match(style, /production and mix/);
  const stems = p.slice(p.indexOf('@@STEMS'), p.indexOf('@@SOUND'));
  assert.match(stems, /era-accurate model or gear/);
  const sound = p.slice(p.indexOf('@@SOUND'), p.indexOf('@@STRUCTURE'));
  assert.match(sound, /named gear where it defines the sound/);
  const mozart = p.slice(p.indexOf('@@MOZART'), p.indexOf('@@ACE'));
  assert.doesNotMatch(mozart, /TR-808/, 'Mozart brief unchanged');
});

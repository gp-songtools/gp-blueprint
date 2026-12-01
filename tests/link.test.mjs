// Inputs handed over in the address by another tool (Randomash's similar songs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkInputs } from '../src/gemini.js';

test('linkInputs fills artist, song and a normalized YouTube link', () => {
  const r = linkInputs('?artist=Daft%20Punk&song=One%20More%20Time&youtube=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DFGBhQbmPwH8&from=randomash');
  assert.deepEqual(r, { artist: 'Daft Punk', song: 'One More Time', youtube: 'https://www.youtube.com/watch?v=FGBhQbmPwH8', from: 'randomash' });
});

test('linkInputs ignores a bad YouTube link and odd from values, and returns null with nothing useful', () => {
  const r = linkInputs('?artist=%20A%20%20B%20&youtube=https%3A%2F%2Fevil.example%2Fx&from=%3Cscript%3E');
  assert.deepEqual(r, { artist: 'A B', song: '', youtube: '', from: '' });
  assert.equal(linkInputs(''), null);
  assert.equal(linkInputs('?topic=x'), null);
  assert.equal(linkInputs('?artist=' + 'x'.repeat(500)).artist.length, 200);
});

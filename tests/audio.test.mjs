import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INLINE_AUDIO_MAX_BYTES,
  MAX_AUDIO_BYTES,
  normalizeAudioMime,
  validateAudioFile,
  formatBytes,
  blobToBase64,
  base64ToBlob,
  createAutoStopTracker,
} from '../src/audio.js';
import { buildPrompt, generateSunoPrompt } from '../src/gemini.js';

test('normalizeAudioMime strips codec params, maps aliases, and falls back to extension', () => {
  assert.equal(normalizeAudioMime('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMime('audio/ogg; codecs=opus'), 'audio/ogg');
  assert.equal(normalizeAudioMime('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMime('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMime('audio/x-flac'), 'audio/flac');
  assert.equal(normalizeAudioMime('video/webm'), 'audio/webm');
  assert.equal(normalizeAudioMime('', 'track.mp3'), 'audio/mpeg');
  assert.equal(normalizeAudioMime('application/octet-stream', 'demo.WAV'), 'audio/wav');
  assert.equal(normalizeAudioMime('application/pdf', 'notes.pdf'), '');
  assert.equal(normalizeAudioMime('image/png', 'cover.png'), '');
});

test('validateAudioFile accepts supported audio and rejects empty, oversized, or non-audio files', () => {
  assert.deepEqual(validateAudioFile({ name: 'song.mp3', type: 'audio/mpeg', size: 1024 }), {
    ok: true,
    mimeType: 'audio/mpeg',
  });
  assert.deepEqual(validateAudioFile({ name: 'clip.webm', type: 'audio/webm;codecs=opus', size: 2048 }), {
    ok: true,
    mimeType: 'audio/webm',
  });
  assert.equal(validateAudioFile({ name: 'empty.mp3', type: 'audio/mpeg', size: 0 }).ok, false);
  assert.equal(validateAudioFile({ name: 'huge.wav', type: 'audio/wav', size: MAX_AUDIO_BYTES + 1 }).ok, false);
  assert.equal(validateAudioFile({ name: 'doc.pdf', type: 'application/pdf', size: 500 }).ok, false);
});

test('formatBytes, blobToBase64, and base64ToBlob round-trip cleanly', async () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');

  const blob = new Blob(['hello audio'], { type: 'audio/webm' });
  const b64 = await blobToBase64(blob);
  assert.equal(b64, Buffer.from('hello audio').toString('base64'));
  const back = base64ToBlob(b64, 'audio/webm');
  assert.equal(back.type, 'audio/webm');
  assert.equal(await back.text(), 'hello audio');
});

test('createAutoStopTracker starts duration countdown only after audio begins and detects trailing silence', () => {
  const t = createAutoStopTracker({ maxDurationSec: 30, silenceStopSec: 3, minPlaySec: 10, tailBufferSec: 1 });
  // Silent while waiting for playback to begin: countdown must not start.
  assert.equal(t.sample(0.001, 0).heardSound, false);
  assert.equal(t.sample(0.001, 20000).stopReason, '');
  // Audio starts at t=25s.
  const started = t.sample(0.1, 25000);
  assert.equal(started.heardSound, true);
  assert.equal(started.stopReason, '');
  // Brief silence before minPlaySec (10s) does not stop.
  assert.equal(t.sample(0.001, 26000).stopReason, '');
  assert.equal(t.sample(0.001, 30000).stopReason, '');
  // Music resumes -> silence resets.
  assert.equal(t.sample(0.2, 32000).silenceSec, 0);
  // After minPlaySec (35s+), 3s of silence stops with 'silence'.
  assert.equal(t.sample(0.001, 36000).stopReason, '');
  assert.equal(t.sample(0.001, 39000).stopReason, 'silence');

  // Duration stop test without silence stop.
  const d = createAutoStopTracker({ maxDurationSec: 20, silenceStopSec: 0, tailBufferSec: 1 });
  d.sample(0.1, 1000);
  assert.equal(d.sample(0.1, 21000).stopReason, '');
  assert.equal(d.sample(0.1, 22000).stopReason, 'duration');
});

test('buildPrompt handles audio-only runs without an artist name', () => {
  const prompt = buildPrompt({ artist: '', song: '', topic: '', lyrics: '', hasAudio: true });
  assert.match(prompt, /Analyze the attached recording/);
  assert.match(prompt, /is the reference track/);
  assert.doesNotMatch(prompt, /\bby \./);
});

test('generateSunoPrompt sends small audio inline without video mediaResolution', async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"@@STYLE\\nrock\\n@@END"}]},"finishReason":"STOP"}]}\n\n';
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  try {
    const blob = new Blob(['abc123'], { type: 'audio/webm' });
    const res = await generateSunoPrompt({
      apiKey: 'test-key',
      model: 'gemini-3-flash',
      prompt: 'Analyze this track',
      audio: { blob, mimeType: 'audio/webm', name: 'tab.webm' },
    });
    assert.equal(res.modelUsed, 'gemini-3-flash');
    assert.equal(calls.length, 1);
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.generationConfig, undefined);
    assert.deepEqual(body.contents[0].parts[0], {
      inlineData: { mimeType: 'audio/webm', data: Buffer.from('abc123').toString('base64') },
    });
    assert.deepEqual(body.contents[0].parts[1], { text: 'Analyze this track' });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('generateSunoPrompt uploads large audio via Gemini Files API, polls until ACTIVE, and cleans up', async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  let pollCount = 0;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers, body: init.body });
    if (url.includes('/upload/v1beta/files')) {
      return new Response(JSON.stringify({
        file: { name: 'files/abc123', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123', mimeType: 'audio/wav', state: 'PROCESSING' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/v1beta/files/abc123') && (init.method || 'GET') === 'GET') {
      pollCount += 1;
      return new Response(JSON.stringify({
        name: 'files/abc123', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123', mimeType: 'audio/wav', state: 'ACTIVE',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/v1beta/files/abc123') && init.method === 'DELETE') {
      return new Response('', { status: 200 });
    }
    const sse = 'data: {"candidates":[{"content":{"parts":[{"text":"@@STYLE\\njazz\\n@@END"}]},"finishReason":"STOP"}]}\n\n';
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  try {
    // Simulate a >14 MB WAV blob without allocating 15 MB in memory.
    const small = new Blob(['RIFF'], { type: 'audio/wav' });
    Object.defineProperty(small, 'size', { value: INLINE_AUDIO_MAX_BYTES + 1024 });
    const res = await generateSunoPrompt({
      apiKey: 'test-key',
      model: 'gemini-3-flash',
      prompt: 'Analyze wav',
      audio: { blob: small, mimeType: 'audio/wav', name: 'master.wav' },
    });
    assert.equal(res.modelUsed, 'gemini-3-flash');
    assert.equal(pollCount, 1);
    assert.ok(calls.some((c) => c.url.includes('/upload/v1beta/files?uploadType=multipart')));
    const genCall = calls.find((c) => c.url.includes(':streamGenerateContent'));
    const genBody = JSON.parse(genCall.body);
    assert.deepEqual(genBody.contents[0].parts[0], {
      fileData: { mimeType: 'audio/wav', fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123' },
    });
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.includes('/v1beta/files/abc123')));
  } finally {
    globalThis.fetch = origFetch;
  }
});

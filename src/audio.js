// Browser audio helpers: file validation, MIME normalization, base64 encoding,
// and desktop tab audio capture via getDisplayMedia + MediaRecorder.

export const INLINE_AUDIO_MAX_BYTES = 14 * 1024 * 1024; // ~18.7 MB base64, safely under Gemini's 20 MB payload limit
export const MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB cap for Gemini Files API uploads
export const AUDIO_ACCEPT = 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.webm,.aiff,.aif';

const SUPPORTED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/aiff',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/flac',
  'audio/m4a',
  'audio/mp4',
  'audio/webm',
]);

const MIME_ALIASES = {
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/x-m4a': 'audio/mp4',
  'audio/mp4a-latm': 'audio/mp4',
  'audio/x-flac': 'audio/flac',
  'audio/x-aac': 'audio/aac',
  'audio/x-aiff': 'audio/aiff',
  'audio/mpga': 'audio/mpeg',
  'video/webm': 'audio/webm',
  'video/mp4': 'audio/mp4',
};

const EXT_TO_MIME = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
  webm: 'audio/webm',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
};

/**
 * Normalize a browser/recorder MIME type (stripping ";codecs=..." parameters
 * and mapping aliases) into a Gemini-accepted audio MIME type, or '' if unsupported.
 */
export function normalizeAudioMime(mimeType = '', fileName = '') {
  const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const mapped = MIME_ALIASES[base] || base;
  if (SUPPORTED_AUDIO_MIMES.has(mapped)) return mapped;
  const ext = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  return EXT_TO_MIME[ext] || '';
}

/** Validate a user-chosen audio File/Blob before attaching it. */
export function validateAudioFile(file) {
  if (!file) return { ok: false, error: 'No audio file selected.' };
  if (!file.size) return { ok: false, error: 'That audio file is empty.' };
  if (file.size > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      error: `That audio file is too large (${formatBytes(file.size)}). Maximum size is ${formatBytes(MAX_AUDIO_BYTES)}; try an MP3 or M4A.`,
    };
  }
  const mimeType = normalizeAudioMime(file.type, file.name);
  if (!mimeType) {
    return {
      ok: false,
      error: 'Unsupported file type. Choose an MP3, WAV, M4A, FLAC, OGG, AAC, AIFF, or WebM audio file.',
    };
  }
  return { ok: true, mimeType };
}

/** Human-readable byte size, e.g. "4.2 MB" or "820 KB". */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Convert a Blob/File to a base64 string (without a data: URL prefix). */
export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (typeof globalThis.Buffer === 'function' && typeof btoa !== 'function') {
    return globalThis.Buffer.from(bytes).toString('base64');
  }
  // Chunk to avoid call-stack limits on String.fromCharCode(...chunk).
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Convert a base64 string (without a data: URL prefix) back to a Blob. */
export function base64ToBlob(base64, mimeType = 'audio/webm') {
  if (typeof globalThis.Buffer === 'function' && typeof atob !== 'function') {
    return new Blob([globalThis.Buffer.from(base64, 'base64')], { type: mimeType });
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/**
 * Pure state machine for hands-free auto-stop during tab audio recording.
 * Starts the duration countdown only once real audio is detected, and stops
 * on sustained silence after `minPlaySec` of playback.
 */
export function createAutoStopTracker({
  maxDurationSec = 0,
  silenceStopSec = 0,
  minPlaySec = 10,
  soundThreshold = 0.015,
  silenceThreshold = 0.008,
  tailBufferSec = 1,
} = {}) {
  let audioStartedAt = 0;
  let silentSince = 0;

  return {
    /** Feed one audio level sample (0..1) at timestamp `nowMs`. Returns { stopReason, audioElapsedSec, remainingSec, silenceSec, heardSound }. */
    sample(level, nowMs = Date.now()) {
      if (!audioStartedAt && level >= soundThreshold) {
        audioStartedAt = nowMs;
      }
      if (!audioStartedAt) {
        return {
          stopReason: '',
          audioElapsedSec: 0,
          remainingSec: maxDurationSec > 0 ? maxDurationSec : 0,
          silenceSec: 0,
          heardSound: false,
        };
      }

      const audioElapsedSec = (nowMs - audioStartedAt) / 1000;
      const remainingSec = maxDurationSec > 0 ? Math.max(0, Math.ceil(maxDurationSec + tailBufferSec - audioElapsedSec)) : 0;

      if (level < silenceThreshold) {
        if (!silentSince) silentSince = nowMs;
      } else {
        silentSince = 0;
      }
      const silenceSec = silentSince ? (nowMs - silentSince) / 1000 : 0;

      if (maxDurationSec > 0 && audioElapsedSec >= maxDurationSec + tailBufferSec) {
        return { stopReason: 'duration', audioElapsedSec, remainingSec: 0, silenceSec, heardSound: true };
      }
      if (silenceStopSec > 0 && audioElapsedSec >= minPlaySec && silenceSec >= silenceStopSec) {
        return { stopReason: 'silence', audioElapsedSec, remainingSec, silenceSec, heardSound: true };
      }
      return { stopReason: '', audioElapsedSec, remainingSec, silenceSec, heardSound: true };
    },
  };
}

/** Whether this browser can capture audio from another browser tab. */
export function canCaptureTabAudio() {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/** Best audio-only MIME type supported by MediaRecorder in this browser. */
export function pickRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

/**
 * Start capturing audio from a browser tab (e.g. YouTube Music) using
 * getDisplayMedia + MediaRecorder. Supports optional hands-free auto-stop
 * after a target song duration (starting when audio begins) and/or sustained
 * silence. Returns a controller with stop() and cancel().
 */
export async function startTabAudioCapture({
  maxDurationSec = 0,
  silenceStopSec = 0,
  onLevel,
  onProgress,
  onAutoStop,
} = {}) {
  if (!canCaptureTabAudio()) {
    throw new Error('Tab audio recording is not supported in this browser. Use a desktop browser like Chrome or Edge, or upload an audio file instead.');
  }

  let displayStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        suppressLocalAudioPlayback: false,
      },
      preferCurrentTab: false,
      systemAudio: 'include',
    });
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
      const cancelErr = new Error('Tab sharing was cancelled.');
      cancelErr.cancelled = true;
      throw cancelErr;
    }
    throw new Error(`Could not start tab capture: ${err?.message || err}`);
  }

  const audioTracks = displayStream.getAudioTracks();
  if (!audioTracks.length) {
    displayStream.getTracks().forEach((t) => t.stop());
    throw new Error('No audio was shared. Pick a browser tab (like YouTube Music) and make sure "Also share tab audio" is turned on.');
  }

  const label = audioTracks[0]?.label || displayStream.getVideoTracks()[0]?.label || 'Browser tab';
  const audioStream = new MediaStream(audioTracks);
  const recorderMime = pickRecorderMimeType();
  const options = recorderMime ? { mimeType: recorderMime, audioBitsPerSecond: 128000 } : {};
  const recorder = new MediaRecorder(audioStream, options);

  const chunks = [];
  const startedAt = Date.now();
  let audioCtx = null;
  let meterTimer = null;
  let fallbackTimer = null;
  let settled = false;
  let discarded = false;
  let stopReason = 'manual';

  const cleanup = () => {
    if (meterTimer) { clearInterval(meterTimer); meterTimer = null; }
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    displayStream.getTracks().forEach((t) => t.stop());
  };

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      cleanup();
      if (discarded) {
        resolve(null);
        return;
      }
      const rawType = recorder.mimeType || recorderMime || 'audio/webm';
      const blob = new Blob(chunks, { type: rawType });
      const mimeType = normalizeAudioMime(rawType, 'recording.webm') || 'audio/webm';
      const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      resolve({ blob, mimeType, durationSec, label, stopReason });
    };
    recorder.onerror = (e) => {
      cleanup();
      reject(new Error(`Recording failed: ${e?.error?.message || 'unknown error'}`));
    };
  });

  const triggerAutoStop = (reason) => {
    if (settled) return;
    settled = true;
    stopReason = reason;
    if (recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* already stopped */ }
    }
    stoppedPromise.then((clip) => {
      if (clip && !discarded) onAutoStop?.(clip);
    }).catch(() => {});
  };

  // Live level meter + hands-free auto-stop tracker (duration countdown + silence detection).
  const tracker = createAutoStopTracker({ maxDurationSec, silenceStopSec });
  let meterActive = false;
  if ((onLevel || maxDurationSec > 0 || silenceStopSec > 0) && typeof AudioContext !== 'undefined') {
    try {
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(audioStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      meterActive = true;
      meterTimer = setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const level = Math.min(1, rms * 3.2);
        onLevel?.(level);
        const state = tracker.sample(level, Date.now());
        onProgress?.(state);
        if (state.stopReason) triggerAutoStop(state.stopReason);
      }, 90);
    } catch {
      // Meter is optional; fall back to plain duration timer if AudioContext is blocked.
    }
  }
  if (!meterActive && maxDurationSec > 0) {
    fallbackTimer = setTimeout(() => triggerAutoStop('duration'), (maxDurationSec + 1) * 1000);
  }

  // If the user clicks the browser's own "Stop sharing" button, keep the recorded audio.
  const handleTrackEnded = () => triggerAutoStop('ended');
  displayStream.getTracks().forEach((t) => t.addEventListener('ended', handleTrackEnded, { once: true }));

  recorder.start(1000);

  return {
    label,
    stop(reason = 'manual') {
      if (!settled) {
        settled = true;
        stopReason = reason;
      }
      if (recorder.state !== 'inactive') recorder.stop();
      return stoppedPromise;
    },
    cancel() {
      settled = true;
      discarded = true;
      if (recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* already stopped */ }
      } else {
        cleanup();
      }
    },
  };
}

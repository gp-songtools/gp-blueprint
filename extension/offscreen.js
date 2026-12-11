// MV3 offscreen document: redeems a chrome.tabCapture streamId, routes audio
// back to speakers so playback stays audible, records WebM/Opus audio, and
// returns base64 bytes to the background service worker.

(() => {
  let recorder = null;
  let mediaStream = null;
  let audioCtx = null;
  let chunks = [];
  let startedAt = 0;
  let discardNext = false;

  function pickMime() {
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  }

  async function blobToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function cleanup() {
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    recorder = null;
    chunks = [];
  }

  async function startRecording(streamId) {
    cleanup();
    discardNext = false;
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });

    // Preserve audible playback for the user while capturing tab audio.
    try {
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      source.connect(audioCtx.destination);
    } catch { /* continue recording even if loopback fails */ }

    const mimeType = pickMime();
    recorder = new MediaRecorder(
      mediaStream,
      mimeType ? { mimeType, audioBitsPerSecond: 128000 } : {},
    );
    chunks = [];
    startedAt = Date.now();

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = async () => {
      const wasDiscarded = discardNext;
      const recordedChunks = chunks;
      const rawMime = (recorder?.mimeType || mimeType || 'audio/webm').split(';')[0];
      const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      cleanup();

      if (wasDiscarded) {
        chrome.runtime.sendMessage({ type: 'OFFSCREEN_RECORDING_CANCELLED' }).catch(() => {});
        return;
      }

      const blob = new Blob(recordedChunks, { type: rawMime });
      const base64 = await blobToBase64(blob);
      chrome.runtime.sendMessage({
        type: 'OFFSCREEN_RECORDING_READY',
        mimeType: rawMime,
        size: blob.size,
        durationSec,
        base64,
      }).catch(() => {});
    };

    recorder.start(1000);
  }

  function stopRecording({ discard = false } = {}) {
    discardNext = Boolean(discard);
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      cleanup();
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen') return false;
    if (msg.type === 'START_RECORDING') {
      startRecording(msg.streamId)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          cleanup();
          sendResponse({ ok: false, error: err?.message || String(err) });
        });
      return true;
    }
    if (msg.type === 'STOP_RECORDING') {
      stopRecording({ discard: msg.discard });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();

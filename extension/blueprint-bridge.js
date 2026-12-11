// Content script injected on GP Blueprint pages.
// Bridges window.postMessage <-> chrome.runtime so the web app detects the
// extension, watches YouTube Music tabs, and receives recorded audio clips.

(() => {
  const APP_SOURCE = 'gp-blueprint-app';
  const EXT_SOURCE = 'gp-blueprint-ext';
  const VERSION = chrome.runtime.getManifest().version || '1.0.0';

  const pendingTransfers = new Map();

  function postToPage(type, payload = {}) {
    window.postMessage({ source: EXT_SOURCE, type, ...payload }, '*');
  }

  // Listen for commands from the GP Blueprint React app.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== APP_SOURCE) return;

    if (msg.type === 'EXT_PING') {
      postToPage('EXT_READY', { version: VERSION });
      return;
    }
    if (msg.type === 'OPEN_AND_WATCH') {
      chrome.runtime.sendMessage({
        type: 'APP_OPEN_AND_WATCH',
        url: msg.url,
        restartFromZero: msg.restartFromZero !== false,
      }).catch((err) => {
        postToPage('EXT_ERROR', { error: err?.message || 'Could not reach extension background worker.' });
      });
      return;
    }
    if (msg.type === 'STOP_WATCH_TAB') {
      chrome.runtime.sendMessage({
        type: 'APP_STOP_WATCH',
        closeTab: Boolean(msg.closeTab),
      }).catch(() => {});
    }
  });

  // Listen for events and recorded audio chunks pushed from background.js.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return false;
    if (msg.type === 'BRIDGE_PLAYER_PROGRESS') {
      postToPage('PLAYER_PROGRESS', msg.data);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'BRIDGE_SONG_ENDED') {
      postToPage('SONG_ENDED', msg.data);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'BRIDGE_AUDIO_CHUNK') {
      const { transferId, index, total, chunk, meta } = msg;
      let entry = pendingTransfers.get(transferId);
      if (!entry) {
        entry = { chunks: new Array(total), received: 0, meta };
        pendingTransfers.set(transferId, entry);
      }
      if (meta) entry.meta = meta;
      if (entry.chunks[index] === undefined) {
        entry.chunks[index] = chunk;
        entry.received += 1;
      }
      if (entry.received === total) {
        pendingTransfers.delete(transferId);
        postToPage('AUDIO_DELIVERED', {
          ...entry.meta,
          base64: entry.chunks.join(''),
        });
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'BRIDGE_ERROR') {
      postToPage('EXT_ERROR', { error: msg.error });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Announce presence immediately on page load.
  postToPage('EXT_READY', { version: VERSION });
})();

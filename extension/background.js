// MV3 service worker for GP Blueprint Companion.
// Coordinates both:
// 1. GP Blueprint -> Open & watch YouTube Music tab (exact song-end signal + auto-close tab).
// 2. YouTube Music toolbar popup -> 1-click tabCapture recording -> send audio straight to GP Blueprint.

const BLUEPRINT_URL = 'https://gp-songtools.github.io/gp-blueprint/';
const OFFSCREEN_PATH = 'offscreen.html';
const CHUNK_CHARS = 1_500_000; // ~1.5 MB base64 slices to stay well below IPC limits

// Active session state (in memory while capturing; offscreen doc keeps SW wakeable via messages).
let session = null;
// session shape:
// {
//   mode: 'watch' | 'capture',
//   blueprintTabId: number | null,
//   ytmTabId: number,
//   autoGenerate: boolean,
//   closeAfter: boolean,
//   lastMeta: { title, artist, url, currentTime, duration, isAd },
//   stopReason: string,
// }

async function ensureOffscreen() {
  if (typeof chrome.offscreen === 'undefined') {
    throw new Error('This Chrome/Edge version does not support offscreen audio capture.');
  }
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (contexts.length > 0) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA'],
    justification: 'Record YouTube Music tab audio until the song ends and send it to GP Blueprint.',
  });
}

async function closeOffscreen() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    if (contexts.length > 0) await chrome.offscreen.closeDocument();
  } catch { /* ignore */ }
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((t) => {
      if (t?.status === 'complete') finish();
    }).catch(finish);
  });
}

async function sendToTabWithRetry(tabId, message, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return null;
}

async function findOrOpenBlueprintTab() {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => (
    typeof t.url === 'string' &&
    (/gp-songtools\.github\.io\/gp-blueprint/i.test(t.url) || /^http:\/\/(localhost|127\.0\.0\.1):\d+/.test(t.url))
  ));
  if (existing?.id) {
    await chrome.tabs.update(existing.id, { active: true }).catch(() => {});
    if (existing.windowId) await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return existing.id;
  }
  const created = await chrome.tabs.create({ url: BLUEPRINT_URL, active: true });
  await waitForTabComplete(created.id);
  return created.id;
}

async function deliverAudioToBlueprint(tabId, { base64, mimeType, size, durationSec, title, artist, url, stopReason, autoGenerate }) {
  const transferId = `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const total = Math.max(1, Math.ceil(base64.length / CHUNK_CHARS));
  const meta = { mimeType, size, durationSec, title, artist, url, stopReason, autoGenerate };

  for (let index = 0; index < total; index++) {
    const chunk = base64.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS);
    const res = await sendToTabWithRetry(tabId, {
      type: 'BRIDGE_AUDIO_CHUNK',
      transferId,
      index,
      total,
      chunk,
      meta: index === 0 ? meta : undefined,
    }, 10);
    if (!res?.ok) throw new Error('GP Blueprint tab did not respond to audio transfer.');
  }
}

async function handleAppOpenAndWatch(senderTabId, { url, restartFromZero }) {
  // Clean up any prior watch session.
  if (session?.mode === 'watch' && session.ytmTabId) {
    chrome.tabs.sendMessage(session.ytmTabId, { type: 'STOP_WATCH', pause: false }).catch(() => {});
  }

  // Open in background so GP Blueprint stays focused for the tab-sharing picker.
  const tab = await chrome.tabs.create({ url, active: false });
  session = {
    mode: 'watch',
    blueprintTabId: senderTabId,
    ytmTabId: tab.id,
    autoGenerate: false,
    closeAfter: true,
    lastMeta: { title: '', artist: '', url, currentTime: 0, duration: 0, isAd: false },
    stopReason: '',
  };

  await waitForTabComplete(tab.id);
  if (!session || session.ytmTabId !== tab.id) return;
  await sendToTabWithRetry(tab.id, { type: 'START_WATCH', restartFromZero: restartFromZero !== false });
}

async function handlePopupStartCapture({ tabId, restartFromZero = true, autoGenerate = false, closeAfter = false }) {
  if (session?.mode === 'capture') {
    throw new Error('A recording is already in progress.');
  }

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  await ensureOffscreen();
  const startRes = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'START_RECORDING',
    streamId,
  });
  if (!startRes?.ok) {
    await closeOffscreen();
    throw new Error(startRes?.error || 'Could not start offscreen audio recording.');
  }

  const stateRes = await sendToTabWithRetry(tabId, {
    type: 'START_WATCH',
    restartFromZero: Boolean(restartFromZero),
  }, 5);

  const info = stateRes?.state || {};
  session = {
    mode: 'capture',
    blueprintTabId: null,
    ytmTabId: tabId,
    autoGenerate: Boolean(autoGenerate),
    closeAfter: Boolean(closeAfter),
    lastMeta: {
      title: info.title || '',
      artist: info.artist || '',
      url: info.url || '',
      currentTime: info.currentTime || 0,
      duration: info.duration || 0,
      isAd: Boolean(info.isAd),
    },
    stopReason: '',
  };

  return { ok: true, meta: session.lastMeta };
}

async function stopCaptureSession({ discard = false, reason = 'manual' } = {}) {
  if (!session || session.mode !== 'capture') return;
  session.stopReason = reason;
  const ytmTabId = session.ytmTabId;
  chrome.tabs.sendMessage(ytmTabId, { type: 'STOP_WATCH', pause: true }).catch(() => {});
  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'STOP_RECORDING',
    discard,
  }).catch(() => {});
  if (discard) {
    session = null;
    await closeOffscreen();
  }
}

// Clean up if a watched/captured YouTube Music tab is manually closed by the user.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (!session || session.ytmTabId !== tabId) return;
  if (session.mode === 'capture') {
    stopCaptureSession({ discard: false, reason: 'ended' });
  } else if (session.mode === 'watch') {
    const bpId = session.blueprintTabId;
    const meta = session.lastMeta;
    session = null;
    if (bpId) {
      chrome.tabs.sendMessage(bpId, {
        type: 'BRIDGE_SONG_ENDED',
        data: { ...meta, reason: 'tab-closed' },
      }).catch(() => {});
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;

  if (msg.type === 'APP_OPEN_AND_WATCH') {
    handleAppOpenAndWatch(sender.tab?.id || null, msg)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        if (sender.tab?.id) {
          chrome.tabs.sendMessage(sender.tab.id, {
            type: 'BRIDGE_ERROR',
            error: err?.message || String(err),
          }).catch(() => {});
        }
        sendResponse({ ok: false, error: err?.message || String(err) });
      });
    return true;
  }

  if (msg.type === 'APP_STOP_WATCH') {
    if (session?.mode === 'watch') {
      const ytmTabId = session.ytmTabId;
      session = null;
      chrome.tabs.sendMessage(ytmTabId, { type: 'STOP_WATCH', pause: true }).catch(() => {});
      if (msg.closeTab) chrome.tabs.remove(ytmTabId).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'YTM_PLAYER_PROGRESS') {
    if (session && sender.tab?.id === session.ytmTabId) {
      session.lastMeta = {
        title: msg.title || session.lastMeta.title,
        artist: msg.artist || session.lastMeta.artist,
        url: msg.url || session.lastMeta.url,
        currentTime: msg.currentTime || 0,
        duration: msg.duration || 0,
        isAd: Boolean(msg.isAd),
      };
      if (session.mode === 'watch' && session.blueprintTabId) {
        chrome.tabs.sendMessage(session.blueprintTabId, {
          type: 'BRIDGE_PLAYER_PROGRESS',
          data: session.lastMeta,
        }).catch(() => {});
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'YTM_SONG_ENDED') {
    if (!session || sender.tab?.id !== session.ytmTabId) {
      sendResponse({ ok: true });
      return false;
    }
    session.lastMeta = {
      ...session.lastMeta,
      title: msg.title || session.lastMeta.title,
      artist: msg.artist || session.lastMeta.artist,
      url: msg.url || session.lastMeta.url,
      duration: msg.durationSec || session.lastMeta.duration,
    };

    if (session.mode === 'watch') {
      const bpId = session.blueprintTabId;
      const ytmTabId = session.ytmTabId;
      const closeAfter = session.closeAfter;
      const data = {
        title: session.lastMeta.title,
        artist: session.lastMeta.artist,
        url: session.lastMeta.url,
        durationSec: msg.durationSec || Math.round(session.lastMeta.duration || 0),
        reason: msg.reason || 'ended',
      };
      session = null;
      if (bpId) {
        chrome.tabs.sendMessage(bpId, { type: 'BRIDGE_SONG_ENDED', data }).catch(() => {});
        chrome.tabs.update(bpId, { active: true }).catch(() => {});
      }
      if (closeAfter) chrome.tabs.remove(ytmTabId).catch(() => {});
    } else if (session.mode === 'capture') {
      stopCaptureSession({ discard: false, reason: msg.reason || 'ended' });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'POPUP_GET_STATUS') {
    sendResponse({
      capturing: session?.mode === 'capture',
      tabId: session?.ytmTabId || null,
      meta: session?.lastMeta || null,
    });
    return false;
  }

  if (msg.type === 'POPUP_START_CAPTURE') {
    handlePopupStartCapture(msg)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === 'POPUP_STOP_CAPTURE') {
    stopCaptureSession({ discard: Boolean(msg.discard), reason: 'manual' })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === 'OFFSCREEN_RECORDING_CANCELLED') {
    session = null;
    closeOffscreen();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'OFFSCREEN_RECORDING_READY') {
    const active = session;
    session = null;
    (async () => {
      await closeOffscreen();
      if (!active) return;
      const bpTabId = await findOrOpenBlueprintTab();
      await deliverAudioToBlueprint(bpTabId, {
        base64: msg.base64,
        mimeType: msg.mimeType || 'audio/webm',
        size: msg.size,
        durationSec: msg.durationSec,
        title: active.lastMeta?.title || '',
        artist: active.lastMeta?.artist || '',
        url: active.lastMeta?.url || '',
        stopReason: active.stopReason || 'ended',
        autoGenerate: active.autoGenerate,
      });
      if (active.closeAfter && active.ytmTabId) {
        chrome.tabs.remove(active.ytmTabId).catch(() => {});
      }
    })().catch((err) => console.error('Failed to deliver audio to GP Blueprint:', err));
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

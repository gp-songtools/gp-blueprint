// Popup controller for GP Blueprint Companion.

(() => {
  const dot = document.getElementById('status-dot');
  const subtitle = document.getElementById('subtitle');
  const viewYtm = document.getElementById('view-ytm');
  const viewOther = document.getElementById('view-other');
  const trackTitle = document.getElementById('track-title');
  const trackArtist = document.getElementById('track-artist');
  const trackTime = document.getElementById('track-time');
  const idleControls = document.getElementById('idle-controls');
  const recControls = document.getElementById('rec-controls');
  const optRestart = document.getElementById('opt-restart');
  const optAutogen = document.getElementById('opt-autogen');
  const btnStart = document.getElementById('btn-start');
  const btnStop = document.getElementById('btn-stop');
  const btnCancel = document.getElementById('btn-cancel');
  const errorBox = document.getElementById('error-box');

  let activeTabId = null;
  let pollTimer = null;

  const fmt = (sec) => {
    const n = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  };

  function showError(msg) {
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function renderMeta(meta, capturing) {
    trackTitle.textContent = meta?.title || 'Ready on YouTube';
    trackArtist.textContent = meta?.artist || '';
    if (meta?.isAd) {
      trackTime.textContent = 'Ad playing — waiting for the song…';
    } else if (meta?.duration > 0) {
      trackTime.textContent = `${fmt(meta.currentTime)} / ${fmt(meta.duration)}`;
    } else {
      trackTime.textContent = meta?.hasVideo ? 'Press play on the song if paused' : 'Open a song page on YouTube Music';
    }
    dot.classList.toggle('rec', Boolean(capturing));
    idleControls.hidden = Boolean(capturing);
    recControls.hidden = !capturing;
    subtitle.textContent = capturing ? 'Recording tab audio…' : 'Ready for 1-click hands-free capture';
  }

  async function refreshStatus() {
    const status = await chrome.runtime.sendMessage({ type: 'POPUP_GET_STATUS' }).catch(() => null);
    if (status?.capturing) {
      viewYtm.hidden = false;
      viewOther.hidden = true;
      renderMeta(status.meta, true);
      return true;
    }
    return false;
  }

  async function init() {
    const alreadyCapturing = await refreshStatus();
    if (alreadyCapturing) {
      pollTimer = setInterval(refreshStatus, 500);
      return;
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url || '';
    const isYouTube = /^https:\/\/(music|www)\.youtube\.com\//i.test(url);

    if (!tab?.id || !isYouTube) {
      subtitle.textContent = 'Open a YouTube Music song tab to capture';
      viewYtm.hidden = true;
      viewOther.hidden = false;
      return;
    }

    activeTabId = tab.id;
    viewYtm.hidden = false;
    viewOther.hidden = true;

    const state = await chrome.tabs.sendMessage(activeTabId, { type: 'GET_PLAYER_STATE' }).catch(() => null);
    renderMeta(state || { title: tab.title }, false);
  }

  btnStart.addEventListener('click', async () => {
    if (!activeTabId) return;
    showError('');
    btnStart.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'POPUP_START_CAPTURE',
        tabId: activeTabId,
        restartFromZero: optRestart.checked,
        autoGenerate: optAutogen.checked,
        closeAfter: false,
      });
      if (!res?.ok) throw new Error(res?.error || 'Could not start recording.');
      renderMeta(res.meta, true);
      if (!pollTimer) pollTimer = setInterval(refreshStatus, 500);
    } catch (err) {
      showError(err?.message || 'Could not start recording.');
      btnStart.disabled = false;
    }
  });

  btnStop.addEventListener('click', async () => {
    btnStop.disabled = true;
    await chrome.runtime.sendMessage({ type: 'POPUP_STOP_CAPTURE', discard: false }).catch(() => {});
    window.close();
  });

  btnCancel.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'POPUP_STOP_CAPTURE', discard: true }).catch(() => {});
    window.close();
  });

  window.addEventListener('unload', () => {
    if (pollTimer) clearInterval(pollTimer);
  });

  init();
})();

// Lightweight window.postMessage bridge between GP Blueprint and the optional
// GP Blueprint Companion Chrome/Edge extension (extension/).

const APP_SOURCE = 'gp-blueprint-app';
const EXT_SOURCE = 'gp-blueprint-ext';

/**
 * Connect to the optional GP Blueprint Companion browser extension if installed.
 * Safe no-op when the extension isn't present.
 */
export function connectExtensionBridge({
  onReady,
  onProgress,
  onSongEnded,
  onAudioDelivered,
  onError,
} = {}) {
  if (typeof window === 'undefined') {
    return {
      ping() {},
      openAndWatch() {},
      stopWatch() {},
      destroy() {},
    };
  }

  const handleMessage = (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== EXT_SOURCE) return;

    if (msg.type === 'EXT_READY') {
      onReady?.({ version: msg.version || '1.0.0' });
    } else if (msg.type === 'PLAYER_PROGRESS') {
      onProgress?.(msg);
    } else if (msg.type === 'SONG_ENDED') {
      onSongEnded?.(msg);
    } else if (msg.type === 'AUDIO_DELIVERED') {
      onAudioDelivered?.(msg);
    } else if (msg.type === 'EXT_ERROR') {
      onError?.(msg.error || 'Extension error.');
    }
  };

  window.addEventListener('message', handleMessage);

  const post = (type, payload = {}) => {
    window.postMessage({ source: APP_SOURCE, type, ...payload }, '*');
  };

  // Announce presence so an already-injected content script replies immediately.
  post('EXT_PING');

  return {
    ping: () => post('EXT_PING'),
    openAndWatch: ({ url, restartFromZero = true }) => post('OPEN_AND_WATCH', { url, restartFromZero }),
    stopWatch: ({ closeTab = false } = {}) => post('STOP_WATCH_TAB', { closeTab }),
    destroy: () => window.removeEventListener('message', handleMessage),
  };
}

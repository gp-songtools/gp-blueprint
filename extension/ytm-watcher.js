// Content script for music.youtube.com and www.youtube.com.
// Reads the real <video> element and player bar so GP Blueprint stops recording
// the exact moment the song ends—even when YouTube Music queues a next track.

(() => {
  let watchTimer = null;
  let watchedVideo = null;
  let endedHandler = null;

  function getVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function isAdPlaying() {
    const player = document.getElementById('movie_player');
    if (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) {
      return true;
    }
    return Boolean(document.querySelector('.ytp-ad-player-overlay, .ytp-ad-preview-container'));
  }

  function getTrackInfo() {
    const isYtm = location.hostname === 'music.youtube.com';
    let title = '';
    let artist = '';
    if (isYtm) {
      title = document.querySelector('ytmusic-player-bar .title')?.textContent?.trim() || '';
      const bylineLink = document.querySelector('ytmusic-player-bar .byline a');
      if (bylineLink) {
        artist = bylineLink.textContent.trim();
      } else {
        const rawByline = document.querySelector('ytmusic-player-bar .byline')?.textContent?.trim() || '';
        artist = rawByline.split('•')[0].trim();
      }
      if (!title) title = document.title.replace(/\s*-\s*YouTube Music\s*$/i, '').trim();
    } else {
      title = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.title')?.textContent?.trim()
        || document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
      artist = document.querySelector('#owner #channel-name a, ytd-channel-name a')?.textContent?.trim() || '';
      artist = artist.replace(/\s*-\s*Topic$/i, '').trim();
    }
    let videoId = '';
    try {
      videoId = new URL(location.href).searchParams.get('v') || '';
    } catch { /* ignore */ }
    return { title, artist, videoId, url: location.href };
  }

  function getPlayerState() {
    const video = getVideo();
    const info = getTrackInfo();
    const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const currentTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    return {
      hasVideo: Boolean(video),
      ...info,
      currentTime,
      duration,
      paused: video ? video.paused : true,
      ended: video ? video.ended : false,
      isAd: isAdPlaying(),
    };
  }

  function stopWatching({ pause = false } = {}) {
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
    if (watchedVideo && endedHandler) {
      watchedVideo.removeEventListener('ended', endedHandler);
    }
    if (pause) {
      const v = watchedVideo || getVideo();
      if (v && !v.paused) {
        try { v.pause(); } catch { /* ignore */ }
      }
    }
    watchedVideo = null;
    endedHandler = null;
  }

  function startWatching({ restartFromZero = true } = {}) {
    stopWatching();

    let lockedKey = '';
    let lockedInfo = null;
    let restarted = false;
    let maxSeenTime = 0;
    let finished = false;

    const finish = (reason) => {
      if (finished) return;
      finished = true;
      const snapshot = lockedInfo || getTrackInfo();
      const v = watchedVideo || getVideo();
      const durationSec = v && Number.isFinite(v.duration) && v.duration > 0
        ? Math.round(v.duration)
        : Math.max(1, Math.round(maxSeenTime));
      stopWatching({ pause: true });
      chrome.runtime.sendMessage({
        type: 'YTM_SONG_ENDED',
        reason,
        title: snapshot.title,
        artist: snapshot.artist,
        url: snapshot.url,
        durationSec,
      }).catch(() => {});
    };

    const tick = () => {
      if (finished) return;
      const video = getVideo();
      if (!video) return;

      if (watchedVideo !== video) {
        if (watchedVideo && endedHandler) watchedVideo.removeEventListener('ended', endedHandler);
        watchedVideo = video;
        endedHandler = () => {
          if (!isAdPlaying() && maxSeenTime > 3) finish('ended');
        };
        video.addEventListener('ended', endedHandler);
      }

      const ad = isAdPlaying();
      const info = getTrackInfo();
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;

      if (ad) {
        chrome.runtime.sendMessage({
          type: 'YTM_PLAYER_PROGRESS',
          ...info,
          currentTime,
          duration,
          isAd: true,
        }).catch(() => {});
        return;
      }

      // Lock onto the track once real (non-ad) media metadata is loaded.
      const currentKey = info.videoId || info.title;
      if (!lockedKey && currentKey && duration > 0) {
        lockedKey = currentKey;
        lockedInfo = info;
      }

      if (restartFromZero && !restarted && duration > 0) {
        restarted = true;
        try {
          if (video.currentTime > 0.5) video.currentTime = 0;
          if (video.paused) video.play().catch(() => {});
        } catch { /* ignore */ }
      } else if (video.paused && maxSeenTime === 0 && duration > 0) {
        video.play().catch(() => {});
      }

      // Detect queue transition to the next track before it bleeds into the recording.
      if (lockedKey && currentKey && currentKey !== lockedKey && maxSeenTime > 3) {
        finish('track-changed');
        return;
      }

      if (currentTime > maxSeenTime) maxSeenTime = currentTime;

      chrome.runtime.sendMessage({
        type: 'YTM_PLAYER_PROGRESS',
        ...(lockedInfo || info),
        currentTime,
        duration,
        isAd: false,
      }).catch(() => {});

      if (duration > 5 && maxSeenTime > 3 && (video.ended || currentTime >= duration - 0.35)) {
        finish('ended');
      }
    };

    watchTimer = setInterval(tick, 250);
    tick();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return false;
    if (msg.type === 'GET_PLAYER_STATE') {
      sendResponse(getPlayerState());
      return false;
    }
    if (msg.type === 'START_WATCH') {
      startWatching({ restartFromZero: msg.restartFromZero !== false });
      sendResponse({ ok: true, state: getPlayerState() });
      return false;
    }
    if (msg.type === 'STOP_WATCH') {
      stopWatching({ pause: Boolean(msg.pause) });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();

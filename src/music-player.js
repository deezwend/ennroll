const VOLUME_STORAGE_KEY = 'ennroll_music_volume';
const DEFAULT_VOLUME = 0.8;
const DUCK_FACTOR = 0.25;
const DUCK_DURATION_MS = 2200;
const DRIFT_THRESHOLD_SEC = 0.095;
const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_VOLUME;
  return Math.max(0, Math.min(1, num));
}

function readSavedVolume() {
  try {
    const raw = globalThis.localStorage?.getItem(VOLUME_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return DEFAULT_VOLUME;
    return clamp01(raw);
  } catch {
    return DEFAULT_VOLUME;
  }
}

function saveVolume(value) {
  try {
    globalThis.localStorage?.setItem(VOLUME_STORAGE_KEY, String(value));
  } catch {
    // Depolama erişilemiyorsa oturum içi değerle devam et.
  }
}

function isYouTubeTrack(trackId) {
  return typeof trackId === 'string' && trackId.startsWith('yt:');
}

function getYouTubeVideoId(trackId) {
  if (!isYouTubeTrack(trackId)) return null;
  const id = trackId.slice(3).trim();
  return YT_VIDEO_ID_RE.test(id) ? id : null;
}

function isSpotifyTrack(trackId) {
  return (
    typeof trackId === 'string' &&
    (trackId.startsWith('sp:') || trackId.startsWith('spotify:'))
  );
}

function getYouTubeErrorMessage(code) {
  switch (code) {
    case 2:
      return 'Geçersiz YouTube video kimliği.';
    case 5:
      return 'YouTube oynatıcı hatası oluştu.';
    case 100:
      return 'YouTube videosu bulunamadı veya kaldırıldı.';
    case 101:
    case 150:
      return 'Bu YouTube videosunun gömülü oynatılması engellenmiş.';
    default:
      return 'YouTube videosu oynatılamadı.';
  }
}

function findJoinedChannel(room, me) {
  if (!me || typeof me !== 'string') return null;
  const channels = room?.music?.channels;
  if (!Array.isArray(channels)) return null;
  return channels.find(ch => Array.isArray(ch?.members) && ch.members.includes(me)) || null;
}

function findTrackMeta(room, trackId) {
  if (!trackId) return null;
  const library = room?.music?.library;
  if (!Array.isArray(library)) return null;
  return library.find(item => item && item.id === trackId) || null;
}

function computeTargetMs(channel, track, currentNow) {
  const basePos = Math.max(0, Number(channel?.position_ms) || 0);
  const durationMs = Math.max(0, Number(track?.duration_ms) || 0);
  let target = basePos;
  if (channel?.playing) {
    const updatedMs = Number.isFinite(Number(channel?.updated_ms))
      ? Number(channel.updated_ms)
      : currentNow;
    const elapsed = Math.max(0, currentNow - updatedMs);
    target = basePos + elapsed;
  }
  if (durationMs > 0) {
    target = Math.min(target, durationMs);
  }
  return Math.max(0, target);
}

function getNextTrackId(channel, currentIndex, currentTrackId) {
  if (!channel || channel.shuffle || channel.repeat === 'one') return null;
  const queue = Array.isArray(channel.queue) ? channel.queue : [];
  if (queue.length < 2) return null;
  let nextId = null;
  if (currentIndex + 1 < queue.length) {
    nextId = queue[currentIndex + 1];
  } else if (channel.repeat === 'all') {
    nextId = queue[0];
  }
  if (!nextId || nextId === currentTrackId) return null;
  if (isYouTubeTrack(nextId) || isSpotifyTrack(nextId)) return null;
  return nextId;
}

export function createPlayer({ send, toast, getBlob, now, embedUrl } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const notify = (message, kind = 'error') => {
    if (typeof toast === 'function') toast(message, kind);
  };

  let userVolume = readSavedVolume();
  let duckFactor = 1;
  let duckTimer = null;

  let loadToken = 0;
  let currentChannel;
  let mode = 'idle'; // 'idle' | 'audio' | 'youtube'
  let activeChannelId = null;
  let activeTrackId = null;
  let activeUpdatedMs = 0;
  let activePlaying = false;
  let activeDurationMs = 0;

  let audio = null;
  let objectUrl = null;
  let audioLoaded = false;
  let pendingAudioSeekSec = null;

  let ytContainer = null;
  let ytIframe = null;
  let ytReady = false;
  let ytLoadedVideoId = null;
  let ytTimeSec = 0;
  let ytTimeUpdatedAt = 0;
  let ytDurationSec = 0;
  let ytPlaying = false;
  let messageBound = false;

  let lastEndedKey = null;
  let lastErrorKey = null;
  let prefetchedTrackId = null;

  function effectiveVolume() {
    return clamp01(userVolume * duckFactor);
  }

  function applyVolume() {
    const vol = effectiveVolume();
    if (audio) {
      try {
        audio.volume = vol;
      } catch {
        // Test ortamında veya desteklenmeyen öğede yoksay.
      }
    }
    if (ytIframe && ytReady) {
      postToYouTube({ cmd: 'volume', value: vol });
    }
  }

  function toastOnce(key, message) {
    if (lastErrorKey === key) return;
    lastErrorKey = key;
    notify(message, 'error');
  }

  function emitEnded() {
    if (!activeChannelId || !activeTrackId) return;
    const key = `${activeChannelId}:${activeTrackId}:${activeUpdatedMs}`;
    if (lastEndedKey === key) return;
    lastEndedKey = key;
    if (typeof send !== 'function') return;
    try {
      const result = send({
        op: 'ended',
        channel: activeChannelId,
        id: activeTrackId,
        updated_ms: activeUpdatedMs,
      });
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // Gönderim hatası oynatıcıyı kilitlemesin.
    }
  }

  function revokeObjectUrl() {
    if (!objectUrl) return;
    try {
      globalThis.URL?.revokeObjectURL?.(objectUrl);
    } catch {
      // Yoksay.
    }
    objectUrl = null;
  }

  function ensureAudioElement() {
    if (audio) return audio;
    if (typeof globalThis.document?.createElement !== 'function') return null;
    const el = globalThis.document.createElement('audio');
    el.preload = 'auto';
    el.volume = effectiveVolume();

    el.addEventListener?.('loadedmetadata', () => {
      if (pendingAudioSeekSec !== null) {
        try {
          el.currentTime = pendingAudioSeekSec;
        } catch {
          // Seek desteklenmiyorsa yoksay.
        }
        pendingAudioSeekSec = null;
      }
    });

    el.addEventListener?.('ended', () => {
      if (mode !== 'audio' || !activeTrackId) return;
      emitEnded();
    });

    el.addEventListener?.('error', () => {
      if (mode !== 'audio' || !activeTrackId) return;
      toastOnce(`${activeChannelId}:${activeTrackId}:audio-err`, 'Ses dosyası oynatılamadı.');
    });

    audio = el;
    return audio;
  }

  function stopAudio() {
    audioLoaded = false;
    pendingAudioSeekSec = null;
    if (audio) {
      try {
        audio.pause?.();
      } catch {}
      try {
        audio.src = '';
        audio.removeAttribute?.('src');
        audio.load?.();
      } catch {}
    }
    revokeObjectUrl();
  }

  function getYouTubeContainer() {
    if (ytContainer) return ytContainer;
    if (typeof globalThis.document?.getElementById !== 'function') return null;
    ytContainer = globalThis.document.getElementById('music-youtube') || null;
    return ytContainer;
  }

  function postToYouTube(payload) {
    if (!ytIframe?.contentWindow?.postMessage) return;
    try {
      ytIframe.contentWindow.postMessage({ type: 'yt-cmd', ...payload }, '*');
    } catch {
      // Sandbox çerçevesine ulaşılamazsa yoksay.
    }
  }

  function handleWindowMessage(event) {
    if (!ytIframe || !event || event.source !== ytIframe.contentWindow) return;
    if (event.origin && (!ytIframe.src || event.origin !== new URL(ytIframe.src).origin)) return;
    const data = event.data;
    if (!data || data.type !== 'yt') return;

    switch (data.event) {
      case 'ready': {
        ytReady = true;
        postToYouTube({ cmd: 'volume', value: effectiveVolume() });
        if (mode === 'youtube' && activeTrackId) {
          const videoId = getYouTubeVideoId(activeTrackId);
          if (videoId && ytLoadedVideoId !== videoId) {
            ytLoadedVideoId = videoId;
            postToYouTube({
              cmd: 'load',
              videoId,
              startSeconds: ytTimeSec,
              autoplay: activePlaying,
            });
          } else if (videoId) {
            postToYouTube({ cmd: activePlaying ? 'play' : 'pause' });
          }
        }
        break;
      }
      case 'time': {
        const t = Number(data.time);
        const d = Number(data.duration);
        if (Number.isFinite(t) && t >= 0) {
          ytTimeSec = t;
          ytTimeUpdatedAt = clock();
        }
        if (Number.isFinite(d) && d >= 0) {
          ytDurationSec = d;
        }
        break;
      }
      case 'state': {
        const t = Number(data.time);
        const d = Number(data.duration);
        if (Number.isFinite(t) && t >= 0) {
          ytTimeSec = t;
          ytTimeUpdatedAt = clock();
        }
        if (Number.isFinite(d) && d >= 0) {
          ytDurationSec = d;
        }
        if (data.state === 1) {
          ytPlaying = true;
        } else if (data.state === 2) {
          ytPlaying = false;
        } else if (data.state === 0) {
          ytPlaying = false;
          if (mode === 'youtube' && activeTrackId) {
            emitEnded();
          }
        }
        break;
      }
      case 'error': {
        ytPlaying = false;
        if (mode === 'youtube' && activeTrackId) {
          toastOnce(
            `${activeChannelId}:${activeTrackId}:yt:${data.code}`,
            getYouTubeErrorMessage(data.code)
          );
        }
        break;
      }
      case 'api-error': {
        ytPlaying = false;
        if (mode === 'youtube' && activeTrackId) {
          toastOnce(
            `${activeChannelId}:${activeTrackId}:yt-api`,
            'YouTube oynatıcısı yüklenemedi.'
          );
        }
        break;
      }
    }
  }

  function bindMessageListener() {
    if (messageBound) return;
    if (typeof globalThis.window?.addEventListener !== 'function') return;
    globalThis.window.addEventListener('message', handleWindowMessage);
    messageBound = true;
  }

  function unbindMessageListener() {
    if (!messageBound) return;
    if (typeof globalThis.window?.removeEventListener === 'function') {
      globalThis.window.removeEventListener('message', handleWindowMessage);
    }
    messageBound = false;
  }

  function stopYouTube() {
    if (ytIframe && ytReady) {
      postToYouTube({ cmd: 'stop' });
    }
    ytReady = false;
    ytLoadedVideoId = null;
    ytPlaying = false;
    ytTimeSec = 0;
    ytTimeUpdatedAt = 0;
    ytDurationSec = 0;
    ytIframe = null;
    unbindMessageListener();

    const container = getYouTubeContainer();
    if (container) {
      container.hidden = true;
      if (typeof container.replaceChildren === 'function') {
        container.replaceChildren();
      } else {
        container.innerHTML = '';
      }
    }
  }

  function ensureYouTubeIframe() {
    const container = getYouTubeContainer();
    if (!container) return null;
    container.hidden = false;
    if (ytIframe) return ytIframe;

    if (typeof globalThis.document?.createElement !== 'function') return null;
    const iframe = globalThis.document.createElement('iframe');
    if (embedUrl) {
      embedUrl().then(url => {
        if (ytIframe !== iframe) return;
        if (!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+$/.test(url)) throw new Error();
        iframe.src = url;
      }).catch(() => {
        if (ytIframe === iframe) toastOnce('yt-start', 'YouTube oynatıcısı başlatılamadı.');
      });
    }
    iframe.setAttribute?.('aria-label', 'YouTube Oynatıcı');
    iframe.setAttribute?.('data-tip', 'YouTube Oynatıcı');
    iframe.setAttribute?.('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
    iframe.setAttribute?.('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
    iframe.setAttribute?.('referrerpolicy', 'strict-origin-when-cross-origin');
    if (iframe.style) {
      iframe.style.width = '100%';
      iframe.style.height = '100%';
      iframe.style.border = '0';
      iframe.style.display = 'block';
    }
    iframe.addEventListener?.('error', () => {
      if (mode === 'youtube' && activeTrackId) {
        toastOnce(
          `${activeChannelId}:${activeTrackId}:yt-frame`,
          'YouTube oynatıcısı yüklenemedi.'
        );
      }
    });

    if (typeof container.replaceChildren === 'function') {
      container.replaceChildren(iframe);
    } else {
      container.innerHTML = '';
      container.appendChild?.(iframe);
    }

    ytIframe = iframe;
    ytReady = false;
    bindMessageListener();
    return iframe;
  }

  function clearDuckTimer() {
    if (duckTimer !== null) {
      clearTimeout(duckTimer);
      duckTimer = null;
    }
  }

  function resetPlaybackState() {
    loadToken += 1;
    stopAudio();
    stopYouTube();
    mode = 'idle';
    activeChannelId = null;
    activeTrackId = null;
    activeUpdatedMs = 0;
    activePlaying = false;
    activeDurationMs = 0;
    lastEndedKey = null;
    lastErrorKey = null;
    prefetchedTrackId = null;
  }

  function playAudioElement(el, token) {
    if (!el || typeof el.play !== 'function') return;
    let res;
    try {
      res = el.play();
    } catch {
      if (token === loadToken) {
        toastOnce(`${activeChannelId}:${activeTrackId}:play`, 'Ses dosyası oynatılamadı.');
      }
      return;
    }
    if (res && typeof res.catch === 'function') {
      res.catch(err => {
        if (token !== loadToken) return;
        const name = err?.name || '';
        if (name === 'NotAllowedError') {
          toastOnce(
            `${activeChannelId}:${activeTrackId}:blocked`,
            'Ses oynatma engellendi. Başlatmak için sayfaya tıklayın.'
          );
        } else {
          toastOnce(`${activeChannelId}:${activeTrackId}:play`, 'Ses dosyası oynatılamadı.');
        }
      });
    }
  }

  function seekAudio(el, targetSec) {
    if (!el) return;
    const ready = typeof el.readyState === 'number' ? el.readyState : 1;
    if (ready < 1) {
      pendingAudioSeekSec = targetSec;
      return;
    }
    const current = Number(el.currentTime) || 0;
    if (Math.abs(current - targetSec) > DRIFT_THRESHOLD_SEC) {
      try {
        el.currentTime = targetSec;
      } catch {
        pendingAudioSeekSec = targetSec;
      }
    }
  }

  function loadAudioTrack(trackId, targetSec, playing, token) {
    stopYouTube();
    stopAudio();
    mode = 'audio';
    audioLoaded = false;

    const el = ensureAudioElement();
    if (!el) {
      toastOnce(`${activeChannelId}:${trackId}:no-audio`, 'Ses oynatıcısı başlatılamadı.');
      return;
    }
    if (typeof getBlob !== 'function') {
      toastOnce(`${activeChannelId}:${trackId}:no-blob`, 'Parça yüklenemedi.');
      return;
    }

    let blobPromise;
    try {
      blobPromise = Promise.resolve(getBlob(trackId));
    } catch {
      if (token === loadToken) {
        toastOnce(`${activeChannelId}:${trackId}:fetch-err`, 'Parça yüklenemedi.');
      }
      return;
    }

    blobPromise
      .then(blob => {
        if (token !== loadToken || mode !== 'audio' || activeTrackId !== trackId) return;
        if (!blob) {
          toastOnce(`${activeChannelId}:${trackId}:empty-blob`, 'Parça yüklenemedi.');
          return;
        }
        const url = globalThis.URL?.createObjectURL?.(blob);
        if (!url) {
          toastOnce(`${activeChannelId}:${trackId}:url`, 'Parça yüklenemedi.');
          return;
        }
        revokeObjectUrl();
        objectUrl = url;
        el.src = url;
        el.volume = effectiveVolume();
        const latest = computeTargetMs(currentChannel, { duration_ms: activeDurationMs }, clock()) / 1000;
        pendingAudioSeekSec = latest > 0 ? latest : null;
        if (pendingAudioSeekSec !== null && (typeof el.readyState !== 'number' || el.readyState >= 1)) {
          try {
            el.currentTime = pendingAudioSeekSec;
            pendingAudioSeekSec = null;
          } catch {
            // loadedmetadata olayında tekrar denenecek.
          }
        }
        audioLoaded = true;
        if (activePlaying) {
          playAudioElement(el, token);
        } else {
          try {
            el.pause?.();
          } catch {}
        }
      })
      .catch(() => {
        if (token !== loadToken) return;
        mode = 'failed';
        toastOnce(`${activeChannelId}:${trackId}:fetch-err`, 'Parça yüklenemedi.');
      });
  }

  function loadYouTubeTrack(trackId, targetSec, playing) {
    stopAudio();
    const videoId = getYouTubeVideoId(trackId);
    if (!videoId) {
      stopYouTube();
      mode = 'idle';
      toastOnce(`${activeChannelId}:${trackId}:yt-invalid`, 'Geçersiz YouTube video kimliği.');
      return;
    }

    mode = 'youtube';
    ytTimeSec = targetSec;
    ytTimeUpdatedAt = clock();
    ytPlaying = playing;

    const iframe = ensureYouTubeIframe();
    if (!iframe) {
      toastOnce(`${activeChannelId}:${trackId}:yt-container`, 'YouTube oynatıcısı bulunamadı.');
      return;
    }

    if (ytReady) {
      ytLoadedVideoId = videoId;
      postToYouTube({ cmd: 'volume', value: effectiveVolume() });
      postToYouTube({
        cmd: 'load',
        videoId,
        startSeconds: targetSec,
        autoplay: playing,
      });
    } else {
      ytLoadedVideoId = null;
    }
  }

  function prefetchNext(channel, index, currentTrackId) {
    if (typeof getBlob !== 'function') return;
    const nextId = getNextTrackId(channel, index, currentTrackId);
    if (!nextId || nextId === prefetchedTrackId) return;
    prefetchedTrackId = nextId;
    try {
      Promise.resolve(getBlob(nextId)).catch(() => {
        // Önceden yükleme hatası sessizce yoksayılır.
      });
    } catch {
      // Önceden yükleme hatası sessizce yoksayılır.
    }
  }

  function update(room, me) {
    const channel = findJoinedChannel(room, me);
    currentChannel = channel;
    if (!channel) {
      if (mode !== 'idle' || activeChannelId || activeTrackId) {
        resetPlaybackState();
      }
      return;
    }

    const queue = Array.isArray(channel.queue) ? channel.queue : [];
    const index =
      typeof channel.index === 'number' && Number.isInteger(channel.index) && channel.index >= 0
        ? channel.index
        : 0;
    const trackId = queue[index] ?? null;

    if (!trackId) {
      if (mode !== 'idle' || activeTrackId) {
        resetPlaybackState();
      }
      return;
    }

    const track = findTrackMeta(room, trackId);
    const playing = Boolean(channel.playing);
    const updatedMs = Number.isFinite(Number(channel.updated_ms))
      ? Number(channel.updated_ms)
      : clock();
    const targetSec = computeTargetMs(channel, track, clock()) / 1000;

    const trackChanged = activeChannelId !== channel.id || activeTrackId !== trackId ||
      (mode === 'failed' && updatedMs !== activeUpdatedMs);
    activeChannelId = channel.id;
    activeTrackId = trackId;
    activeUpdatedMs = updatedMs;
    activePlaying = playing;
    activeDurationMs = Math.max(0, Number(track?.duration_ms) || 0);

    if (trackChanged) {
      loadToken += 1;
      lastErrorKey = null;
      lastEndedKey = null;
      prefetchedTrackId = null;
      const token = loadToken;

      if (isSpotifyTrack(trackId)) {
        stopAudio();
        stopYouTube();
        mode = 'idle';
        toastOnce(
          `${channel.id}:${trackId}:spotify`,
          'Spotify parçaları doğrudan çalınamaz.'
        );
        return;
      }

      if (isYouTubeTrack(trackId)) {
        loadYouTubeTrack(trackId, targetSec, playing);
      } else {
        loadAudioTrack(trackId, targetSec, playing, token);
      }

      prefetchNext(channel, index, trackId);
      return;
    }

    // Aynı parça: senkronizasyon ve oynat/duraklat durumunu güncelle.
    if (mode === 'audio' && audio && audioLoaded) {
      seekAudio(audio, targetSec);
      if (playing && audio.paused) {
        playAudioElement(audio, loadToken);
      } else if (!playing && !audio.paused) {
        try {
          audio.pause?.();
        } catch {}
      }
    } else if (mode === 'youtube' && ytIframe && ytReady) {
      const currentSec = position();
      if (Math.abs(currentSec - targetSec) > 1.5) {
        ytTimeSec = targetSec;
        ytTimeUpdatedAt = clock();
        postToYouTube({ cmd: 'seek', seconds: targetSec });
      }
      if (playing && !ytPlaying) {
        ytPlaying = true;
        ytTimeUpdatedAt = clock();
        postToYouTube({ cmd: 'play' });
      } else if (!playing && ytPlaying) {
        ytPlaying = false;
        postToYouTube({ cmd: 'pause' });
      }
    }

    prefetchNext(channel, index, trackId);
  }

  function reset() {
    clearDuckTimer();
    duckFactor = 1;
    resetPlaybackState();
  }

  function duck() {
    duckFactor = DUCK_FACTOR;
    applyVolume();
    clearDuckTimer();
    duckTimer = setTimeout(() => {
      duckTimer = null;
      duckFactor = 1;
      applyVolume();
    }, DUCK_DURATION_MS);
  }

  function volume(value0to1) {
    userVolume = clamp01(value0to1);
    saveVolume(userVolume);
    applyVolume();
    return userVolume;
  }

  function getVolume() {
    return userVolume;
  }

  function position() {
    if (mode === 'audio' && audio) {
      const current = Number(audio.currentTime);
      return Number.isFinite(current) ? Math.max(0, current) : 0;
    }
    if (mode === 'youtube') {
      let current = ytTimeSec;
      if (ytPlaying && ytTimeUpdatedAt > 0) {
        current += Math.max(0, clock() - ytTimeUpdatedAt) / 1000;
      }
      const maxSec = ytDurationSec > 0 ? ytDurationSec : activeDurationMs > 0 ? activeDurationMs / 1000 : 0;
      if (maxSec > 0) {
        current = Math.min(current, maxSec);
      }
      return Number.isFinite(current) ? Math.max(0, current) : 0;
    }
    return 0;
  }

  return {
    update,
    reset,
    duck,
    volume,
    getVolume,
    position,
  };
}

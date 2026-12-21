const VOLUME_STORAGE_KEY = 'ennroll_music_volume';
const DEFAULT_VOLUME = 0.8;
const DUCK_FACTOR = 0.25;
const DUCK_DURATION_MS = 2200;
const DRIFT_THRESHOLD_SEC = 0.095;
const PREFETCH_COUNT = 3;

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

function isSpotifyTrack(trackId) {
  return (
    typeof trackId === 'string' &&
    (trackId.startsWith('sp:') || trackId.startsWith('spotify:'))
  );
}

function getErrorMessage(err, fallback = 'Parça yüklenemedi.') {
  const msg = typeof err?.message === 'string' ? err.message.trim() : '';
  return msg || fallback;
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

function getUpcomingTrackIds(channel, currentIndex, currentTrackId, limit = PREFETCH_COUNT) {
  if (!channel || channel.repeat === 'one') return [];
  if (channel.shuffle) {
    const nextId = typeof channel.next === 'string' && channel.next ? channel.next : null;
    if (!nextId || nextId === currentTrackId || isSpotifyTrack(nextId)) return [];
    return [nextId];
  }
  const queue = Array.isArray(channel.queue) ? channel.queue : [];
  if (queue.length < 2) return [];
  const results = [];
  const seen = new Set([currentTrackId]);
  const maxSteps = channel.repeat === 'all' ? queue.length - 1 : queue.length - currentIndex - 1;
  for (let step = 1; step <= maxSteps && results.length < limit; step++) {
    const rawIdx = currentIndex + step;
    const idx = channel.repeat === 'all' ? rawIdx % queue.length : rawIdx;
    const id = queue[idx];
    if (!id || seen.has(id) || isSpotifyTrack(id)) continue;
    seen.add(id);
    results.push(id);
  }
  return results;
}

export function createPlayer({ send, toast, getBlob, prefetch, now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const notify = (message, kind = 'error') => {
    if (typeof toast === 'function') toast(message, kind);
  };

  let userVolume = readSavedVolume();
  let duckFactor = 1;
  let duckTimer = null;

  let loadToken = 0;
  let currentChannel;
  let mode = 'idle'; // 'idle' | 'audio' | 'failed'
  let activeChannelId = null;
  let activeTrackId = null;
  let activeUpdatedMs = 0;
  let activePlaying = false;
  let activeWaiting = false;
  let activeDurationMs = 0;

  let audio = null;
  let objectUrl = null;
  let audioLoaded = false;
  let pendingAudioSeekSec = null;

  let lastEndedKey = null;
  const sentReadyKeys = new Set();
  const sentUnavailableKeys = new Set();
  let lastErrorKey = null;
  let prefetchedIds = new Set();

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

  function emitReady() {
    if (!activeWaiting || !activeChannelId || !activeTrackId) return;
    const key = `${activeChannelId}:${activeTrackId}:${activeUpdatedMs}`;
    if (sentReadyKeys.has(key)) return;
    sentReadyKeys.add(key);
    if (typeof send !== 'function') return;
    try {
      const result = send({
        op: 'ready',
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

  function emitUnavailable() {
    if ((!activePlaying && !activeWaiting) || !activeChannelId || !activeTrackId) return;
    const key = `${activeChannelId}:${activeTrackId}:${activeUpdatedMs}`;
    if (sentUnavailableKeys.has(key)) return;
    sentUnavailableKeys.add(key);
    if (typeof send !== 'function') return;
    try {
      const result = send({
        op: 'unavailable',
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

  function failActiveTrack(keySuffix, message) {
    mode = 'failed';
    audioLoaded = false;
    toastOnce(`${activeChannelId}:${activeTrackId}:${keySuffix}`, message);
    emitUnavailable();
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
      if (mode !== 'audio' || !activeTrackId || !audioLoaded || !el.src) return;
      failActiveTrack('audio-err', 'Ses dosyası oynatılamadı.');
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

  function clearDuckTimer() {
    if (duckTimer !== null) {
      clearTimeout(duckTimer);
      duckTimer = null;
    }
  }

  function resetPlaybackState() {
    loadToken += 1;
    stopAudio();
    mode = 'idle';
    activeChannelId = null;
    activeTrackId = null;
    activeUpdatedMs = 0;
    activePlaying = false;
    activeWaiting = false;
    activeDurationMs = 0;
    lastEndedKey = null;
    sentReadyKeys.clear();
    sentUnavailableKeys.clear();
    lastErrorKey = null;
    prefetchedIds.clear();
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
        if (name === 'AbortError') return;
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

  function loadAudioTrack(trackId, token) {
    stopAudio();
    mode = 'audio';
    audioLoaded = false;

    const el = ensureAudioElement();
    if (!el) {
      failActiveTrack('no-audio', 'Ses oynatıcısı başlatılamadı.');
      return;
    }
    if (typeof getBlob !== 'function') {
      failActiveTrack('no-blob', 'Parça yüklenemedi.');
      return;
    }

    let blobPromise;
    try {
      blobPromise = Promise.resolve(getBlob(trackId));
    } catch (err) {
      if (token === loadToken) {
        failActiveTrack('fetch-err', getErrorMessage(err));
      }
      return;
    }

    blobPromise
      .then(blob => {
        if (token !== loadToken || mode !== 'audio' || activeTrackId !== trackId) return;
        if (!blob) {
          failActiveTrack('empty-blob', 'Parça yüklenemedi.');
          return;
        }
        const url = globalThis.URL?.createObjectURL?.(blob);
        if (!url) {
          failActiveTrack('url', 'Parça yüklenemedi.');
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
        emitReady();
        if (activePlaying) {
          playAudioElement(el, token);
        } else {
          try {
            el.pause?.();
          } catch {}
        }
      })
      .catch(err => {
        if (token !== loadToken) return;
        failActiveTrack('fetch-err', getErrorMessage(err));
      });
  }

  function prefetchNext(channel, index, currentTrackId) {
    const fn = typeof prefetch === 'function' ? prefetch : getBlob;
    if (typeof fn !== 'function') return;
    const nextIds = getUpcomingTrackIds(channel, index, currentTrackId);
    const currentSet = new Set(nextIds);
    for (const id of nextIds) {
      if (prefetchedIds.has(id)) continue;
      try {
        Promise.resolve(fn(id)).catch(() => {
          // Önceden yükleme hatası sessizce yoksayılır.
        });
      } catch {
        // Önceden yükleme hatası sessizce yoksayılır.
      }
    }
    prefetchedIds = currentSet;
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
    const waiting = Boolean(channel.waiting);
    const playing = Boolean(channel.playing) && !waiting;
    const updatedMs = Number.isFinite(Number(channel.updated_ms))
      ? Number(channel.updated_ms)
      : clock();
    const targetSec = computeTargetMs(channel, track, clock()) / 1000;

    const waitEnded = activeWaiting && !waiting && playing &&
      activeChannelId === channel.id && activeTrackId === trackId;
    const retryAfterFail = mode === 'failed' && (waiting || playing) &&
      updatedMs !== activeUpdatedMs && !waitEnded;
    const trackChanged = activeChannelId !== channel.id || activeTrackId !== trackId ||
      retryAfterFail;
    activeChannelId = channel.id;
    activeTrackId = trackId;
    activeUpdatedMs = updatedMs;
    activePlaying = playing;
    activeWaiting = waiting;
    activeDurationMs = Math.max(0, Number(track?.duration_ms) || 0);

    if (trackChanged) {
      loadToken += 1;
      lastErrorKey = null;
      lastEndedKey = null;
      prefetchedIds.clear();
      const token = loadToken;

      if (isSpotifyTrack(trackId)) {
        stopAudio();
        mode = 'idle';
        toastOnce(
          `${channel.id}:${trackId}:spotify`,
          'Spotify parçaları doğrudan çalınamaz.'
        );
        return;
      }

      loadAudioTrack(trackId, token);
      prefetchNext(channel, index, trackId);
      return;
    }

    // Aynı parça: senkronizasyon ve oynat/duraklat durumunu güncelle.
    if (mode === 'audio' && audio && audioLoaded) {
      if (waiting) {
        emitReady();
      }
      const dur = Number(audio.duration);
      const atEnd = Boolean(audio.ended) && (!Number.isFinite(dur) || dur <= 0 || targetSec >= dur - 0.5);
      if (playing && atEnd) {
        return;
      }
      seekAudio(audio, targetSec);
      if (playing && audio.paused) {
        playAudioElement(audio, loadToken);
      } else if (!playing && !audio.paused) {
        try {
          audio.pause?.();
        } catch {}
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
    return 0;
  }

  function status() {
    if (mode === 'failed') return 'failed';
    if (mode === 'audio') return audioLoaded ? 'ready' : 'loading';
    return 'idle';
  }

  return {
    update,
    reset,
    duck,
    volume,
    getVolume,
    position,
    status,
  };
}

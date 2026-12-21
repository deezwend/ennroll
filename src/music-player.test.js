import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer } from './music-player.js';

function createFakeStorage() {
  const store = new Map();
  return {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: key => store.delete(key),
    _store: store,
  };
}

function createFakeAudio({ emitErrorOnClear = false } = {}) {
  const listeners = new Map();
  return {
    src: '',
    preload: '',
    volume: 1,
    currentTime: 0,
    paused: true,
    readyState: 4,
    playCalls: 0,
    pauseCalls: 0,
    playBehavior: async () => {},
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeAttribute(attr) {
      if (attr === 'src') {
        this.src = '';
        if (emitErrorOnClear) this.emit('error');
      }
    },
    load() {
      if (emitErrorOnClear && !this.src) this.emit('error');
    },
    play() {
      this.playCalls += 1;
      this.paused = false;
      return this.playBehavior();
    },
    pause() {
      this.pauseCalls += 1;
      this.paused = true;
    },
    emit(event) {
      for (const fn of listeners.get(event) || []) fn();
    },
  };
}

function setupEnv(t, { initialVolume, emitErrorOnClear = false } = {}) {
  const prevDoc = globalThis.document;
  const prevURL = globalThis.URL;
  const prevStorage = globalThis.localStorage;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;

  const storage = createFakeStorage();
  if (initialVolume !== undefined) {
    storage.setItem('ennroll_music_volume', String(initialVolume));
  }

  const audioElements = [];
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 1;

  const timers = new Map();
  let timerSeq = 1;

  globalThis.localStorage = storage;
  globalThis.document = {
    createElement(tag) {
      if (tag === 'audio') {
        const el = createFakeAudio({ emitErrorOnClear });
        audioElements.push(el);
        return el;
      }
      throw new Error(`Unexpected tag: ${tag}`);
    },
  };
  globalThis.URL = {
    createObjectURL(blob) {
      const url = `blob:test/${urlSeq++}:${blob?.id ?? 'x'}`;
      createdUrls.push(url);
      return url;
    },
    revokeObjectURL(url) {
      revokedUrls.push(url);
    },
  };
  globalThis.setTimeout = (fn, ms) => {
    const id = timerSeq++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = id => {
    timers.delete(id);
  };

  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevURL === undefined) delete globalThis.URL;
    else globalThis.URL = prevURL;
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  });

  function flushTimers() {
    for (const [id, entry] of [...timers.entries()]) {
      timers.delete(id);
      entry.fn();
    }
  }

  return {
    storage,
    audioElements,
    createdUrls,
    revokedUrls,
    timers,
    flushTimers,
  };
}

function flushMicrotasks() {
  return new Promise(resolve => setImmediate(resolve));
}

function makeRoom({
  channelId = 'ch-1',
  members = ['me'],
  queue = ['t1'],
  index = 0,
  playing = true,
  waiting = false,
  position_ms = 0,
  updated_ms = 1000,
  repeat = 'off',
  shuffle = false,
  next = '',
  library = [{ id: 't1', title: 'Track 1', artist: 'Artist', duration_ms: 120000, added_by: 'me' }],
} = {}) {
  return {
    music: {
      channels: [
        {
          id: channelId,
          name: 'Ana',
          members,
          queue,
          index,
          playing,
          waiting,
          position_ms,
          updated_ms,
          repeat,
          shuffle,
          next,
          votes: {},
        },
      ],
      library,
      djs: ['me'],
      open_controls: true,
    },
  };
}

test('ignores channels user has not joined and stops on leave', async t => {
  const env = setupEnv(t);
  const fetched = [];
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: async id => {
      fetched.push(id);
      return { id };
    },
    now: () => 1000,
  });

  assert.equal(player.status(), 'idle');
  player.update(makeRoom({ members: ['other'] }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetched, []);
  assert.equal(player.position(), 0);
  assert.equal(player.status(), 'idle');

  player.update(makeRoom({ members: ['me'] }), 'me');
  assert.equal(player.status(), 'loading');
  await flushMicrotasks();
  assert.deepEqual(fetched, ['t1']);
  assert.equal(env.audioElements[0].paused, false);
  assert.equal(player.status(), 'ready');

  player.update(makeRoom({ members: ['other'] }), 'me');
  assert.equal(env.audioElements[0].paused, true);
  assert.equal(env.revokedUrls.length, 1);
  assert.equal(player.position(), 0);
  assert.equal(player.status(), 'idle');
});

test('syncs audio position and corrects drift only past threshold', async t => {
  const env = setupEnv(t);
  let clock = 5000;
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: async id => ({ id }),
    now: () => clock,
  });

  player.update(
    makeRoom({
      playing: true,
      position_ms: 10000,
      updated_ms: 1000,
    }),
    'me'
  );
  await flushMicrotasks();

  const audio = env.audioElements[0];
  // 10s + (5s - 1s) = 14s
  assert.equal(audio.currentTime, 14);
  assert.equal(player.position(), 14);

  // Small drift (50 ms) should not seek.
  audio.currentTime = 14.95;
  clock = 6000; // target 15s
  player.update(makeRoom({ playing: true, position_ms: 10000, updated_ms: 1000 }), 'me');
  assert.equal(audio.currentTime, 14.95);

  // A 120 ms gap exceeds the local audio threshold.
  audio.currentTime = 14.88;
  player.update(makeRoom({ playing: true, position_ms: 10000, updated_ms: 1000 }), 'me');
  assert.equal(audio.currentTime, 15);

  // A large gap after reconnect must also seek to target.
  audio.currentTime = 5;
  clock = 7000; // target 16s
  player.update(makeRoom({ playing: true, position_ms: 10000, updated_ms: 1000 }), 'me');
  assert.equal(audio.currentTime, 16);

  // Pausing pauses the audio element.
  player.update(makeRoom({ playing: false, position_ms: 16000, updated_ms: 7000 }), 'me');
  assert.equal(audio.paused, true);
});

test('plays yt: tracks as local audio and sends ended once', async t => {
  const env = setupEnv(t);
  const sent = [];
  const fetched = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: () => {},
    getBlob: async id => {
      fetched.push(id);
      return { id };
    },
    now: () => 1000,
  });

  player.update(
    makeRoom({
      channelId: 'ch-yt',
      queue: ['yt:dQw4w9WgXcQ'],
      updated_ms: 5678,
      library: [{ id: 'yt:dQw4w9WgXcQ', title: 'YT', artist: '', duration_ms: 212000, added_by: 'me' }],
    }),
    'me'
  );
  assert.equal(player.status(), 'loading');
  await flushMicrotasks();

  assert.deepEqual(fetched, ['yt:dQw4w9WgXcQ']);
  assert.equal(player.status(), 'ready');
  assert.equal(env.audioElements[0].paused, false);

  env.audioElements[0].emit('ended');
  env.audioElements[0].emit('ended');
  assert.deepEqual(sent, [
    { op: 'ended', channel: 'ch-yt', id: 'yt:dQw4w9WgXcQ', updated_ms: 5678 },
  ]);
});

test('late-finishing yt: load joins at current channel time and clamps to duration', async t => {
  const env = setupEnv(t);
  let clock = 1000;
  const resolvers = new Map();
  const toasts = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: id =>
      new Promise(resolve => {
        resolvers.set(id, resolve);
      }),
    now: () => clock,
  });

  player.update(
    makeRoom({
      queue: ['yt:dQw4w9WgXcQ'],
      position_ms: 5000,
      updated_ms: 1000,
      playing: true,
      library: [{ id: 'yt:dQw4w9WgXcQ', title: 'YT', artist: '', duration_ms: 60000, added_by: 'me' }],
    }),
    'me'
  );
  assert.equal(player.status(), 'loading');

  // 25 seconds pass while yt-dlp downloads audio.
  clock = 26000;
  resolvers.get('yt:dQw4w9WgXcQ')({ id: 'yt:dQw4w9WgXcQ' });
  await flushMicrotasks();

  // 5s + (26s - 1s) = 30s
  assert.equal(env.audioElements[0].currentTime, 30);
  assert.equal(player.status(), 'ready');
  assert.equal(toasts.length, 0);
  assert.deepEqual(sent, []);

  // Target past known duration clamps cleanly without error.
  player.update(
    makeRoom({
      queue: ['yt:abcDEF12345'],
      position_ms: 50000,
      updated_ms: 1000,
      playing: true,
      library: [{ id: 'yt:abcDEF12345', title: 'YT 2', artist: '', duration_ms: 60000, added_by: 'me' }],
    }),
    'me'
  );
  clock = 100000;
  resolvers.get('yt:abcDEF12345')({ id: 'yt:abcDEF12345' });
  await flushMicrotasks();

  assert.equal(env.audioElements[0].currentTime, 60);
  assert.equal(player.status(), 'ready');
  assert.equal(toasts.length, 0);
  assert.deepEqual(sent, []);
});

test('protects against stale async getBlob races on track switch and reset', async t => {
  const env = setupEnv(t);
  const resolvers = new Map();
  const rejecters = new Map();
  const sent = [];
  const toasts = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: id =>
      new Promise((resolve, reject) => {
        resolvers.set(id, resolve);
        rejecters.set(id, reject);
      }),
    now: () => 1000,
  });

  player.update(makeRoom({ queue: ['t1', 't2'], index: 0, shuffle: true }), 'me');
  player.update(makeRoom({ queue: ['t1', 't2'], index: 1, shuffle: true }), 'me');

  // Resolve stale t1 after t2 is already active.
  resolvers.get('t1')({ id: 't1' });
  await flushMicrotasks();
  assert.equal(env.createdUrls.length, 0);

  // Resolve active t2.
  resolvers.get('t2')({ id: 't2' });
  await flushMicrotasks();
  assert.equal(env.createdUrls.length, 1);
  assert.match(env.createdUrls[0], /t2$/);

  // Reject stale t3 after switching to t4 -> must not toast, fail, or send unavailable.
  player.update(makeRoom({ queue: ['t1', 't2', 't3', 't4'], index: 2, shuffle: true }), 'me');
  player.update(makeRoom({ queue: ['t1', 't2', 't3', 't4'], index: 3, shuffle: true }), 'me');
  rejecters.get('t3')(new Error('stale error'));
  await flushMicrotasks();
  assert.equal(toasts.length, 0);
  assert.deepEqual(sent, []);
  assert.equal(player.status(), 'loading');

  // Reset while t4 is pending must discard t4.
  player.reset();
  assert.equal(player.status(), 'idle');
  resolvers.get('t4')({ id: 't4' });
  await flushMicrotasks();
  assert.equal(env.createdUrls.length, 1);
  assert.equal(env.revokedUrls.length, 1);
});

test('prefetches next audio and yt: tracks once and skips spotify/shuffle/repeat-one', async t => {
  setupEnv(t);
  const fetches = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: () => {},
    getBlob: async id => {
      fetches.push(id);
      if (id === 'yt:failPre1234') throw new Error('prefetch fail');
      return { id };
    },
    now: () => 1000,
  });

  // Next is YouTube -> prefetch it once.
  const ytRoom = makeRoom({
    queue: ['t1', 'yt:dQw4w9WgXcQ'],
    index: 0,
    repeat: 'off',
    shuffle: false,
  });
  player.update(ytRoom, 'me');
  player.update(ytRoom, 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t1', 'yt:dQw4w9WgXcQ']);

  // Failed prefetch does not send unavailable or mark active track failed.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t2', 'yt:failPre1234'], index: 0 }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t2', 'yt:failPre1234']);
  assert.deepEqual(sent, []);
  assert.equal(player.status(), 'ready');

  // repeat: 'one' does not prefetch next.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t2b', 't3'], index: 0, repeat: 'one' }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t2b']);

  // shuffle skips prefetch.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t3', 't4'], index: 0, shuffle: true }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t3']);

  // next is Spotify -> skip prefetch.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t4', 'sp:123456'], index: 0 }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t4']);

  // repeat: 'all' at end wraps to queue[0].
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t5', 't6'], index: 1, repeat: 'all' }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t6', 't5']);
});

test('saves personal volume, clamps range, and ducks temporarily', async t => {
  const env = setupEnv(t, { initialVolume: 0.6 });
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: async id => ({ id }),
    now: () => 1000,
  });

  assert.equal(player.getVolume(), 0.6);
  player.volume(1.5);
  assert.equal(player.getVolume(), 1);
  assert.equal(env.storage.getItem('ennroll_music_volume'), '1');

  player.volume(-0.2);
  assert.equal(player.getVolume(), 0);
  player.volume(0.8);
  assert.equal(player.getVolume(), 0.8);

  player.update(makeRoom(), 'me');
  await flushMicrotasks();
  const audio = env.audioElements[0];
  assert.equal(audio.volume, 0.8);

  player.duck();
  assert.equal(player.getVolume(), 0.8);
  assert.ok(audio.volume < 0.8);
  assert.equal(env.timers.size, 1);

  env.flushTimers();
  assert.equal(audio.volume, 0.8);
  assert.equal(env.timers.size, 0);

  // reset clears active duck timer and restores duck factor.
  player.duck();
  assert.equal(env.timers.size, 1);
  player.reset();
  assert.equal(env.timers.size, 0);
});

test('sends unavailable once on getBlob failure with Turkish error message and swallows send rejection', async t => {
  setupEnv(t);
  const toasts = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => {
      sent.push(msg);
      throw new Error('send failed');
    },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    getBlob: async id => {
      if (id === 'yt:customErr1') throw new Error('Video kaldırılmış.');
      if (id === 'yt:emptyErr12') throw new Error('   ');
      if (id === 'yt:nullBlob12') return null;
      return { id };
    },
    now: () => 1000,
  });

  // Custom error message from getBlob.
  const room1 = makeRoom({ channelId: 'ch-1', queue: ['yt:customErr1'], updated_ms: 100, playing: true });
  player.update(room1, 'me');
  await flushMicrotasks();
  player.update(room1, 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.deepEqual(toasts, [{ msg: 'Video kaldırılmış.', kind: 'error' }]);
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-1', id: 'yt:customErr1', updated_ms: 100 },
  ]);

  // Switching away and back with the exact same channel+id+updated_ms must not resend.
  player.update(makeRoom({ channelId: 'ch-1', queue: ['ok'], updated_ms: 200, playing: true }), 'me');
  await flushMicrotasks();
  player.update(room1, 'me');
  await flushMicrotasks();
  assert.equal(sent.length, 1);

  // Whitespace-only error message falls back to default Turkish message.
  toasts.length = 0;
  sent.length = 0;
  player.update(makeRoom({ channelId: 'ch-1', queue: ['yt:emptyErr12'], updated_ms: 300, playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.deepEqual(toasts, [{ msg: 'Parça yüklenemedi.', kind: 'error' }]);
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-1', id: 'yt:emptyErr12', updated_ms: 300 },
  ]);

  // Empty/null blob fails and reports unavailable.
  toasts.length = 0;
  sent.length = 0;
  player.update(makeRoom({ channelId: 'ch-1', queue: ['yt:nullBlob12'], updated_ms: 400, playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.deepEqual(toasts, [{ msg: 'Parça yüklenemedi.', kind: 'error' }]);
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-1', id: 'yt:nullBlob12', updated_ms: 400 },
  ]);

  // Spotify stays unplayable with idle status and no unavailable op.
  toasts.length = 0;
  sent.length = 0;
  player.update(makeRoom({ queue: ['sp:123456'] }), 'me');
  assert.equal(player.status(), 'idle');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /Spotify/);
  assert.deepEqual(sent, []);
});

test('does not send unavailable when paused, retries on updated_ms change and then reports', async t => {
  setupEnv(t);
  const toasts = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: async () => {
      throw new Error('İndirilemedi.');
    },
    now: () => 1000,
  });

  // Fails while paused -> status is failed, toast shown, no unavailable sent.
  player.update(makeRoom({ queue: ['yt:failPaused'], updated_ms: 1000, playing: false }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.deepEqual(toasts, ['İndirilemedi.']);
  assert.deepEqual(sent, []);

  // Same updated_ms while playing does not retry.
  player.update(makeRoom({ queue: ['yt:failPaused'], updated_ms: 1000, playing: true }), 'me');
  await flushMicrotasks();
  assert.deepEqual(sent, []);

  // New updated_ms retries and reports unavailable when playing.
  player.update(makeRoom({ queue: ['yt:failPaused'], updated_ms: 2000, playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-1', id: 'yt:failPaused', updated_ms: 2000 },
  ]);
});

test('audio element error reports unavailable for active track but ignores stopAudio error', async t => {
  const env = setupEnv(t, { emitErrorOnClear: true });
  const toasts = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: async id => ({ id }),
    now: () => 1000,
  });

  player.update(makeRoom({ queue: ['t1'], updated_ms: 100, playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'ready');

  // Switching tracks calls stopAudio(), which emits 'error' in this fake audio.
  // That error must NOT count as failure or send unavailable.
  player.update(makeRoom({ queue: ['t1', 't2'], index: 1, updated_ms: 200, playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(player.status(), 'ready');
  assert.equal(toasts.length, 0);
  assert.deepEqual(sent, []);

  // Genuine error on active track fails and reports unavailable once.
  const audio = env.audioElements[0];
  audio.emit('error');
  audio.emit('error');
  assert.equal(player.status(), 'failed');
  assert.deepEqual(toasts, ['Ses dosyası oynatılamadı.']);
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-1', id: 't2', updated_ms: 200 },
  ]);
});

test('shows Turkish autoplay toast on NotAllowedError without sending unavailable', async t => {
  const env = setupEnv(t);
  const toasts = [];
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: async id => ({ id }),
    now: () => 1000,
  });

  player.update(makeRoom({ queue: ['t1'], playing: false }), 'me');
  await flushMicrotasks();

  const audio = env.audioElements[0];
  const err = new Error('blocked');
  err.name = 'NotAllowedError';
  audio.playBehavior = async () => {
    throw err;
  };

  player.update(makeRoom({ queue: ['t1'], playing: true }), 'me');
  await flushMicrotasks();
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /engellendi/);
  assert.equal(player.status(), 'ready');
  assert.deepEqual(sent, []);
});

test('loads while waiting, sends ready once only after load, and starts at channel time when playing', async t => {
  const env = setupEnv(t);
  let clock = 1000;
  const resolvers = new Map();
  const sent = [];
  const player = createPlayer({
    send: async msg => {
      sent.push(msg);
      throw new Error('ready send failed');
    },
    toast: () => {},
    getBlob: id =>
      new Promise(resolve => {
        resolvers.set(id, resolve);
      }),
    now: () => clock,
  });

  const waitRoom = makeRoom({
    channelId: 'ch-wait',
    queue: ['yt:waitTrack1'],
    playing: false,
    waiting: true,
    position_ms: 0,
    updated_ms: 1000,
  });
  player.update(waitRoom, 'me');
  await flushMicrotasks();

  // Not loaded yet -> ready must not be sent.
  assert.equal(player.status(), 'loading');
  assert.deepEqual(sent, []);

  // Load completes while waiting -> audio stays paused and ready is sent once.
  resolvers.get('yt:waitTrack1')({ id: 'yt:waitTrack1' });
  await flushMicrotasks();
  player.update(waitRoom, 'me');
  await flushMicrotasks();

  assert.equal(player.status(), 'ready');
  assert.equal(env.audioElements[0].paused, true);
  assert.deepEqual(sent, [
    { op: 'ready', channel: 'ch-wait', id: 'yt:waitTrack1', updated_ms: 1000 },
  ]);

  // Wait ends and playback starts 2s after updated_ms -> seeks to current channel time and plays.
  clock = 7000;
  player.update(
    makeRoom({
      channelId: 'ch-wait',
      queue: ['yt:waitTrack1'],
      playing: true,
      waiting: false,
      position_ms: 0,
      updated_ms: 5000,
    }),
    'me'
  );
  await flushMicrotasks();
  assert.equal(env.audioElements[0].currentTime, 2);
  assert.equal(env.audioElements[0].paused, false);
  assert.equal(sent.length, 1);

  // New wait begins for the already loaded track -> sends ready once for new updated_ms.
  player.update(
    makeRoom({
      channelId: 'ch-wait',
      queue: ['yt:waitTrack1'],
      playing: false,
      waiting: true,
      position_ms: 0,
      updated_ms: 9000,
    }),
    'me'
  );
  player.update(
    makeRoom({
      channelId: 'ch-wait',
      queue: ['yt:waitTrack1'],
      playing: false,
      waiting: true,
      position_ms: 0,
      updated_ms: 9000,
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(sent, [
    { op: 'ready', channel: 'ch-wait', id: 'yt:waitTrack1', updated_ms: 1000 },
    { op: 'ready', channel: 'ch-wait', id: 'yt:waitTrack1', updated_ms: 9000 },
  ]);
});

test('sends unavailable while waiting, does not retry on wait to playing, retries on later change', async t => {
  setupEnv(t);
  let attempts = 0;
  const sent = [];
  const toasts = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    toast: msg => toasts.push(msg),
    getBlob: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('İndirilemedi.');
      return { id: 'yt:failWait01' };
    },
    now: () => 1000,
  });

  // Fails during wait -> sends unavailable.
  player.update(
    makeRoom({
      channelId: 'ch-w',
      queue: ['yt:failWait01'],
      playing: false,
      waiting: true,
      updated_ms: 1000,
    }),
    'me'
  );
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.equal(attempts, 1);
  assert.deepEqual(toasts, ['İndirilemedi.']);
  assert.deepEqual(sent, [
    { op: 'unavailable', channel: 'ch-w', id: 'yt:failWait01', updated_ms: 1000 },
  ]);

  // Wait ends -> playing=true with a new updated_ms: must NOT reload or resend unavailable.
  player.update(
    makeRoom({
      channelId: 'ch-w',
      queue: ['yt:failWait01'],
      playing: true,
      waiting: false,
      updated_ms: 5000,
    }),
    'me'
  );
  await flushMicrotasks();
  assert.equal(player.status(), 'failed');
  assert.equal(attempts, 1);
  assert.equal(sent.length, 1);

  // Later updated_ms change (seek/replay/new wait) retries and succeeds.
  player.update(
    makeRoom({
      channelId: 'ch-w',
      queue: ['yt:failWait01'],
      playing: true,
      waiting: false,
      updated_ms: 9000,
    }),
    'me'
  );
  await flushMicrotasks();
  assert.equal(attempts, 2);
  assert.equal(player.status(), 'ready');
});

test('prefetches next 3 distinct playable tracks, wraps on repeat all, uses shuffle next, and reacts to queue changes', async t => {
  setupEnv(t);
  const loaded = [];
  const prefetched = [];
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: async id => {
      loaded.push(id);
      return { id };
    },
    prefetch: async id => {
      prefetched.push(id);
    },
    now: () => 1000,
  });

  // Next 3 distinct playable tracks, skipping current track and spotify.
  player.update(
    makeRoom({
      queue: ['t1', 'sp:skip', 't2', 't1', 't2', 't3', 't4', 't5'],
      index: 0,
      repeat: 'off',
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(loaded, ['t1']);
  assert.deepEqual(prefetched, ['t2', 't3', 't4']);

  // Same track still playing, queue changes -> fetches newly entering track once.
  player.update(
    makeRoom({
      queue: ['t1', 't2', 't3', 't5'],
      index: 0,
      repeat: 'off',
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(prefetched, ['t2', 't3', 't4', 't5']);

  // repeat: 'all' wraps around the queue.
  prefetched.length = 0;
  player.update(
    makeRoom({
      queue: ['a', 'b', 'c', 'd', 'e'],
      index: 3,
      repeat: 'all',
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(prefetched, ['e', 'a', 'b']);

  // shuffle uses only channel.next when set and playable.
  prefetched.length = 0;
  player.update(
    makeRoom({
      queue: ['s1', 's2', 's3'],
      index: 0,
      shuffle: true,
      next: 's3',
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(prefetched, ['s3']);

  // shuffle with empty next or spotify next prefetches nothing.
  prefetched.length = 0;
  player.update(
    makeRoom({
      queue: ['s1', 's2', 's3'],
      index: 0,
      shuffle: true,
      next: '',
    }),
    'me'
  );
  player.update(
    makeRoom({
      queue: ['s1', 's2', 's3'],
      index: 0,
      shuffle: true,
      next: 'sp:123',
    }),
    'me'
  );
  await flushMicrotasks();
  assert.deepEqual(prefetched, []);
});

test('does not restart ended audio on sync update and ignores AbortError toast', async t => {
  const { audioElements } = setupEnv(t);
  const toasts = [];
  let rejectPlay = null;
  const player = createPlayer({
    send: async () => {},
    toast: (msg, kind) => toasts.push({ msg, kind }),
    getBlob: async id => ({ id }),
    now: () => 180_000,
  });

  const room = makeRoom({
    queue: ['yt:endedTrack1'],
    updated_ms: 0,
    position_ms: 180_000,
    playing: true,
  });
  player.update(room, 'me');
  await flushMicrotasks();
  const audio = audioElements[0];
  assert.ok(audio);

  // Trigger AbortError from play() -> must stay silent.
  audio.play = () => new Promise((_res, rej) => { rejectPlay = rej; });
  audio.paused = true;
  audio.ended = false;
  audio.duration = 180;
  player.update(room, 'me');
  const abortErr = Object.assign(new Error('interrupted'), { name: 'AbortError' });
  rejectPlay(abortErr);
  await flushMicrotasks();
  assert.deepEqual(toasts, []);

  // Once track has ended at duration, periodic sync must not call play() again.
  let playCalls = 0;
  audio.play = () => { playCalls += 1; return Promise.resolve(); };
  audio.paused = true;
  audio.ended = true;
  audio.duration = 180;
  audio.currentTime = 180;
  player.update(room, 'me');
  await flushMicrotasks();
  assert.equal(playCalls, 0);
});

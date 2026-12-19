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

function createFakeAudio() {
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
      if (attr === 'src') this.src = '';
    },
    load() {},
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

function createFakeIframe() {
  const attrs = new Map();
  const listeners = new Map();
  const posted = [];
  const contentWindow = {
    postMessage(msg, targetOrigin) {
      posted.push({ msg, targetOrigin });
    },
  };
  return {
    src: '',
    style: {},
    attrs,
    posted,
    contentWindow,
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    emit(event) {
      for (const fn of listeners.get(event) || []) fn();
    },
  };
}

function createFakeContainer() {
  const children = [];
  return {
    hidden: true,
    children,
    innerHTML: '',
    replaceChildren(...nodes) {
      children.length = 0;
      children.push(...nodes);
    },
    appendChild(node) {
      children.push(node);
    },
  };
}

function setupEnv(t, { initialVolume } = {}) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevURL = globalThis.URL;
  const prevStorage = globalThis.localStorage;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;

  const storage = createFakeStorage();
  if (initialVolume !== undefined) {
    storage.setItem('ennroll_music_volume', String(initialVolume));
  }

  const audioElements = [];
  const iframeElements = [];
  const container = createFakeContainer();
  const messageListeners = new Set();
  const createdUrls = [];
  const revokedUrls = [];
  let urlSeq = 1;

  const timers = new Map();
  let timerSeq = 1;

  globalThis.localStorage = storage;
  globalThis.document = {
    createElement(tag) {
      if (tag === 'audio') {
        const el = createFakeAudio();
        audioElements.push(el);
        return el;
      }
      if (tag === 'iframe') {
        const el = createFakeIframe();
        iframeElements.push(el);
        return el;
      }
      throw new Error(`Unexpected tag: ${tag}`);
    },
    getElementById(id) {
      if (id === 'music-youtube') return container;
      return null;
    },
  };
  globalThis.window = {
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'message') messageListeners.delete(fn);
    },
    dispatchMessage(event) {
      for (const fn of [...messageListeners]) fn(event);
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
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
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
    iframeElements,
    container,
    messageListeners,
    createdUrls,
    revokedUrls,
    timers,
    flushTimers,
    dispatchMessage: event => globalThis.window.dispatchMessage(event),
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
  position_ms = 0,
  updated_ms = 1000,
  repeat = 'off',
  shuffle = false,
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
          position_ms,
          updated_ms,
          repeat,
          shuffle,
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

  player.update(makeRoom({ members: ['other'] }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetched, []);
  assert.equal(player.position(), 0);
  assert.equal(env.container.hidden, true);

  player.update(makeRoom({ members: ['me'] }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetched, ['t1']);
  assert.equal(env.audioElements[0].paused, false);

  player.update(makeRoom({ members: ['other'] }), 'me');
  assert.equal(env.audioElements[0].paused, true);
  assert.equal(env.revokedUrls.length, 1);
  assert.equal(player.position(), 0);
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

test('protects against stale async getBlob races on track switch and reset', async t => {
  const env = setupEnv(t);
  const resolvers = new Map();
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: id =>
      new Promise(resolve => {
        resolvers.set(id, resolve);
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

  // Reset while t3 is pending must discard t3.
  player.update(makeRoom({ queue: ['t1', 't2', 't3'], index: 2, shuffle: true }), 'me');
  player.reset();
  resolvers.get('t3')({ id: 't3' });
  await flushMicrotasks();
  assert.equal(env.createdUrls.length, 1);
  assert.equal(env.revokedUrls.length, 1);
});

test('prefetches next audio track once and skips yt/spotify/shuffle/repeat-one', async t => {
  setupEnv(t);
  const fetches = [];
  const player = createPlayer({
    send: async () => {},
    toast: () => {},
    getBlob: async id => {
      fetches.push(id);
      return { id };
    },
    now: () => 1000,
  });

  const room = makeRoom({
    queue: ['t1', 't2', 'yt:dQw4w9WgXcQ'],
    index: 0,
    repeat: 'all',
    shuffle: false,
  });
  player.update(room, 'me');
  player.update(room, 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t1', 't2']);

  // repeat: 'one' does not prefetch next.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t2', 't3'], index: 0, repeat: 'one' }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t2']);

  // shuffle skips prefetch.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t3', 't4'], index: 0, shuffle: true }), 'me');
  await flushMicrotasks();
  assert.deepEqual(fetches, ['t3']);

  // next is YouTube -> skip prefetch.
  fetches.length = 0;
  player.update(makeRoom({ queue: ['t4', 'yt:dQw4w9WgXcQ'], index: 0 }), 'me');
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

test('sends ended once for audio track and for zero-duration YouTube track', async t => {
  const env = setupEnv(t);
  const sent = [];
  const player = createPlayer({
    send: async msg => sent.push(msg),
    embedUrl: async () => 'http://127.0.0.1:34567/abc',
    toast: () => {},
    getBlob: async id => ({ id }),
    now: () => 1000,
  });

  player.update(
    makeRoom({
      channelId: 'ch-audio',
      queue: ['t1'],
      updated_ms: 1234,
      library: [{ id: 't1', title: 'A', artist: 'B', duration_ms: 60000, added_by: 'me' }],
    }),
    'me'
  );
  await flushMicrotasks();

  env.audioElements[0].emit('ended');
  env.audioElements[0].emit('ended');
  assert.deepEqual(sent, [
    { op: 'ended', channel: 'ch-audio', id: 't1', updated_ms: 1234 },
  ]);

  // Zero-duration YouTube track.
  sent.length = 0;
  player.update(
    makeRoom({
      channelId: 'ch-yt',
      queue: ['yt:dQw4w9WgXcQ'],
      updated_ms: 5678,
      library: [{ id: 'yt:dQw4w9WgXcQ', title: 'YT', artist: '', duration_ms: 0, added_by: 'me' }],
    }),
    'me'
  );

  const iframe = env.iframeElements[0];
  assert.equal(env.container.hidden, false);
  await flushMicrotasks();
  assert.equal(iframe.src, 'http://127.0.0.1:34567/abc');
  assert.match(iframe.getAttribute('sandbox'), /allow-scripts/);

  // Ignore messages from wrong source.
  env.dispatchMessage({ source: {}, data: { type: 'yt', event: 'state', state: 0 } });
  assert.deepEqual(sent, []);

  // Legitimate ready + state updates + ended.
  env.dispatchMessage({ source: iframe.contentWindow, data: { type: 'yt', event: 'ready' } });
  assert.ok(iframe.posted.some(p => p.msg.cmd === 'load' && p.msg.videoId === 'dQw4w9WgXcQ'));

  env.dispatchMessage({
    source: iframe.contentWindow,
    data: { type: 'yt', event: 'time', time: 12.5, duration: 212 },
  });
  assert.equal(player.position(), 12.5);

  env.dispatchMessage({
    source: iframe.contentWindow,
    data: { type: 'yt', event: 'state', state: 0, time: 212, duration: 212 },
  });
  env.dispatchMessage({
    source: iframe.contentWindow,
    data: { type: 'yt', event: 'state', state: 0, time: 212, duration: 212 },
  });
  assert.deepEqual(sent, [
    { op: 'ended', channel: 'ch-yt', id: 'yt:dQw4w9WgXcQ', updated_ms: 5678 },
  ]);

  player.reset();
  assert.equal(env.container.hidden, true);
  assert.equal(env.container.children.length, 0);
  assert.equal(env.messageListeners.size, 0);
});

test('shows Turkish error toasts for YouTube blocked, invalid id, Spotify, and audio errors', async t => {
  const env = setupEnv(t);
  const toasts = [];
  const player = createPlayer({
    send: async () => {},
    toast: (msg, kind) => toasts.push({ msg, kind }),
    getBlob: async () => {
      throw new Error('network down');
    },
    now: () => 1000,
  });

  // Spotify blocked.
  player.update(makeRoom({ queue: ['sp:123456'] }), 'me');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /Spotify/);

  // Invalid YouTube ID.
  toasts.length = 0;
  player.update(makeRoom({ queue: ['yt:bad!'] }), 'me');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /Geçersiz YouTube/);

  // YouTube embed blocked (error 150) & api-error.
  toasts.length = 0;
  player.update(makeRoom({ queue: ['yt:dQw4w9WgXcQ'] }), 'me');
  const iframe = env.iframeElements[0];
  env.dispatchMessage({
    source: iframe.contentWindow,
    data: { type: 'yt', event: 'error', code: 150 },
  });
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /engellenmiş/);

  env.dispatchMessage({
    source: iframe.contentWindow,
    data: { type: 'yt', event: 'api-error' },
  });
  assert.equal(toasts.length, 2);
  assert.match(toasts[1].msg, /yüklenemedi/);

  // Blob fetch failure.
  toasts.length = 0;
  player.update(makeRoom({ queue: ['t-fail'] }), 'me');
  await flushMicrotasks();
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].msg, /yüklenemedi/);
});

test('shows Turkish autoplay toast on NotAllowedError', async t => {
  const env = setupEnv(t);
  const toasts = [];
  const player = createPlayer({
    send: async () => {},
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
});

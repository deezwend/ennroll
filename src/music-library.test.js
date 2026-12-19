import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { violation } from '../scripts/ui-guard.mjs';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const {
  MAX_FILE_BYTES,
  STORAGE_KEY,
  createLibrary,
  filterTracks,
  formatBytes,
  formatDuration,
  getJoinedChannelId,
  isCacheableId,
  isMusicManager,
  loadPersonalStore,
  normalizeTrack,
  parseTrackInput,
  savePersonalStore,
  trackSourceKind,
  trackSourceUrl,
  validateAudioFile,
  youtubeThumbUrl,
} = await import('./music-library.js');

function createFakeDom() {
  class FakeClassList {
    constructor(node) {
      this._set = new Set();
      this._node = node;
    }
    _sync(cls) {
      this._set = new Set(String(cls || '').split(/\s+/).filter(Boolean));
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
      this._node._className = [...this._set].join(' ');
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
      this._node._className = [...this._set].join(' ');
    }
    toggle(name, force) {
      const has = this._set.has(name);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.add(name);
      else this.remove(name);
      return next;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this._className = '';
      this.classList = new FakeClassList(this);
      this.children = [];
      this.parentNode = null;
      this.attributes = {};
      this.dataset = {};
      this.listeners = new Map();
      this.textContent = '';
      this.value = '';
      this.placeholder = '';
      this.disabled = false;
      this.hidden = false;
      this.src = '';
      this.alt = '';
      this.loading = '';
      this.type = '';
      this.maxLength = 0;
      this._innerHTML = '';
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || '');
      this.classList._sync(this._className);
    }
    set innerHTML(html) {
      this._innerHTML = String(html);
      this.children = [];
      if (this._innerHTML.includes('<input')) {
        const inp = new FakeElement('input');
        inp.type = 'file';
        this.append(inp);
      }
    }
    get innerHTML() {
      return this._innerHTML;
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    }
    getAttribute(k) {
      return this.attributes[k];
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(type, event = {}) {
      const list = this.listeners.get(type) || [];
      const evt = { target: this, ...event };
      for (const fn of list) fn(evt);
    }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (typeof n === 'string') {
          const t = new FakeElement('#text');
          t.textContent = n;
          t.parentNode = this;
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    querySelector(sel) {
      const all = this.querySelectorAll(sel);
      return all[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const match = (node) => {
        if (!node || node.tagName === '#TEXT') return false;
        if (sel.startsWith('.')) return node.classList.contains(sel.slice(1));
        if (sel.startsWith('[') && sel.endsWith(']')) {
          const [k, rawV] = sel.slice(1, -1).split('=');
          const v = rawV?.replace(/^"|"$/g, '');
          return v === undefined ? k in node.attributes : node.attributes[k] === v;
        }
        return node.tagName.toLowerCase() === sel.toLowerCase();
      };
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (match(ch)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    get lastChild() {
      return this.children[this.children.length - 1] || null;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.startsWith('.') ? cur.classList?.contains(sel.slice(1)) : cur.tagName?.toLowerCase() === sel.toLowerCase()) {
          return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    }
  }

  return {
    document: {
      createElement: (tag) => new FakeElement(tag),
      activeElement: null,
    },
    FakeElement,
  };
}

function findButtonsByText(root, label) {
  return root.querySelectorAll('button').filter((b) => b.textContent === label);
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('music-library JS and CSS pass Ennroll UI guard', () => {
  const js = fs.readFileSync(new URL('./music-library.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('./music-library.css', import.meta.url), 'utf8');
  assert.equal(violation(js, 'src/music-library.js'), undefined);
  assert.equal(violation(css, 'src/music-library.css'), undefined);
  assert.match(js, /import '\.\/music-library\.css'/);
});

test('parseTrackInput supports YouTube and YouTube Music URLs', () => {
  const samples = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123',
    'https://youtu.be/dQw4w9WgXcQ?t=10',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://m.youtube.com/live/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'yt:dQw4w9WgXcQ',
  ];
  for (const url of samples) {
    const res = parseTrackInput(url);
    assert.equal(res.ok, true, url);
    assert.equal(res.kind, 'youtube', url);
    assert.equal(res.id, 'yt:dQw4w9WgXcQ', url);
  }
  assert.equal(parseTrackInput('https://www.youtube.com/watch?v=short').ok, false);
});

test('parseTrackInput supports Spotify track bookmarks and rejects non-tracks', () => {
  const id = '4cOdK2wGLETKBW3PvgPWqT';
  for (const input of [
    `https://open.spotify.com/track/${id}`,
    `https://open.spotify.com/intl-tr/track/${id}?si=abc`,
    `spotify:track:${id}`,
    `sp:${id}`,
  ]) {
    const res = parseTrackInput(input);
    assert.equal(res.ok, true, input);
    assert.equal(res.kind, 'spotify', input);
    assert.equal(res.id, `sp:${id}`, input);
    assert.equal(res.url, `https://open.spotify.com/track/${id}`, input);
  }
  assert.equal(parseTrackInput('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M').ok, false);
});

test('parseTrackInput validates HTTPS audio links only', () => {
  const mp3 = parseTrackInput('https://cdn.example.com/music/my_track.mp3?token=1');
  assert.equal(mp3.ok, true);
  assert.equal(mp3.kind, 'audio');
  assert.equal(mp3.suggestedTitle, 'my track');

  assert.equal(parseTrackInput('https://cdn.example.com/a.ogg').ok, true);
  assert.equal(parseTrackInput('https://cdn.example.com/a.WAV').ok, true);
  assert.equal(parseTrackInput('http://cdn.example.com/a.mp3').ok, false);
  assert.equal(parseTrackInput('https://cdn.example.com/a.flac').ok, false);
  assert.equal(parseTrackInput('javascript:alert(1)').ok, false);
});

test('validateAudioFile enforces type and 32 MiB size limit', () => {
  assert.equal(validateAudioFile({ name: 'song.mp3', type: 'audio/mpeg', size: 1024 }).ok, true);
  assert.equal(validateAudioFile({ name: 'song.ogg', type: 'audio/ogg', size: MAX_FILE_BYTES }).ok, true);
  assert.equal(validateAudioFile({ name: 'song.wav', type: 'audio/wav', size: MAX_FILE_BYTES + 1 }).ok, false);
  assert.equal(validateAudioFile({ name: 'song.mp3', type: 'audio/mpeg', size: 0 }).ok, false);
  assert.equal(validateAudioFile({ name: 'notes.txt', type: 'text/plain', size: 100 }).ok, false);
});

test('source helpers and formatters work cleanly', () => {
  assert.equal(trackSourceKind('yt:dQw4w9WgXcQ'), 'youtube');
  assert.equal(trackSourceKind('sp:4cOdK2wGLETKBW3PvgPWqT'), 'spotify');
  assert.equal(trackSourceKind('abc123'), 'audio');
  assert.equal(isCacheableId('abc123'), true);
  assert.equal(isCacheableId('yt:dQw4w9WgXcQ'), true);
  assert.equal(isCacheableId('sp:4cOdK2wGLETKBW3PvgPWqT'), false);
  assert.equal(youtubeThumbUrl('yt:dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg');
  assert.equal(youtubeThumbUrl('sp:4cOdK2wGLETKBW3PvgPWqT'), '');
  assert.equal(youtubeThumbUrl('abc123'), '');
  assert.equal(trackSourceUrl('sp:4cOdK2wGLETKBW3PvgPWqT'), 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(trackSourceUrl('yt:dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(trackSourceUrl('abc123'), '');
  assert.equal(formatDuration(0), '—');
  assert.equal(formatDuration(185000), '3:05');
  assert.equal(formatDuration(3661000), '1:01:01');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB');
});

test('permission and channel helpers match room.music schema', () => {
  const room = {
    host_id: 'host1',
    music: {
      djs: ['dj1'],
      channels: [
        { id: 'c1', members: ['u1', 'dj1'], queue: [], index: 0, playing: false, updated_ms: 0 },
        { id: 'c2', members: ['u2'], queue: [], index: 0, playing: false, updated_ms: 0 },
      ],
    },
  };
  assert.equal(isMusicManager(room, 'host1'), true);
  assert.equal(isMusicManager(room, 'dj1'), true);
  assert.equal(isMusicManager(room, 'u1'), false);
  assert.equal(getJoinedChannelId(room, 'u1'), 'c1');
  assert.equal(getJoinedChannelId(room, 'u2'), 'c2');
  assert.equal(getJoinedChannelId(room, 'guest'), '');
});

test('filterTracks supports Turkish case-insensitive search', () => {
  const tracks = [
    normalizeTrack({ id: '1', title: 'İstanbul Geceleri', artist: 'Büyük Ev', duration_ms: 120000 }),
    normalizeTrack({ id: '2', title: 'Işıklar', artist: 'Duman', duration_ms: 180000 }),
    normalizeTrack({ id: 'sp:4cOdK2wGLETKBW3PvgPWqT', title: 'Road Trip', artist: 'Artist', duration_ms: 0 }),
  ];
  assert.equal(filterTracks(tracks, 'istanbul').length, 1);
  assert.equal(filterTracks(tracks, 'ışık').length, 1);
  assert.equal(filterTracks(tracks, 'spotify').length, 1);
  assert.equal(filterTracks(tracks, '').length, 3);
});

test('personal store persists tracks and playlists cleanly', () => {
  const storage = createMemoryStorage();
  const initial = {
    tracks: {
      h1: {
        id: 'h1',
        title: 'Deneme',
        artist: 'Sanatçı',
        duration_ms: 90000,
        added_at: 100,
        last_played_at: 200,
        play_count: 3,
        favorite: true,
      },
    },
    playlists: [{ id: 'p1', name: 'Yol', tracks: ['h1'] }],
  };
  assert.equal(savePersonalStore(initial, storage), true);
  assert.ok(storage.getItem(STORAGE_KEY));
  const loaded = loadPersonalStore(storage);
  assert.equal(loaded.tracks.h1.title, 'Deneme');
  assert.equal(loaded.tracks.h1.favorite, true);
  assert.equal(loaded.tracks.h1.play_count, 3);
  assert.deepEqual(loaded.playlists, initial.playlists);
});

test('createLibrary returns expected lifecycle API', () => {
  const lib = createLibrary({
    send: async () => {},
    toast: () => {},
    importAudio: async () => ({ id: 'h1', duration_ms: 1000, title: 'T', artist: 'A' }),
    cache: async () => ({ bytes: 0, ids: [], pinned: [] }),
    wheel: () => {},
    lookup: async () => ({ title: 'T', artist: 'A' }),
  });
  assert.equal(typeof lib.mount, 'function');
  assert.equal(typeof lib.update, 'function');
  assert.equal(typeof lib.reset, 'function');
  assert.equal(typeof lib.progress, 'function');
});

test('YouTube lookup updates preview in place without overwriting user input and ignores stale results', async () => {
  const { document } = createFakeDom();
  const prevDocument = globalThis.document;
  globalThis.document = document;
  try {
    const deferred = {};
    const lookupCalls = [];
    const lib = createLibrary({
      send: async () => {},
      toast: () => {},
      cache: async () => ({ bytes: 0, ids: [], pinned: [] }),
      lookup: (id) => {
        lookupCalls.push(id);
        return new Promise((resolve, reject) => {
          deferred[id] = { resolve, reject };
        });
      },
    });
    const host = document.createElement('div');
    lib.mount(host);
    await flushMicrotasks();
    findButtonsByText(host, '+ Parça Ekle')[0].dispatchEvent('click');

    const urlInput = host.querySelector('[aria-label="Parça bağlantısı"]');
    const titleInput = host.querySelectorAll('input').find((i) => i.placeholder === 'Parça başlığı');
    const artistInput = host.querySelectorAll('input').find((i) => i.placeholder === 'Sanatçı (isteğe bağlı)');
    assert.ok(urlInput && titleInput && artistInput);

    // Helper note mentions cached YouTube audio, not online playback
    const note = host.querySelector('.ml-note');
    assert.match(note.textContent, /önbellekten/);
    assert.doesNotMatch(note.textContent, /çevrimiçi oynatılır/i);

    // First YouTube link
    const idA = 'yt:aaaaaaaaaaa';
    urlInput.value = `https://www.youtube.com/watch?v=${idA.slice(3)}`;
    urlInput.dispatchEvent('input');
    // Re-inputting same id does not re-call lookup
    urlInput.dispatchEvent('input');
    assert.deepEqual(lookupCalls, [idA]);

    // Switch to second YouTube link before A resolves
    const idB = 'yt:bbbbbbbbbbb';
    urlInput.value = `https://www.youtube.com/watch?v=${idB.slice(3)}`;
    urlInput.dispatchEvent('input');
    assert.deepEqual(lookupCalls, [idA, idB]);

    // User types a custom title
    titleInput.value = 'Benim Başlığım';
    titleInput.dispatchEvent('input');

    // Stale A resolves -> must be ignored
    deferred[idA].resolve({ title: 'Stale Title', artist: 'Stale Artist' });
    await flushMicrotasks();
    assert.equal(host.querySelector('.ml-preview-title').textContent, 'YouTube Videosu');
    assert.equal(titleInput.value, 'Benim Başlığım');

    // Current B resolves -> updates preview and placeholders in place, preserves user value & same DOM node
    deferred[idB].resolve({ title: 'Gerçek Başlık', artist: 'Gerçek Sanatçı' });
    await flushMicrotasks();
    assert.equal(host.querySelector('[aria-label="Parça bağlantısı"]'), urlInput);
    assert.equal(host.querySelector('.ml-preview-title').textContent, 'Gerçek Başlık');
    assert.equal(host.querySelector('.ml-preview-artist').textContent, 'Gerçek Sanatçı');
    const thumb = host.querySelector('.ml-preview-thumb');
    assert.equal(thumb.src, `https://i.ytimg.com/vi/${idB.slice(3)}/mqdefault.jpg`);
    assert.equal(thumb.alt, '');
    thumb.dispatchEvent('error');
    assert.equal(thumb.classList.contains('hidden'), true);
    assert.equal(titleInput.placeholder, 'Gerçek Başlık');
    assert.equal(artistInput.placeholder, 'Gerçek Sanatçı');
    assert.equal(titleInput.value, 'Benim Başlığım');
    assert.equal(artistInput.value, '');

    // Lookup failure keeps generic title
    const idC = 'yt:ccccccccccc';
    urlInput.value = `https://www.youtube.com/watch?v=${idC.slice(3)}`;
    urlInput.dispatchEvent('input');
    deferred[idC].reject(new Error('network'));
    await flushMicrotasks();
    assert.equal(host.querySelector('.ml-preview-title').textContent, 'YouTube Videosu');
  } finally {
    globalThis.document = prevDocument;
  }
});

test('commitAdd for YouTube handles save vs queue/play, progress updates in place, and refreshes cache', async () => {
  const { document } = createFakeDom();
  const prevDocument = globalThis.document;
  globalThis.document = document;
  try {
    const sent = [];
    const imports = [];
    let cacheCalls = 0;
    let resolveImport;
    const id = 'yt:dQw4w9WgXcQ';
    const room = {
      host_id: 'u1',
      music: {
        djs: [],
        library: [],
        playlists: [],
        history: [],
        channels: [{ id: 'c1', members: ['u1'], queue: [], index: 0, playing: false, updated_ms: 0 }],
      },
    };
    const lib = createLibrary({
      send: async (payload) => { sent.push(payload); },
      toast: () => {},
      cache: async () => {
        cacheCalls += 1;
        return { bytes: 100, ids: [id], pinned: [] };
      },
      lookup: async () => ({ title: 'Lookup Başlık', artist: 'Lookup Sanatçı' }),
      importAudio: (target) => {
        imports.push(target);
        return new Promise((resolve) => { resolveImport = resolve; });
      },
    });
    const host = document.createElement('div');
    lib.mount(host);
    lib.update(room, 'u1');

    // Mode 'save': does not call importAudio, saves with duration_ms 0 and looked-up metadata
    findButtonsByText(host, '+ Parça Ekle')[0].dispatchEvent('click');
    let urlInput = host.querySelector('[aria-label="Parça bağlantısı"]');
    urlInput.value = `https://www.youtube.com/watch?v=${id.slice(3)}`;
    urlInput.dispatchEvent('input');
    await flushMicrotasks();
    findButtonsByText(host, 'Odaya kaydet')[0].dispatchEvent('click');
    await flushMicrotasks();
    assert.equal(imports.length, 0);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].mode, 'save');
    assert.deepEqual(sent[0].track, {
      id,
      title: 'Lookup Başlık',
      artist: 'Lookup Sanatçı',
      duration_ms: 0,
    });

    // Mode 'queue': awaits importAudio('yt:ID'), updates progress node in place, uses user > looked-up > imported
    const cacheBeforeQueue = cacheCalls;
    findButtonsByText(host, '+ Parça Ekle')[0].dispatchEvent('click');
    urlInput = host.querySelector('[aria-label="Parça bağlantısı"]');
    urlInput.value = id;
    urlInput.dispatchEvent('input');
    await flushMicrotasks();
    const titleInput = host.querySelectorAll('input').find((i) => i.placeholder === 'Lookup Başlık');
    titleInput.value = 'Kullanıcı Başlık';
    titleInput.dispatchEvent('input');

    findButtonsByText(host, 'Sıraya Ekle')[0].dispatchEvent('click');
    await flushMicrotasks();
    assert.deepEqual(imports, [id]);

    const statusNode = host.querySelector('[role="status"]');
    assert.ok(statusNode);
    lib.progress(id, 'İndiriliyor %40');
    assert.equal(host.querySelector('[role="status"]'), statusNode);
    assert.equal(statusNode.textContent, 'İndiriliyor %40');
    assert.equal(statusNode.classList.contains('hidden'), false);
    // Empty text clears it
    lib.progress(id, '');
    assert.equal(statusNode.textContent, '');
    assert.equal(statusNode.classList.contains('hidden'), true);

    resolveImport({ id, title: 'Imported Başlık', artist: 'Imported Sanatçı', duration_ms: 212000 });
    await flushMicrotasks();
    assert.equal(sent.length, 2);
    assert.equal(sent[1].mode, 'queue');
    assert.deepEqual(sent[1].track, {
      id,
      title: 'Kullanıcı Başlık',
      artist: 'Lookup Sanatçı',
      duration_ms: 212000,
    });
    assert.ok(cacheCalls > cacheBeforeQueue);
  } finally {
    globalThis.document = prevDocument;
  }
});

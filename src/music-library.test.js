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
} = await import('./music-library.js');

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
  assert.equal(isCacheableId('yt:dQw4w9WgXcQ'), false);
  assert.equal(isCacheableId('sp:4cOdK2wGLETKBW3PvgPWqT'), false);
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
  });
  assert.equal(typeof lib.mount, 'function');
  assert.equal(typeof lib.update, 'function');
  assert.equal(typeof lib.reset, 'function');
});

import './music-library.css';
import { textField, setChoices } from './controls.js';

export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const STORAGE_KEY = 'ennroll_music_library_v1';
export const MAX_TITLE_LEN = 100;
export const MAX_ARTIST_LEN = 80;
export const MAX_PLAYLIST_NAME_LEN = 50;

const ALLOWED_AUDIO_EXTS = ['.mp3', '.ogg', '.wav'];
const ALLOWED_AUDIO_MIMES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'application/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
];

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{15,32}$/;

const TABS = [
  { id: 'room', label: 'Oda' },
  { id: 'personal', label: 'Kişisel' },
  { id: 'favorites', label: 'Favoriler' },
  { id: 'recent', label: 'Son Çalınan' },
  { id: 'top', label: 'En Çok' },
  { id: 'history', label: 'Geçmiş' },
  { id: 'offline', label: 'Çevrimdışı' },
  { id: 'playlists', label: 'Listeler' },
  { id: 'cache', label: 'Önbellek' },
];

function clampText(value, maxLen) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeLowerTr(value) {
  return String(value ?? '').toLocaleLowerCase('tr');
}

function makeLocalId(prefix = 'pl') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function decodeName(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function trackSourceKind(id) {
  const value = String(id ?? '');
  if (value.startsWith('yt:')) return 'youtube';
  if (value.startsWith('sp:')) return 'spotify';
  return 'audio';
}

export function trackSourceLabel(id) {
  const kind = trackSourceKind(id);
  if (kind === 'youtube') return 'YouTube';
  if (kind === 'spotify') return 'Spotify';
  return 'Ses';
}

export function trackSourceUrl(id) {
  const value = String(id ?? '');
  if (value.startsWith('yt:')) {
    const vid = value.slice(3);
    return YOUTUBE_ID_RE.test(vid) ? `https://www.youtube.com/watch?v=${vid}` : '';
  }
  if (value.startsWith('sp:')) {
    const tid = value.slice(3);
    return SPOTIFY_ID_RE.test(tid) ? `https://open.spotify.com/track/${tid}` : '';
  }
  return '';
}

export function youtubeThumbUrl(id) {
  const value = String(id ?? '');
  if (!value.startsWith('yt:')) return '';
  const vid = value.slice(3);
  return YOUTUBE_ID_RE.test(vid) ? `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` : '';
}

export function isCacheableId(id) {
  const kind = trackSourceKind(id);
  return Boolean(id) && (kind === 'audio' || kind === 'youtube');
}

export function formatDuration(ms) {
  const total = Number(ms);
  if (!Number.isFinite(total) || total <= 0) return '—';
  const secs = Math.floor(total / 1000);
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseTrackInput(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Bir bağlantı girin.' };
  }

  // spotify:track:ID URI
  if (/^spotify:track:/i.test(trimmed)) {
    const tid = trimmed.split(':')[2] || '';
    if (!SPOTIFY_ID_RE.test(tid)) {
      return { ok: false, error: 'Geçersiz Spotify parça kimliği.' };
    }
    return {
      ok: true,
      kind: 'spotify',
      id: `sp:${tid}`,
      url: `https://open.spotify.com/track/${tid}`,
      suggestedTitle: 'Spotify Parçası',
    };
  }

  // Direct id shortcuts (yt:ID / sp:ID)
  if (trimmed.startsWith('yt:')) {
    const vid = trimmed.slice(3);
    if (!YOUTUBE_ID_RE.test(vid)) return { ok: false, error: 'Geçersiz YouTube kimliği.' };
    return {
      ok: true,
      kind: 'youtube',
      id: `yt:${vid}`,
      url: `https://www.youtube.com/watch?v=${vid}`,
      suggestedTitle: 'YouTube Videosu',
    };
  }
  if (trimmed.startsWith('sp:')) {
    const tid = trimmed.slice(3);
    if (!SPOTIFY_ID_RE.test(tid)) return { ok: false, error: 'Geçersiz Spotify kimliği.' };
    return {
      ok: true,
      kind: 'spotify',
      id: `sp:${tid}`,
      url: `https://open.spotify.com/track/${tid}`,
      suggestedTitle: 'Spotify Parçası',
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Geçerli bir HTTPS, YouTube veya Spotify bağlantısı girin.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathParts = parsed.pathname.split('/').filter(Boolean);

  // YouTube / YouTube Music
  if (host === 'youtu.be') {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Geçersiz YouTube bağlantısı.' };
    }
    const vid = pathParts[0] || '';
    if (!YOUTUBE_ID_RE.test(vid)) {
      return { ok: false, error: 'YouTube video kimliği bulunamadı.' };
    }
    return {
      ok: true,
      kind: 'youtube',
      id: `yt:${vid}`,
      url: `https://www.youtube.com/watch?v=${vid}`,
      suggestedTitle: 'YouTube Videosu',
    };
  }

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Geçersiz YouTube bağlantısı.' };
    }
    let vid = '';
    if (parsed.pathname === '/watch') {
      vid = parsed.searchParams.get('v') || '';
    } else if (['shorts', 'live', 'embed'].includes(pathParts[0])) {
      vid = pathParts[1] || '';
    }
    if (!YOUTUBE_ID_RE.test(vid)) {
      return { ok: false, error: 'Geçerli bir YouTube video bağlantısı girin.' };
    }
    return {
      ok: true,
      kind: 'youtube',
      id: `yt:${vid}`,
      url: `https://www.youtube.com/watch?v=${vid}`,
      suggestedTitle: host === 'music.youtube.com' ? 'YouTube Music Parçası' : 'YouTube Videosu',
    };
  }

  // Spotify track URL (supports /track/ID and /intl-xx/track/ID)
  if (host === 'open.spotify.com') {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'Geçersiz Spotify bağlantısı.' };
    }
    const trackIdx = pathParts.indexOf('track');
    const tid = trackIdx >= 0 ? pathParts[trackIdx + 1] || '' : '';
    if (!SPOTIFY_ID_RE.test(tid)) {
      return { ok: false, error: 'Yalnızca Spotify parça bağlantıları desteklenir.' };
    }
    return {
      ok: true,
      kind: 'spotify',
      id: `sp:${tid}`,
      url: `https://open.spotify.com/track/${tid}`,
      suggestedTitle: 'Spotify Parçası',
    };
  }

  // Direct audio URL (HTTPS only)
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Doğrudan ses bağlantıları yalnızca HTTPS olmalıdır.' };
  }
  const lowerPath = parsed.pathname.toLowerCase();
  const hasValidExt = ALLOWED_AUDIO_EXTS.some((ext) => lowerPath.endsWith(ext));
  if (!hasValidExt) {
    return { ok: false, error: 'Yalnızca HTTPS MP3, Ogg veya WAV bağlantıları desteklenir.' };
  }
  const rawBase = pathParts[pathParts.length - 1] || 'ses';
  const baseName = decodeName(rawBase).replace(/\.(mp3|ogg|wav)$/i, '').replace(/[_-]+/g, ' ').trim();
  return {
    ok: true,
    kind: 'audio',
    url: parsed.toString(),
    suggestedTitle: clampText(baseName || 'Ses Parçası', MAX_TITLE_LEN),
  };
}

export function validateAudioFile(file) {
  if (!file) return { ok: false, error: 'Dosya seçilmedi.' };
  const name = String(file.name ?? '').toLowerCase();
  const type = String(file.type ?? '').toLowerCase();
  const extOk = ALLOWED_AUDIO_EXTS.some((ext) => name.endsWith(ext));
  const mimeOk = type ? ALLOWED_AUDIO_MIMES.includes(type) : false;
  if (!extOk && !mimeOk) {
    return { ok: false, error: 'Yalnızca MP3, Ogg veya WAV dosyaları eklenebilir.' };
  }
  if (Number(file.size) > MAX_FILE_BYTES) {
    return { ok: false, error: 'Dosya boyutu en fazla 32 MiB olabilir.' };
  }
  if (Number(file.size) <= 0) {
    return { ok: false, error: 'Seçilen dosya boş.' };
  }
  return { ok: true };
}

export function normalizeTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  if (!id) return null;
  const fallback = trackSourceLabel(id);
  const out = {
    id,
    title: clampText(raw.title || raw.name || fallback, MAX_TITLE_LEN) || fallback,
    artist: clampText(raw.artist || '', MAX_ARTIST_LEN),
    duration_ms: Math.max(0, Number(raw.duration_ms) || 0),
  };
  if (raw.added_by) out.added_by = String(raw.added_by);
  return out;
}

export function isMusicManager(room, me) {
  if (!room || !me) return false;
  if (room.host_id && room.host_id === me) return true;
  if (Array.isArray(room.music?.djs) && room.music.djs.includes(me)) return true;
  return false;
}

export function getJoinedChannelId(room, me) {
  if (!room || !me) return '';
  const channels = Array.isArray(room.music?.channels) ? room.music.channels : [];
  for (const ch of channels) {
    if (Array.isArray(ch?.members) && ch.members.includes(me)) {
      return String(ch.id ?? '');
    }
  }
  return '';
}

export function filterTracks(tracks, query) {
  const list = Array.isArray(tracks) ? tracks : [];
  const q = safeLowerTr(query).trim();
  if (!q) return list;
  return list.filter((track) => {
    const hay = [track.title, track.artist, track.id, trackSourceLabel(track.id)]
      .map(safeLowerTr)
      .join(' ');
    return hay.includes(q);
  });
}

function emptyStore() {
  return { tracks: {}, playlists: [] };
}

export function loadPersonalStore(storage) {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return emptyStore();
  try {
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw);
    const tracks = {};
    if (parsed?.tracks && typeof parsed.tracks === 'object') {
      for (const [key, item] of Object.entries(parsed.tracks)) {
        const norm = normalizeTrack({ ...item, id: item?.id || key });
        if (!norm) continue;
        tracks[norm.id] = {
          ...norm,
          added_at: Number(item.added_at) || 0,
          last_played_at: Number(item.last_played_at) || 0,
          play_count: Math.max(0, Number(item.play_count) || 0),
          favorite: Boolean(item.favorite),
        };
      }
    }
    const playlists = Array.isArray(parsed?.playlists)
      ? parsed.playlists
          .filter((p) => p && typeof p === 'object' && p.id && p.name)
          .map((p) => ({
            id: String(p.id),
            name: clampText(p.name, MAX_PLAYLIST_NAME_LEN),
            tracks: Array.isArray(p.tracks) ? p.tracks.map(String).filter(Boolean) : [],
          }))
      : [];
    return { tracks, playlists };
  } catch {
    return emptyStore();
  }
}

export function savePersonalStore(store, storage) {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return false;
  try {
    target.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

function makeBtn(label, className, onClick, tip = '') {
  const button = el('button', className, label);
  if (tip) button.dataset.tip = tip;
  if (typeof onClick === 'function') button.addEventListener('click', onClick);
  return button;
}

function makeBadge(label, modifier = '') {
  return el('span', modifier ? `ml-badge ${modifier}` : 'ml-badge', label);
}

function createHiddenAudioFileInput() {
  const holder = el('span', 'hidden');
  holder.innerHTML = '<input type="file" class="hidden" accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav">';
  return { holder, input: holder.querySelector('input') };
}

export function createLibrary({ send, toast, importAudio, cache, wheel, lookup } = {}) {
  const notify = (msg, isError = false) => {
    if (typeof toast === 'function') toast(msg, isError);
  };

  let container = null;
  let root = null;
  let room = null;
  let me = '';
  let activeTab = 'room';
  let search = '';
  let addOpen = false;
  let busy = false;
  let importingId = '';
  let progressText = '';
  let editingTrackId = '';
  let editDraft = { heading: '', artist: '' };
  let confirmKey = '';
  let playlistScope = 'room';
  let selectedPlaylistId = '';
  let newPlaylistName = '';
  let cacheState = { bytes: 0, ids: [], pinned: [] };
  let cacheLoaded = false;
  let store = loadPersonalStore();
  const lookupCache = new Map();
  const lookupPending = new Set();
  let drawerUpdatePreview = null;
  let drawerProgressEl = null;
  let addDraft = {
    sourceUrl: '',
    pendingFile: null,
    parsed: null,
    imported: null,
    lookedUp: null,
    heading: '',
    artist: '',
    duration_ms: 0,
    error: '',
  };

  let refs = null;

  function persist() {
    savePersonalStore(store);
  }

  function roomMusic() {
    return room?.music && typeof room.music === 'object' ? room.music : {};
  }

  function roomLibrary() {
    const raw = Array.isArray(roomMusic().library) ? roomMusic().library : [];
    return raw.map(normalizeTrack).filter(Boolean);
  }

  function roomPlaylists() {
    const raw = Array.isArray(roomMusic().playlists) ? roomMusic().playlists : [];
    return raw
      .filter((p) => p && p.id)
      .map((p) => ({
        id: String(p.id),
        name: clampText(p.name || 'Liste', MAX_PLAYLIST_NAME_LEN),
        tracks: Array.isArray(p.tracks) ? p.tracks.map(String) : [],
      }));
  }

  function roomHistoryIds() {
    return Array.isArray(roomMusic().history) ? roomMusic().history.map(String) : [];
  }

  function joinedChannelId() {
    return getJoinedChannelId(room, me);
  }

  function mayPlay() {
    return canManage() || roomMusic().open_controls ||
      roomMusic().channels?.some(ch => ch.picker === me && ch.members.includes(me));
  }

  function canManage() {
    return isMusicManager(room, me);
  }

  function trackMap() {
    const map = new Map();
    for (const item of roomLibrary()) {
      map.set(item.id, item);
    }
    for (const item of Object.values(store.tracks)) {
      if (!map.has(item.id)) {
        map.set(item.id, item);
      }
    }
    return map;
  }

  function personalEntry(id) {
    return store.tracks[id] || null;
  }

  function ensurePersonal(track, { touchPlay = false, favorite } = {}) {
    const norm = normalizeTrack(track);
    if (!norm) return null;
    const prev = store.tracks[norm.id];
    const now = Date.now();
    const next = {
      id: norm.id,
      title: prev?.title || norm.title,
      artist: prev?.artist || norm.artist,
      duration_ms: norm.duration_ms || prev?.duration_ms || 0,
      added_at: prev?.added_at || now,
      last_played_at: touchPlay ? now : prev?.last_played_at || 0,
      play_count: touchPlay ? (prev?.play_count || 0) + 1 : prev?.play_count || 0,
      favorite: typeof favorite === 'boolean' ? favorite : Boolean(prev?.favorite),
    };
    store.tracks[norm.id] = next;
    persist();
    return next;
  }

  function getCachedSet() {
    return new Set([...(cacheState.ids || []), ...(cacheState.pinned || [])]);
  }

  function getPinnedSet() {
    return new Set(cacheState.pinned || []);
  }

  async function refreshCache(op = 'stats', id = '') {
    if (typeof cache !== 'function') return;
    try {
      const result = await cache(op, id);
      if (result && typeof result === 'object') {
        cacheState = {
          bytes: Math.max(0, Number(result.bytes) || 0),
          ids: Array.isArray(result.ids) ? result.ids.map(String) : [],
          pinned: Array.isArray(result.pinned) ? result.pinned.map(String) : [],
        };
        cacheLoaded = true;
      }
      render();
    } catch {
      notify('Önbellek işlemi tamamlanamadı.', true);
    }
  }

  async function dispatch(payload, { onSuccess } = {}) {
    if (typeof send !== 'function') return false;
    const channel = joinedChannelId();
    busy = true;
    render();
    try {
      await send({ ...payload, channel });
      if (typeof onSuccess === 'function') onSuccess();
      return true;
    } catch {
      // send() already rejects with its own toast
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function copyExternalLink(id) {
    const url = trackSourceUrl(id);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      notify('Bağlantı panoya kopyalandı.');
    } catch {
      notify('Panoya erişilemedi. Klavye kısayolunu deneyin.', true);
    }
  }

  function syncProgressEl() {
    if (!drawerProgressEl) return;
    const show = Boolean(addOpen && busy && importingId && progressText);
    drawerProgressEl.textContent = show ? progressText : '';
    drawerProgressEl.classList.toggle('hidden', !show);
  }

  function progress(id, text) {
    if (!addOpen || !busy || !importingId || String(id ?? '') !== importingId) return;
    progressText = String(text ?? '');
    syncProgressEl();
  }

  function resetAddDraft() {
    addDraft = {
      sourceUrl: '',
      pendingFile: null,
      parsed: null,
      imported: null,
      lookedUp: null,
      heading: '',
      artist: '',
      duration_ms: 0,
      error: '',
    };
  }

  function requestLookup(id) {
    if (!id || typeof lookup !== 'function') return;
    if (lookupCache.has(id) || lookupPending.has(id)) return;
    lookupPending.add(id);
    let pending;
    try {
      pending = Promise.resolve(lookup(id));
    } catch (err) {
      pending = Promise.reject(err);
    }
    pending
      .then((info) => {
        lookupPending.delete(id);
        const title = clampText(info?.title || '', MAX_TITLE_LEN);
        const artist = clampText(info?.artist || '', MAX_ARTIST_LEN);
        const entry = title || artist ? { title, artist } : null;
        lookupCache.set(id, entry);
        if (addOpen && addDraft.parsed?.kind === 'youtube' && addDraft.parsed.id === id) {
          addDraft.lookedUp = entry;
          if (typeof drawerUpdatePreview === 'function') drawerUpdatePreview();
        }
      })
      .catch(() => {
        lookupPending.delete(id);
        lookupCache.set(id, null);
      });
  }

  function clearDraftFileInput() {
    if (refs?.fileInput) refs.fileInput.value = '';
  }

  async function handleFileSelected(file) {
    if (!file) return;
    const check = validateAudioFile(file);
    if (!check.ok) {
      addDraft.error = check.error;
      notify(check.error, true);
      clearDraftFileInput();
      render();
      return;
    }
    const baseName = String(file.name ?? '').replace(/\.(mp3|ogg|wav)$/i, '').replace(/[_-]+/g, ' ').trim();
    addDraft = {
      sourceUrl: '',
      pendingFile: file,
      parsed: { ok: true, kind: 'audio', suggestedTitle: clampText(baseName || 'Ses Dosyası', MAX_TITLE_LEN) },
      imported: null,
      lookedUp: null,
      heading: '',
      artist: '',
      duration_ms: 0,
      error: '',
    };
    render();
  }

  function analyzeSourceInput(value) {
    addDraft.sourceUrl = value;
    addDraft.pendingFile = null;
    addDraft.imported = null;
    addDraft.lookedUp = null;
    addDraft.error = '';
    if (!value.trim()) {
      addDraft.parsed = null;
      return;
    }
    const parsed = parseTrackInput(value);
    if (!parsed.ok) {
      addDraft.parsed = null;
      addDraft.error = parsed.error;
      return;
    }
    addDraft.parsed = parsed;
    if (parsed.kind === 'youtube') {
      if (lookupCache.has(parsed.id)) {
        addDraft.lookedUp = lookupCache.get(parsed.id);
      } else {
        requestLookup(parsed.id);
      }
    }
    // Preserve manual edits while the source changes.
  }

  async function commitAdd(mode) {
    if (busy) return;
    if (mode !== 'save' && !joinedChannelId()) {
      notify('Çalmak veya sıraya eklemek için önce bir müzik kanalına katıl.', true);
      return;
    }

    let sourceParsed = addDraft.parsed;
    if (!addDraft.pendingFile && !sourceParsed && addDraft.sourceUrl.trim()) {
      sourceParsed = parseTrackInput(addDraft.sourceUrl);
      if (!sourceParsed.ok) {
        addDraft.error = sourceParsed.error;
        notify(sourceParsed.error, true);
        render();
        return;
      }
      addDraft.parsed = sourceParsed;
    }

    if (!addDraft.pendingFile && !sourceParsed) {
      const msg = 'Önce bir ses dosyası seçin veya geçerli bir bağlantı girin.';
      addDraft.error = msg;
      notify(msg, true);
      render();
      return;
    }

    const needsImport =
      sourceParsed.kind === 'audio' || (sourceParsed.kind === 'youtube' && mode !== 'save');
    let finalTrack = null;

    if (needsImport) {
      const reuseImported =
        addDraft.imported && (!sourceParsed.id || addDraft.imported.id === sourceParsed.id);
      if (reuseImported) {
        const imported = addDraft.imported;
        finalTrack = normalizeTrack({
          id: imported.id,
          title: clampText(
            addDraft.heading || addDraft.lookedUp?.title || imported.title || sourceParsed.suggestedTitle,
            MAX_TITLE_LEN,
          ),
          artist: clampText(
            addDraft.artist || addDraft.lookedUp?.artist || imported.artist || '',
            MAX_ARTIST_LEN,
          ),
          duration_ms: Number(imported.duration_ms) || addDraft.duration_ms || 0,
        });
      } else {
        if (typeof importAudio !== 'function') {
          notify('Ses içe aktarma şu an kullanılamıyor.', true);
          return;
        }
        busy = true;
        importingId = sourceParsed.kind === 'youtube' ? sourceParsed.id : '';
        progressText = '';
        addDraft.error = '';
        render();
        try {
          const target =
            sourceParsed.kind === 'youtube'
              ? sourceParsed.id
              : addDraft.pendingFile || sourceParsed.url;
          const imported = await importAudio(target);
          addDraft.imported = imported;
          const chosenTitle = clampText(
            addDraft.heading || addDraft.lookedUp?.title || imported?.title || sourceParsed.suggestedTitle,
            MAX_TITLE_LEN,
          );
          const chosenArtist = clampText(
            addDraft.artist || addDraft.lookedUp?.artist || imported?.artist || '',
            MAX_ARTIST_LEN,
          );
          finalTrack = normalizeTrack({
            id: imported?.id || sourceParsed.id,
            title: chosenTitle,
            artist: chosenArtist,
            duration_ms: Number(imported?.duration_ms) || 0,
          });
          if (!finalTrack) throw new Error('Geçersiz ses kimliği');
        } catch (err) {
          busy = false;
          importingId = '';
          progressText = '';
          const fallbackMsg =
            sourceParsed.kind === 'youtube'
              ? 'YouTube sesi indirilemedi.'
              : 'Ses dosyası içe aktarılamadı.';
          const msg = err?.message || fallbackMsg;
          addDraft.error = msg;
          notify(msg, true);
          render();
          return;
        }
        busy = false;
        importingId = '';
        progressText = '';
      }
    } else if (sourceParsed.kind === 'youtube') {
      finalTrack = normalizeTrack({
        id: sourceParsed.id,
        title: clampText(
          addDraft.heading || addDraft.lookedUp?.title || sourceParsed.suggestedTitle,
          MAX_TITLE_LEN,
        ),
        artist: clampText(addDraft.artist || addDraft.lookedUp?.artist || '', MAX_ARTIST_LEN),
        duration_ms: 0,
      });
    } else {
      finalTrack = normalizeTrack({
        id: sourceParsed.id,
        title: clampText(addDraft.heading || sourceParsed.suggestedTitle, MAX_TITLE_LEN),
        artist: clampText(addDraft.artist, MAX_ARTIST_LEN),
        duration_ms: 0,
      });
    }

    if (!finalTrack) {
      notify('Parça bilgileri hazırlanamadı.', true);
      render();
      return;
    }

    const ok = await dispatch(
      { op: 'add', track: finalTrack, mode },
      {
        onSuccess: () => {
          ensurePersonal(finalTrack);
          resetAddDraft();
          clearDraftFileInput();
          addOpen = false;
          if (mode === 'play') notify('Parça çalınıyor.');
          else if (mode === 'queue') notify('Parça sıraya eklendi.');
          else notify('Parça kütüphaneye kaydedildi.');
          if (needsImport) refreshCache('stats');
        },
      },
    );
    if (!ok) render();
  }

  function tracksForTab(tabId) {
    const map = trackMap();
    const cached = getCachedSet();
    switch (tabId) {
      case 'room':
        return roomLibrary();
      case 'personal':
        return Object.values(store.tracks).sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
      case 'favorites':
        return Object.values(store.tracks)
          .filter((t) => t.favorite)
          .sort((a, b) => (b.last_played_at || b.added_at || 0) - (a.last_played_at || a.added_at || 0));
      case 'recent':
        return Object.values(store.tracks)
          .filter((t) => t.last_played_at > 0)
          .sort((a, b) => b.last_played_at - a.last_played_at);
      case 'top':
        return Object.values(store.tracks)
          .filter((t) => t.play_count > 0)
          .sort((a, b) => b.play_count - a.play_count || (b.last_played_at || 0) - (a.last_played_at || 0));
      case 'history':
        return roomHistoryIds().map((id) => map.get(id) || normalizeTrack({ id, title: id }));
      case 'offline': {
        const list = [];
        const seen = new Set();
        for (const id of cached) {
          seen.add(id);
          list.push(map.get(id) || normalizeTrack({ id, title: `Önbellek (${id.slice(0, 8)})` }));
        }
        return list.filter(Boolean);
      }
      default:
        return [];
    }
  }

  function visibleTracksForWheel() {
    if (activeTab === 'playlists') {
      const lists = playlistScope === 'room' ? roomPlaylists() : store.playlists;
      const pl = lists.find((p) => p.id === selectedPlaylistId) || lists[0];
      if (!pl) return [];
      const map = trackMap();
      return pl.tracks.map((id) => map.get(id) || normalizeTrack({ id, title: id })).filter(Boolean);
    }
    if (activeTab === 'cache') {
      return filterTracks(tracksForTab('offline'), search);
    }
    return filterTracks(tracksForTab(activeTab), search);
  }

  function renderAddDrawer() {
    const panel = refs.addPanel;
    panel.classList.toggle('hidden', !addOpen);
    if (!addOpen) {
      drawerUpdatePreview = null;
      drawerProgressEl = null;
      return;
    }

    panel.replaceChildren();
    const head = el('div', 'ml-panel-head');
    head.append(
      el('span', 'ml-panel-title', 'Parça Ekle'),
      makeBtn('Kapat', 'ml-btn ml-btn-sm', () => {
        addOpen = false;
        render();
      }),
    );
    panel.append(head);

    panel.append(
      el(
        'div',
        'ml-note',
        'Yalnızca paylaşma hakkın olan MP3, Ogg ve WAV dosyalarını ekle (en fazla 32 MiB). YouTube sesleri her dinleyicinin bilgisayarına bir kez indirilir ve sonra önbellekten açılır. Spotify bağlantıları yer imi olarak kaydedilir.',
      ),
    );

    const urlRow = el('div', 'ml-row');
    const urlInput = textField();
    urlInput.className = 'ml-grow';
    urlInput.placeholder = 'HTTPS MP3/Ogg/WAV, YouTube veya Spotify bağlantısı';
    urlInput.value = addDraft.sourceUrl;
    urlInput.setAttribute('aria-label', 'Parça bağlantısı');
    urlInput.addEventListener('input', () => {
      analyzeSourceInput(urlInput.value);
      updatePreview();
    });

    const pickBtn = makeBtn(
      addDraft.pendingFile ? 'Dosyayı Değiştir' : 'Dosya Seç',
      'ml-btn',
      () => refs.fileInput.click(),
      'MP3, Ogg veya WAV (maks. 32 MiB)',
    );
    urlRow.append(urlInput, pickBtn);
    panel.append(urlRow);

    const previewBox = el('div', 'ml-source-preview hidden');
    panel.append(previewBox);

    const progressBox = el('div', 'ml-progress hidden');
    progressBox.setAttribute('role', 'status');
    progressBox.setAttribute('aria-live', 'polite');
    drawerProgressEl = progressBox;
    panel.append(progressBox);

    const errorBox = el('div', 'ml-banner is-danger hidden');
    panel.append(errorBox);

    const metaGrid = el('div', 'ml-grid-2');
    const titleField = el('label', 'ml-field');
    titleField.append(el('span', 'ml-field-label', 'Başlık'));
    const titleInput = textField();
    titleInput.maxLength = MAX_TITLE_LEN;
    titleInput.placeholder = addDraft.parsed?.suggestedTitle || 'Parça başlığı';
    titleInput.value = addDraft.heading;
    titleInput.addEventListener('input', () => {
      addDraft.heading = titleInput.value;
    });
    titleField.append(titleInput);

    const artistField = el('label', 'ml-field');
    artistField.append(el('span', 'ml-field-label', 'Sanatçı'));
    const artistInput = textField();
    artistInput.maxLength = MAX_ARTIST_LEN;
    artistInput.placeholder = 'Sanatçı (isteğe bağlı)';
    artistInput.value = addDraft.artist;
    artistInput.addEventListener('input', () => {
      addDraft.artist = artistInput.value;
    });
    artistField.append(artistInput);
    metaGrid.append(titleField, artistField);
    panel.append(metaGrid);

    const actionRow = el('div', 'ml-row');
    const hasChannel = Boolean(joinedChannelId());
    const saveBtn = makeBtn(busy ? 'Ekleniyor…' : 'Kaydet', 'ml-btn', () => commitAdd('save'));
    const queueBtn = makeBtn(
      'Sıraya Ekle',
      'ml-btn ml-btn-green',
      () => commitAdd('queue'),
      hasChannel ? 'Seçili kanala sıraya ekle' : 'Önce bir müzik kanalına katıl',
    );
    const playBtn = makeBtn(
      'Şimdi Çal',
      'ml-btn ml-btn-primary',
      () => commitAdd('play'),
      hasChannel ? 'Hemen çalmaya başla' : 'Önce bir müzik kanalına katıl',
    );
    saveBtn.disabled = busy;
    queueBtn.disabled = busy || !hasChannel;
    playBtn.disabled = busy || !hasChannel || !mayPlay();
    actionRow.append(saveBtn, queueBtn, playBtn);
    if (addDraft.pendingFile || addDraft.sourceUrl || addDraft.parsed) {
      actionRow.append(
        makeBtn('Temizle', 'ml-btn ml-btn-sm', () => {
          resetAddDraft();
          clearDraftFileInput();
          render();
        }),
      );
    }
    panel.append(actionRow);

    function updatePreview() {
      const bookmark = addDraft.parsed?.kind === 'spotify';
      playBtn.hidden = queueBtn.hidden = bookmark;
      saveBtn.textContent = bookmark ? 'Yer imini kaydet' : 'Odaya kaydet';
      previewBox.replaceChildren();
      if (addDraft.error) {
        errorBox.textContent = addDraft.error;
        errorBox.classList.remove('hidden');
      } else {
        errorBox.classList.add('hidden');
      }

      if (addDraft.pendingFile) {
        const file = addDraft.pendingFile;
        previewBox.classList.remove('hidden');
        previewBox.append(
          makeBadge('Dosya', 'is-audio'),
          el('span', 'ml-grow', `${file.name} (${formatBytes(file.size)})`),
        );
        return;
      }

      if (addDraft.parsed) {
        const p = addDraft.parsed;
        previewBox.classList.remove('hidden');
        if (p.kind === 'youtube') {
          const thumbUrl = youtubeThumbUrl(p.id);
          if (thumbUrl) {
            const img = el('img', 'ml-preview-thumb');
            img.src = thumbUrl;
            img.alt = '';
            img.loading = 'lazy';
            img.addEventListener('error', () => img.classList.add('hidden'));
            previewBox.append(img);
          }
          const info = el('div', 'ml-preview-info');
          const lookedUpTitle = addDraft.lookedUp?.title || '';
          const lookedUpArtist = addDraft.lookedUp?.artist || '';
          info.append(el('div', 'ml-preview-title', lookedUpTitle || p.suggestedTitle || p.id));
          if (lookedUpArtist) info.append(el('div', 'ml-preview-artist', lookedUpArtist));
          previewBox.append(makeBadge('YouTube', 'is-youtube'), info);
          titleInput.placeholder = lookedUpTitle || p.suggestedTitle || 'Parça başlığı';
          artistInput.placeholder = lookedUpArtist || 'Sanatçı (isteğe bağlı)';
          return;
        } else if (p.kind === 'spotify') {
          previewBox.append(
            makeBadge('Spotify Yer İmi', 'is-spotify'),
            el('span', 'ml-grow', p.id),
            makeBtn('Bağlantıyı Kopyala', 'ml-btn ml-btn-sm', () => copyExternalLink(p.id)),
          );
        } else {
          previewBox.append(makeBadge('HTTPS Ses', 'is-audio'), el('span', 'ml-grow', p.suggestedTitle || 'Ses'));
        }
        titleInput.placeholder = p.suggestedTitle || 'Parça başlığı';
        artistInput.placeholder = 'Sanatçı (isteğe bağlı)';
        return;
      }

      titleInput.placeholder = 'Parça başlığı';
      artistInput.placeholder = 'Sanatçı (isteğe bağlı)';
      previewBox.classList.add('hidden');
    }

    drawerUpdatePreview = updatePreview;
    updatePreview();
    syncProgressEl();
  }

  function renderTrackCard(track, options = {}) {
    const {
      context = activeTab,
      playlistId = '',
      playlistIndex = -1,
      personalPlaylist = false,
      showRank = false,
    } = options;

    const kind = trackSourceKind(track.id);
    const pEntry = personalEntry(track.id);
    const cachedSet = getCachedSet();
    const pinnedSet = getPinnedSet();
    const isCached = cachedSet.has(track.id);
    const isPinned = pinnedSet.has(track.id);
    const isEditing = editingTrackId === track.id;
    const hasChannel = Boolean(joinedChannelId());
    const manager = canManage();
    const extUrl = trackSourceUrl(track.id);

    const card = el('div', isEditing ? 'ml-item is-editing' : 'ml-item');
    const top = el('div', 'ml-item-top');
    const lead = el('div', 'ml-item-lead');
    if (kind === 'youtube') {
      const thumbUrl = youtubeThumbUrl(track.id);
      if (thumbUrl) {
        const thumb = el('img', 'ml-thumb');
        thumb.src = thumbUrl;
        thumb.alt = '';
        thumb.loading = 'lazy';
        thumb.addEventListener('error', () => thumb.classList.add('hidden'));
        lead.append(thumb);
      }
    }
    const info = el('div', 'ml-item-info');

    const titleText = pEntry?.title || track.title || trackSourceLabel(track.id);
    const artistText = pEntry?.artist || track.artist || '';
    info.append(el('div', 'ml-item-title', titleText));

    const meta = el('div', 'ml-item-meta');
    if (artistText) meta.append(el('span', 'ml-item-artist', artistText));
    meta.append(makeBadge(trackSourceLabel(track.id), `is-${kind}`));
    if (track.duration_ms > 0) {
      meta.append(el('span', 'ml-duration', formatDuration(track.duration_ms)));
    }
    if (isPinned) meta.append(makeBadge('Sabit', 'is-pin'));
    else if (isCached) meta.append(makeBadge('Çevrimdışı', 'is-audio'));
    if (showRank && pEntry?.play_count) {
      meta.append(el('span', '', `${pEntry.play_count} kez çalındı`));
    }
    info.append(meta);
    lead.append(info);
    top.append(lead);

    const rightControls = el('div', 'ml-item-actions');
    const favBtn = makeBtn(
      pEntry?.favorite ? '★ Favori' : '☆ Favori',
      pEntry?.favorite ? 'ml-btn ml-btn-sm ml-btn-gold is-active' : 'ml-btn ml-btn-sm',
      () => {
        ensurePersonal(track, { favorite: !pEntry?.favorite });
        render();
      },
      pEntry?.favorite ? 'Favorilerden çıkar' : 'Favorilere ekle',
    );
    rightControls.append(favBtn);
    top.append(rightControls);
    card.append(top);

    if (isEditing) {
      const editor = el('div', 'ml-grid-2');
      const tf = el('label', 'ml-field');
      tf.append(el('span', 'ml-field-label', 'Başlık'));
      const ti = textField();
      ti.maxLength = MAX_TITLE_LEN;
      ti.value = editDraft.heading;
      ti.addEventListener('input', () => {
        editDraft.heading = ti.value;
      });
      tf.append(ti);

      const af = el('label', 'ml-field');
      af.append(el('span', 'ml-field-label', 'Sanatçı'));
      const ai = textField();
      ai.maxLength = MAX_ARTIST_LEN;
      ai.value = editDraft.artist;
      ai.addEventListener('input', () => {
        editDraft.artist = ai.value;
      });
      af.append(ai);
      editor.append(tf, af);
      card.append(editor);

      const editActions = el('div', 'ml-item-actions');
      editActions.append(
        makeBtn('Kaydet', 'ml-btn ml-btn-sm ml-btn-primary', () => {
          const nextTitle = clampText(editDraft.heading, MAX_TITLE_LEN) || trackSourceLabel(track.id);
          const nextArtist = clampText(editDraft.artist, MAX_ARTIST_LEN);
          const prev = store.tracks[track.id] || ensurePersonal(track);
          store.tracks[track.id] = {
            ...prev,
            title: nextTitle,
            artist: nextArtist,
          };
          persist();
          editingTrackId = '';
          notify('Parça bilgileri güncellendi.');
          render();
        }),
        makeBtn('Vazgeç', 'ml-btn ml-btn-sm', () => {
          editingTrackId = '';
          render();
        }),
      );
      card.append(editActions);
      return card;
    }

    const actions = el('div', 'ml-item-actions');

    const playBtn = makeBtn(
      'Çal',
      'ml-btn ml-btn-sm ml-btn-primary',
      () => {
        dispatch(
          roomLibrary().some(t => t.id === track.id) ? { op: 'enqueue', id: track.id, mode: 'play' } : { op: 'add', track, mode: 'play' },
          {
            onSuccess: () => {
              ensurePersonal({ ...track, title: titleText, artist: artistText });
            },
          },
        );
      },
      hasChannel ? 'Şimdi çal' : 'Önce bir müzik kanalına katıl',
    );
    playBtn.disabled = busy || !hasChannel || !mayPlay();

    const queueBtn = makeBtn(
      'Sıraya ekle',
      'ml-btn ml-btn-sm ml-btn-green',
      () => {
        dispatch(
          roomLibrary().some(t => t.id === track.id) ? { op: 'enqueue', id: track.id, mode: 'queue' } : { op: 'add', track, mode: 'queue' },
          {
            onSuccess: () => {
              ensurePersonal({ ...track, title: titleText, artist: artistText });
              notify('Parça sıraya eklendi.');
            },
          },
        );
      },
      hasChannel ? 'Kanal sırasına ekle' : 'Önce bir müzik kanalına katıl',
    );
    queueBtn.disabled = busy || !hasChannel;
    if (kind !== 'spotify') actions.append(playBtn, queueBtn);

    if (extUrl) {
      actions.append(
        makeBtn(
          'Bağlantıyı Kopyala',
          'ml-btn ml-btn-sm',
          () => copyExternalLink(track.id),
          kind === 'spotify' ? 'Spotify bağlantısını panoya kopyala' : 'YouTube bağlantısını panoya kopyala',
        ),
      );
    }

    if (!pEntry) {
      actions.append(
        makeBtn('Kişisele Ekle', 'ml-btn ml-btn-sm', () => {
          ensurePersonal(track);
          notify('Kişisel kütüphaneye kaydedildi.');
          render();
        }),
      );
    }

    actions.append(
      makeBtn('Düzenle', 'ml-btn ml-btn-sm', () => {
        editingTrackId = track.id;
        editDraft = { heading: titleText, artist: artistText };
        render();
      }),
    );

    if (typeof cache === 'function' && isCacheableId(track.id) && (isCached || context === 'offline' || context === 'cache')) {
      actions.append(
        makeBtn(
          isPinned ? 'Sabiti Kaldır' : 'Sabitle',
          isPinned ? 'ml-btn ml-btn-sm ml-btn-gold is-active' : 'ml-btn ml-btn-sm',
          () => refreshCache(isPinned ? 'unpin' : 'pin', track.id),
          isPinned ? 'Önbellek sabitlemesini kaldır' : 'Çevrimdışı için önbellekte sabitle',
        ),
      );
    }

    // Add to playlist selector (uses themed setChoices from src/controls.js)
    const playlistItems = [
      ...(manager ? roomPlaylists() : []).map((p) => ({ id: `room:${p.id}`, name: `Oda: ${p.name}` })),
      ...store.playlists.map((p) => ({ id: `local:${p.id}`, name: `Kişisel: ${p.name}` })),
    ];
    if (playlistItems.length > 0 && context !== 'playlists') {
      const pickerWrap = el('div', 'ml-playlist-picker');
      const choiceBtn = el('button', 'choice');
      choiceBtn.setAttribute('aria-label', 'Listeye ekle');
      setChoices(choiceBtn, playlistItems, playlistItems[0].id);
      const addToPlBtn = makeBtn('+ Liste', 'ml-btn ml-btn-sm', () => {
        const picked = choiceBtn.value || playlistItems[0].id;
        const [scope, pid] = picked.split(':');
        if (scope === 'room') {
          dispatch(
            { op: 'playlist_add', playlist: pid, id: track.id },
            { onSuccess: () => notify('Oda listesine eklendi.') },
          );
        } else {
          const targetPl = store.playlists.find((p) => p.id === pid);
          if (targetPl) {
            targetPl.tracks.push(track.id);
            ensurePersonal(track);
            persist();
            notify('Kişisel listeye eklendi.');
            render();
          }
        }
      });
      pickerWrap.append(choiceBtn, addToPlBtn);
      actions.append(pickerWrap);
    }

    // Context-specific removal controls
    if (context === 'playlists' && playlistId && playlistIndex >= 0) {
      if (personalPlaylist) {
        actions.append(
          makeBtn('Listeden Çıkar', 'ml-btn ml-btn-sm ml-btn-danger', () => {
            const pl = store.playlists.find((p) => p.id === playlistId);
            if (!pl) return;
            pl.tracks.splice(playlistIndex, 1);
            persist();
            render();
          }),
        );
      } else if (manager) {
        actions.append(
          makeBtn('Listeden Çıkar', 'ml-btn ml-btn-sm ml-btn-danger', () => {
            dispatch({ op: 'playlist_remove', playlist: playlistId, index: playlistIndex });
          }),
        );
      }
    } else if (context === 'room' && manager) {
      const key = `forget:${track.id}`;
      actions.append(
        makeBtn('Odadan Sil', 'ml-btn ml-btn-sm ml-btn-danger', () => {
          confirmKey = confirmKey === key ? '' : key;
          render();
        }),
      );
    } else if (['personal', 'favorites', 'recent', 'top'].includes(context) && pEntry) {
      const key = `local-del:${track.id}`;
      actions.append(
        makeBtn('Kaldır', 'ml-btn ml-btn-sm ml-btn-danger', () => {
          confirmKey = confirmKey === key ? '' : key;
          render();
        }),
      );
    }

    card.append(actions);

    if (confirmKey === `forget:${track.id}`) {
      const bar = el('div', 'ml-confirm');
      bar.append(
        el('span', '', 'Bu parça oda kütüphanesinden silinsin mi?'),
        el('div', 'ml-item-actions'),
      );
      bar.lastChild.append(
        makeBtn('Evet, Sil', 'ml-btn ml-btn-sm ml-btn-danger', () => {
          confirmKey = '';
          dispatch({ op: 'forget', id: track.id }, { onSuccess: () => notify('Parça odadan silindi.') });
        }),
        makeBtn('Vazgeç', 'ml-btn ml-btn-sm', () => {
          confirmKey = '';
          render();
        }),
      );
      card.append(bar);
    } else if (confirmKey === `local-del:${track.id}`) {
      const bar = el('div', 'ml-confirm');
      bar.append(
        el('span', '', 'Bu parça kişisel kütüphaneden kaldırılsın mı?'),
        el('div', 'ml-item-actions'),
      );
      bar.lastChild.append(
        makeBtn('Evet, Kaldır', 'ml-btn ml-btn-sm ml-btn-danger', () => {
          confirmKey = '';
          delete store.tracks[track.id];
          persist();
          notify('Parça kişisel kütüphaneden kaldırıldı.');
          render();
        }),
        makeBtn('Vazgeç', 'ml-btn ml-btn-sm', () => {
          confirmKey = '';
          render();
        }),
      );
      card.append(bar);
    }

    return card;
  }

  function renderPlaylistsView(body) {
    const scopeBar = el('div', 'ml-scope-bar');
    const seg = el('div', 'ml-segmented');
    const roomBtn = makeBtn(`Oda (${roomPlaylists().length})`, playlistScope === 'room' ? 'is-active' : '', () => {
      playlistScope = 'room';
      selectedPlaylistId = '';
      render();
    });
    const localBtn = makeBtn(`Kişisel (${store.playlists.length})`, playlistScope === 'local' ? 'is-active' : '', () => {
      playlistScope = 'local';
      selectedPlaylistId = '';
      render();
    });
    seg.append(roomBtn, localBtn);
    scopeBar.append(seg);
    body.append(scopeBar);

    // Create playlist form
    const createRow = el('div', 'ml-row');
    const nameInput = textField();
    nameInput.className = 'ml-grow';
    nameInput.maxLength = MAX_PLAYLIST_NAME_LEN;
    nameInput.placeholder = playlistScope === 'room' ? 'Yeni oda listesi adı' : 'Yeni kişisel liste adı';
    nameInput.value = newPlaylistName;
    nameInput.addEventListener('input', () => {
      newPlaylistName = nameInput.value;
    });

    const createAction = async () => {
      const name = clampText(newPlaylistName, MAX_PLAYLIST_NAME_LEN);
      if (!name) {
        notify('Liste adı girin.', true);
        return;
      }
      if (playlistScope === 'room') {
        await dispatch(
          { op: 'playlist', name },
          {
            onSuccess: () => {
              newPlaylistName = '';
              notify('Oda listesi oluşturuldu.');
            },
          },
        );
      } else {
        const pl = { id: makeLocalId('pl'), name, tracks: [] };
        store.playlists.push(pl);
        selectedPlaylistId = pl.id;
        newPlaylistName = '';
        persist();
        notify('Kişisel liste oluşturuldu.');
        render();
      }
    };

    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') createAction();
    });

    const createBtn = makeBtn('Liste Oluştur', 'ml-btn ml-btn-primary', createAction);
    createBtn.disabled = busy;
    createRow.append(nameInput, createBtn);
    if (playlistScope === 'local' || canManage()) body.append(createRow);

    const lists = playlistScope === 'room' ? roomPlaylists() : store.playlists;
    if (lists.length === 0) {
      const empty = el('div', 'ml-empty');
      empty.append(
        el('strong', '', playlistScope === 'room' ? 'Henüz oda listesi yok' : 'Henüz kişisel liste yok'),
        el('span', '', 'Yukarıdan yeni bir liste oluşturabilirsin.'),
      );
      body.append(empty);
      return;
    }

    if (!selectedPlaylistId || !lists.some((p) => p.id === selectedPlaylistId)) {
      selectedPlaylistId = lists[0].id;
    }

    const listGrid = el('div', 'ml-list');
    const manager = canManage();
    const hasChannel = Boolean(joinedChannelId());

    for (const pl of lists) {
      const card = el('div', pl.id === selectedPlaylistId ? 'ml-playlist-card is-active' : 'ml-playlist-card');
      card.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        selectedPlaylistId = pl.id;
        render();
      });

      const left = el('div', 'ml-item-info');
      left.append(
        el('div', 'ml-playlist-name', pl.name),
        el('div', 'ml-meta-line', `${pl.tracks.length} parça`),
      );
      card.append(left);

      const right = el('div', 'ml-item-actions');
      if (playlistScope === 'local') {
        const enqueue = makeBtn('Sıraya ekle', 'ml-btn ml-btn-sm ml-btn-green', async () => {
          const map = trackMap();
          for (const id of pl.tracks) {
            const track = map.get(id);
            if (!track || id.startsWith('sp:')) continue;
            const ok = await dispatch(roomLibrary().some(t => t.id === id)
              ? { op: 'enqueue', id, mode: 'queue' } : { op: 'add', track, mode: 'queue' });
            if (!ok) break;
          }
        });
        enqueue.disabled = busy || !hasChannel || !pl.tracks.length;
        right.append(enqueue);
      }
      if (playlistScope === 'room') {
        const queuePlBtn = makeBtn(
          'Sıraya Ekle',
          'ml-btn ml-btn-sm ml-btn-green',
          () => {
            dispatch({ op: 'playlist_queue', playlist: pl.id }, { onSuccess: () => notify('Liste sıraya eklendi.') });
          },
          hasChannel ? 'Tüm listeyi kanal sırasına ekle' : 'Önce bir müzik kanalına katıl',
        );
        queuePlBtn.disabled = busy || !hasChannel || pl.tracks.length === 0;
        right.append(queuePlBtn);
      }

      if (playlistScope === 'local' || manager) {
        const key = `pl-del:${playlistScope}:${pl.id}`;
        right.append(
          makeBtn('Sil', 'ml-btn ml-btn-sm ml-btn-danger', () => {
            confirmKey = confirmKey === key ? '' : key;
            render();
          }),
        );
      }

      card.append(right);
      listGrid.append(card);

      if (confirmKey === `pl-del:${playlistScope}:${pl.id}`) {
        const bar = el('div', 'ml-confirm');
        bar.append(el('span', '', `"${pl.name}" listesi silinsin mi?`), el('div', 'ml-item-actions'));
        bar.lastChild.append(
          makeBtn('Evet, Sil', 'ml-btn ml-btn-sm ml-btn-danger', () => {
            confirmKey = '';
            if (playlistScope === 'room') {
              dispatch({ op: 'playlist_delete', playlist: pl.id }, { onSuccess: () => notify('Oda listesi silindi.') });
            } else {
              store.playlists = store.playlists.filter((item) => item.id !== pl.id);
              if (selectedPlaylistId === pl.id) selectedPlaylistId = '';
              persist();
              notify('Kişisel liste silindi.');
              render();
            }
          }),
          makeBtn('Vazgeç', 'ml-btn ml-btn-sm', () => {
            confirmKey = '';
            render();
          }),
        );
        listGrid.append(bar);
      }
    }
    body.append(listGrid);

    const activePl = lists.find((p) => p.id === selectedPlaylistId);
    if (!activePl) return;

    const detailHead = el('div', 'ml-panel-head');
    detailHead.append(
      el('span', 'ml-panel-title', `${activePl.name} — Parçalar`),
    );
    body.append(detailHead);

    const map = trackMap();
    const resolvedTracks = activePl.tracks.map((id) => map.get(id) || normalizeTrack({ id, title: id }));
    const filtered = search.trim()
      ? resolvedTracks
          .map((t, index) => ({ track: t, index }))
          .filter(({ track }) => filterTracks([track], search).length > 0)
      : resolvedTracks.map((track, index) => ({ track, index }));

    if (filtered.length === 0) {
      const empty = el('div', 'ml-empty');
      empty.append(
        el('strong', '', 'Listede parça yok'),
        el('span', '', 'Diğer sekmelerdeki "+ Liste" seçeneği ile parça ekleyebilirsin.'),
      );
      body.append(empty);
      return;
    }

    const trackList = el('div', 'ml-list');
    for (const { track, index } of filtered) {
      trackList.append(
        renderTrackCard(track, {
          context: 'playlists',
          playlistId: activePl.id,
          playlistIndex: index,
          personalPlaylist: playlistScope === 'local',
        }),
      );
    }
    body.append(trackList);
  }

  function renderCacheView(body) {
    const statGrid = el('div', 'ml-stat-grid');
    const mkStat = (label, value) => {
      const card = el('div', 'ml-stat-card');
      card.append(el('span', 'ml-stat-label', label), el('span', 'ml-stat-value', value));
      return card;
    };
    statGrid.append(
      mkStat('Toplam Boyut', cacheLoaded ? formatBytes(cacheState.bytes) : '—'),
      mkStat('Önbellekte', cacheLoaded ? String(cacheState.ids.length) : '—'),
      mkStat('Sabitlenmiş', cacheLoaded ? String(cacheState.pinned.length) : '—'),
    );
    body.append(statGrid);

    const row = el('div', 'ml-row');
    row.append(
      makeBtn('Yenile', 'ml-btn', () => refreshCache('stats')),
      makeBtn('Önbelleği Temizle', 'ml-btn ml-btn-danger', () => {
        confirmKey = confirmKey === 'cache-clear' ? '' : 'cache-clear';
        render();
      }),
    );
    body.append(row);

    if (confirmKey === 'cache-clear') {
      const bar = el('div', 'ml-confirm');
      bar.append(
        el('span', '', 'Sabitlenmemiş önbellek dosyaları silinsin mi?'),
        el('div', 'ml-item-actions'),
      );
      bar.lastChild.append(
        makeBtn('Evet, Temizle', 'ml-btn ml-btn-sm ml-btn-danger', () => {
          confirmKey = '';
          refreshCache('clear').then(() => notify('Önbellek temizlendi.'));
        }),
        makeBtn('Vazgeç', 'ml-btn ml-btn-sm', () => {
          confirmKey = '';
          render();
        }),
      );
      body.append(bar);
    }

    const items = filterTracks(tracksForTab('offline'), search);
    if (items.length === 0) {
      const empty = el('div', 'ml-empty');
      empty.append(
        el('strong', '', 'Önbellekte ses dosyası yok'),
        el('span', '', 'MP3, Ogg, WAV veya YouTube parçaları indirildiğinde burada görünür.'),
      );
      body.append(empty);
      return;
    }

    const list = el('div', 'ml-list');
    for (const track of items) {
      list.append(renderTrackCard(track, { context: 'cache' }));
    }
    body.append(list);
  }

  function render() {
    if (!root || !refs) return;

    // Status banner
    const chId = joinedChannelId();
    const manager = canManage();
    if (!room) {
      refs.banner.className = 'ml-banner is-warn';
      refs.banner.textContent = 'Kişisel kütüphaneni yönetebilirsin. Paylaşmak için bir odaya katıl.';
    } else if (!chId) {
      refs.banner.className = 'ml-banner is-warn';
      refs.banner.textContent = manager
        ? 'Yönetici/DJ modundasın. Çalmak veya sıraya eklemek için bir müzik kanalına katıl.'
        : 'Çalmak veya sıraya eklemek için bir müzik kanalına katıl.';
    } else {
      refs.banner.className = 'ml-banner hidden';
      refs.banner.textContent = manager
        ? 'Yönetici/DJ: Parça ekleyebilir, oda kütüphanesini ve listeleri yönetebilirsin.'
        : 'Üye: Parça ve liste ekleyebilirsin. Silme ve çıkarma işlemleri DJ veya oda sahibine aittir.';
    }

    // Search clear button
    refs.searchClear.classList.toggle('hidden', !search);

    // Wheel button state
    const wheelTracks = visibleTracksForWheel();
    refs.wheelBtn.disabled = typeof wheel !== 'function' || wheelTracks.length === 0;
    refs.wheelBtn.dataset.tip = wheelTracks.length
      ? `${wheelTracks.length} parçayı çarka gönder`
      : 'Çarka gönderilecek parça yok';

    // Tabs
    refs.tabs.replaceChildren();
    const counts = {
      room: roomLibrary().length,
      personal: Object.keys(store.tracks).length,
      favorites: Object.values(store.tracks).filter((t) => t.favorite).length,
      recent: Object.values(store.tracks).filter((t) => t.last_played_at > 0).length,
      top: Object.values(store.tracks).filter((t) => t.play_count > 0).length,
      history: roomHistoryIds().length,
      offline: getCachedSet().size,
      playlists: roomPlaylists().length + store.playlists.length,
      cache: cacheState.ids.length,
    };

    for (const tab of TABS) {
      const btn = makeBtn('', activeTab === tab.id ? 'ml-tab is-active' : 'ml-tab', () => {
        activeTab = tab.id;
        confirmKey = '';
        editingTrackId = '';
        if (tab.id === 'cache' || tab.id === 'offline') refreshCache('stats');
        render();
      });
      btn.append(el('span', '', tab.label), el('span', 'ml-tab-count', String(counts[tab.id] || 0)));
      refs.tabs.append(btn);
    }

    // Add drawer
    renderAddDrawer();

    // Body
    const body = refs.body;
    body.replaceChildren();

    if (activeTab === 'playlists') {
      renderPlaylistsView(body);
      return;
    }

    if (activeTab === 'cache') {
      renderCacheView(body);
      return;
    }

    const items = filterTracks(tracksForTab(activeTab), search);
    if (items.length === 0) {
      const empty = el('div', 'ml-empty');
      if (search.trim()) {
        empty.append(
          el('strong', '', 'Arama sonucu bulunamadı'),
          el('span', '', `"${search.trim()}" için eşleşen parça yok.`),
        );
      } else {
        const emptyMessages = {
          room: ['Oda kütüphanesi boş', 'İlk parçayı eklemek için "Parça Ekle" düğmesini kullan.'],
          personal: ['Kişisel kütüphane boş', 'Beğendiğin parçaları kaydederek burada saklayabilirsin.'],
          favorites: ['Henüz favori parça yok', 'Parçalardaki ☆ Favori düğmesiyle favori ekleyebilirsin.'],
          recent: ['Henüz son çalınan yok', 'Bir parça çaldığında burada listelenir.'],
          top: ['Henüz istatistik yok', 'En çok çaldığın parçalar burada sıralanır.'],
          history: ['Oda geçmişi boş', 'Oda içinde çalınan parçalar burada görünür.'],
          offline: ['Çevrimdışı parça yok', 'Önbelleğe alınan ses dosyaları burada listelenir.'],
        };
        const [heading, desc] = emptyMessages[activeTab] || ['Parça yok', ''];
        empty.append(el('strong', '', heading), el('span', '', desc));
      }
      body.append(empty);
      return;
    }

    const list = el('div', 'ml-list');
    for (const track of items) {
      list.append(
        renderTrackCard(track, {
          context: activeTab,
          showRank: activeTab === 'top',
        }),
      );
    }
    body.append(list);
  }

  function mount(target) {
    if (!target || root) return;
    container = target;
    root = el('div', 'ml-root');

    const head = el('div', 'ml-head');
    const searchWrap = el('div', 'ml-search-wrap');
    const searchInput = textField();
    searchInput.className = 'ml-search-input';
    searchInput.placeholder = 'Parça, sanatçı veya kimlik ara…';
    searchInput.setAttribute('aria-label', 'Kütüphanede ara');
    const searchClear = makeBtn('×', 'ml-search-clear hidden', () => {
      search = '';
      searchInput.value = '';
      render();
      searchInput.focus();
    }, 'Aramayı temizle');
    searchInput.addEventListener('input', () => {
      search = searchInput.value;
      render();
    });
    searchWrap.append(searchInput, searchClear);

    const headActions = el('div', 'ml-head-actions');
    const addBtn = makeBtn('+ Parça Ekle', 'ml-btn ml-btn-primary', () => {
      addOpen = !addOpen;
      render();
    });
    const wheelBtn = makeBtn('Çark', 'ml-btn ml-btn-gold', () => {
      if (typeof wheel !== 'function') return;
      const tracks = visibleTracksForWheel();
      if (!tracks.length) return;
      wheel(tracks);
    }, 'Görünür parçaları çarka gönder');
    headActions.append(addBtn, wheelBtn);
    head.append(searchWrap, headActions);

    const { holder: fileHolder, input: fileInput } = createHiddenAudioFileInput();
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      handleFileSelected(file);
    });

    const banner = el('div', 'ml-banner');
    const tabs = el('div', 'ml-tabs');
    const addPanel = el('div', 'ml-panel hidden');
    const body = el('div', 'ml-body');

    root.append(head, fileHolder, banner, tabs, addPanel, body);
    container.append(root);

    refs = {
      searchInput,
      searchClear,
      addBtn,
      wheelBtn,
      fileInput,
      banner,
      tabs,
      addPanel,
      body,
    };

    refreshCache('stats');
    render();
  }

  let listening = '';
  function update(nextRoom, nextMe) {
    room = nextRoom || null;
    if (typeof nextMe === 'string') me = nextMe;
    const channel = room?.music.channels.find(ch => ch.members.includes(me));
    const id = channel?.queue[channel.index];
    const key = id ? channel.id + '/' + id : '';
    if (!key) listening = '';
    else if (channel.playing && key !== listening) {
      listening = key;
      const track = room.music.library.find(t => t.id === id);
      if (track) ensurePersonal(track, { touchPlay: true });
    }
    render();
  }

  function reset() {
    listening = '';
    room = null;
    me = '';
    search = '';
    addOpen = false;
    busy = false;
    importingId = '';
    progressText = '';
    editingTrackId = '';
    confirmKey = '';
    selectedPlaylistId = '';
    newPlaylistName = '';
    drawerUpdatePreview = null;
    drawerProgressEl = null;
    lookupCache.clear();
    lookupPending.clear();
    resetAddDraft();
    clearDraftFileInput();
    if (refs?.searchInput) refs.searchInput.value = '';
    render();
  }

  return { mount, update, reset, progress };
}

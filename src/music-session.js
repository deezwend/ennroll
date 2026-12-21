import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { setupMusic } from './music.js';
import { createLibrary } from './music-library.js';
import { createPlayer } from './music-player.js';
import { createPreparer } from './music-prepare.js';
import { WheelRenderer } from './wheel.js';

const isAudio = id => /^[a-f0-9]{64}$/.test(id);
const isVideo = id => /^yt:[\w-]{11}$/.test(id);
const lookup = id => invoke('youtube_info', { id });
const PHASES = { setup: 'İlk kurulum', prepare: 'Hazırlanıyor…', download: 'İndiriliyor' };
const cache = (op, id = '') => invoke('music_cache', { op, id });
const pending = new Map();
const metadata = new Map();

function tags(id, blob) {
  if (!metadata.has(id)) {
    if (metadata.size >= 32) metadata.delete(metadata.keys().next().value);
    metadata.set(id, new Promise(resolve => {
      const worker = new Worker(new URL('./music-tags.worker.js', import.meta.url), { type: 'module' });
      const done = data => {
        clearTimeout(limit);
        worker.terminate();
        resolve(data);
      };
      const limit = setTimeout(() => done({}), 4000);
      worker.onmessage = event => done(event.data);
      worker.onerror = () => done({});
      worker.postMessage(blob);
    }).catch(() => ({})));
  }
  return metadata.get(id);
}

function getBlob(id) {
  if (!pending.has(id)) {
    pending.set(id, invoke('audio_bytes', { id }).then(buffer => {
      const bytes = new Uint8Array(buffer);
      const type = isVideo(id) ? (bytes[0] === 0x1a ? 'audio/webm' : 'audio/mp4') : bytes[0] === 79 ? 'audio/ogg' : bytes[0] === 82 ? 'audio/wav' : 'audio/mpeg';
      const blob = new Blob([bytes], { type });
      if (isAudio(id)) tags(id, blob);
      return blob;
    }, error => { throw new Error(String(error?.message || error)); }).finally(() => pending.delete(id)));
  }
  return pending.get(id);
}

async function importAudio(input) {
  try {
    const video = isVideo(input);
    const remote = typeof input === 'string';
    const id = video ? input : remote ? await invoke('download_audio', { url: input })
      : await invoke('cache_audio', await input.arrayBuffer());
    const blob = await getBlob(id);
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    try {
      await new Promise((resolve, reject) => {
        const fail = () => reject(new Error('Ses dosyası okunamadı.'));
        const timer = setTimeout(fail, 12000);
        audio.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
        audio.onerror = () => { clearTimeout(timer); fail(); };
        audio.preload = 'metadata';
        audio.src = url;
      });
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) throw new Error('Süre okunamadı.');
      const duration_ms = Math.round(audio.duration * 1000);
      if (video) return { id, duration_ms, ...await lookup(id).catch(() => ({})) };
      const name = remote ? new URL(input).pathname.split('/').pop() : input.name;
      const info = await tags(id, blob);
      return { artist: info.artist, id, duration_ms, title: info.name || name.replace(/\.[^.]+$/, '') };
    } finally {
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    }
  } catch (error) {
    throw new Error(String(error?.message || error));
  }
}

export function musicSession(toast) {
  let room, me, offset = 0, epoch = 0, reconnectChannel;
  let toolsReady = false, toolsPending = false;
  const preparer = createPreparer({
    run: (id, early) => invoke('prepare_audio', { id, early }),
  });
  const prefetch = id => {
    if (isVideo(id)) {
      preparer.request(id, false);
      return;
    }
    return getBlob(id);
  };
  const ensureTools = () => {
    if (toolsReady || toolsPending) return;
    toolsPending = true;
    invoke('prepare_tools').then(
      () => {
        toolsReady = true;
        toolsPending = false;
      },
      () => {
        toolsPending = false;
      }
    );
  };
  const joined = () => room?.music?.channels.find(c => c.members.includes(me));
  const available = () => room?.host_id === me || room?.music?.djs.includes(me) || room?.music?.open_controls;
  const send = async action => {
    const current = epoch;
    try {
      if (!room?.music) throw new Error('Müzik için oda sahibinin uygulamayı güncellemesi gerekiyor.');
      if (action.op === 'ended' && room?.host_id !== me && joined()?.members[0] !== me) return;
      if (action.op === 'add') {
        const id = action.track.id;
        if (isAudio(id)) await invoke('share_audio', { id, room: room.room_id, restore: false });
        action = { ...action, track: { ...action.track, added_by: me } };
      }
      if (current !== epoch || !room?.music) throw new Error('Oda değişti.');
      // Download before starting on old hosts without coordinated waiting.
      const target = action.channel ? room.music.channels.find(c => c.id === action.channel) : null;
      const video = action.op === 'enqueue' ? action.id : action.op === 'add' ? action.track.id : '';
      if (action.mode === 'play' && isVideo(video) && typeof target?.waiting !== 'boolean') {
        const slow = setTimeout(() => toast('Parça indiriliyor, hazır olunca çalacak.'), 600);
        await getBlob(video).finally(() => clearTimeout(slow));
      }
      if (current !== epoch) throw new Error('Oda değişti.');
      await invoke('send_action', { action: { type: 'music', action } });
    } catch (error) {
      if (!['ended', 'unavailable', 'describe', 'ready', 'prepare'].includes(action.op)) toast(String(error?.message || error), true);
      throw error;
    }
  };
  const prepare = (id, full = false) => {
    if (!isVideo(id)) return;
    preparer.request(id, !full);
    const channel = joined();
    if (channel && Array.isArray(channel.preparing)) {
      send({ op: 'prepare', channel: channel.id, id, full: Boolean(full) }).catch(() => {});
    }
  };
  const player = createPlayer({ send, toast, getBlob: id => getBlob(id).then(blob => {
    if (isVideo(id)) describe(id);
    return blob;
  }), prefetch, now: () => Date.now() + offset });
  const library = createLibrary({ send, toast, importAudio, cache, lookup, prepare, wheel: tracks => spin(tracks) });
  const artwork = async (element, track) => {
    const id = track?.id;
    if (isVideo(id)) {
      if (element.dataset.art === id) return;
      element.dataset.art = id;
      element.classList.add('has-cover');
      element.style.backgroundImage = 'url("https://i.ytimg.com/vi/' + id.slice(3) + '/mqdefault.jpg")';
      element.closest('.music-card')?.style.removeProperty('background-image');
      return;
    }
    const mine = joined();
    if (element.dataset.art === id && mine?.queue[mine.index] === id) return;
    element.dataset.art = id || '';
    element.style.removeProperty('background-image');
    element.classList.remove('has-cover');
    const card = element.closest('.music-card');
    card?.style.removeProperty('background-image');
    if (!isAudio(id) || mine?.queue[mine.index] !== id) return;
    try {
      const info = await tags(id, await getBlob(id));
      if (element.dataset.art !== id || !info.cover) return;
      element.classList.add('has-cover');
      element.style.backgroundImage = 'url("' + info.cover + '")';
      if (card) card.style.backgroundImage = 'linear-gradient(115deg, color-mix(in srgb, ' + info.color + ' 24%, transparent), transparent)';
    } catch { element.dataset.art = ''; }
  };
  const ui = setupMusic({ send, library, player, toast, artwork, now: () => Date.now() + offset });
  listen('youtube_progress', ({ payload: { id, phase, percent } }) => {
    const text = PHASES[phase] ? PHASES[phase] + (percent ? ' %' + percent : '') : '';
    ui.progress(id, text);
    library.progress(id, text);
  });
  // Tracks saved before their download have no name or length yet.
  async function describe(id) {
    const unnamed = () => room?.host_id === me && room?.music?.library.find(t => t.id === id && !t.duration_ms);
    if (!unnamed()) return;
    const current = epoch;
    const info = await importAudio(id).catch(() => null);
    if (info && current === epoch && unnamed()) send({ op: 'describe', title: '', artist: '', ...info }).catch(() => {});
  }
  const panel = document.querySelector('#music-modal .music-modal-head-right');
  const draw = document.createElement('button');
  draw.className = 'btn btn-outline btn-sm';
  draw.textContent = 'Sıra kimde?';
  draw.onclick = () => spin();
  panel.prepend(draw);

  let activeDraw = null;
  function clearActiveDraw() {
    if (!activeDraw) return;
    activeDraw.wheel.stop();
    activeDraw.overlay.remove();
    activeDraw = null;
  }

  function spin(tracks) {
    if (activeDraw) return;
    const channel = joined();
    if (!channel || !available()) return toast('Çark için bir kanala katıl ve oynatma yetkisi al.', true);
    const choices = tracks ? tracks.filter(t => !t.id.startsWith('sp:'))
      : room.users.filter(u => channel.members.includes(u.id));
    if (!choices.length) return toast('Çalınabilir parça yok.', true);
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop music-draw';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 540;
    overlay.append(canvas);
    document.body.append(overlay);
    const wheel = new WheelRenderer(canvas);
    wheel.setOptions(choices.map((item, i) => ({ text: item.title || item.name, color_index: i })));
    const index = Math.floor(Math.random() * choices.length);
    const winner = choices[index];
    const current = epoch;
    activeDraw = { overlay, wheel };
    wheel.spinTo({ total_options: choices.length, target_index: index, stop_offset: 0.5, extra_turns: 5, duration_ms: 3200 }, () => {
      clearActiveDraw();
      if (current !== epoch || channel.id !== joined()?.id) return;
      const action = tracks
        ? room.music.library.some(t => t.id === winner.id) ? { op: 'enqueue', id: winner.id, mode: 'play' }
          : { op: 'add', track: winner, mode: 'play' }
        : { op: 'draw', user: winner.id };
      send({ ...action, channel: channel.id }).catch(() => {});
    });
  }

  async function syncClock() {
    if (!room || room.host_id === me) return;
    const current = epoch;
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = Date.now();
      try {
        const host = await invoke('music_clock');
        if (current !== epoch) return;
        const elapsed = Date.now() - start;
        if (elapsed < best) {
          best = elapsed;
          offset = host - start - elapsed / 2;
        }
      } catch { return; }
    }
  }
  setInterval(syncClock, 30000);
  setInterval(() => { if (joined()?.playing) player.update(room, me); }, 3000);

  function reset() {
    epoch++;
    clearActiveDraw();
    offset = 0;
    room = me = reconnectChannel = null;
    preparer.reset();
    ui.reset();
  }

  function update(next, id) {
    if (!id || !next?.music) return;
    const roomChanged = Boolean(room && next.room_id !== room.room_id);
    const changed = next.room_id !== room?.room_id || next.host_id !== room?.host_id || me !== id;
    const previous = joined();
    room = next;
    me = id;
    if (roomChanged) preparer.reset();
    if (changed) {
      epoch++;
      offset = 0;
      setTimeout(syncClock, 300);
    }
    if (reconnectChannel && room.users.some(u => u.id === id)) {
      const saved = reconnectChannel;
      reconnectChannel = null;
      if (saved.room === room.room_id) {
        if (me !== room.host_id) {
          send({ op: 'join', channel: saved.channel }).catch(() => {});
          const current = epoch;
          setTimeout(async () => {
            for (const track of room?.music.library || []) {
              if (current !== epoch) return;
              if (isAudio(track.id)) await invoke('share_audio', { id: track.id, room: saved.room, restore: true }).catch(() => {});
            }
          }, 500);
        }
      }
    }
    const channel = joined();
    if (channel && !previous) ensureTools();
    if (Array.isArray(channel?.preparing)) {
      for (const entry of channel.preparing) {
        // Only new entries, so a failed download is not repeated on every room update.
        const known = previous?.id === channel.id && previous.preparing?.some(p => p.id === entry.id && p.full === entry.full);
        if (!known && isVideo(entry.id)) preparer.request(entry.id, !entry.full);
      }
    }
    draw.disabled = !channel || !available();
    if (channel?.picker && channel.picker !== previous?.picker) {
      const user = room.users.find(u => u.id === channel.picker);
      if (user) toast('Sıradaki parçayı ' + user.name + ' seçecek.');
    }
    ui.update(room, me);
  }
  return { update, reset, duck: ui.duck, disconnect() {
    const saved = joined() && { room: room.room_id, channel: joined().id };
    reset();
    reconnectChannel = saved;
  } };
}

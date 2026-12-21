import './music.css';
import { textField } from './controls.js';
import { PROFILE_LIMITS, sanitizeImageDataUrl } from './profile.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  prev: '<polygon points="19 20 9 12 19 4 19 20" fill="currentColor" stroke="none"/><line x1="5" y1="5" x2="5" y2="19"/>',
  next: '<polygon points="5 4 15 12 5 20 5 4" fill="currentColor" stroke="none"/><line x1="19" y1="5" x2="19" y2="19"/>',
  shuffle: '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
  repeat: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  repeatOne: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  volumeMute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  skipVote: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  library: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M10 10h6M10 14h4"/>',
  leave: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  up: '<polyline points="18 15 12 9 6 15"/>',
  down: '<polyline points="6 9 12 15 18 9"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
};

function makeSvg(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || ICONS.music;
  return svg;
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

function iconBtn(iconName, tip, className, onClick, size = 16) {
  const btn = el('button', `music-icon-btn ${className || ''}`.trim());
  btn.append(makeSvg(iconName, size));
  if (tip) {
    btn.dataset.tip = tip;
    btn.setAttribute('aria-label', tip);
  }
  if (onClick) btn.onclick = onClick;
  return btn;
}

function fmtMs(ms) {
  const safe = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function initialChar(name) {
  const trimmed = String(name || '').trim();
  return trimmed ? trimmed[0].toUpperCase() : '?';
}

function normalizeMusic(room) {
  const m = room?.music;
  if (!m || typeof m !== 'object') {
    return { channels: [], library: [], playlists: [], history: [], djs: [], open_controls: false };
  }
  return {
    channels: Array.isArray(m.channels) ? m.channels : [],
    library: Array.isArray(m.library) ? m.library : [],
    playlists: Array.isArray(m.playlists) ? m.playlists : [],
    history: Array.isArray(m.history) ? m.history : [],
    djs: Array.isArray(m.djs) ? m.djs : [],
    open_controls: Boolean(m.open_controls),
  };
}

function buildUserMap(room) {
  const map = new Map();
  for (const u of room?.offline_users || []) {
    if (u?.id) map.set(u.id, u);
  }
  for (const u of room?.users || []) {
    if (u?.id) map.set(u.id, u);
  }
  return map;
}

function buildTrackMap(music) {
  const map = new Map();
  for (const t of music.library) {
    if (t?.id) map.set(t.id, t);
  }
  return map;
}

function avatarNode(user, userId, isDjUser = false, sizeClass = '') {
  const chip = el('span', `music-ch-avatar ${sizeClass}${isDjUser ? ' is-dj' : ''}`.trim());
  const name = user?.name || userId || '?';
  chip.dataset.tip = isDjUser ? `${name} (DJ)` : name;
  if (user?.color) chip.style.backgroundColor = user.color;
  const safeAvatar = sanitizeImageDataUrl(user?.avatar, PROFILE_LIMITS.avatarMaxBytes);
  if (safeAvatar) {
    chip.style.backgroundImage = `url("${safeAvatar}")`;
  } else {
    chip.textContent = initialChar(name);
  }
  return chip;
}

function nextRepeatMode(mode) {
  if (mode === 'off') return 'all';
  if (mode === 'all') return 'one';
  return 'off';
}

function repeatLabel(mode) {
  if (mode === 'one') return 'Tek parça tekrarı';
  if (mode === 'all') return 'Liste tekrarı';
  return 'Tekrar kapalı';
}

function createSlider({ label, min = 0, max = 100, value = 0, compact = false, onInput, onCommit }) {
  const root = el('div', `music-slider${compact ? ' is-compact' : ''}`);
  root.tabIndex = 0;
  root.setAttribute('role', 'slider');
  root.setAttribute('aria-label', label);
  root.setAttribute('aria-valuemin', String(min));
  root.setAttribute('aria-valuemax', String(max));

  const track = el('div', 'music-slider-track');
  const fill = el('div', 'music-slider-fill');
  const thumb = el('div', 'music-slider-thumb');
  track.append(fill, thumb);
  root.append(track);

  let lo = min;
  let hi = max;
  let cur = value;
  let dragging = false;

  function render() {
    const span = hi - lo;
    const pct = span > 0 ? Math.max(0, Math.min(100, ((cur - lo) / span) * 100)) : 0;
    root.style.setProperty('--pct', `${pct}%`);
    root.setAttribute('aria-valuemin', String(lo));
    root.setAttribute('aria-valuemax', String(hi));
    root.setAttribute('aria-valuenow', String(Math.round(cur)));
  }

  function ratioFromClientX(clientX) {
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  function setFromEvent(clientX, emitCommit = false) {
    const nextVal = lo + ratioFromClientX(clientX) * (hi - lo);
    cur = nextVal;
    render();
    onInput?.(nextVal);
    if (emitCommit) onCommit?.(nextVal);
  }

  root.addEventListener('pointerdown', (e) => {
    if (root.classList.contains('is-disabled') || e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    root.setPointerCapture?.(e.pointerId);
    setFromEvent(e.clientX, false);
  });

  root.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    setFromEvent(e.clientX, false);
  });

  root.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    setFromEvent(e.clientX, true);
  });

  root.addEventListener('pointercancel', () => {
    dragging = false;
  });

  root.addEventListener('keydown', (e) => {
    if (root.classList.contains('is-disabled')) return;
    const span = hi - lo;
    const step = Math.max(span / 20, 0.01);
    let next;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(hi, cur + step);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(lo, cur - step);
    else if (e.key === 'Home') next = lo;
    else if (e.key === 'End') next = hi;
    if (next === undefined) return;
    e.preventDefault();
    cur = next;
    render();
    onInput?.(next);
    onCommit?.(next);
  });

  render();

  return {
    el: root,
    isDragging: () => dragging,
    setRange(nextMin, nextMax) {
      lo = nextMin;
      hi = Math.max(nextMin, nextMax);
      cur = Math.max(lo, Math.min(hi, cur));
      render();
    },
    setValue(nextVal) {
      if (dragging) return;
      cur = Math.max(lo, Math.min(hi, Number(nextVal) || 0));
      render();
    },
    setDisabled(disabled) {
      root.classList.toggle('is-disabled', Boolean(disabled));
      root.setAttribute('aria-disabled', String(Boolean(disabled)));
      root.tabIndex = disabled ? -1 : 0;
    },
  };
}

export function setupMusic({ send, library, player, toast, artwork, now } = {}) {
  const clockNow = typeof now === 'function' ? now : () => Date.now();
  const progressText = new Map();

  let state = {
    room: null,
    me: '',
    dialogOpen: false,
    pane: 'controls',
    selectedChannelId: null,
    creatingChannel: false,
    renamingChannelId: null,
    confirmDeleteId: null,
    confirmClear: false,
    lastVolume: 0.7,
    muted: false,
    pendingSeekMs: null,
    pendingSeekChannelId: null,
    seekingUntil: 0,
  };

  function safeNotify(msg, isError = false) {
    if (typeof toast === 'function') toast(msg, isError);
  }

  function dispatch(action) {
    if (typeof send !== 'function') return Promise.resolve();
    return Promise.resolve(send(action)).catch(() => {
      // send() already displays an error toast before rejecting.
    });
  }

  function readVolume() {
    const v = Number(player?.getVolume?.());
    if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
    return state.lastVolume;
  }

  function applyVolume(val) {
    const clamped = Math.max(0, Math.min(1, Number(val) || 0));
    if (clamped > 0) {
      state.lastVolume = clamped;
      state.muted = false;
    } else {
      state.muted = true;
    }
    player?.volume?.(clamped);
    syncVolumeSliders();
  }

  function toggleMute() {
    const cur = readVolume();
    if (cur > 0.001) {
      state.lastVolume = cur;
      state.muted = true;
      player?.volume?.(0);
    } else {
      state.muted = false;
      player?.volume?.(state.lastVolume > 0.01 ? state.lastVolume : 0.7);
    }
    syncVolumeSliders();
  }

  // --- Mount Sidebar inside .members-panel ---
  const membersPanel = document.querySelector('.members-panel');
  const sidebar = el('section', 'music-sidebar hidden');
  sidebar.setAttribute('aria-label', 'Müzik kanalları');

  const sidebarHead = el('div', 'music-sidebar-head');
  const sidebarTitle = el('span', 'music-sidebar-title');
  sidebarTitle.append(makeSvg('music', 14), el('span', '', 'Müzik'));
  const sidebarActions = el('div', 'music-sidebar-actions');
  const addChBtn = iconBtn('plus', 'Yeni müzik kanalı', 'sm music-add-ch-btn', () => {
    state.creatingChannel = !state.creatingChannel;
    renderSidebar();
    if (state.creatingChannel) sidebarCreateInput.focus();
  }, 15);
  sidebarActions.append(addChBtn);
  sidebarHead.append(sidebarTitle, sidebarActions);

  const sidebarCreateForm = document.createElement('form');
  sidebarCreateForm.className = 'music-create-form hidden';
  sidebarCreateForm.autocomplete = 'off';
  sidebarCreateForm.noValidate = true;
  const sidebarCreateInput = textField();
  sidebarCreateInput.maxLength = 32;
  sidebarCreateInput.placeholder = 'Kanal adı...';
  sidebarCreateInput.setAttribute('aria-label', 'Yeni müzik kanalı adı');
  const sidebarCreateSubmit = iconBtn('check', 'Oluştur', 'sm is-active', () => {
    submitCreate(sidebarCreateInput);
  }, 14);
  sidebarCreateForm.append(sidebarCreateInput, sidebarCreateSubmit);
  sidebarCreateForm.onsubmit = (e) => {
    e.preventDefault();
    submitCreate(sidebarCreateInput);
  };

  const sidebarList = el('div', 'music-channel-list');

  const sidebarFooter = el('div', 'music-sidebar-footer');
  const sidebarOpenBtn = el('button', 'btn btn-outline music-btn-xs');
  sidebarOpenBtn.dataset.tip = 'Müzik penceresini aç';
  sidebarOpenBtn.append(makeSvg('expand', 14), el('span', 'music-btn-label', 'Panel'));
  sidebarOpenBtn.onclick = () => openDialog('controls');

  const sidebarLibBtn = el('button', 'btn btn-primary music-btn-xs');
  sidebarLibBtn.dataset.tip = 'Müzik kütüphanesi ve çalma listeleri';
  sidebarLibBtn.append(makeSvg('library', 14), el('span', 'music-btn-label', 'Kütüphane'));
  sidebarLibBtn.onclick = () => openDialog('library');
  sidebarFooter.append(sidebarOpenBtn, sidebarLibBtn);

  sidebar.append(sidebarHead, sidebarCreateForm, sidebarList, sidebarFooter);
  if (membersPanel) membersPanel.append(sidebar);

  // --- Mount Compact Bar ---
  const compactBar = el('section', 'music-compact hidden');
  compactBar.setAttribute('aria-label', 'Çalan parça');

  const compactTop = el('div', 'music-compact-top');
  const compactBadge = el('div', 'music-compact-badge');
  compactBadge.append(makeSvg('music', 18));

  const compactInfo = el('div', 'music-compact-info');
  compactInfo.onclick = () => openDialog('controls');
  const compactTitle = el('div', 'music-compact-title', 'Parça seçilmedi');
  const compactSub = el('div', 'music-compact-sub', '');
  compactInfo.append(compactTitle, compactSub);

  const compactTools = el('div', 'music-compact-tools');
  const compactLibBtn = iconBtn('library', 'Kütüphaneye git', 'sm', () => openDialog('library'), 15);
  const compactExpandBtn = iconBtn('expand', 'Müzik panelini büyüt', 'sm', () => openDialog('controls'), 15);
  compactTools.append(compactLibBtn, compactExpandBtn);
  compactTop.append(compactBadge, compactInfo, compactTools);

  const compactSeek = createSlider({
    label: 'Parça konumu',
    min: 0,
    max: 1000,
    value: 0,
    compact: true,
    onInput: (ms) => {
      const ch = activeUserChannel();
      state.pendingSeekMs = ms;
      state.pendingSeekChannelId = ch?.id || null;
      compactTime.textContent = fmtMs(ms);
    },
    onCommit: (ms) => {
      const ch = activeUserChannel();
      if (!ch || !canControl()) return;
      state.pendingSeekMs = ms;
      state.pendingSeekChannelId = ch.id;
      state.seekingUntil = Date.now() + 900;
      dispatch({ op: 'seek', channel: ch.id, position_ms: Math.round(ms) });
    },
  });

  const compactControls = el('div', 'music-compact-controls');
  const compactTransport = el('div', 'music-compact-transport');
  const compactPrevBtn = iconBtn('prev', 'Önceki parça', 'sm', () => {
    const ch = activeUserChannel();
    if (ch) dispatch({ op: 'prev', channel: ch.id });
  }, 14);
  const compactPlayBtn = iconBtn('play', 'Oynat / Duraklat', 'is-active', () => {
    const ch = activeUserChannel();
    if (!ch) return;
    dispatch({ op: isActive(ch) ? 'pause' : 'play', channel: ch.id });
  }, 15);
  const compactNextBtn = iconBtn('next', 'Sonraki parça', 'sm', () => {
    const ch = activeUserChannel();
    if (ch) dispatch({ op: 'next', channel: ch.id });
  }, 14);
  const compactVoteBtn = el('button', 'music-vote-btn');
  compactVoteBtn.dataset.tip = 'Geçmek için oy ver';
  compactVoteBtn.append(makeSvg('skipVote', 13));
  const compactVoteLabel = el('span', '', '0');
  compactVoteBtn.append(compactVoteLabel);
  compactVoteBtn.onclick = () => {
    const ch = activeUserChannel();
    if (ch) dispatch({ op: 'vote', channel: ch.id });
  };
  compactTransport.append(compactPrevBtn, compactPlayBtn, compactNextBtn, compactVoteBtn);

  const compactRight = el('div', 'music-compact-right');
  const compactTime = el('span', 'music-compact-time', '0:00');
  const compactVolWrap = el('div', 'music-vol-wrap');
  const compactMuteBtn = iconBtn('volume', 'Ses', 'sm', toggleMute, 14);
  const compactVol = createSlider({
    label: 'Ses seviyesi',
    min: 0,
    max: 1,
    value: state.lastVolume,
    compact: true,
    onInput: applyVolume,
  });
  compactVolWrap.append(compactMuteBtn, compactVol.el);
  compactRight.append(compactTime, compactVolWrap);
  compactControls.append(compactTransport, compactRight);

  compactBar.append(compactTop, compactSeek.el, compactControls);
  document.querySelector('.side-panel').append(compactBar);

  // --- Mount Expanded Music Dialog (kept alive permanently, library mounted ONCE) ---
  const modal = el('div', 'modal-backdrop hidden');
  modal.id = 'music-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'music-modal-title');

  const card = el('div', 'modal-card music-modal-card');
  card.dataset.pane = state.pane;

  const head = el('div', 'music-modal-head');
  const headLeft = el('div', 'music-modal-head-left');
  headLeft.append(makeSvg('headphones', 22));
  const modalTitle = el('h2', '', 'Müzik Kanalları');
  modalTitle.id = 'music-modal-title';
  const modalChips = el('div', 'music-modal-chips');
  headLeft.append(modalTitle, modalChips);

  const headRight = el('div', 'music-modal-head-right');
  const openControlsBtn = el('button', 'music-toggle-pill');
  openControlsBtn.onclick = () => dispatch({ op: 'open' });
  const closeBtn = el('button', 'btn btn-outline btn-sm', 'Kapat');
  closeBtn.onclick = closeDialog;
  headRight.append(openControlsBtn, closeBtn);
  head.append(headLeft, headRight);

  const paneTabs = el('div', 'music-pane-tabs');
  const tabControlsBtn = el('button', 'active', 'Kontrol & Sıra');
  const tabLibraryBtn = el('button', '', 'Kütüphane & Listeler');
  tabControlsBtn.onclick = () => setPane('controls');
  tabLibraryBtn.onclick = () => setPane('library');
  paneTabs.append(tabControlsBtn, tabLibraryBtn);

  const modalBody = el('div', 'music-modal-body');

  // Left Column: Now Playing, Channels, Members/DJ, Queue
  const colMain = el('div', 'music-col music-col-main');
  const mainScroll = el('div', 'music-main-scroll');

  // Now Playing Card
  const npCard = el('section', 'music-card');
  const npHead = el('div', 'music-np-head');
  const npArt = el('div', 'music-np-art');
  npArt.append(makeSvg('music', 24));
  const npMeta = el('div', 'music-np-meta');
  const npTitle = el('div', 'music-np-title', 'Kanal seçilmedi');
  const npArtist = el('div', 'music-np-artist', '');
  const npExtra = el('div', 'music-np-extra', '');
  npMeta.append(npTitle, npArtist, npExtra);
  npHead.append(npArt, npMeta);

  const seekRow = el('div', 'music-seek-row');
  const seekCurLabel = el('span', 'music-time-label', '0:00');
  const dlgSeek = createSlider({
    label: 'İlerleme çubuğu',
    min: 0,
    max: 1000,
    value: 0,
    onInput: (ms) => {
      const ch = viewedChannel();
      state.pendingSeekMs = ms;
      state.pendingSeekChannelId = ch?.id || null;
      seekCurLabel.textContent = fmtMs(ms);
    },
    onCommit: (ms) => {
      const ch = viewedChannel();
      if (!ch || !canControl()) return;
      state.pendingSeekMs = ms;
      state.pendingSeekChannelId = ch.id;
      state.seekingUntil = Date.now() + 900;
      dispatch({ op: 'seek', channel: ch.id, position_ms: Math.round(ms) });
    },
  });
  const seekDurLabel = el('span', 'music-time-label', '0:00');
  seekRow.append(seekCurLabel, dlgSeek.el, seekDurLabel);

  const transportRow = el('div', 'music-transport-row');
  const transportLeft = el('div', 'music-transport-group');
  const dlgShuffleBtn = iconBtn('shuffle', 'Karıştır', '', () => {
    const ch = viewedChannel();
    if (ch) dispatch({ op: 'shuffle', channel: ch.id });
  }, 16);
  const dlgPrevBtn = iconBtn('prev', 'Önceki parça', '', () => {
    const ch = viewedChannel();
    if (ch) dispatch({ op: 'prev', channel: ch.id });
  }, 16);
  const dlgPlayBtn = iconBtn('play', 'Oynat / Duraklat', 'lg is-active', () => {
    const ch = viewedChannel();
    if (!ch) return;
    dispatch({ op: isActive(ch) ? 'pause' : 'play', channel: ch.id });
  }, 18);
  const dlgNextBtn = iconBtn('next', 'Sonraki parça', '', () => {
    const ch = viewedChannel();
    if (ch) dispatch({ op: 'next', channel: ch.id });
  }, 16);
  const dlgRepeatBtn = iconBtn('repeat', 'Tekrar modu', '', () => {
    const ch = viewedChannel();
    if (ch) dispatch({ op: 'repeat', channel: ch.id, value: nextRepeatMode(ch.repeat) });
  }, 16);
  transportLeft.append(dlgShuffleBtn, dlgPrevBtn, dlgPlayBtn, dlgNextBtn, dlgRepeatBtn);

  const transportRight = el('div', 'music-transport-group');
  const dlgVoteBtn = el('button', 'music-vote-btn');
  dlgVoteBtn.dataset.tip = 'Geçmek için oy ver';
  dlgVoteBtn.append(makeSvg('skipVote', 14));
  const dlgVoteLabel = el('span', '', 'Oy Ver 0/0');
  dlgVoteBtn.append(dlgVoteLabel);
  dlgVoteBtn.onclick = () => {
    const ch = viewedChannel();
    if (ch) dispatch({ op: 'vote', channel: ch.id });
  };
  const dlgMuteBtn = iconBtn('volume', 'Ses', 'sm', toggleMute, 15);
  const dlgVol = createSlider({
    label: 'Ses seviyesi',
    min: 0,
    max: 1,
    value: state.lastVolume,
    onInput: applyVolume,
  });
  const dlgVolWrap = el('div', 'music-vol-wrap');
  dlgVolWrap.append(dlgMuteBtn, dlgVol.el);
  transportRight.append(dlgVoteBtn, dlgVolWrap);
  transportRow.append(transportLeft, transportRight);

  const permNote = el('div', 'music-perm-note hidden', '');
  npCard.append(npHead, seekRow, transportRow, permNote);

  // Queue Card
  const queueCard = el('section', 'music-card');
  const queueHead = el('div', 'music-section-head');
  const queueTitle = el('span', 'music-section-title', 'Çalma Sırası');
  const clearQueueBtn = el('button', 'btn btn-outline music-btn-xs', 'Sırayı Temizle');
  clearQueueBtn.onclick = () => {
    const ch = viewedChannel();
    if (!ch || !canControl()) return;
    if (!state.confirmClear) {
      state.confirmClear = true;
      renderDialogQueue();
      setTimeout(() => {
        if (state.confirmClear) {
          state.confirmClear = false;
          renderDialogQueue();
        }
      }, 3000);
      return;
    }
    state.confirmClear = false;
    dispatch({ op: 'clear', channel: ch.id });
  };
  queueHead.append(queueTitle, clearQueueBtn);
  const queueList = el('ul', 'music-queue-list');
  queueCard.append(queueHead, queueList);

  // Channels & Members Card
  const channelsCard = el('section', 'music-card');
  const chHead = el('div', 'music-section-head');
  chHead.append(el('span', 'music-section-title', 'Kanallar'));
  const dlgCreateForm = document.createElement('form');
  dlgCreateForm.className = 'music-inline-form';
  dlgCreateForm.autocomplete = 'off';
  dlgCreateForm.noValidate = true;
  const dlgCreateInput = textField();
  dlgCreateInput.maxLength = 32;
  dlgCreateInput.placeholder = 'Yeni kanal adı...';
  dlgCreateInput.setAttribute('aria-label', 'Yeni müzik kanalı adı');
  const dlgCreateBtn = el('button', 'btn btn-primary music-btn-xs', 'Ekle');
  dlgCreateBtn.type = 'submit';
  dlgCreateForm.append(dlgCreateInput, dlgCreateBtn);
  dlgCreateForm.onsubmit = (e) => {
    e.preventDefault();
    submitCreate(dlgCreateInput);
  };
  chHead.append(dlgCreateForm);
  const dlgChannelList = el('div', 'music-dlg-channels');
  const dlgMembersTitle = el('span', 'music-section-title', 'Dinleyiciler ve DJ yetkileri');
  const dlgMemberPills = el('div', 'music-member-pills');
  channelsCard.append(chHead, dlgChannelList, dlgMembersTitle, dlgMemberPills);

  mainScroll.append(npCard, queueCard, channelsCard);
  colMain.append(mainScroll);

  // Right Column: Persistent Library Mount
  const colLibrary = el('div', 'music-col music-col-library');
  const libHead = el('div', 'music-library-head');
  const libTitle = el('h3');
  libTitle.append(makeSvg('library', 16), el('span', '', 'Müzik Kütüphanesi'));
  libHead.append(libTitle);
  const libraryMount = el('div', 'music-library-mount');
  libraryMount.id = 'music-library-mount';
  colLibrary.append(libHead, libraryMount);

  modalBody.append(colMain, colLibrary);
  card.append(head, paneTabs, modalBody);
  modal.append(card);
  document.body.append(modal);

  modal.addEventListener('mousedown', (e) => {
    if (e.target === modal) closeDialog();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.dialogOpen) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeDialog();
    }
  });

  // Mount library ONCE and keep its DOM alive
  if (typeof library?.mount === 'function') {
    library.mount(libraryMount);
  }

  // --- Helpers reading current state ---
  function musicData() {
    return normalizeMusic(state.room);
  }

  function isHost() {
    return Boolean(state.room && state.me && state.room.host_id === state.me);
  }

  function isDj(userId = state.me) {
    return Boolean(userId && musicData().djs.includes(userId));
  }

  function canControl() {
    if (!state.room || !state.me) return false;
    return isHost() || isDj(state.me) || musicData().open_controls;
  }

  function activeUserChannel() {
    if (!state.me) return null;
    return musicData().channels.find((ch) => Array.isArray(ch.members) && ch.members.includes(state.me)) || null;
  }

  function viewedChannel() {
    const channels = musicData().channels;
    if (!channels.length) return null;
    if (state.selectedChannelId) {
      const found = channels.find((ch) => ch.id === state.selectedChannelId);
      if (found) return found;
    }
    return activeUserChannel() || channels[0];
  }

  function currentTrack(ch, trackMap) {
    if (!ch || !Array.isArray(ch.queue) || !ch.queue.length) return null;
    const idx = Number(ch.index) || 0;
    const tid = ch.queue[idx];
    return tid ? trackMap.get(tid) || { id: tid, title: tid, artist: '', duration_ms: 0 } : null;
  }

  function isActive(ch) {
    return Boolean(ch && (ch.playing || ch.waiting));
  }

  function readyCounts(ch) {
    const ready = Array.isArray(ch?.ready) ? ch.ready.length : 0;
    const members = Array.isArray(ch?.members) ? ch.members.length : 0;
    const unavailable = Array.isArray(ch?.unavailable) ? ch.unavailable.length : 0;
    return { ready, total: Math.max(0, members - unavailable) };
  }

  function waitingStatus(ch) {
    const { ready, total } = readyCounts(ch);
    return `Hazırlanıyor · ${ready}/${total} kişi hazır`;
  }

  function playerStatus() {
    return typeof player?.status === 'function' ? player.status() : 'idle';
  }

  function statusNote(ch, track) {
    if (!ch || !track) return '';
    const joined = activeUserChannel();
    const isJoined = Boolean(joined && joined.id === ch.id);
    const ownText = isJoined ? (progressText.get(track.id) || '') : '';
    const st = isJoined ? playerStatus() : 'idle';
    if (ch.waiting) {
      const wait = waitingStatus(ch);
      if (ownText) return `${ownText} · ${wait}`;
      if (st === 'failed') return `Parça açılamadı · ${wait}`;
      return wait;
    }
    if (!isJoined) return '';
    if (ownText) return ownText;
    if (st === 'loading') return 'Hazırlanıyor…';
    if (st === 'failed') return 'Parça açılamadı';
    return '';
  }

  function compactSubText(ch, track) {
    const note = statusNote(ch, track);
    if (note) return note;
    return track
      ? `${ch.name}${track.artist ? ' · ' + track.artist : ''}`
      : `${ch.name} · Kütüphaneden parça ekle`;
  }

  function npArtistText(ch, track) {
    const note = statusNote(ch, track);
    if (note) return note;
    return track
      ? track.artist || ''
      : (ch ? 'Sağdaki kütüphaneden parça ekleyebilirsin.' : 'Bir müzik kanalı oluştur veya katıl.');
  }

  function syncStatusText() {
    if (!state.room) return;
    const trackMap = buildTrackMap(musicData());

    const active = activeUserChannel();
    if (active) {
      const tr = currentTrack(active, trackMap);
      const next = compactSubText(active, tr);
      if (compactSub.textContent !== next) compactSub.textContent = next;
    }

    if (state.dialogOpen) {
      const viewed = viewedChannel();
      const tr = currentTrack(viewed, trackMap);
      const next = npArtistText(viewed, tr);
      if (npArtist.textContent !== next) npArtist.textContent = next;
    }
  }

  function computePositionMs(ch, track) {
    if (!ch) return 0;
    if (ch.waiting) return Math.max(0, Number(ch.position_ms) || 0);
    if (
      state.pendingSeekMs !== null &&
      state.pendingSeekChannelId === ch.id &&
      Date.now() < state.seekingUntil
    ) {
      return state.pendingSeekMs;
    }
    const mine = activeUserChannel();
    if (mine && mine.id === ch.id && typeof player?.position === 'function') {
      const pSec = Number(player.position());
      if (Number.isFinite(pSec) && pSec >= 0) {
        const pMs = pSec * 1000;
        const dur = Number(track?.duration_ms) || 0;
        return dur > 0 ? Math.min(dur, pMs) : pMs;
      }
    }
    const base = Number(ch.position_ms) || 0;
    const updated = Number(ch.updated_ms) || 0;
    const elapsed = ch.playing && updated > 0 ? Math.max(0, clockNow() - updated) : 0;
    const raw = base + elapsed;
    const dur = Number(track?.duration_ms) || 0;
    return dur > 0 ? Math.min(dur, raw) : raw;
  }

  function votesNeeded(ch) {
    const count = Array.isArray(ch?.members) ? ch.members.length : 0;
    return Math.max(1, Math.floor(count / 2) + 1);
  }

  function submitCreate(inputEl) {
    const name = inputEl.value.trim();
    if (!name) {
      safeNotify('Lütfen bir kanal adı yaz.', true);
      return;
    }
    inputEl.value = '';
    state.creatingChannel = false;
    dispatch({ op: 'create', name });
    renderSidebar();
  }

  function setPane(pane) {
    state.pane = pane === 'library' ? 'library' : 'controls';
    card.dataset.pane = state.pane;
    tabControlsBtn.classList.toggle('active', state.pane === 'controls');
    tabLibraryBtn.classList.toggle('active', state.pane === 'library');
  }

  function openDialog(pane = 'controls') {
    if (!state.room) return;
    state.dialogOpen = true;
    const joined = activeUserChannel();
    if (joined && !state.selectedChannelId) state.selectedChannelId = joined.id;
    setPane(pane);
    modal.classList.remove('hidden');
    renderDialog();
    if (pane === 'library') {
      libraryMount.scrollTop = 0;
    }
  }

  function closeDialog() {
    state.dialogOpen = false;
    state.renamingChannelId = null;
    state.confirmDeleteId = null;
    state.confirmClear = false;
    modal.classList.add('hidden');
  }

  function syncVolumeSliders() {
    const vol = readVolume();
    const isMuted = vol <= 0.001;
    compactVol.setValue(vol);
    dlgVol.setValue(vol);
    const iconName = isMuted ? 'volumeMute' : 'volume';
    compactMuteBtn.replaceChildren(makeSvg(iconName, 14));
    dlgMuteBtn.replaceChildren(makeSvg(iconName, 15));
    const tip = isMuted ? 'Sesi aç' : `Ses: %${Math.round(vol * 100)}`;
    compactMuteBtn.dataset.tip = tip;
    dlgMuteBtn.dataset.tip = tip;
  }

  // --- Rendering ---
  function renderSidebar() {
    if (!state.room) {
      sidebar.classList.add('hidden');
      return;
    }
    sidebar.classList.remove('hidden');
    const music = musicData();
    const userMap = buildUserMap(state.room);
    const trackMap = buildTrackMap(music);

    addChBtn.hidden = dlgCreateForm.hidden = !(isHost() || isDj());
    sidebarCreateForm.classList.toggle('hidden', !state.creatingChannel);
    sidebarList.replaceChildren();

    if (!music.channels.length) {
      sidebarList.append(el('div', 'music-empty-hint', 'Henüz müzik kanalı yok.'));
      return;
    }

    for (const ch of music.channels) {
      const members = Array.isArray(ch.members) ? ch.members : [];
      const joined = members.includes(state.me);
      const track = currentTrack(ch, trackMap);

      const item = el('div', `music-ch-item${joined ? ' is-joined' : ''}${ch.playing && track ? ' is-playing' : ''}`);
      const row = el('div', 'music-ch-row');

      const btn = el('button', 'music-ch-btn');
      btn.dataset.tip = joined
        ? `${ch.name} — Paneli aç`
        : `${ch.name} kanalına katıl`;
      btn.append(
        makeSvg(joined ? 'headphones' : 'music', 14),
        el('span', 'music-ch-name', ch.name),
        el('span', 'music-ch-count', String(members.length))
      );
      btn.onclick = () => {
        state.selectedChannelId = ch.id;
        if (joined) {
          openDialog('controls');
        } else {
          dispatch({ op: 'join', channel: ch.id });
        }
      };
      row.append(btn);

      if (joined) {
        row.append(iconBtn('leave', 'Kanaldan ayrıl', 'sm is-danger music-ch-leave-btn', () => {
          dispatch({ op: 'leave', channel: ch.id });
        }, 13));
      }
      item.append(row);

      if (track) {
        const prefix = ch.waiting ? 'Hazırlanıyor · ' : (ch.playing ? '▶ ' : '');
        item.append(el('div', 'music-ch-now', `${prefix}${track.title}`));
      }

      if (members.length) {
        const avRow = el('div', 'music-ch-members');
        for (const uid of members) {
          avRow.append(avatarNode(userMap.get(uid), uid, isDj(uid)));
        }
        item.append(avRow);
      }

      sidebarList.append(item);
    }
  }

  function renderCompact() {
    const ch = activeUserChannel();
    if (!state.room || !ch) {
      compactBar.classList.add('hidden');
      return;
    }
    compactBar.classList.remove('hidden');

    const music = musicData();
    const trackMap = buildTrackMap(music);
    const track = currentTrack(ch, trackMap);
    const allowed = canControl();
    const votes = Array.isArray(ch.votes) ? ch.votes : [];
    const voted = votes.includes(state.me);
    const needed = votesNeeded(ch);

    artwork?.(compactBadge, track);
    compactBadge.classList.toggle('is-playing', Boolean(ch.playing && track));
    compactTitle.textContent = track ? track.title : 'Sıra boş';
    compactSub.textContent = compactSubText(ch, track);

    compactPlayBtn.replaceChildren(makeSvg(isActive(ch) ? 'pause' : 'play', 15));
    compactPlayBtn.dataset.tip = isActive(ch) ? 'Duraklat' : 'Oynat';
    compactPlayBtn.disabled = !allowed || !track;
    compactPrevBtn.disabled = !allowed || !ch.queue?.length;
    compactNextBtn.disabled = !allowed || !ch.queue?.length;

    compactVoteBtn.classList.toggle('is-voted', voted);
    compactVoteBtn.disabled = !track;
    compactVoteLabel.textContent = `${votes.length}/${needed}`;
    compactVoteBtn.dataset.tip = voted ? 'Oyu geri al' : `Geçmek için oy ver (${votes.length}/${needed})`;

    const dur = Number(track?.duration_ms) || 0;
    compactSeek.setRange(0, dur > 0 ? dur : 1000);
    compactSeek.setDisabled(!allowed || !track || dur <= 0);

    syncVolumeSliders();
    updateProgressTick();
  }

  function renderDialogChannels() {
    const music = musicData();
    const userMap = buildUserMap(state.room);
    const current = viewedChannel();
    const host = isHost();
    const allowed = canControl();

    dlgChannelList.replaceChildren();
    if (!music.channels.length) {
      dlgChannelList.append(el('div', 'music-empty-hint', 'Henüz kanal yok. Yukarıdan oluşturabilirsin.'));
    }

    for (const ch of music.channels) {
      const members = Array.isArray(ch.members) ? ch.members : [];
      const joined = members.includes(state.me);
      const selected = current && current.id === ch.id;

      const row = el('div', `music-dlg-ch-row${selected ? ' is-selected' : ''}${joined ? ' is-joined' : ''}`);

      if (state.renamingChannelId === ch.id) {
        const form = document.createElement('form');
        form.className = 'music-inline-form';
        form.autocomplete = 'off';
        form.noValidate = true;
        const input = textField();
        input.maxLength = 32;
        input.value = ch.name;
        input.setAttribute('aria-label', 'Yeni kanal adı');
        const save = iconBtn('check', 'Kaydet', 'sm is-active', () => {
          const val = input.value.trim();
          state.renamingChannelId = null;
          if (val && val !== ch.name) dispatch({ op: 'rename', channel: ch.id, name: val });
          renderDialogChannels();
        }, 14);
        const cancel = iconBtn('close', 'İptal', 'sm', () => {
          state.renamingChannelId = null;
          renderDialogChannels();
        }, 14);
        form.append(input, save, cancel);
        form.onsubmit = (e) => {
          e.preventDefault();
          save.click();
        };
        row.append(form);
        dlgChannelList.append(row);
        setTimeout(() => { input.focus(); input.select(); }, 0);
        continue;
      }

      const selBtn = el('button', 'music-dlg-ch-select');
      selBtn.append(
        makeSvg(joined ? 'headphones' : 'music', 15),
        el('span', 'music-dlg-ch-name', ch.name),
        el('span', 'music-ch-count', String(members.length))
      );
      selBtn.onclick = () => {
        state.selectedChannelId = ch.id;
        state.confirmClear = false;
        renderDialog();
      };
      row.append(selBtn);

      const actions = el('div', 'music-dlg-ch-actions');
      if (joined) {
        const leaveBtn = el('button', 'btn btn-danger music-btn-xs', 'Ayrıl');
        leaveBtn.onclick = () => dispatch({ op: 'leave', channel: ch.id });
        actions.append(leaveBtn);
      } else {
        const joinBtn = el('button', 'btn btn-green music-btn-xs', 'Katıl');
        joinBtn.onclick = () => {
          state.selectedChannelId = ch.id;
          dispatch({ op: 'join', channel: ch.id });
        };
        actions.append(joinBtn);
      }

      if (host || isDj()) {
        actions.append(iconBtn('edit', 'Yeniden adlandır', 'sm', () => {
          state.renamingChannelId = ch.id;
          renderDialogChannels();
        }, 13));
        const delConfirm = state.confirmDeleteId === ch.id;
        actions.append(iconBtn(
          delConfirm ? 'check' : 'trash',
          delConfirm ? 'Silmeyi onayla' : 'Kanalı sil',
          `sm is-danger${delConfirm ? ' is-active' : ''}`,
          () => {
            if (!delConfirm) {
              state.confirmDeleteId = ch.id;
              renderDialogChannels();
              setTimeout(() => {
                if (state.confirmDeleteId === ch.id) {
                  state.confirmDeleteId = null;
                  renderDialogChannels();
                }
              }, 3000);
              return;
            }
            state.confirmDeleteId = null;
            dispatch({ op: 'delete', channel: ch.id });
          },
          13
        ));
      }
      row.append(actions);
      dlgChannelList.append(row);
    }

    // Room members with DJ toggle (host)
    dlgMemberPills.replaceChildren();
    const roomUsers = Array.isArray(state.room?.users) ? state.room.users : [];
    for (const u of roomUsers) {
      const userIsHost = u.id === state.room.host_id;
      const userIsDj = isDj(u.id);
      const chip = el('div', `music-member-chip${userIsDj ? ' is-dj' : ''}`);
      chip.append(avatarNode(userMap.get(u.id), u.id, userIsDj));
      chip.append(el('span', '', userIsHost ? `${u.name} ★` : u.name));
      if (host && !userIsHost) {
        const djBtn = el('button', userIsDj ? 'is-on' : '', userIsDj ? 'DJ' : '+DJ');
        djBtn.dataset.tip = userIsDj ? 'DJ yetkisini al' : 'DJ yetkisi ver';
        djBtn.onclick = () => dispatch({ op: 'dj', user: u.id });
        chip.append(djBtn);
      } else if (userIsDj && !userIsHost) {
        chip.append(el('span', 'music-chip is-gold', 'DJ'));
      }
      dlgMemberPills.append(chip);
    }
  }

  function renderDialogQueue() {
    const ch = viewedChannel();
    const music = musicData();
    const trackMap = buildTrackMap(music);
    const userMap = buildUserMap(state.room);
    const allowed = canControl();
    const queue = Array.isArray(ch?.queue) ? ch.queue : [];

    queueTitle.textContent = `Çalma Sırası (${queue.length})`;
    clearQueueBtn.classList.toggle('hidden', !allowed || !queue.length);
    clearQueueBtn.textContent = state.confirmClear ? 'Emin misin?' : 'Sırayı Temizle';
    clearQueueBtn.classList.toggle('btn-danger', state.confirmClear);
    clearQueueBtn.classList.toggle('btn-outline', !state.confirmClear);

    queueList.replaceChildren();
    if (!ch) {
      queueList.append(el('div', 'music-empty-hint', 'Sırayı görmek için bir kanal seç.'));
      return;
    }
    if (!queue.length) {
      queueList.append(el('div', 'music-empty-hint', 'Sıra boş. Sağdaki kütüphaneden parça veya çalma listesi ekle.'));
      return;
    }

    const curIdx = Number(ch.index) || 0;
    queue.forEach((tid, idx) => {
      const track = trackMap.get(tid) || { id: tid, title: tid, artist: '', duration_ms: 0, added_by: '' };
      const isCur = idx === curIdx;
      const item = el('li', `music-queue-item${isCur ? ' is-current' : ''}`);
      const idxEl = el('span', 'music-queue-idx', isCur && ch.playing ? '▶' : String(idx + 1));

      const playBtn = el('button', 'music-queue-play');
      playBtn.disabled = !allowed;
      playBtn.dataset.tip = allowed ? 'Bu parçayı çal' : track.title;
      playBtn.append(el('span', 'music-queue-title', track.title));
      const addedBy = track.added_by ? userMap.get(track.added_by)?.name || '' : '';
      const subParts = [track.artist, addedBy ? `Ekleyen: ${addedBy}` : ''].filter(Boolean);
      if (subParts.length) playBtn.append(el('span', 'music-queue-meta', subParts.join(' · ')));
      playBtn.onclick = () => {
        if (allowed) dispatch({ op: 'play', channel: ch.id, index: idx });
      };

      const durEl = el('span', 'music-queue-dur', track.duration_ms ? fmtMs(track.duration_ms) : '--:--');
      item.append(idxEl, playBtn, durEl);

      if (allowed) {
        const actions = el('div', 'music-queue-actions');
        const upBtn = iconBtn('up', 'Yukarı taşı', 'sm', () => {
          dispatch({ op: 'move', channel: ch.id, index: idx, to: idx - 1 });
        }, 13);
        upBtn.disabled = idx === 0;
        const downBtn = iconBtn('down', 'Aşağı taşı', 'sm', () => {
          dispatch({ op: 'move', channel: ch.id, index: idx, to: idx + 1 });
        }, 13);
        downBtn.disabled = idx === queue.length - 1;
        const remBtn = iconBtn('trash', 'Sıradan çıkar', 'sm is-danger', () => {
          dispatch({ op: 'remove', channel: ch.id, index: idx });
        }, 13);
        actions.append(upBtn, downBtn, remBtn);
        item.append(actions);
      }

      queueList.append(item);
    });
  }

  function renderDialog() {
    if (!state.dialogOpen || !state.room) return;
    const music = musicData();
    const ch = viewedChannel();
    const trackMap = buildTrackMap(music);
    const userMap = buildUserMap(state.room);
    const track = currentTrack(ch, trackMap);
    const host = isHost();
    const allowed = canControl();
    const joined = Boolean(ch && Array.isArray(ch.members) && ch.members.includes(state.me));
    const votes = Array.isArray(ch?.votes) ? ch.votes : [];
    const voted = votes.includes(state.me);
    const needed = votesNeeded(ch);

    modalTitle.textContent = ch ? ch.name : 'Müzik Kanalları';
    modalChips.replaceChildren();
    if (ch) {
      const statusLabel = ch.waiting ? 'Hazırlanıyor' : (ch.playing ? 'Çalıyor' : 'Duraklatıldı');
      const statusCls = `music-chip${ch.playing ? ' is-accent' : (ch.waiting ? ' is-gold' : '')}`;
      modalChips.append(el('span', statusCls, statusLabel));
      modalChips.append(el('span', 'music-chip', `${(ch.members || []).length} dinleyici`));
    }
    if (ch?.picker) modalChips.append(el('span', 'music-chip is-gold', 'Sıra ' + (userMap.get(ch.picker)?.name || 'dinleyici') + ' adlı üyede'));
    if (isHost()) modalChips.append(el('span', 'music-chip is-gold', 'Kurucu'));
    else if (isDj()) modalChips.append(el('span', 'music-chip is-gold', 'DJ'));

    openControlsBtn.replaceChildren(
      makeSvg(music.open_controls ? 'unlock' : 'lock', 13),
      el('span', '', music.open_controls ? 'Herkes Kontrol Edebilir' : 'Sadece DJ / Kurucu')
    );
    openControlsBtn.classList.toggle('is-on', music.open_controls);
    openControlsBtn.disabled = !host;
    openControlsBtn.dataset.tip = host
      ? 'Açık kontrol modunu değiştir'
      : 'Bu ayarı sadece oda kurucusu değiştirebilir';

    artwork?.(npArt, track);
    npArt.classList.toggle('is-playing', Boolean(ch?.playing && track));
    npTitle.textContent = track ? track.title : (ch ? 'Sıra boş' : 'Kanal seçilmedi');
    npArtist.textContent = npArtistText(ch, track);
    if (track?.added_by) {
      const adder = userMap.get(track.added_by)?.name || '';
      npExtra.textContent = adder ? `Ekleyen: ${adder}` : '';
    } else {
      npExtra.textContent = '';
    }

    const dur = Number(track?.duration_ms) || 0;
    dlgSeek.setRange(0, dur > 0 ? dur : 1000);
    dlgSeek.setDisabled(!allowed || !track || dur <= 0);
    seekDurLabel.textContent = dur > 0 ? fmtMs(dur) : '--:--';

    dlgShuffleBtn.classList.toggle('is-active', Boolean(ch?.shuffle));
    dlgShuffleBtn.dataset.tip = ch?.shuffle ? 'Karıştırma açık' : 'Karıştırma kapalı';
    dlgShuffleBtn.disabled = !allowed || !ch;

    const rep = ch?.repeat || 'off';
    dlgRepeatBtn.replaceChildren(makeSvg(rep === 'one' ? 'repeatOne' : 'repeat', 16));
    dlgRepeatBtn.classList.toggle('is-active', rep !== 'off');
    dlgRepeatBtn.dataset.tip = repeatLabel(rep);
    dlgRepeatBtn.disabled = !allowed || !ch;

    dlgPlayBtn.replaceChildren(makeSvg(isActive(ch) ? 'pause' : 'play', 18));
    dlgPlayBtn.dataset.tip = isActive(ch) ? 'Duraklat' : 'Oynat';
    dlgPlayBtn.disabled = !allowed || !track;
    dlgPrevBtn.disabled = !allowed || !ch?.queue?.length;
    dlgNextBtn.disabled = !allowed || !ch?.queue?.length;

    dlgVoteBtn.classList.toggle('is-voted', voted);
    dlgVoteBtn.disabled = !joined || !track;
    dlgVoteLabel.textContent = `${voted ? 'Oylandı' : 'Geç Oyu'} ${votes.length}/${needed}`;

    if (ch && !allowed) {
      permNote.textContent = joined
        ? 'Kontroller şu an kurucu ve DJ\'lere ait. Parçayı geçmek için oy verebilirsin.'
        : 'Oy vermek için kanala katıl. Kontroller kurucu ve DJ\'lere ait.';
      permNote.classList.remove('hidden');
    } else {
      permNote.classList.add('hidden');
    }

    syncVolumeSliders();
    renderDialogQueue();
    renderDialogChannels();
    updateProgressTick();
  }

  function updateProgressTick() {
    if (!state.room) return;
    syncStatusText();
    const trackMap = buildTrackMap(musicData());

    const active = activeUserChannel();
    if (active) {
      const tr = currentTrack(active, trackMap);
      const pos = computePositionMs(active, tr);
      if (!compactSeek.isDragging()) compactSeek.setValue(pos);
      compactTime.textContent = fmtMs(pos);
    }

    if (state.dialogOpen) {
      const viewed = viewedChannel();
      if (viewed) {
        const tr = currentTrack(viewed, trackMap);
        const pos = computePositionMs(viewed, tr);
        if (!dlgSeek.isDragging()) dlgSeek.setValue(pos);
        seekCurLabel.textContent = fmtMs(pos);
      } else {
        seekCurLabel.textContent = '0:00';
      }
    }
  }

  setInterval(updateProgressTick, 250);

  function update(room, me) {
    state.room = room || null;
    if (typeof me === 'string') state.me = me;

    const channels = musicData().channels;
    if (state.selectedChannelId && !channels.some((c) => c.id === state.selectedChannelId)) {
      state.selectedChannelId = null;
    }

    player?.update?.(room, state.me);
    library?.update?.(room, state.me);

    renderSidebar();
    renderCompact();
    if (state.dialogOpen) renderDialog();
  }

  function progress(trackId, text) {
    if (!trackId) return;
    const msg = typeof text === 'string' ? text.trim() : '';
    if (msg) progressText.set(trackId, msg);
    else progressText.delete(trackId);
    syncStatusText();
  }

  function reset() {
    progressText.clear();
    state.room = null;
    state.me = '';
    state.selectedChannelId = null;
    state.creatingChannel = false;
    state.renamingChannelId = null;
    state.confirmDeleteId = null;
    state.confirmClear = false;
    state.pendingSeekMs = null;
    state.pendingSeekChannelId = null;
    state.seekingUntil = 0;
    closeDialog();
    sidebar.classList.add('hidden');
    compactBar.classList.add('hidden');
    player?.reset?.();
    library?.reset?.();
  }

  function duck() {
    player?.duck?.();
  }


  return { update, reset, duck, progress };
}

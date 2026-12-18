import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isMuted, playWin, toggleMute } from './audio.js';
import {
  clampProgressPercent,
  formatBytes,
  formatProgressLabel,
  formatUpdateSummary,
  shouldAutoCheck,
} from './updater.js';
import {
  applyThemeToDocument,
  BORDER_WIDTH_PRESETS,
  CUSTOM_COLOR_FIELDS,
  FONT_PRESETS,
  FONT_SIZE_PRESETS,
  getDefaultThemePrefs,
  loadThemePrefs,
  RADIUS_PRESETS,
  saveThemePrefs,
  THEME_PRESETS,
} from './theme.js';
import { launchConfetti, SLICE_COLORS, USER_COLORS, WheelRenderer } from './wheel.js';

const $ = (id) => document.getElementById(id);

const els = {
  toast: $('toast'),
  confettiCanvas: $('confetti-canvas'),
  lobbyView: $('lobby-view'),
  roomView: $('room-view'),
  lobbyMuteBtn: $('lobby-mute-btn'),
  roomMuteBtn: $('room-mute-btn'),
  profileName: $('profile-name'),
  profileColors: $('profile-colors'),
  hostRoomName: $('host-room-name'),
  hostPort: $('host-port'),
  radminBadge: $('radmin-badge'),
  hostIpDisplay: $('host-ip-display'),
  ipSelect: $('ip-select'),
  copyHostIpBtn: $('copy-host-ip-btn'),
  refreshIpBtn: $('refresh-ip-btn'),
  createRoomBtn: $('create-room-btn'),
  joinIp: $('join-ip'),
  joinPort: $('join-port'),
  joinRoomBtn: $('join-room-btn'),
  scanRoomsBtn: $('scan-rooms-btn'),
  discoveredRooms: $('discovered-rooms'),
  roomTitle: $('room-title'),
  roomIpText: $('room-ip-text'),
  roomCopyIpBtn: $('room-copy-ip-btn'),
  roomUsers: $('room-users'),
  leaveRoomBtn: $('leave-room-btn'),
  wheelCanvas: $('wheel-canvas'),
  wheelPointer: $('wheel-pointer'),
  wheelCenterBtn: $('wheel-center-btn'),
  spinBtn: $('spin-btn'),
  eliminationToggle: $('elimination-toggle'),
  spinStatusBar: $('spin-status-bar'),
  optionsCount: $('options-count'),
  historyCount: $('history-count'),
  optionsSummary: $('options-summary'),
  addOptionForm: $('add-option-form'),
  optionInput: $('option-input'),
  clearOptionsBtn: $('clear-options-btn'),
  optionsList: $('options-list'),
  saveListForm: $('save-list-form'),
  listNameInput: $('list-name-input'),
  savedListsContainer: $('saved-lists-container'),
  clearHistoryBtn: $('clear-history-btn'),
  historyList: $('history-list'),
  winnerModal: $('winner-modal'),
  winnerColorBar: $('winner-color-bar'),
  winnerText: $('winner-text'),
  winnerAuthor: $('winner-author'),
  winnerSpinner: $('winner-spinner'),
  winnerEliminatedNote: $('winner-eliminated-note'),
  winnerEliminateBtn: $('winner-eliminate-btn'),
  winnerRespinBtn: $('winner-respin-btn'),
  winnerCloseBtn: $('winner-close-btn'),
  appVersion: $('app-version'),
  checkUpdateBtn: $('check-update-btn'),
  roomUpdateBtn: $('room-update-btn'),
  updateModal: $('update-modal'),
  updateVersionTitle: $('update-version-title'),
  updateSizeChip: $('update-size-chip'),
  updateVerifyChip: $('update-verify-chip'),
  updateNotes: $('update-notes'),
  updateProgressWrap: $('update-progress-wrap'),
  updateProgressFill: $('update-progress-fill'),
  updateProgressText: $('update-progress-text'),
  updateInstallBtn: $('update-install-btn'),
  updateCloseBtn: $('update-close-btn'),
  lobbyThemeBtn: $('lobby-theme-btn'),
  roomThemeBtn: $('room-theme-btn'),
  themeModal: $('theme-modal'),
  themeCloseBtn: $('theme-close-btn'),
  themeDoneBtn: $('theme-done-btn'),
  themeResetBtn: $('theme-reset-btn'),
  themeClearOverridesBtn: $('theme-clear-overrides-btn'),
  themePresetGrid: $('theme-preset-grid'),
  themeFontSelect: $('theme-font-select'),
  themeSizeGroup: $('theme-size-group'),
  themeRadiusGroup: $('theme-radius-group'),
  themeBorderGroup: $('theme-border-group'),
  themeColorGrid: $('theme-color-grid'),
};

const appState = {
  userName: localStorage.getItem('ennroll_name') || '',
  userColor: localStorage.getItem('ennroll_color') || USER_COLORS[0],
  lastJoinIp: localStorage.getItem('ennroll_join_ip') || '',
  lastJoinPort: localStorage.getItem('ennroll_join_port') || '45454',
  networkIps: [],
  selectedIp: '',
  isHost: false,
  roomIpForCopy: '',
  roomState: null,
  savedLists: [],
  editingOptionId: null,
  activeSpin: null,
  lastSpinResult: null,
  localSpinAnimating: false,
  availableUpdate: null,
  isCheckingUpdate: false,
  isDownloadingUpdate: false,
  themePrefs: loadThemePrefs(),
};

const wheel = new WheelRenderer(els.wheelCanvas, els.wheelPointer);
let toastTimer = null;

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2800);
}

function updateMuteButtons() {
  const label = isMuted() ? 'Ses Kapalı' : 'Ses Açık';
  els.lobbyMuteBtn.textContent = label;
  els.roomMuteBtn.textContent = label;
}

function saveProfilePrefs() {
  appState.userName = els.profileName.value.trim();
  localStorage.setItem('ennroll_name', appState.userName);
  localStorage.setItem('ennroll_color', appState.userColor);
}

function renderColorSwatches() {
  els.profileColors.innerHTML = '';
  USER_COLORS.forEach((color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (appState.userColor === color ? ' selected' : '');
    btn.style.background = color;
    btn.title = color;
    btn.addEventListener('click', () => {
      appState.userColor = color;
      localStorage.setItem('ennroll_color', color);
      renderColorSwatches();
    });
    els.profileColors.appendChild(btn);
  });
}

async function copyText(text, successMsg = 'Kopyalandı') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast('Kopyalanamadı', true);
  }
}

async function refreshNetworkIps() {
  try {
    const info = await invoke('get_network_ips');
    appState.networkIps = info.all_ips || [];
    if (info.radmin_ip) {
      appState.selectedIp = info.radmin_ip;
      els.radminBadge.textContent = 'Hazır';
      els.radminBadge.className = 'badge badge-ok';
    } else if (appState.networkIps.length > 0) {
      appState.selectedIp = appState.networkIps[0].ip;
      els.radminBadge.textContent = 'Radmin Bulunamadı';
      els.radminBadge.className = 'badge badge-warn';
    } else {
      appState.selectedIp = '';
      els.radminBadge.textContent = 'IP Yok';
      els.radminBadge.className = 'badge badge-warn';
    }
    els.hostIpDisplay.textContent = appState.selectedIp || '-';

    if (appState.networkIps.length > 1) {
      els.ipSelect.innerHTML = '';
      appState.networkIps.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.ip;
        opt.textContent = `${item.ip} — ${item.label}`;
        if (item.ip === appState.selectedIp) opt.selected = true;
        els.ipSelect.appendChild(opt);
      });
      els.ipSelect.classList.remove('hidden');
    } else {
      els.ipSelect.classList.add('hidden');
    }
  } catch (err) {
    showToast(String(err), true);
  }
}

function renderDiscoveredRooms(rooms) {
  els.discoveredRooms.innerHTML = '';
  if (!rooms || rooms.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = 'Henüz oda bulunmadı.';
    els.discoveredRooms.appendChild(empty);
    return;
  }

  rooms.forEach((room) => {
    const item = document.createElement('div');
    item.className = 'discovered-item';

    const info = document.createElement('div');
    info.className = 'discovered-info';

    const name = document.createElement('div');
    name.className = 'discovered-name';
    name.textContent = room.room_name;

    const meta = document.createElement('div');
    meta.className = 'discovered-meta';
    meta.textContent = `${room.host_name} • ${room.ip}:${room.port} • ${room.user_count} kişi`;

    info.append(name, meta);

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'btn btn-green btn-sm';
    joinBtn.textContent = 'Katıl';
    joinBtn.addEventListener('click', () => {
      els.joinIp.value = room.ip;
      els.joinPort.value = String(room.port);
      handleJoinRoom();
    });

    item.append(info, joinBtn);
    els.discoveredRooms.appendChild(item);
  });
}

async function scanRooms() {
  els.scanRoomsBtn.disabled = true;
  els.scanRoomsBtn.textContent = 'Taranıyor';
  try {
    const rooms = await invoke('scan_rooms');
    renderDiscoveredRooms(rooms);
  } catch (err) {
    showToast(String(err), true);
  } finally {
    els.scanRoomsBtn.disabled = false;
    els.scanRoomsBtn.textContent = 'Tara';
  }
}

function ensureNickname() {
  const name = els.profileName.value.trim();
  if (!name) {
    showToast('Önce bir takma ad gir.', true);
    els.profileName.focus();
    return null;
  }
  saveProfilePrefs();
  return name;
}

async function handleCreateRoom() {
  const name = ensureNickname();
  if (!name) return;
  const port = parseInt(els.hostPort.value, 10) || 45454;
  const roomName = els.hostRoomName.value.trim() || `${name}'in Odası`;

  els.createRoomBtn.disabled = true;
  try {
    const payload = await invoke('start_host', {
      roomName,
      port,
      userName: name,
      userColor: appState.userColor,
    });
    appState.isHost = true;
    const ipPart = appState.selectedIp || '127.0.0.1';
    appState.roomIpForCopy = `${ipPart}:${port}`;
    enterRoomView();
    applyRoomState(payload.state);
    showToast('Oda açıldı!');
  } catch (err) {
    showToast(String(err), true);
  } finally {
    els.createRoomBtn.disabled = false;
  }
}

async function handleJoinRoom() {
  const name = ensureNickname();
  if (!name) return;
  const hostIp = els.joinIp.value.trim();
  const port = parseInt(els.joinPort.value, 10) || 45454;
  if (!hostIp) {
    showToast('Oda sahibinin IP adresini gir.', true);
    els.joinIp.focus();
    return;
  }

  localStorage.setItem('ennroll_join_ip', hostIp);
  localStorage.setItem('ennroll_join_port', String(port));

  els.joinRoomBtn.disabled = true;
  els.joinRoomBtn.textContent = 'Bağlanıyor...';
  try {
    await invoke('join_room', {
      hostIp,
      port,
      userName: name,
      userColor: appState.userColor,
    });
    appState.isHost = false;
    appState.roomIpForCopy = `${hostIp}:${port}`;
    enterRoomView();
    showToast('Odaya bağlanıldı!');
  } catch (err) {
    showToast(String(err), true);
  } finally {
    els.joinRoomBtn.disabled = false;
    els.joinRoomBtn.textContent = 'Bağlan';
  }
}

function enterRoomView() {
  els.lobbyView.classList.add('hidden');
  els.roomView.classList.remove('hidden');
  els.roomIpText.textContent = appState.roomIpForCopy;
  loadSavedLists();
}

async function handleLeaveRoom() {
  await invoke('leave_room').catch(() => {});
  appState.roomState = null;
  appState.activeSpin = null;
  appState.localSpinAnimating = false;
  appState.editingOptionId = null;
  closeWinnerModal();
  els.roomView.classList.add('hidden');
  els.lobbyView.classList.remove('hidden');
  refreshNetworkIps();
}

async function sendAction(action) {
  try {
    await invoke('send_action', { action });
  } catch (err) {
    showToast(String(err), true);
  }
}

function applyRoomState(state) {
  appState.roomState = state;
  els.roomTitle.textContent = state.room_name;
  els.eliminationToggle.checked = Boolean(state.elimination_mode);
  els.optionsCount.textContent = String(state.options.length);
  els.historyCount.textContent = String(state.history.length);
  els.optionsSummary.textContent = `${state.options.length} seçenek`;

  const locked = Boolean(state.is_spinning || appState.localSpinAnimating);
  els.spinBtn.disabled = locked || state.options.length < 2;
  els.wheelCenterBtn.disabled = locked || state.options.length < 2;
  els.optionInput.disabled = locked;
  els.clearOptionsBtn.disabled = locked || state.options.length === 0;

  if (!appState.localSpinAnimating) {
    wheel.setOptions(state.options);
  }

  renderUsers(state.users);
  renderOptions(state.options, locked);
  renderHistory(state.history);
}

function renderUsers(users) {
  els.roomUsers.innerHTML = '';
  users.forEach((u) => {
    const pill = document.createElement('div');
    pill.className = 'user-pill';

    const dot = document.createElement('span');
    dot.className = 'user-dot';
    dot.style.background = u.color;

    const text = document.createElement('span');
    text.textContent = u.is_host ? `${u.name} (Kurucu)` : u.name;

    pill.append(dot, text);
    els.roomUsers.appendChild(pill);
  });
}

function renderOptions(options, locked) {
  els.optionsList.innerHTML = '';
  if (options.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-box';
    empty.textContent = 'Henüz seçenek yok.';
    els.optionsList.appendChild(empty);
    return;
  }

  options.forEach((opt) => {
    const li = document.createElement('li');
    li.className = 'option-item';

    const dot = document.createElement('span');
    dot.className = 'option-slice-dot';
    dot.style.background = SLICE_COLORS[opt.color_index % SLICE_COLORS.length];

    const body = document.createElement('div');
    body.className = 'option-body';

    if (appState.editingOptionId === opt.id && !locked) {
      const editInput = document.createElement('input');
      editInput.type = 'text';
      editInput.maxLength = 48;
      editInput.className = 'option-edit-input';
      editInput.value = opt.text;

      const commit = () => {
        const val = editInput.value.trim();
        appState.editingOptionId = null;
        if (val && val !== opt.text) {
          sendAction({ type: 'edit_option', id: opt.id, text: val });
        } else if (appState.roomState) {
          renderOptions(appState.roomState.options, false);
        }
      };

      editInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          appState.editingOptionId = null;
          renderOptions(appState.roomState.options, false);
        }
      });
      editInput.addEventListener('blur', commit);
      body.appendChild(editInput);
      setTimeout(() => editInput.focus(), 0);
    } else {
      const title = document.createElement('div');
      title.className = 'option-text';
      title.textContent = opt.text;
      title.title = opt.text;

      const author = document.createElement('div');
      author.className = 'author-badge';
      const sq = document.createElement('span');
      sq.className = 'author-square';
      sq.style.background = opt.author_color;
      const authorLabel = document.createElement('span');
      authorLabel.textContent = opt.author_name;
      author.append(sq, authorLabel);

      body.append(title, author);
    }

    const actions = document.createElement('div');
    actions.className = 'option-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon-btn';
    editBtn.textContent = 'Düzenle';
    editBtn.disabled = locked;
    editBtn.addEventListener('click', () => {
      appState.editingOptionId = opt.id;
      renderOptions(appState.roomState.options, locked);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn del';
    delBtn.textContent = 'Sil';
    delBtn.disabled = locked;
    delBtn.addEventListener('click', () => {
      sendAction({ type: 'delete_option', id: opt.id });
    });

    actions.append(editBtn, delBtn);
    li.append(dot, body, actions);
    els.optionsList.appendChild(li);
  });
}

function renderHistory(history) {
  els.historyList.innerHTML = '';
  if (!history || history.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-box';
    empty.textContent = 'Henüz çekiliş yapılmadı.';
    els.historyList.appendChild(empty);
    return;
  }

  history.forEach((entry) => {
    const li = document.createElement('li');
    li.className = 'history-item';

    const top = document.createElement('div');
    top.className = 'history-top';

    const text = document.createElement('span');
    text.className = 'history-text';
    text.textContent = entry.text;

    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = entry.timestamp;

    top.append(text, time);

    const meta = document.createElement('div');
    meta.className = 'history-meta';

    const author = document.createElement('span');
    author.className = 'author-badge';
    const sq = document.createElement('span');
    sq.className = 'author-square';
    sq.style.background = entry.author_color;
    const authorText = document.createElement('span');
    authorText.textContent = `Ekleyen: ${entry.author_name}`;
    author.append(sq, authorText);

    const spinner = document.createElement('span');
    spinner.className = 'meta-chip';
    spinner.textContent = `Çeviren: ${entry.spinner_name}`;

    meta.append(author, spinner);
    li.append(top, meta);
    els.historyList.appendChild(li);
  });
}

async function loadSavedLists() {
  try {
    appState.savedLists = await invoke('load_saved_lists');
    renderSavedLists();
  } catch (err) {
    showToast(String(err), true);
  }
}

function renderSavedLists() {
  els.savedListsContainer.innerHTML = '';
  if (appState.savedLists.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = 'Kayıtlı liste yok.';
    els.savedListsContainer.appendChild(empty);
    return;
  }

  appState.savedLists.forEach((list) => {
    const card = document.createElement('div');
    card.className = 'saved-list-card';

    const top = document.createElement('div');
    top.className = 'saved-list-top';

    const name = document.createElement('span');
    name.className = 'saved-list-name';
    name.textContent = list.name;

    const count = document.createElement('span');
    count.className = 'saved-list-count';
    count.textContent = `${list.items.length} seçenek`;

    top.append(name, count);

    const preview = document.createElement('div');
    preview.className = 'saved-list-preview';
    preview.textContent = list.items.join(' • ');

    const actions = document.createElement('div');
    actions.className = 'saved-list-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn btn-primary btn-xs';
    loadBtn.textContent = 'Yükle';
    loadBtn.addEventListener('click', () => {
      sendAction({ type: 'load_options', items: list.items, replace: true });
      switchTab('options');
      showToast(`"${list.name}" yüklendi`);
    });

    const appendBtn = document.createElement('button');
    appendBtn.type = 'button';
    appendBtn.className = 'btn btn-outline btn-xs';
    appendBtn.textContent = '+ Ekle';
    appendBtn.addEventListener('click', () => {
      sendAction({ type: 'load_options', items: list.items, replace: false });
      switchTab('options');
      showToast(`"${list.name}" eklendi`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-xs';
    delBtn.textContent = 'Sil';
    delBtn.addEventListener('click', async () => {
      try {
        appState.savedLists = await invoke('delete_saved_list', { id: list.id });
        renderSavedLists();
      } catch (err) {
        showToast(String(err), true);
      }
    });

    actions.append(loadBtn, appendBtn, delBtn);
    card.append(top, preview, actions);
    els.savedListsContainer.appendChild(card);
  });
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-pane').forEach((pane) => {
    pane.classList.toggle('active', pane.id === `tab-${tabName}`);
  });
}

function openWinnerModal(spin, wasAutoEliminated) {
  appState.lastSpinResult = { spin, wasAutoEliminated };

  const sliceColor =
    appState.roomState && appState.roomState.options[spin.target_index]
      ? SLICE_COLORS[appState.roomState.options[spin.target_index].color_index % SLICE_COLORS.length]
      : SLICE_COLORS[spin.target_index % SLICE_COLORS.length];

  els.winnerColorBar.style.background = sliceColor;
  els.winnerText.textContent = spin.target_text;

  els.winnerAuthor.innerHTML = '';
  const sq = document.createElement('span');
  sq.className = 'author-square';
  sq.style.background = spin.author_color;
  const atxt = document.createElement('span');
  atxt.textContent = `Ekleyen: ${spin.author_name}`;
  els.winnerAuthor.append(sq, atxt);

  els.winnerSpinner.textContent = `Çeviren: ${spin.spinner_name}`;

  if (wasAutoEliminated) {
    els.winnerEliminatedNote.classList.remove('hidden');
    els.winnerEliminateBtn.classList.add('hidden');
  } else {
    els.winnerEliminatedNote.classList.add('hidden');
    const stillExists =
      appState.roomState &&
      appState.roomState.options.some((o) => o.id === spin.target_option_id);
    els.winnerEliminateBtn.classList.toggle('hidden', !stillExists);
  }

  const canRespin = appState.roomState && appState.roomState.options.length >= 2;
  els.winnerRespinBtn.disabled = !canRespin;

  els.winnerModal.classList.remove('hidden');
}

function closeWinnerModal() {
  els.winnerModal.classList.add('hidden');
}

// Event bindings
els.profileName.value = appState.userName;
els.joinIp.value = appState.lastJoinIp;
els.joinPort.value = appState.lastJoinPort;
renderColorSwatches();
updateMuteButtons();

els.lobbyMuteBtn.addEventListener('click', () => {
  toggleMute();
  updateMuteButtons();
});
els.roomMuteBtn.addEventListener('click', () => {
  toggleMute();
  updateMuteButtons();
});

els.ipSelect.addEventListener('change', () => {
  appState.selectedIp = els.ipSelect.value;
  els.hostIpDisplay.textContent = appState.selectedIp;
});

els.copyHostIpBtn.addEventListener('click', () => {
  if (!appState.selectedIp) return;
  const port = parseInt(els.hostPort.value, 10) || 45454;
  copyText(`${appState.selectedIp}:${port}`, 'IP ve port kopyalandı');
});

els.refreshIpBtn.addEventListener('click', refreshNetworkIps);
els.createRoomBtn.addEventListener('click', handleCreateRoom);
els.joinRoomBtn.addEventListener('click', handleJoinRoom);
els.scanRoomsBtn.addEventListener('click', scanRooms);

els.joinIp.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleJoinRoom();
});

els.roomCopyIpBtn.addEventListener('click', () => {
  copyText(appState.roomIpForCopy, 'Oda adresi kopyalandı');
});

els.leaveRoomBtn.addEventListener('click', handleLeaveRoom);

els.spinBtn.addEventListener('click', () => sendAction({ type: 'spin' }));
els.wheelCenterBtn.addEventListener('click', () => sendAction({ type: 'spin' }));

els.eliminationToggle.addEventListener('change', () => {
  sendAction({ type: 'set_elimination_mode', enabled: els.eliminationToggle.checked });
});

els.addOptionForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = els.optionInput.value.trim();
  if (!val) return;
  sendAction({ type: 'add_option', text: val });
  els.optionInput.value = '';
  els.optionInput.focus();
});

els.clearOptionsBtn.addEventListener('click', () => {
  sendAction({ type: 'clear_options' });
});

els.clearHistoryBtn.addEventListener('click', () => {
  sendAction({ type: 'clear_history' });
});

els.saveListForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = els.listNameInput.value.trim();
  if (!name) {
    showToast('Liste adı gir.', true);
    return;
  }
  const items = appState.roomState ? appState.roomState.options.map((o) => o.text) : [];
  if (items.length === 0) {
    showToast('Önce çarka seçenek ekle.', true);
    return;
  }
  try {
    appState.savedLists = await invoke('save_list', { name, items });
    els.listNameInput.value = '';
    renderSavedLists();
    showToast('Liste kaydedildi');
  } catch (err) {
    showToast(String(err), true);
  }
});

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.winnerCloseBtn.addEventListener('click', closeWinnerModal);
els.winnerModal.addEventListener('click', (e) => {
  if (e.target === els.winnerModal) closeWinnerModal();
});

els.winnerEliminateBtn.addEventListener('click', () => {
  if (appState.lastSpinResult) {
    sendAction({
      type: 'delete_option',
      id: appState.lastSpinResult.spin.target_option_id,
    });
  }
  closeWinnerModal();
});

els.winnerRespinBtn.addEventListener('click', () => {
  closeWinnerModal();
  sendAction({ type: 'spin' });
});

// Backend event listeners
listen('rooms_updated', (event) => {
  renderDiscoveredRooms(event.payload);
});

listen('net_disconnected', (event) => {
  showToast(event.payload || 'Bağlantı kesildi', true);
  handleLeaveRoom();
});

listen('net_event', (event) => {
  const msg = event.payload;
  if (!msg) return;

  if (msg.type === 'state') {
    applyRoomState(msg.state);
  } else if (msg.type === 'spin_start') {
    const spin = msg.spin;
    closeWinnerModal();
    appState.activeSpin = spin;
    appState.localSpinAnimating = true;
    els.spinStatusBar.textContent = `${spin.spinner_name} çarkı çeviriyor...`;
    els.spinStatusBar.classList.remove('hidden');
    els.spinBtn.disabled = true;
    els.wheelCenterBtn.disabled = true;

    wheel.spinTo(spin, () => {
      appState.localSpinAnimating = false;
      els.spinStatusBar.classList.add('hidden');
      playWin();
      launchConfetti(els.confettiCanvas);
    });
  } else if (msg.type === 'spin_finished') {
    appState.localSpinAnimating = false;
    els.spinStatusBar.classList.add('hidden');
    if (appState.activeSpin && appState.activeSpin.spin_id === msg.spin_id) {
      openWinnerModal(appState.activeSpin, Boolean(msg.eliminated_id));
      appState.activeSpin = null;
    }
  } else if (msg.type === 'error') {
    showToast(msg.message, true);
  }
});

function setUpdateButtonsState({ checking = false, hasUpdate = false, latestVersion = '' } = {}) {
  if (els.checkUpdateBtn) {
    els.checkUpdateBtn.disabled = checking;
    els.checkUpdateBtn.classList.toggle('btn-has-update', hasUpdate);
    els.checkUpdateBtn.textContent = checking
      ? 'Denetleniyor...'
      : hasUpdate
        ? `Güncelleme (v${latestVersion})`
        : 'Güncelleme Denetle';
  }
  if (els.roomUpdateBtn) {
    els.roomUpdateBtn.disabled = checking;
    els.roomUpdateBtn.classList.toggle('btn-has-update', hasUpdate);
    els.roomUpdateBtn.textContent = checking
      ? '...'
      : hasUpdate
        ? `v${latestVersion}`
        : 'Güncelle';
  }
}

function openUpdateModal(info) {
  if (!info || !info.has_update) return;
  els.updateVersionTitle.textContent = `v${info.current_version} → v${info.latest_version}`;
  if (info.asset_size) {
    els.updateSizeChip.textContent = `Boyut: ${formatBytes(info.asset_size)}`;
    els.updateSizeChip.classList.remove('hidden');
  } else {
    els.updateSizeChip.classList.add('hidden');
  }
  els.updateVerifyChip.classList.toggle('hidden', !info.sha256);
  els.updateNotes.textContent = info.release_notes || 'Bu sürüm için sürüm notu eklenmemiş.';
  els.updateProgressWrap.classList.add('hidden');
  els.updateProgressFill.style.width = '0%';
  els.updateProgressText.textContent = 'İndiriliyor...';
  els.updateInstallBtn.disabled = !info.download_url || appState.isDownloadingUpdate;
  els.updateInstallBtn.textContent = info.download_url ? 'İndir ve Güncelle' : 'Kurulum Dosyası Yok';
  els.updateCloseBtn.disabled = appState.isDownloadingUpdate;
  els.updateModal.classList.remove('hidden');
}

function closeUpdateModal() {
  if (appState.isDownloadingUpdate) return;
  els.updateModal.classList.add('hidden');
}

async function loadAppVersion() {
  try {
    const version = await invoke('get_app_version');
    if (els.appVersion && version) {
      els.appVersion.textContent = `v${version}`;
    }
  } catch {
    // Keep default label
  }
}

async function checkForUpdates({ manual = false } = {}) {
  if (appState.isCheckingUpdate) return;
  appState.isCheckingUpdate = true;
  setUpdateButtonsState({ checking: true });

  try {
    const info = await invoke('check_for_updates');
    localStorage.setItem('ennroll_last_update_check', String(Date.now()));
    if (info.has_update) {
      appState.availableUpdate = info;
      setUpdateButtonsState({
        checking: false,
        hasUpdate: true,
        latestVersion: info.latest_version,
      });
      if (manual) {
        openUpdateModal(info);
      } else {
        showToast(formatUpdateSummary(info));
      }
    } else {
      appState.availableUpdate = null;
      setUpdateButtonsState({ checking: false, hasUpdate: false });
      if (manual) {
        showToast(formatUpdateSummary(info));
      }
    }
  } catch (err) {
    setUpdateButtonsState({
      checking: false,
      hasUpdate: Boolean(appState.availableUpdate),
      latestVersion: appState.availableUpdate?.latest_version || '',
    });
    if (manual) {
      showToast(String(err), true);
    }
  } finally {
    appState.isCheckingUpdate = false;
  }
}

async function handleInstallUpdate() {
  const info = appState.availableUpdate;
  if (!info || !info.download_url || appState.isDownloadingUpdate) return;

  appState.isDownloadingUpdate = true;
  els.updateInstallBtn.disabled = true;
  els.updateInstallBtn.textContent = 'İndiriliyor...';
  els.updateCloseBtn.disabled = true;
  els.updateProgressWrap.classList.remove('hidden');
  els.updateProgressFill.style.width = '0%';
  els.updateProgressText.textContent = 'İndirme başlatılıyor...';

  try {
    await invoke('download_and_install_update', {
      downloadUrl: info.download_url,
      assetName: info.asset_name || `Ennroll_${info.latest_version}_setup.exe`,
      sha256: info.sha256 || null,
    });
    els.updateProgressText.textContent = 'Kurulum başlatılıyor...';
  } catch (err) {
    showToast(String(err), true);
    els.updateInstallBtn.disabled = false;
    els.updateInstallBtn.textContent = 'Tekrar Dene';
    els.updateCloseBtn.disabled = false;
  } finally {
    appState.isDownloadingUpdate = false;
  }
}

els.checkUpdateBtn.addEventListener('click', () => {
  if (appState.availableUpdate) {
    openUpdateModal(appState.availableUpdate);
  } else {
    checkForUpdates({ manual: true });
  }
});

els.roomUpdateBtn.addEventListener('click', () => {
  if (appState.availableUpdate) {
    openUpdateModal(appState.availableUpdate);
  } else {
    checkForUpdates({ manual: true });
  }
});

els.updateInstallBtn.addEventListener('click', handleInstallUpdate);
els.updateCloseBtn.addEventListener('click', closeUpdateModal);
els.updateModal.addEventListener('click', (e) => {
  if (e.target === els.updateModal) closeUpdateModal();
});

els.lobbyThemeBtn.addEventListener('click', openThemeModal);
els.roomThemeBtn.addEventListener('click', openThemeModal);
els.themeCloseBtn.addEventListener('click', closeThemeModal);
els.themeDoneBtn.addEventListener('click', closeThemeModal);
els.themeModal.addEventListener('click', (e) => {
  if (e.target === els.themeModal) closeThemeModal();
});
els.themeFontSelect.addEventListener('change', () => {
  appState.themePrefs = {
    ...appState.themePrefs,
    fontId: els.themeFontSelect.value,
  };
  applyCurrentTheme();
});
els.themeClearOverridesBtn.addEventListener('click', () => {
  appState.themePrefs = {
    ...appState.themePrefs,
    overrides: {},
  };
  applyCurrentTheme();
  renderThemeModal();
  showToast('Hazır tema renklerine dönüldü');
});
els.themeResetBtn.addEventListener('click', () => {
  appState.themePrefs = getDefaultThemePrefs();
  applyCurrentTheme();
  renderThemeModal();
  showToast('Tema varsayılana sıfırlandı');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.themeModal.classList.contains('hidden')) {
    closeThemeModal();
  }
});

listen('update_progress', (event) => {
  const progress = event.payload;
  const pct = clampProgressPercent(progress);
  els.updateProgressFill.style.width = `${pct.toFixed(1)}%`;
  els.updateProgressText.textContent = formatProgressLabel(progress);
});

function applyCurrentTheme({ persist = true } = {}) {
  const resolved = applyThemeToDocument(appState.themePrefs);
  appState.themePrefs = resolved.prefs;
  if (persist) {
    saveThemePrefs(appState.themePrefs);
  }
  wheel.setTheme(resolved.wheel);
  return resolved;
}

function renderSegmentedButtons(container, items, activeId, onSelect) {
  if (!container) return;
  container.innerHTML = '';
  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-seg-btn' + (item.id === activeId ? ' selected' : '');
    btn.textContent = item.name;
    btn.addEventListener('click', () => onSelect(item.id));
    container.appendChild(btn);
  });
}

function renderThemeModal() {
  const resolved = applyCurrentTheme({ persist: false });
  const prefs = resolved.prefs;

  // Presets
  if (els.themePresetGrid) {
    els.themePresetGrid.innerHTML = '';
    THEME_PRESETS.forEach((preset) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'theme-preset-card' + (preset.id === prefs.presetId ? ' selected' : '');

      const swatches = document.createElement('div');
      swatches.className = 'theme-preset-swatches';
      [preset.colors.bg, preset.colors.surface, preset.colors.accent, preset.colors.green].forEach(
        (hex) => {
          const cell = document.createElement('span');
          cell.style.background = hex;
          swatches.appendChild(cell);
        }
      );

      const label = document.createElement('span');
      label.className = 'theme-preset-name';
      label.textContent = preset.name;

      card.append(swatches, label);
      card.addEventListener('click', () => {
        appState.themePrefs = {
          ...appState.themePrefs,
          presetId: preset.id,
          overrides: {},
        };
        applyCurrentTheme();
        renderThemeModal();
      });
      els.themePresetGrid.appendChild(card);
    });
  }

  // Font select
  if (els.themeFontSelect) {
    if (els.themeFontSelect.options.length === 0) {
      FONT_PRESETS.forEach((font) => {
        const opt = document.createElement('option');
        opt.value = font.id;
        opt.textContent = font.name;
        els.themeFontSelect.appendChild(opt);
      });
    }
    els.themeFontSelect.value = prefs.fontId;
  }

  // Segmented controls
  renderSegmentedButtons(els.themeSizeGroup, FONT_SIZE_PRESETS, prefs.fontSizeId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, fontSizeId: id };
    applyCurrentTheme();
    renderThemeModal();
  });

  renderSegmentedButtons(els.themeRadiusGroup, RADIUS_PRESETS, prefs.radiusId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, radiusId: id };
    applyCurrentTheme();
    renderThemeModal();
  });

  renderSegmentedButtons(els.themeBorderGroup, BORDER_WIDTH_PRESETS, prefs.borderWidthId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, borderWidthId: id };
    applyCurrentTheme();
    renderThemeModal();
  });

  // Custom colors
  if (els.themeColorGrid) {
    els.themeColorGrid.innerHTML = '';
    CUSTOM_COLOR_FIELDS.forEach((field) => {
      const item = document.createElement('div');
      item.className = 'theme-color-item';

      const info = document.createElement('div');
      info.className = 'theme-color-info';

      const label = document.createElement('span');
      label.className = 'theme-color-label';
      label.textContent = field.label;

      const hexText = document.createElement('span');
      hexText.className = 'theme-color-hex';
      hexText.textContent = resolved.colors[field.key];

      info.append(label, hexText);

      const input = document.createElement('input');
      input.type = 'color';
      input.className = 'theme-color-input';
      input.value = resolved.colors[field.key];
      input.setAttribute('aria-label', field.label);
      input.addEventListener('input', () => {
        appState.themePrefs = {
          ...appState.themePrefs,
          overrides: {
            ...appState.themePrefs.overrides,
            [field.key]: input.value,
          },
        };
        const updated = applyCurrentTheme();
        hexText.textContent = updated.colors[field.key];
        if (els.themeClearOverridesBtn) {
          els.themeClearOverridesBtn.disabled = false;
        }
      });

      item.append(info, input);
      els.themeColorGrid.appendChild(item);
    });
  }

  if (els.themeClearOverridesBtn) {
    els.themeClearOverridesBtn.disabled = Object.keys(prefs.overrides).length === 0;
  }
}

function openThemeModal() {
  renderThemeModal();
  els.themeModal.classList.remove('hidden');
}

function closeThemeModal() {
  els.themeModal.classList.add('hidden');
}

// Initial load
applyCurrentTheme({ persist: false });
loadAppVersion();
refreshNetworkIps();
scanRooms();
if (shouldAutoCheck(localStorage.getItem('ennroll_last_update_check'))) {
  checkForUpdates({ manual: false });
}

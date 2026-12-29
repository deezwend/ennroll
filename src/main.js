import { musicSession } from './music-session.js';
import { createShelf, packList, copyName } from './shared-lists.js';
import { createDecision } from './decision.js';
import { canTouch, historyLabel, roomControls, wheelOptions } from './rules.js';
import { initExtras } from './extras.js';
import { initControls, setChoices, colorButton, textField } from './controls.js';
import { invoke } from '@tauri-apps/api/core';
import { createChat } from './chat.js';
import { listen } from '@tauri-apps/api/event';
import { isMuted, playMessage, playWin, toggleMute } from './audio.js';
import {
  clampProgressPercent,
  formatBytes,
  formatProgressLabel,
  formatUpdateSummary,
  renderReleaseNotesHtml,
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
import { launchConfetti, SLICE_COLORS, stopConfetti, USER_COLORS, WheelRenderer } from './wheel.js';
import {
  computeCropDrawRect,
  exportCroppedImage,
  getInitialLetter,
  loadProfile,
  PROFILE_LIMITS,
  sanitizeImageDataUrl,
  saveProfile,
  validateAndReadImageFile,
} from './profile.js';
import {
  createReconnectController,
  formatRoomAddress,
  getMigrationRole,
  getNextMigrationTarget,
  isValidPersistedSession,
  MIGRATION_RECONNECT_DELAYS_MS,
} from './session.js';
import { initStatusMenu } from './status-menu.js';
import { initTitlebar, setTitlebarContext } from './titlebar.js';
import { createPresenceTracker, loadStatus, roomMembers, statusLabel, statusOf } from './presence.js';

const $ = (id) => document.getElementById(id);

const els = {
  toast: $('toast'),
  confettiCanvas: $('confetti-canvas'),
  lobbyView: $('lobby-view'),
  roomView: $('room-view'),
  profileName: $('profile-name'),
  profileColors: $('profile-colors'),
  lobbyProfileCard: $('lobby-profile-card'),
  lobbyProfileBanner: $('lobby-profile-banner'),
  lobbyProfileAvatar: $('lobby-profile-avatar'),
  lobbyProfileInitial: $('lobby-profile-initial'),
  lobbyProfileDisplayName: $('lobby-profile-display-name'),
  lobbyProfileColorDot: $('lobby-profile-color-dot'),
  lobbyProfileBio: $('lobby-profile-bio'),
  lobbyEditProfileBtn: $('lobby-edit-profile-btn'),
  profileCancelBtn: $('profile-cancel-btn'),
  profileSaveBtn: $('profile-save-btn'),
  profileEditBanner: $('profile-edit-banner'),
  profileBannerUploadBtn: $('profile-banner-upload-btn'),
  profileBannerAdjustBtn: $('profile-banner-adjust-btn'),
  profileBannerRemoveBtn: $('profile-banner-remove-btn'),
  profileBannerInput: $('profile-banner-input'),
  profileEditAvatar: $('profile-edit-avatar'),
  profileEditInitial: $('profile-edit-initial'),
  profileAvatarUploadBtn: $('profile-avatar-upload-btn'),
  profileAvatarAdjustBtn: $('profile-avatar-adjust-btn'),
  profileAvatarRemoveBtn: $('profile-avatar-remove-btn'),
  profileAvatarInput: $('profile-avatar-input'),
  cropModal: $('crop-modal'),
  cropModalTitle: $('crop-modal-title'),
  cropCloseBtn: $('crop-close-btn'),
  cropCancelBtn: $('crop-cancel-btn'),
  cropApplyBtn: $('crop-apply-btn'),
  cropCanvas: $('crop-canvas'),
  cropZoomSlider: $('crop-zoom-slider'),
  cropZoomValue: $('crop-zoom-value'),
  cropResetBtn: $('crop-reset-btn'),
  profileBioInput: $('profile-bio-input'),
  profileBioCount: $('profile-bio-count'),
  profileViewModal: $('profile-view-modal'),
  profileViewBanner: $('profile-view-banner'),
  profileViewCloseBtn: $('profile-view-close-btn'),
  profileViewAvatar: $('profile-view-avatar'),
  profileViewInitial: $('profile-view-initial'),
  profileViewEditBtn: $('profile-view-edit-btn'),
  profileViewName: $('profile-view-name'),
  profileViewRole: $('profile-view-role'),
  profileViewColorDot: $('profile-view-color-dot'),
  profileViewBio: $('profile-view-bio'),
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
  roomUserCount: $('room-user-count'),
  leaveRoomBtn: $('leave-room-btn'),
  wheelCanvas: $('wheel-canvas'),
  wheelPointer: $('wheel-pointer'),
  wheelCenterBtn: $('wheel-center-btn'),
  readyModeBtn: $('ready-mode-btn'),
  spinBtn: $('spin-btn'),
  eliminationToggle: $('elimination-toggle'),
  spinStatusBar: $('spin-status-bar'),
  optionsCount: $('options-count'),
  historyCount: $('history-count'),
  optionsSummary: $('options-summary'),
  addOptionForm: $('add-option-form'),
  optionInput: $('option-input'),
  addOptionBtn: $('add-option-btn'),
  optionsLockNote: $('options-lock-note'),
  clearOptionsBtn: $('clear-options-btn'),
  optionsList: $('options-list'),
  saveListForm: $('save-list-form'),
  listNameInput: $('list-name-input'),
  savedListsContainer: $('saved-lists-container'),
  clearHistoryBtn: $('clear-history-btn'),
  historyList: $('history-list'),
  winnerModal: $('winner-modal'),
  winnerTag: $('winner-tag'),
  winnerColorBar: $('winner-color-bar'),
  winnerText: $('winner-text'),
  winnerAuthor: $('winner-author'),
  winnerSpinner: $('winner-spinner'),
  winnerEliminatedNote: $('winner-eliminated-note'),
  winnerEliminateBtn: $('winner-eliminate-btn'),
  winnerRespinBtn: $('winner-respin-btn'),
  winnerCloseBtn: $('winner-close-btn'),
  appVersion: $('app-version'),
  titlebarVersion: $('titlebar-version'),
  checkUpdateBtn: $('check-update-btn'),
  settingsVersion: $('settings-version'),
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
  lobbySettingsBtn: $('lobby-settings-btn'),
  roomSettingsBtn: $('room-settings-btn'),
  settingsModal: $('settings-modal'),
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
  settingsSoundGroup: $('settings-sound-group'),
};

const initialProfile = loadProfile(localStorage, USER_COLORS[0]);

const appState = {
  presence: loadStatus(localStorage),
  userName: initialProfile.name,
  userColor: initialProfile.color,
  userBio: initialProfile.bio,
  userAvatar: initialProfile.avatar,
  userBanner: initialProfile.banner,
  myUserId: null,
  profileDraft: { ...initialProfile },
  cropState: {
    kind: null,
    img: null,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    transforms: {
      avatar: { zoom: 1, offsetX: 0, offsetY: 0 },
      banner: { zoom: 1, offsetX: 0, offsetY: 0 },
    },
    dragging: false,
    startX: 0,
    startY: 0,
    startOffsetX: 0,
    startOffsetY: 0,
    lastBannerSource: null,
    lastAvatarSource: null,
  },
  lastJoinIp: localStorage.getItem('ennroll_join_ip') || '',
  lastJoinPort: localStorage.getItem('ennroll_join_port') || '45454',
  networkIps: [],
  selectedIp: '',
  isHost: false,
  reconnectTarget: null,
  migrating: false,
  migrationState: null,
  roomIpForCopy: '',
  roomState: null,
  savedLists: [],
  editingOptionId: null,
  activeSpin: null,
  removableOptionId: null,
  localSpinAnimating: false,
  availableUpdate: null,
  isCheckingUpdate: false,
  isDownloadingUpdate: false,
  themePrefs: loadThemePrefs(),
};

const wheel = new WheelRenderer(els.wheelCanvas, els.wheelPointer);
let toastTimer = null;

const reconnectController = createReconnectController({
  onReconnect: async () => {
    const target = appState.reconnectTarget;
    if (!target) return true;
    const ok = await connectClientSession(target, { silent: true });
    if (ok && !appState.localSpinAnimating) {
      els.spinStatusBar.classList.add('hidden');
    }
    return ok;
  },
});

const migrationReconnectController = createReconnectController({
  delaysMs: MIGRATION_RECONNECT_DELAYS_MS,
  onReconnect: async () => {
    const target = appState.reconnectTarget;
    if (!target) return true;
    const ok = await connectClientSession(target, { silent: true });
    if (ok) {
      appState.migrationState = null;
      appState.migrating = false;
      if (!appState.localSpinAnimating) {
        els.spinStatusBar.classList.add('hidden');
      }
      showToast('Oda kurucusu ayrıldı — yeni kurucuya bağlanıldı!');
      return true;
    }

    if (appState.migrationState) {
      appState.migrationState.attemptsForTarget += 1;
      if (appState.migrationState.attemptsForTarget >= 2) {
        const next = getNextMigrationTarget(
          appState.migrationState.candidates,
          appState.myUserId,
          appState.migrationState.targetIndex
        );
        if (next.action === 'promote') {
          migrationReconnectController.stop();
          await promoteSelfToHost();
          return true;
        }
        if (next.action === 'follow' && next.target) {
          appState.migrationState.targetIndex = next.targetIndex;
          appState.migrationState.attemptsForTarget = 0;
          appState.reconnectTarget = {
            hostIp: next.target.ip,
            port: appState.migrationState.port,
            userId: appState.myUserId,
          };
          setReconnectBanner(`${next.target.name} kuruculuğu devraldı, bağlanılıyor...`);
        }
      }
    }
    return false;
  },
});

const presenceTracker = createPresenceTracker();

function sendNativeNotification(title, body) {
  if (appState.presence.status === 'dnd') return;
  invoke('show_notification', { title, body }).catch(() => {});
}

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2800);
}

function renderAudioSettings() {
  const activeId = isMuted() ? 'off' : 'on';
  renderSegmentedButtons(
    els.settingsSoundGroup,
    [
      { id: 'on', name: 'Ses Açık' },
      { id: 'off', name: 'Ses Kapalı' },
    ],
    activeId,
    (id) => {
      const wantMuted = id === 'off';
      if (isMuted() !== wantMuted) {
        toggleMute();
      }
      renderAudioSettings();
    }
  );
}

function applyAvatarElement(avatarEl, initialEl, { avatar, name, color }) {
  if (!avatarEl) return;
  const safeAvatar = sanitizeImageDataUrl(avatar, PROFILE_LIMITS.avatarMaxBytes);
  if (safeAvatar) {
    avatarEl.style.backgroundImage = `url("${safeAvatar}")`;
    avatarEl.style.backgroundColor = color || USER_COLORS[0];
    if (initialEl) initialEl.textContent = '';
  } else {
    avatarEl.style.backgroundImage = '';
    avatarEl.style.backgroundColor = color || USER_COLORS[0];
    if (initialEl) initialEl.textContent = getInitialLetter(name);
  }
}

function applyBannerElement(bannerEl, { banner, color }) {
  if (!bannerEl) return;
  const safeBanner = sanitizeImageDataUrl(banner, PROFILE_LIMITS.bannerMaxBytes);
  if (safeBanner) {
    bannerEl.style.backgroundImage = `url("${safeBanner}")`;
    bannerEl.style.backgroundColor = color || 'var(--elevated)';
  } else {
    bannerEl.style.backgroundImage = '';
    bannerEl.style.backgroundColor = color || USER_COLORS[0];
  }
}

function renderLobbyProfileCard() {
  applyBannerElement(els.lobbyProfileBanner, {
    banner: appState.userBanner,
    color: appState.userColor,
  });
  applyAvatarElement(els.lobbyProfileAvatar, els.lobbyProfileInitial, {
    avatar: appState.userAvatar,
    name: appState.userName,
    color: appState.userColor,
  });
  els.lobbyProfileDisplayName.textContent = appState.userName || 'Takma ad ekle';
  els.lobbyProfileColorDot.style.background = appState.userColor;
  els.lobbyProfileBio.textContent =
    appState.userBio || 'Profil fotoğrafı, kapak ve açıklama ekleyebilirsin.';
}

function saveProfilePrefs() {
  const saved = saveProfile(
    {
      name: appState.userName,
      color: appState.userColor,
      bio: appState.userBio,
      avatar: appState.userAvatar,
      banner: appState.userBanner,
    },
    localStorage,
    USER_COLORS[0]
  );
  appState.userName = saved.name;
  appState.userColor = saved.color;
  appState.userBio = saved.bio;
  appState.userAvatar = saved.avatar;
  appState.userBanner = saved.banner;
  renderLobbyProfileCard();
}

function renderColorSwatches() {
  els.profileColors.innerHTML = '';
  const activeColor = appState.profileDraft.color;
  USER_COLORS.forEach((color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch' + (activeColor === color ? ' selected' : '');
    btn.style.background = color;
    btn.dataset.tip = color;
    btn.setAttribute('aria-label', color);
    btn.addEventListener('click', () => {
      appState.profileDraft.color = color;
      renderColorSwatches();
      renderProfileEditorPreview();
    });
    els.profileColors.appendChild(btn);
  });
}

function renderProfileEditorPreview() {
  const draft = appState.profileDraft;
  applyBannerElement(els.profileEditBanner, {
    banner: draft.banner,
    color: draft.color,
  });
  applyAvatarElement(els.profileEditAvatar, els.profileEditInitial, {
    avatar: draft.avatar,
    name: draft.name,
    color: draft.color,
  });
  els.profileBannerRemoveBtn.classList.toggle('hidden', !draft.banner);
  els.profileBannerAdjustBtn.classList.toggle('hidden', !draft.banner);
  els.profileAvatarRemoveBtn.classList.toggle('hidden', !draft.avatar);
  els.profileAvatarAdjustBtn.classList.toggle('hidden', !draft.avatar);
  els.profileBioCount.textContent = `${draft.bio.length}/${PROFILE_LIMITS.bioMax}`;
}

function loadProfileDraftIntoEditor() {
  appState.profileDraft = {
    name: appState.userName,
    color: appState.userColor,
    bio: appState.userBio,
    avatar: appState.userAvatar,
    banner: appState.userBanner,
  };
  appState.cropState.lastAvatarSource = null;
  appState.cropState.lastBannerSource = null;
  appState.cropState.transforms = {
    avatar: { zoom: 1, offsetX: 0, offsetY: 0 },
    banner: { zoom: 1, offsetX: 0, offsetY: 0 },
  };
  els.profileName.value = appState.profileDraft.name;
  els.profileBioInput.value = appState.profileDraft.bio;
  renderColorSwatches();
  renderProfileEditorPreview();
}

function openProfileModal({ focusName = false } = {}) {
  openSettingsModal('profile', { focusName });
}

function closeProfileModal() {
  closeSettingsModal();
}

async function handleSaveProfile() {
  const cleanName = els.profileName.value.trim().slice(0, PROFILE_LIMITS.nameMax);
  if (!cleanName) {
    showToast('Lütfen bir takma ad gir.', true);
    els.profileName.focus();
    return;
  }

  appState.userName = cleanName;
  appState.userColor = appState.profileDraft.color;
  appState.userBio = els.profileBioInput.value.replace(/\r\n/g, '\n').trim().slice(0, PROFILE_LIMITS.bioMax);
  appState.userAvatar = appState.profileDraft.avatar;
  appState.userBanner = appState.profileDraft.banner;

  saveProfilePrefs();
  closeProfileModal();

  if (appState.roomState) {
    await sendAction({
      type: 'update_profile',
      name: appState.userName,
      color: appState.userColor,
      bio: appState.userBio,
      avatar: appState.userAvatar,
      banner: appState.userBanner,
    });
  }
  showToast('Profil güncellendi');
}

function renderProfileStatus(user) {
  const self = user.id === appState.myUserId;
  const status = self ? appState.presence.status : statusOf(user);
  const row = $('profile-status');
  row.dataset.user = user.id;
  row.dataset.status = status;
  row.textContent = statusLabel(status, self);
}

function openProfileViewModal(user) {
  if (!user) return;
  renderProfileStatus(user);
  applyBannerElement(els.profileViewBanner, {
    banner: user.banner || '',
    color: user.color,
  });
  applyAvatarElement(els.profileViewAvatar, els.profileViewInitial, {
    avatar: user.avatar || '',
    name: user.name,
    color: user.color,
  });
  els.profileViewName.textContent = user.name || 'Misafir';
  els.profileViewRole.classList.toggle('hidden', !user.is_host);
  els.profileViewColorDot.style.background = user.color || USER_COLORS[0];
  els.profileViewBio.textContent = user.bio && user.bio.trim() ? user.bio : 'Açıklama eklenmemiş.';
  const isMe = Boolean(appState.myUserId && user.id === appState.myUserId);
  els.profileViewEditBtn.classList.toggle('hidden', !isMe);
  els.profileViewModal.classList.remove('hidden');
}

function closeProfileViewModal() {
  els.profileViewModal.classList.add('hidden');
}

function renderCropCanvas() {
  const cs = appState.cropState;
  const canvas = els.cropCanvas;
  if (!cs.img || !canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const rect = computeCropDrawRect({
    naturalWidth: cs.img.naturalWidth,
    naturalHeight: cs.img.naturalHeight,
    frameWidth: canvas.width,
    frameHeight: canvas.height,
    zoom: cs.zoom,
    offsetX: cs.offsetX,
    offsetY: cs.offsetY,
  });

  cs.zoom = rect.zoom;
  cs.offsetX = rect.offsetX;
  cs.offsetY = rect.offsetY;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(cs.img, rect.x, rect.y, rect.width, rect.height);

  els.cropZoomSlider.value = cs.zoom.toFixed(2);
  els.cropZoomValue.textContent = `${cs.zoom.toFixed(2)}×`;
}

function openCropModal(kind, img, { reset = true } = {}) {
  const cs = appState.cropState;
  cs.kind = kind;
  cs.img = img;
  cs.dragging = false;

  const isAvatar = kind === 'avatar';
  els.cropModalTitle.textContent = isAvatar
    ? 'Profil Fotoğrafını Konumlandır'
    : 'Kapak Fotoğrafını Konumlandır';
  els.cropCanvas.width = isAvatar ? 260 : 480;
  els.cropCanvas.height = isAvatar ? 260 : Math.round((480 * PROFILE_LIMITS.bannerHeight) / PROFILE_LIMITS.bannerWidth);
  els.cropCanvas.classList.toggle('is-avatar', isAvatar);
  els.cropCanvas.classList.toggle('is-banner', !isAvatar);

  if (reset) {
    cs.zoom = 1;
    cs.offsetX = 0;
    cs.offsetY = 0;
  } else {
    const saved = cs.transforms[kind] || { zoom: 1, offsetX: 0, offsetY: 0 };
    cs.zoom = saved.zoom;
    cs.offsetX = saved.offsetX;
    cs.offsetY = saved.offsetY;
  }

  els.cropModal.classList.remove('hidden');
  renderCropCanvas();
}

function closeCropModal() {
  appState.cropState.dragging = false;
  appState.cropState.img = null;
  appState.cropState.kind = null;
  els.cropModal.classList.add('hidden');
}

function applyCropModal() {
  const cs = appState.cropState;
  if (!cs.img || !cs.kind) return;
  try {
    const dataUrl = exportCroppedImage(cs.img, cs.kind, {
      zoom: cs.zoom,
      normOffsetX: cs.offsetX / els.cropCanvas.width,
      normOffsetY: cs.offsetY / els.cropCanvas.height,
    });
    cs.transforms[cs.kind] = { zoom: cs.zoom, offsetX: cs.offsetX, offsetY: cs.offsetY };
    if (cs.kind === 'avatar') {
      appState.profileDraft.avatar = dataUrl;
      cs.lastAvatarSource = cs.img;
    } else {
      appState.profileDraft.banner = dataUrl;
      cs.lastBannerSource = cs.img;
    }
    renderProfileEditorPreview();
    closeCropModal();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Görsel kırpılamadı.', true);
  }
}

async function handleProfileImageSelected(file, kind) {
  if (!file) return;
  try {
    const { img } = await validateAndReadImageFile(file);
    openCropModal(kind, img, { reset: true });
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Görsel yüklenemedi.', true);
  }
}

function reopenCropForKind(kind) {
  const isAvatar = kind === 'avatar';
  const cachedImg = isAvatar
    ? appState.cropState.lastAvatarSource
    : appState.cropState.lastBannerSource;
  if (cachedImg) {
    openCropModal(kind, cachedImg, { reset: false });
    return;
  }
  const existingUrl = isAvatar ? appState.profileDraft.avatar : appState.profileDraft.banner;
  if (!existingUrl) return;
  const img = new Image();
  img.onload = () => {
    if (isAvatar) {
      appState.cropState.lastAvatarSource = img;
    } else {
      appState.cropState.lastBannerSource = img;
    }
    openCropModal(kind, img, { reset: true });
  };
  img.src = existingUrl;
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
      setChoices(els.ipSelect, appState.networkIps.map(({ip, label}) => ({
        id: ip, name: `${ip} — ${label}`,
      })), appState.selectedIp);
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
  const name = appState.userName.trim();
  if (!name) {
    showToast('Önce bir takma ad gir.', true);
    openProfileModal({ focusName: true });
    return null;
  }
  return name;
}

function readPort(field) {
  const port = Number(field.value || 45454);
  if (Number.isInteger(port) && port >= 1024 && port <= 65535) return port;
  showToast('Port 1024 ile 65535 arasında olmalı.', true);
  field.select();
  return null;
}

async function handleCreateRoom() {
  const name = ensureNickname();
  if (!name) return;
  const port = readPort(els.hostPort);
  if (!port) return;
  const roomName = els.hostRoomName.value.trim() || `${name}'in Odası`;

  els.createRoomBtn.disabled = true;
  try {
    stopAllReconnects();
    appState.reconnectTarget = null;
    const payload = await invoke('start_host', {
      roomName,
      port,
      userName: name,
      userColor: appState.userColor,
      userBio: appState.userBio,
      userAvatar: appState.userAvatar,
      userBanner: appState.userBanner,
      userStatus: appState.presence.status,
    });
    appState.isHost = true;
    appState.myUserId = payload.user_id || null;
    appState.roomIpForCopy = formatRoomAddress(appState.selectedIp, port);
    enterRoomView();
    applyRoomState(payload.state);
    showToast('Oda açıldı!');
  } catch (err) {
    showToast(String(err), true);
  } finally {
    els.createRoomBtn.disabled = false;
  }
}

async function connectClientSession(target, { silent = false } = {}) {
  const name = appState.userName.trim() || 'Misafir';
  try {
    const payload = await invoke('join_room', {
      hostIp: target.hostIp,
      port: target.port,
      userName: name,
      userColor: appState.userColor,
      userBio: appState.userBio,
      userAvatar: appState.userAvatar,
      userBanner: appState.userBanner,
      userStatus: appState.presence.status,
      userId: target.userId || null,
    });
    appState.isHost = false;
    appState.myUserId = payload?.user_id || target.userId || null;
    appState.reconnectTarget = {
      hostIp: target.hostIp,
      port: target.port,
      userId: appState.myUserId,
    };
    appState.roomIpForCopy = formatRoomAddress(target.hostIp, target.port);
    enterRoomView();
    if (!silent) {
      showToast('Odaya bağlanıldı!');
    }
    return true;
  } catch (err) {
    if (!silent) {
      showToast(String(err), true);
    }
    return false;
  }
}

async function handleJoinRoom() {
  const name = ensureNickname();
  if (!name) return;
  const hostIp = els.joinIp.value.trim();
  const port = readPort(els.joinPort);
  if (!port) return;
  if (!hostIp) {
    showToast('Oda sahibinin IP adresini gir.', true);
    els.joinIp.focus();
    return;
  }

  localStorage.setItem('ennroll_join_ip', hostIp);
  localStorage.setItem('ennroll_join_port', String(port));
  reconnectController.stop();

  els.joinRoomBtn.disabled = true;
  els.joinRoomBtn.textContent = 'Bağlanıyor...';
  try {
    const ok = await connectClientSession({
      hostIp,
      port,
      userId: appState.reconnectTarget?.hostIp === hostIp && appState.reconnectTarget?.port === port
        ? appState.reconnectTarget.userId
        : null,
    });
    if (ok) {
      reconnectController.stop();
    }
  } finally {
    els.joinRoomBtn.disabled = false;
    els.joinRoomBtn.textContent = 'Bağlan';
  }
}

function enterRoomView() {
  music.update(appState.roomState, appState.myUserId);
  if (appState.roomState) renderUsers();
  presenceTracker.reset();
  els.lobbyView.classList.add('hidden');
  els.roomView.classList.remove('hidden');
  els.roomIpText.textContent = appState.roomIpForCopy;
  loadSavedLists();
}

function resetLocalRoomUi() {
  wheel.stop();
  stopConfetti(els.confettiCanvas);
  music.reset();
  shelf.sync(null);
  decision.reset();
  chat.reset();
  presenceTracker.reset();
  appState.roomState = null;
  extras.update(null);
  appState.myUserId = null;
  appState.activeSpin = null;
  appState.localSpinAnimating = false;
  appState.editingOptionId = null;
  els.spinStatusBar.classList.add('hidden');
  closeWinnerModal();
  closeProfileViewModal();
  els.roomView.classList.add('hidden');
  els.lobbyView.classList.remove('hidden');
  setTitlebarContext('Lobi');
  refreshNetworkIps();
}

function setReconnectBanner(text) {
  if (!els.spinStatusBar) return;
  els.spinStatusBar.textContent = text;
  els.spinStatusBar.classList.remove('hidden');
}

function stopAllReconnects() {
  reconnectController.stop();
  migrationReconnectController.stop();
  appState.migrating = false;
  appState.migrationState = null;
}

async function promoteSelfToHost() {
  if (!appState.roomState || !appState.myUserId) {
    appState.migrating = false;
    return false;
  }
  const previousState = appState.roomState;
  const newHostId = appState.myUserId;
  try {
    const payload = await invoke('promote_to_host', {
      state: previousState,
      newHostId,
    });
    stopAllReconnects();
    appState.isHost = true;
    appState.reconnectTarget = null;
    appState.myUserId = payload.user_id || newHostId;
    appState.roomIpForCopy = formatRoomAddress(appState.selectedIp, payload.state.port);
    els.roomIpText.textContent = appState.roomIpForCopy;
    if (!appState.localSpinAnimating) {
      els.spinStatusBar.classList.add('hidden');
    }
    applyRoomState(payload.state);
    showToast('Oda kurucusu ayrıldı — oda sahipliği sana devredildi!');
    return true;
  } catch (err) {
    stopAllReconnects();
    appState.reconnectTarget = null;
    invoke('leave_room').catch(() => {});
    showToast(`Oda sahipliği devralınamadı: ${String(err)}`, true);
    resetLocalRoomUi();
    return false;
  }
}

async function handleUnexpectedDisconnect(message) {
  if (appState.isHost || appState.migrating) {
    return;
  }

  // If we are actively inside a room, keep the user in the room view and run failover/reconnect.
  if (appState.roomState && appState.myUserId) {
    wheel.stop();
    stopConfetti(els.confettiCanvas);
    appState.migrating = true;
    appState.localSpinAnimating = false;
    appState.activeSpin = null;
    setReconnectBanner('Oda bağlantısı koptu — yeniden bağlanılıyor...');

    const originalTarget = appState.reconnectTarget;
    if (originalTarget) {
      const rejoined = await connectClientSession(originalTarget, { silent: true });
      if (rejoined) {
        stopAllReconnects();
        if (!appState.localSpinAnimating) {
          els.spinStatusBar.classList.add('hidden');
        }
        return;
      }
    }

    // If user clicked Leave while probing, abort migration.
    if (!appState.migrating || !appState.roomState) {
      return;
    }

    const role = getMigrationRole(appState.roomState, appState.myUserId);
    if (role.action === 'promote') {
      setReconnectBanner('Oda kurucusu ayrıldı — oda sahipliği devralınıyor...');
      await promoteSelfToHost();
      return;
    }

    if (role.action === 'follow') {
      let target = role.target;
      let targetIndex = role.targetIndex;
      if (!target || !target.ip) {
        const next = getNextMigrationTarget(role.candidates, appState.myUserId, targetIndex);
        if (next.action === 'promote') {
          await promoteSelfToHost();
          return;
        }
        if (next.action === 'follow' && next.target) {
          target = next.target;
          targetIndex = next.targetIndex;
        } else {
          target = null;
        }
      }

      if (target && target.ip) {
        appState.migrationState = {
          candidates: role.candidates,
          targetIndex,
          attemptsForTarget: 0,
          port: appState.roomState.port,
        };
        appState.reconnectTarget = {
          hostIp: target.ip,
          port: appState.roomState.port,
          userId: appState.myUserId,
        };
        setReconnectBanner(`Oda kurucusu ayrıldı — ${target.name} kuruculuğu devraldı, bağlanılıyor...`);
        showToast('Oda kurucusu ayrıldı — yeni kurucuya bağlanılıyor...');
        migrationReconnectController.start();
        return;
      }
    }

    // Fallback: stay in room and keep retrying the original target.
    appState.migrating = false;
    if (originalTarget) {
      appState.reconnectTarget = originalTarget;
      setReconnectBanner(`${message || 'Bağlantı koptu.'} Yeniden bağlanılıyor...`);
      reconnectController.start();
    } else {
      resetLocalRoomUi();
      showToast(message || 'Bağlantı kesildi', true);
    }
    return;
  }

  resetLocalRoomUi();
  if (appState.reconnectTarget) {
    showToast(`${message || 'Bağlantı koptu.'} Yeniden bağlanılıyor...`, true);
    reconnectController.start();
  } else {
    showToast(message || 'Bağlantı kesildi', true);
  }
}

async function handleLeaveRoom() {
  stopAllReconnects();
  wheel.stop();
  stopConfetti(els.confettiCanvas);
  appState.reconnectTarget = null;
  appState.isHost = false;
  await invoke('leave_room').catch(() => {});
  resetLocalRoomUi();
}

async function tryRestoreSession() {
  try {
    const saved = await invoke('get_persisted_session');
    if (!isValidPersistedSession(saved)) return;

    if (saved.role === 'host') {
      const payload = await invoke('restore_host_session', { userStatus: appState.presence.status });
      if (!payload) return;
      appState.isHost = true;
      appState.myUserId = payload.user_id || null;
      appState.roomIpForCopy = formatRoomAddress(appState.selectedIp, payload.state.port);
      enterRoomView();
      applyRoomState(payload.state);
      showToast('Açık odan geri yüklendi!');
    } else if (saved.role === 'client') {
      const target = {
        hostIp: saved.host_ip,
        port: saved.port,
        userId: saved.user_id || null,
      };
      appState.reconnectTarget = target;
      els.joinIp.value = target.hostIp;
      els.joinPort.value = String(target.port);
      const ok = await connectClientSession(target, { silent: true });
      if (ok) {
        showToast('Odaya otomatik yeniden bağlanıldı!');
      } else {
        showToast('Kayıtlı odaya yeniden bağlanılıyor...');
        reconnectController.start();
      }
    }
  } catch (err) {
    showToast(`Oda geri yüklenemedi: ${String(err)}`, true);
  }
}

async function sendAction(action) {
  try {
    await invoke('send_action', { action });
  } catch (err) {
    showToast(String(err), true);
  }
}

function applyRoomState(state) {
  if (appState.roomState && state.room_id !== appState.roomState.room_id) chat.reset();
  const presenceEvents = presenceTracker.update(roomMembers(state), appState.myUserId);
  for (const event of presenceEvents) {
    sendNativeNotification(event.title, event.body);
  }

  appState.roomState = state;
  shelf.sync(state.room_id);
  music.update(state, appState.myUserId);
  els.roomTitle.textContent = state.room_name;
  setTitlebarContext(state.room_name);
  els.eliminationToggle.checked = Boolean(state.elimination_mode);
  els.optionsCount.textContent = String(state.options.length);
  els.historyCount.textContent = String(state.history.length);
  els.optionsSummary.textContent = `${state.options.length} seçenek`;

  const isSpinning = Boolean(state.is_spinning || appState.localSpinAnimating);
  const readyMode = Boolean(state.ready_mode);
  const optionsLocked = isSpinning || readyMode;
  const access = roomControls(state, appState.myUserId);
  const canSpin = !isSpinning && readyMode && access.spin && !access.deciding && access.enabled >= 2;

  els.readyModeBtn.disabled = isSpinning || access.deciding || !access.spin || (!readyMode && access.enabled < 2);
  els.readyModeBtn.textContent = readyMode ? 'Düzenlemeye Dön' : 'Hazır Moda Geç';
  els.readyModeBtn.classList.toggle('btn-green', !readyMode);
  els.readyModeBtn.classList.toggle('btn-outline', readyMode);
  els.readyModeBtn.dataset.tip = !access.spin
    ? 'Oda kurucusunun izni gerekli'
    : !readyMode && access.enabled < 2 ? 'En az 2 açık seçenek gerekli' : '';

  els.spinBtn.disabled = !canSpin;
  els.spinBtn.dataset.tip = !readyMode ? 'Önce hazır moda geçin' : '';
  els.wheelCenterBtn.disabled = !canSpin;
  els.wheelCenterBtn.textContent = readyMode ? 'ÇEVİR' : 'KİLİTLİ';
  els.wheelCenterBtn.dataset.tip = !readyMode ? 'Önce hazır moda geçin' : '';

  els.eliminationToggle.disabled = access.deciding || !access.settings;
  els.clearHistoryBtn.disabled = !access.settings || state.history.length === 0;
  els.optionInput.disabled = optionsLocked || !access.add;
  els.addOptionBtn.disabled = optionsLocked || !access.add;
  els.clearOptionsBtn.disabled = optionsLocked || !access.manage || state.options.length === 0;
  els.optionsLockNote.classList.toggle('hidden', !readyMode);
  if (optionsLocked) {
    appState.editingOptionId = null;
  }

  if (!appState.localSpinAnimating) {
    wheel.emptyLabel = state.decision ? 'Gizli Öneriler' : 'Seçenek Ekle';
    wheel.setOptions(wheelOptions(state.options, state.wheel));
  }

  renderUsers();
  renderOptions(state.options, optionsLocked);
  renderSavedLists();
  renderHistory(state.history);
  extras.update(state);
  decision.render();
}

const decision = createDecision({
  state: appState,
  send: sendAction,
  openPane: () => {
    switchTab('options');
    setSideExpanded(true);
  },
});

const music = musicSession(showToast);
const chat = createChat({
  state: appState,
  playMessage,
  avatar: applyAvatarElement,
  profile: openProfileViewModal,
  refresh: renderUsers,
  send: action => invoke('send_action', { action }),
  error: err => showToast(String(err), true),
});

function renderUsers() {
  const users = roomMembers(appState.roomState);
  const connected = appState.roomState?.users ?? [];
  chat.sync(connected);
  if (!els.profileViewModal.classList.contains('hidden')) {
    const id = $('profile-status').dataset.user;
    renderProfileStatus(users.find(u => u.id === id) || { id, status: 'offline' });
  }
  els.roomUserCount.textContent = connected.length;
  els.roomUsers.innerHTML = '';
  users.forEach((u) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'user-pill';
    pill.dataset.tip = u.is_host ? `${u.name} (Kurucu)` : u.name;
    const self = u.id === appState.myUserId;
    const status = self ? appState.presence.status : statusOf(u);
    pill.dataset.tip += ' · ' + statusLabel(status, self);
    pill.dataset.tip += self ? ' · Profilim' : ' · Sohbeti aç';
    pill.setAttribute('aria-label', pill.dataset.tip);
    pill.classList.toggle('is-host', u.is_host);
    pill.classList.toggle('is-offline', !self && status === 'offline');

    const avatar = document.createElement('span');
    avatar.className = 'user-pill-avatar';
    applyAvatarElement(avatar, avatar, {
      avatar: u.avatar || '',
      name: u.name,
      color: u.color,
    });

    const text = document.createElement('span');
    text.className = 'member-name';
    text.textContent = u.name;

    const wrap = document.createElement('span');
    wrap.className = 'member-avatar';
    wrap.dataset.status = status;
    wrap.append(avatar);
    pill.append(wrap, text);
    if (!self) chat.decorate(pill, u);
    pill.addEventListener('click', () => self ? openProfileViewModal(u) : chat.open(u));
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

  const access = roomControls(appState.roomState, appState.myUserId);
  const onWheel = new Set(wheelOptions(options, appState.roomState?.wheel).map((o) => o.id));

  options.forEach((opt) => {
    const li = document.createElement('li');
    li.className = 'option-item';
    li.classList.toggle('is-off', Boolean(opt.disabled));
    const mayTouch = canTouch(access, opt, appState.myUserId);

    const dot = document.createElement('span');
    dot.className = 'option-slice-dot';
    dot.style.background = SLICE_COLORS[opt.color_index % SLICE_COLORS.length];

    const body = document.createElement('div');
    body.className = 'option-body';

    if (appState.editingOptionId === opt.id && !locked) {
      const editInput = textField();
      editInput.maxLength = 48;
      editInput.className = 'option-edit-input';
      editInput.value = opt.text;

      let settled = false;
      const commit = () => {
        if (settled) return;
        settled = true;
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
          e.stopPropagation();
          commit();
        } else if (e.key === 'Escape') {
          settled = true;
          e.preventDefault();
          e.stopPropagation();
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
      title.dataset.tip = opt.text;

      const author = document.createElement('div');
      author.className = 'author-badge';
      const sq = document.createElement('span');
      sq.className = 'author-square';
      sq.style.background = opt.author_color;
      const authorLabel = document.createElement('span');
      authorLabel.textContent = opt.author_name;
      author.append(sq, authorLabel);
      if (opt.disabled || !onWheel.has(opt.id)) {
        const note = document.createElement('span');
        note.className = 'option-state';
        note.textContent = opt.disabled ? '· Kapalı' : '· Tekrar beklemede';
        author.append(note);
      }

      body.append(title, author);
    }

    const actions = document.createElement('div');
    actions.className = 'option-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon-btn';
    editBtn.textContent = 'Düzenle';
    editBtn.disabled = locked || !mayTouch;
    editBtn.addEventListener('click', () => {
      appState.editingOptionId = opt.id;
      renderOptions(appState.roomState.options, locked);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn del';
    delBtn.textContent = 'Sil';
    delBtn.disabled = locked || !mayTouch;
    delBtn.addEventListener('click', () => {
      sendAction({ type: 'delete_option', id: opt.id });
    });

    const offBtn = document.createElement('button');
    offBtn.type = 'button';
    offBtn.className = 'icon-btn';
    offBtn.textContent = opt.disabled ? 'Aç' : 'Kapat';
    offBtn.dataset.tip = opt.disabled ? 'Çarka geri koy' : 'Geçici olarak çarktan çıkar';
    offBtn.disabled = locked || !mayTouch;
    offBtn.addEventListener('click', () => {
      sendAction({ type: 'toggle_option', id: opt.id, disabled: !opt.disabled });
    });

    actions.append(offBtn, editBtn, delBtn);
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
    text.textContent = historyLabel(entry);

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

const shelf = createShelf();

async function shareWithRoom(content) {
  const room = appState.roomState;
  const recipients = room?.users.filter(u => u.id !== appState.myUserId && u.status !== 'offline');
  if (!recipients?.length) return showToast('Odada paylaşabileceğiniz başka oyuncu yok.', true);
  let parts;
  try {
    parts = typeof content === 'string' ? [content] : packList(content);
    if (parts.some(text => [...text].length > 1000)) throw Error('Mesaj 1000 karakteri aşıyor.');
  } catch (err) {
    return showToast(String(err), true);
  }
  let sentCount = 0;
  let lastError = null;
  for (const { id: to } of recipients) {
    try {
      for (const text of parts) {
        if (appState.roomState?.room_id !== room.room_id) return;
        await invoke('send_action', { action: { type: 'direct_message', to, text } });
      }
      sentCount += 1;
    } catch (err) {
      lastError = err;
    }
  }
  if (sentCount > 0) {
    showToast(lastError ? `Paylaşım ${sentCount}/${recipients.length} oyuncuya gönderildi.` : 'Paylaşım gönderildi.');
  } else if (lastError) {
    showToast(String(lastError), true);
  }
}

function renderSavedLists() {
  els.savedListsContainer.innerHTML = '';
  if (!appState.savedLists.length && !shelf.lists.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = 'Kayıtlı liste yok.';
    els.savedListsContainer.appendChild(empty);
    return;
  }

  [...shelf.lists, ...appState.savedLists].forEach((list) => {
    const card = document.createElement('div');
    card.className = 'saved-list-card';

    const top = document.createElement('div');
    top.className = 'saved-list-top';

    const name = document.createElement('span');
    name.className = 'saved-list-name';
    name.textContent = list.owner ? list.name + ' · ' + list.sharedBy : list.name;

    const count = document.createElement('span');
    count.className = 'saved-list-count';
    count.textContent = `${list.items.length} seçenek`;

    top.append(name, count);

    const preview = document.createElement('div');
    preview.className = 'saved-list-preview';
    preview.textContent = list.items.join(' • ');

    const actions = document.createElement('div');
    actions.className = 'saved-list-actions';

    const optionsLocked = Boolean(
      appState.roomState &&
        (appState.roomState.is_spinning ||
          appState.roomState.ready_mode ||
          appState.localSpinAnimating)
    );

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn btn-primary btn-xs';
    loadBtn.textContent = 'Yükle';
    const access = roomControls(appState.roomState, appState.myUserId);
    loadBtn.disabled = optionsLocked || access.deciding || !access.manage;
    loadBtn.addEventListener('click', () => {
      sendAction({ type: 'load_options', items: list.items, replace: true });
      switchTab('options');
      showToast(`"${list.name}" yüklendi`);
    });

    const appendBtn = document.createElement('button');
    appendBtn.type = 'button';
    appendBtn.className = 'btn btn-outline btn-xs';
    appendBtn.textContent = '+ Ekle';
    appendBtn.disabled = optionsLocked || access.deciding || !access.add;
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

    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'btn btn-outline btn-xs';
    shareBtn.textContent = list.owner ? 'Kopyasını kaydet' : 'Odayla paylaş';
    shareBtn.onclick = async () => {
      if (!list.owner) return shareWithRoom(list);
      try {
        const name = copyName(list.name, appState.savedLists);
        appState.savedLists = await invoke('save_list', { name, items: list.items });
        renderSavedLists();
        showToast(name + ' kaydedildi.');
      } catch (err) { showToast(String(err), true); }
    };
    actions.append(loadBtn, appendBtn, shareBtn);
    if (!list.owner) actions.append(delBtn);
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

function openWinnerModal(spin, { entry, eliminated_id }) {
  const winner = entry.outcome?.kind === 'winner';
  const resultId = winner ? entry.outcome.option_id : spin.target_option_id;
  const target = appState.roomState?.options.find((o) => o.id === resultId);
  const sliceColor = SLICE_COLORS[(target?.color_index ?? spin.target_index) % SLICE_COLORS.length];
  const access = roomControls(appState.roomState, appState.myUserId);

  els.winnerColorBar.style.background = sliceColor;
  els.winnerTag.textContent = winner ? 'KAZANAN' : eliminated_id ? 'ELENEN' : 'SONUÇ';
  els.winnerText.textContent = entry.text;

  els.winnerAuthor.innerHTML = '';
  const sq = document.createElement('span');
  sq.className = 'author-square';
  sq.style.background = entry.author_color;
  const atxt = document.createElement('span');
  atxt.textContent = `Ekleyen: ${entry.author_name}`;
  els.winnerAuthor.append(sq, atxt);

  els.winnerSpinner.textContent = `Çeviren: ${entry.spinner_name}`;

  const readyMode = Boolean(appState.roomState && appState.roomState.ready_mode);

  els.winnerEliminatedNote.classList.toggle('hidden', !eliminated_id);
  const lastOut = entry.outcome?.eliminated_text;
  els.winnerEliminatedNote.textContent = !winner ? 'Çarktan çıkarıldı'
    : lastOut === entry.text ? 'Aynı adlı diğer seçenek elendi.'
    : `“${lastOut}” son turda elendi.`;
  const removable = !eliminated_id && !readyMode && target && canTouch(access, target, appState.myUserId);
  appState.removableOptionId = removable ? resultId : null;
  els.winnerEliminateBtn.classList.toggle('hidden', !removable);
  els.winnerRespinBtn.classList.toggle('hidden', winner);
  els.winnerRespinBtn.disabled = winner || !readyMode || !access.spin || access.enabled < 2;

  els.winnerModal.classList.remove('hidden');
}

function closeWinnerModal() {
  els.winnerModal.classList.add('hidden');
}

// Event bindings
els.joinIp.value = appState.lastJoinIp;
initControls(showToast);
const extras = initExtras({
  sendAction: action => invoke('send_action', { action }),
  getState: () => appState.roomState, getUserId: () => appState.myUserId,
  getLists: () => appState.savedLists, toast: showToast, closeWinner: closeWinnerModal,
  share: shareWithRoom,
});
els.joinPort.value = appState.lastJoinPort;
const setIdle = initStatusMenu(appState.presence, status => {
  if (!appState.roomState) return;
  renderUsers();
  sendAction({ type: 'set_status', status });
});
listen('session_idle', event => setIdle(event.payload));
renderLobbyProfileCard();
renderAudioSettings();

els.lobbyProfileCard.addEventListener('click', () => openProfileModal());
els.lobbyProfileCard.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openProfileModal();
  }
});
els.lobbyEditProfileBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openProfileModal();
});
const compactRoom = window.matchMedia('(max-width: 1160px)');

function setupPanel(name, label, collapseOnNarrow) {
  const toggle = $(name + '-toggle');
  const room = toggle.closest('.room-content');
  const key = () => 'ennroll_' + name + (compactRoom.matches ? '_compact' : '_wide');
  function sync() {
    const saved = localStorage.getItem(key());
    const collapsed = saved === null ? collapseOnNarrow && compactRoom.matches : saved === 'collapsed';
    room.classList.toggle(name + '-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.dataset.tip = label + (collapsed ? ' genişlet' : ' daralt');
    toggle.setAttribute('aria-label', toggle.dataset.tip);
  }
  function setExpanded(expanded) {
    localStorage.setItem(key(), expanded ? 'expanded' : 'collapsed');
    sync();
  }
  toggle.addEventListener('click', () => setExpanded(toggle.getAttribute('aria-expanded') !== 'true'));
  compactRoom.addEventListener('change', sync);
  sync();
  return setExpanded;
}

setupPanel('members', 'Üye listesini', true);
const setSideExpanded = setupPanel('side', 'Sağ paneli', false);

els.profileCancelBtn.addEventListener('click', closeProfileModal);
els.profileSaveBtn.addEventListener('click', handleSaveProfile);

els.profileName.addEventListener('input', () => {
  appState.profileDraft.name = els.profileName.value;
  renderProfileEditorPreview();
});
els.profileName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleSaveProfile();
  }
});
els.profileBioInput.addEventListener('input', () => {
  appState.profileDraft.bio = els.profileBioInput.value;
  renderProfileEditorPreview();
});

els.profileAvatarUploadBtn.addEventListener('click', () => els.profileAvatarInput.click());
els.profileAvatarInput.addEventListener('change', async () => {
  const file = els.profileAvatarInput.files?.[0];
  els.profileAvatarInput.value = '';
  await handleProfileImageSelected(file, 'avatar');
});
els.profileAvatarAdjustBtn.addEventListener('click', () => reopenCropForKind('avatar'));
els.profileAvatarRemoveBtn.addEventListener('click', () => {
  appState.profileDraft.avatar = '';
  appState.cropState.lastAvatarSource = null;
  renderProfileEditorPreview();
});

els.profileBannerUploadBtn.addEventListener('click', () => els.profileBannerInput.click());
els.profileBannerInput.addEventListener('change', async () => {
  const file = els.profileBannerInput.files?.[0];
  els.profileBannerInput.value = '';
  await handleProfileImageSelected(file, 'banner');
});
els.profileBannerAdjustBtn.addEventListener('click', () => reopenCropForKind('banner'));
els.profileBannerRemoveBtn.addEventListener('click', () => {
  appState.profileDraft.banner = '';
  appState.cropState.lastBannerSource = null;
  renderProfileEditorPreview();
});

els.cropCloseBtn.addEventListener('click', closeCropModal);
els.cropCancelBtn.addEventListener('click', closeCropModal);
els.cropApplyBtn.addEventListener('click', applyCropModal);
els.cropModal.addEventListener('click', (e) => {
  if (e.target === els.cropModal) closeCropModal();
});
els.cropZoomSlider.addEventListener('input', () => {
  appState.cropState.zoom = parseFloat(els.cropZoomSlider.value) || 1;
  renderCropCanvas();
});
els.cropResetBtn.addEventListener('click', () => {
  appState.cropState.zoom = 1;
  appState.cropState.offsetX = 0;
  appState.cropState.offsetY = 0;
  renderCropCanvas();
});
els.cropCanvas.addEventListener('pointerdown', (e) => {
  const cs = appState.cropState;
  if (!cs.img) return;
  cs.dragging = true;
  cs.startX = e.clientX;
  cs.startY = e.clientY;
  cs.startOffsetX = cs.offsetX;
  cs.startOffsetY = cs.offsetY;
  els.cropCanvas.setPointerCapture(e.pointerId);
});
els.cropCanvas.addEventListener('pointermove', (e) => {
  const cs = appState.cropState;
  if (!cs.dragging) return;
  cs.offsetX = cs.startOffsetX + (e.clientX - cs.startX);
  cs.offsetY = cs.startOffsetY + (e.clientY - cs.startY);
  renderCropCanvas();
});
const endCropDrag = () => {
  appState.cropState.dragging = false;
};
els.cropCanvas.addEventListener('pointerup', endCropDrag);
els.cropCanvas.addEventListener('pointercancel', endCropDrag);
els.cropCanvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = e.deltaY < 0 ? 0.1 : -0.1;
  appState.cropState.zoom = Math.min(3, Math.max(1, appState.cropState.zoom + delta));
  renderCropCanvas();
}, { passive: false });

els.profileViewCloseBtn.addEventListener('click', closeProfileViewModal);
els.profileViewModal.addEventListener('click', (e) => {
  if (e.target === els.profileViewModal) closeProfileViewModal();
});
els.profileViewEditBtn.addEventListener('click', () => {
  closeProfileViewModal();
  openProfileModal();
});

els.ipSelect.addEventListener('change', () => {
  appState.selectedIp = els.ipSelect.value;
  els.hostIpDisplay.textContent = appState.selectedIp;
});

els.copyHostIpBtn.addEventListener('click', () => {
  if (!appState.selectedIp) return;
  const port = readPort(els.hostPort);
  if (!port) return;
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

els.readyModeBtn.addEventListener('click', () => {
  const next = !Boolean(appState.roomState?.ready_mode);
  sendAction({ type: 'set_ready_mode', enabled: next });
});

els.spinBtn.addEventListener('click', () => sendAction({ type: 'spin' }));
els.wheelCenterBtn.addEventListener('click', () => sendAction({ type: 'spin' }));

els.eliminationToggle.addEventListener('change', () => {
  sendAction({ type: 'set_elimination_mode', enabled: els.eliminationToggle.checked });
});

els.addOptionForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (appState.roomState?.ready_mode || appState.roomState?.is_spinning) return;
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
  btn.addEventListener('click', () => {
    setSideExpanded(true);
    switchTab(btn.dataset.tab);
  });
});

els.winnerCloseBtn.addEventListener('click', closeWinnerModal);
els.winnerModal.addEventListener('click', (e) => {
  if (e.target === els.winnerModal) closeWinnerModal();
});

els.winnerEliminateBtn.addEventListener('click', () => {
  if (appState.removableOptionId) {
    sendAction({
      type: 'delete_option',
      id: appState.removableOptionId,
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
  music.disconnect();
  handleUnexpectedDisconnect(event.payload);
});

listen('net_event', (event) => {
  const msg = event.payload;
  if (!msg) return;

  if (msg.type === 'state') {
    applyRoomState(msg.state);
  } else if (msg.type === 'private') {
    decision.receive(msg);
  } else if (msg.type === 'direct_message') {
    const received = shelf.receive(msg, appState.myUserId, appState.roomState?.users || []);
    if (!received) chat.receive(msg);
    else if (received !== true) {
      renderSavedLists();
      showToast(received.sharedBy + ' bir liste paylaştı. Listeler sekmesinden açabilirsiniz.');
    }
  } else if (msg.type === 'spin_start') {
    const spin = msg.spin;
    closeWinnerModal();
    appState.activeSpin = spin;
    appState.localSpinAnimating = true;
    els.spinStatusBar.textContent = `${spin.spinner_name} çarkı çeviriyor...`;
    els.spinStatusBar.classList.remove('hidden');
    els.spinBtn.disabled = true;
    els.wheelCenterBtn.disabled = true;

    wheel.setOptions(wheelOptions(appState.roomState?.options, spin.slices));
    wheel.spinTo(spin, () => {
      appState.localSpinAnimating = false;
      els.spinStatusBar.classList.add('hidden');
    });
  } else if (msg.type === 'spin_finished') {
    appState.localSpinAnimating = false;
    els.spinStatusBar.classList.add('hidden');
    if (appState.activeSpin && appState.activeSpin.spin_id === msg.spin_id) {
      if (!msg.eliminated_id || msg.entry.outcome?.kind === 'winner') {
        music.duck();
        playWin();
        launchConfetti(els.confettiCanvas);
      }
      // Joint decision shows and votes on the result in its own panel.
      if (!appState.roomState?.decision) {
        openWinnerModal(appState.activeSpin, msg);
        extras.onSpinFinished(msg);
      }
      appState.activeSpin = null;
    }
  } else if (msg.type === 'error') {
    showToast(msg.message, true);
  }
});

function setUpdateButtonsState({ checking = false, hasUpdate = false, latestVersion = '' } = {}) {
  els.checkUpdateBtn.disabled = checking;
  els.checkUpdateBtn.textContent = checking
    ? 'Denetleniyor...'
    : hasUpdate
      ? `Güncelleme (v${latestVersion})`
      : 'Güncelleme Denetle';
  for (const button of [els.checkUpdateBtn, els.lobbySettingsBtn, els.roomSettingsBtn]) {
    button.classList.toggle('btn-has-update', hasUpdate);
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
  els.updateNotes.innerHTML = renderReleaseNotesHtml(info.release_notes);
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
      els.settingsVersion.textContent = els.appVersion.textContent;
      if (els.titlebarVersion) els.titlebarVersion.textContent = els.appVersion.textContent;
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
  } finally {
    els.updateCloseBtn.disabled = false;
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

els.updateInstallBtn.addEventListener('click', handleInstallUpdate);
els.updateCloseBtn.addEventListener('click', closeUpdateModal);
els.updateModal.addEventListener('click', (e) => {
  if (e.target === els.updateModal) closeUpdateModal();
});

els.lobbySettingsBtn.addEventListener('click', () => openSettingsModal('appearance'));
els.roomSettingsBtn.addEventListener('click', () => openSettingsModal('appearance'));
els.settingsModal.querySelectorAll('[data-settings-tab]').forEach((btn) => {
  btn.addEventListener('click', () => setSettingsTab(btn.dataset.settingsTab));
});
els.themeCloseBtn.addEventListener('click', closeSettingsModal);
els.themeDoneBtn.addEventListener('click', closeSettingsModal);
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettingsModal();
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
  renderSettingsModal();
  showToast('Hazır tema renklerine dönüldü');
});
els.themeResetBtn.addEventListener('click', () => {
  appState.themePrefs = getDefaultThemePrefs();
  applyCurrentTheme();
  renderSettingsModal();
  showToast('Tema varsayılana sıfırlandı');
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || $('status-menu').matches(':popover-open')) return;
  if (!els.cropModal.classList.contains('hidden')) {
    closeCropModal();
  } else if (!els.profileViewModal.classList.contains('hidden')) {
    closeProfileViewModal();
  } else if (!els.updateModal.classList.contains('hidden')) {
    closeUpdateModal();
  } else if (!els.settingsModal.classList.contains('hidden')) {
    closeSettingsModal();
  } else if (!els.winnerModal.classList.contains('hidden')) {
    closeWinnerModal();
  } else {
    chat.close();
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

function renderSettingsModal() {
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
        renderSettingsModal();
      });
      els.themePresetGrid.appendChild(card);
    });
  }

  setChoices(els.themeFontSelect, FONT_PRESETS, prefs.fontId);

  // Segmented controls
  renderSegmentedButtons(els.themeSizeGroup, FONT_SIZE_PRESETS, prefs.fontSizeId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, fontSizeId: id };
    applyCurrentTheme();
    renderSettingsModal();
  });

  renderSegmentedButtons(els.themeRadiusGroup, RADIUS_PRESETS, prefs.radiusId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, radiusId: id };
    applyCurrentTheme();
    renderSettingsModal();
  });

  renderSegmentedButtons(els.themeBorderGroup, BORDER_WIDTH_PRESETS, prefs.borderWidthId, (id) => {
    appState.themePrefs = { ...appState.themePrefs, borderWidthId: id };
    applyCurrentTheme();
    renderSettingsModal();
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

      const input = colorButton(resolved.colors[field.key]);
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

  renderAudioSettings();
}

function setSettingsTab(tab = 'appearance') {
  const activeTab = ['appearance', 'profile', 'audio'].includes(tab) ? tab : 'appearance';
  els.settingsModal.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    const isActive = btn.dataset.settingsTab === activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  ['appearance', 'profile', 'audio'].forEach((name) => {
    const pane = $(`settings-tab-${name}`);
    const isActive = name === activeTab;
    pane.classList.toggle('active', isActive);
    pane.classList.toggle('hidden', !isActive);
  });
  els.themeResetBtn.classList.toggle('hidden', activeTab !== 'appearance');
  els.themeDoneBtn.classList.toggle('hidden', activeTab === 'profile');
  els.profileCancelBtn.classList.toggle('hidden', activeTab !== 'profile');
  els.profileSaveBtn.classList.toggle('hidden', activeTab !== 'profile');
  els.settingsModal.querySelector('.theme-modal-body').scrollTop = 0;
}

function openSettingsModal(tab = 'appearance', { focusName = false } = {}) {
  loadProfileDraftIntoEditor();
  renderSettingsModal();
  setSettingsTab(tab);
  els.settingsModal.classList.remove('hidden');
  if (focusName && tab === 'profile') {
    setTimeout(() => els.profileName.focus(), 0);
  }
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

// Initial load
initTitlebar();
applyCurrentTheme({ persist: false });
loadAppVersion();
refreshNetworkIps().then(() => {
  tryRestoreSession();
});
scanRooms();
if (shouldAutoCheck(localStorage.getItem('ennroll_last_update_check'))) {
  checkForUpdates({ manual: false });
}

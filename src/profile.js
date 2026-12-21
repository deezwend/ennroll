export const PROFILE_STORAGE_KEYS = {
  name: 'ennroll_name',
  color: 'ennroll_color',
  bio: 'ennroll_bio',
  avatar: 'ennroll_avatar',
  banner: 'ennroll_banner',
};

export const PROFILE_LIMITS = {
  nameMax: 20,
  bioMax: 140,
  avatarMaxBytes: 120 * 1024,
  bannerMaxBytes: 240 * 1024,
  avatarSize: 160,
  bannerWidth: 640,
  bannerHeight: 220,
};

const DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function sanitizeImageDataUrl(value, maxBytes = PROFILE_LIMITS.bannerMaxBytes) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!DATA_IMAGE_RE.test(trimmed)) return '';
  if (trimmed.length > maxBytes) return '';
  return trimmed;
}

export function normalizeProfile(raw = {}, fallbackColor = '#d96b27') {
  const name = typeof raw.name === 'string'
    ? raw.name.trim().slice(0, PROFILE_LIMITS.nameMax)
    : '';
  const color = typeof raw.color === 'string' && raw.color.trim()
    ? raw.color.trim()
    : fallbackColor;
  const bio = typeof raw.bio === 'string'
    ? raw.bio.replace(/\r\n/g, '\n').trim().slice(0, PROFILE_LIMITS.bioMax)
    : '';
  const avatar = sanitizeImageDataUrl(raw.avatar, PROFILE_LIMITS.avatarMaxBytes);
  const banner = sanitizeImageDataUrl(raw.banner, PROFILE_LIMITS.bannerMaxBytes);

  return { name, color, bio, avatar, banner };
}

export function loadProfile(storage = localStorage, fallbackColor = '#d96b27') {
  try {
    return normalizeProfile(
      {
        name: storage.getItem(PROFILE_STORAGE_KEYS.name) || '',
        color: storage.getItem(PROFILE_STORAGE_KEYS.color) || fallbackColor,
        bio: storage.getItem(PROFILE_STORAGE_KEYS.bio) || '',
        avatar: storage.getItem(PROFILE_STORAGE_KEYS.avatar) || '',
        banner: storage.getItem(PROFILE_STORAGE_KEYS.banner) || '',
      },
      fallbackColor
    );
  } catch {
    return normalizeProfile({}, fallbackColor);
  }
}

export function saveProfile(profile, storage = localStorage, fallbackColor = '#d96b27') {
  const normalized = normalizeProfile(profile, fallbackColor);
  try {
    storage.setItem(PROFILE_STORAGE_KEYS.name, normalized.name);
    storage.setItem(PROFILE_STORAGE_KEYS.color, normalized.color);
    storage.setItem(PROFILE_STORAGE_KEYS.bio, normalized.bio);
    if (normalized.avatar) {
      storage.setItem(PROFILE_STORAGE_KEYS.avatar, normalized.avatar);
    } else {
      storage.removeItem(PROFILE_STORAGE_KEYS.avatar);
    }
    if (normalized.banner) {
      storage.setItem(PROFILE_STORAGE_KEYS.banner, normalized.banner);
    } else {
      storage.removeItem(PROFILE_STORAGE_KEYS.banner);
    }
  } catch {
    // Ignore storage quota/access errors so UI and room profile updates still proceed.
  }
  return normalized;
}

export function getInitialLetter(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return '?';
  return trimmed[0].toLocaleUpperCase('tr-TR');
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Görsel yüklenemedi.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

export function computeCropDrawRect({
  naturalWidth,
  naturalHeight,
  frameWidth,
  frameHeight,
  zoom = 1,
  offsetX = 0,
  offsetY = 0,
}) {
  const safeNatW = Math.max(1, naturalWidth || 1);
  const safeNatH = Math.max(1, naturalHeight || 1);
  const safeFrameW = Math.max(1, frameWidth || 1);
  const safeFrameH = Math.max(1, frameHeight || 1);
  const safeZoom = Math.min(3, Math.max(1, Number(zoom) || 1));

  const coverScale = Math.max(safeFrameW / safeNatW, safeFrameH / safeNatH);
  const drawW = safeNatW * coverScale * safeZoom;
  const drawH = safeNatH * coverScale * safeZoom;

  const maxOffsetX = Math.max(0, (drawW - safeFrameW) / 2);
  const maxOffsetY = Math.max(0, (drawH - safeFrameH) / 2);

  const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, Number(offsetX) || 0));
  const clampedY = Math.max(-maxOffsetY, Math.min(maxOffsetY, Number(offsetY) || 0));

  const x = (safeFrameW - drawW) / 2 + clampedX;
  const y = (safeFrameH - drawH) / 2 + clampedY;

  return {
    x,
    y,
    width: drawW,
    height: drawH,
    offsetX: clampedX,
    offsetY: clampedY,
    maxOffsetX,
    maxOffsetY,
    zoom: safeZoom,
  };
}

function encodeImageWithCrop(img, targetW, targetH, quality, crop = null) {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Görsel işlenemedi.');

  const rect = computeCropDrawRect({
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    frameWidth: targetW,
    frameHeight: targetH,
    zoom: crop?.zoom ?? 1,
    offsetX: (crop?.normOffsetX ?? 0) * targetW,
    offsetY: (crop?.normOffsetY ?? 0) * targetH,
  });

  ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height);

  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

export async function validateAndReadImageFile(file) {
  if (!file) throw new Error('Dosya seçilmedi.');
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('Lütfen bir görsel dosyası seçin.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Görsel çok büyük (en fazla 12 MB).');
  }
  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawUrl);
  return { rawUrl, img };
}

export function exportCroppedImage(img, kind, crop = null) {
  const isAvatar = kind === 'avatar';
  const maxW = isAvatar ? PROFILE_LIMITS.avatarSize : PROFILE_LIMITS.bannerWidth;
  const maxH = isAvatar ? PROFILE_LIMITS.avatarSize : PROFILE_LIMITS.bannerHeight;
  const maxBytes = isAvatar ? PROFILE_LIMITS.avatarMaxBytes : PROFILE_LIMITS.bannerMaxBytes;

  let quality = isAvatar ? 0.84 : 0.8;
  let encoded = encodeImageWithCrop(img, maxW, maxH, quality, crop);

  while (encoded.length > maxBytes && quality > 0.45) {
    quality -= 0.1;
    encoded = encodeImageWithCrop(img, maxW, maxH, quality, crop);
  }

  if (encoded.length > maxBytes) {
    const scale = 0.72;
    encoded = encodeImageWithCrop(
      img,
      Math.round(maxW * scale),
      Math.round(maxH * scale),
      0.7,
      crop
    );
  }

  const clean = sanitizeImageDataUrl(encoded, maxBytes);
  if (!clean) {
    throw new Error('Görsel sıkıştırılamadı. Farklı bir görsel deneyin.');
  }
  return clean;
}

export async function processImageFile(file, kind) {
  const { img } = await validateAndReadImageFile(file);
  return exportCroppedImage(img, kind, null);
}

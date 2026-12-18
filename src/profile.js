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

function encodeCanvasCover(img, targetW, targetH, quality) {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Görsel işlenemedi.');

  const srcRatio = img.naturalWidth / img.naturalHeight;
  const dstRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (srcRatio > dstRatio) {
    sw = img.naturalHeight * dstRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / dstRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

export async function processImageFile(file, kind) {
  if (!file) throw new Error('Dosya seçilmedi.');
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('Lütfen bir görsel dosyası seçin.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Görsel çok büyük (en fazla 12 MB).');
  }

  const rawUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawUrl);

  const isAvatar = kind === 'avatar';
  const maxW = isAvatar ? PROFILE_LIMITS.avatarSize : PROFILE_LIMITS.bannerWidth;
  const maxH = isAvatar ? PROFILE_LIMITS.avatarSize : PROFILE_LIMITS.bannerHeight;
  const maxBytes = isAvatar ? PROFILE_LIMITS.avatarMaxBytes : PROFILE_LIMITS.bannerMaxBytes;

  let quality = isAvatar ? 0.84 : 0.8;
  let encoded = encodeCanvasCover(img, maxW, maxH, quality);

  while (encoded.length > maxBytes && quality > 0.45) {
    quality -= 0.1;
    encoded = encodeCanvasCover(img, maxW, maxH, quality);
  }

  if (encoded.length > maxBytes) {
    const scale = 0.72;
    encoded = encodeCanvasCover(img, Math.round(maxW * scale), Math.round(maxH * scale), 0.7);
  }

  const clean = sanitizeImageDataUrl(encoded, maxBytes);
  if (!clean) {
    throw new Error('Görsel sıkıştırılamadı. Farklı bir görsel deneyin.');
  }
  return clean;
}

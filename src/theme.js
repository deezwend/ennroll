export const THEME_STORAGE_KEY = 'ennroll_theme';

export const DEFAULT_THEME_ID = 'classic-dark';

export const THEME_PRESETS = [
  {
    id: 'classic-dark',
    name: 'Klasik Koyu',
    mode: 'dark',
    colors: {
      bg: '#181614',
      surface: '#23201d',
      text: '#f5f0e8',
      accent: '#d96b27',
      green: '#3f7d58',
      danger: '#b83a4b',
      gold: '#dda93b',
    },
  },
  {
    id: 'paper-light',
    name: 'Kağıt Açık',
    mode: 'light',
    colors: {
      bg: '#f4efe6',
      surface: '#fbf8f2',
      text: '#221e1a',
      accent: '#c4581c',
      green: '#2e6b47',
      danger: '#a53240',
      gold: '#a67414',
    },
  },
  {
    id: 'forest',
    name: 'Orman',
    mode: 'dark',
    colors: {
      bg: '#141c17',
      surface: '#1d2821',
      text: '#edf3ee',
      accent: '#588f4e',
      green: '#3f7d58',
      danger: '#b54542',
      gold: '#cfa544',
    },
  },
  {
    id: 'clay-sand',
    name: 'Kil & Kum',
    mode: 'light',
    colors: {
      bg: '#ece2d3',
      surface: '#f7f0e6',
      text: '#2a211b',
      accent: '#b54e2c',
      green: '#446b42',
      danger: '#9c333a',
      gold: '#9c6f1d',
    },
  },
  {
    id: 'slate',
    name: 'Arduvaz',
    mode: 'dark',
    colors: {
      bg: '#181a1c',
      surface: '#222528',
      text: '#eef0f2',
      accent: '#c26a3d',
      green: '#467b5e',
      danger: '#b54550',
      gold: '#d4a442',
    },
  },
  {
    id: 'mono-ink',
    name: 'Mürekkep Koyu',
    mode: 'dark',
    colors: {
      bg: '#121212',
      surface: '#1d1d1d',
      text: '#f2f0ec',
      accent: '#d6d0c4',
      green: '#517d5e',
      danger: '#a84242',
      gold: '#c7a44a',
    },
  },
  {
    id: 'mono-paper',
    name: 'Mürekkep Açık',
    mode: 'light',
    colors: {
      bg: '#f2f2ef',
      surface: '#ffffff',
      text: '#1b1b1a',
      accent: '#30302e',
      green: '#3a6b4b',
      danger: '#a3323a',
      gold: '#996f16',
    },
  },
];

export const FONT_PRESETS = [
  {
    id: 'system',
    name: 'Varsayılan',
    stack: "'Segoe UI', system-ui, -apple-system, sans-serif",
  },
  {
    id: 'clean',
    name: 'Temiz Sans',
    stack: "'Calibri', 'Helvetica Neue', Arial, sans-serif",
  },
  {
    id: 'rounded',
    name: 'Sıcak Sans',
    stack: "'Trebuchet MS', 'Segoe UI', sans-serif",
  },
  {
    id: 'serif',
    name: 'Klasik Serif',
    stack: "Georgia, 'Times New Roman', serif",
  },
  {
    id: 'mono',
    name: 'Daktilo Mono',
    stack: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
  },
];

export const FONT_SIZE_PRESETS = [
  { id: 'compact', name: 'Küçük', px: 12 },
  { id: 'normal', name: 'Normal', px: 14 },
  { id: 'large', name: 'Büyük', px: 16 },
  { id: 'xlarge', name: 'Çok Büyük', px: 18 },
];

export const RADIUS_PRESETS = [
  { id: 'sharp', name: 'Keskin', radius: 0, radiusSm: 0 },
  { id: 'subtle', name: 'Hafif', radius: 6, radiusSm: 4 },
  { id: 'normal', name: 'Normal', radius: 10, radiusSm: 7 },
  { id: 'round', name: 'Yuvarlak', radius: 16, radiusSm: 11 },
];

export const BORDER_WIDTH_PRESETS = [
  { id: 'thin', name: 'İnce', px: 1 },
  { id: 'normal', name: 'Normal', px: 2 },
  { id: 'bold', name: 'Kalın', px: 3 },
];

export const CUSTOM_COLOR_FIELDS = [
  { key: 'bg', label: 'Arka Plan' },
  { key: 'surface', label: 'Yüzey / Kart' },
  { key: 'text', label: 'Metin' },
  { key: 'accent', label: 'Ana Vurgu' },
  { key: 'green', label: 'Onay' },
  { key: 'danger', label: 'Tehlike' },
  { key: 'gold', label: 'Altın' },
];

export function getPresetById(list, id, fallback = list[0]) {
  return list.find((item) => item.id === id) || fallback;
}

export function sanitizeHex(value, fallback = '#000000') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function hexToRgb(hex) {
  const safe = sanitizeHex(hex, '#000000');
  return {
    r: parseInt(safe.slice(1, 3), 16),
    g: parseInt(safe.slice(3, 5), 16),
    b: parseInt(safe.slice(5, 7), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function mixHex(hexA, hexB, weight = 0.5) {
  const t = Math.max(0, Math.min(1, Number(weight) || 0));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

export function getLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function isLightHex(hex) {
  return getLuminance(hex) > 0.45;
}

export function getContrastText(hex) {
  const lum = getLuminance(hex);
  return lum > 0.42 ? '#181614' : '#fffdf9';
}

export function getDefaultThemePrefs() {
  return {
    presetId: DEFAULT_THEME_ID,
    fontId: 'system',
    fontSizeId: 'normal',
    radiusId: 'normal',
    borderWidthId: 'normal',
    overrides: {},
  };
}

export function normalizeThemePrefs(raw) {
  const defaults = getDefaultThemePrefs();
  if (!raw || typeof raw !== 'object') return defaults;

  const preset = getPresetById(THEME_PRESETS, raw.presetId);
  const font = getPresetById(FONT_PRESETS, raw.fontId);
  const fontSize = getPresetById(FONT_SIZE_PRESETS, raw.fontSizeId, FONT_SIZE_PRESETS[1]);
  const radius = getPresetById(RADIUS_PRESETS, raw.radiusId, RADIUS_PRESETS[2]);
  const borderWidth = getPresetById(
    BORDER_WIDTH_PRESETS,
    raw.borderWidthId,
    BORDER_WIDTH_PRESETS[1]
  );

  const overrides = {};
  if (raw.overrides && typeof raw.overrides === 'object') {
    for (const field of CUSTOM_COLOR_FIELDS) {
      const candidate = raw.overrides[field.key];
      if (typeof candidate === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(candidate.trim())) {
        overrides[field.key] = sanitizeHex(candidate, preset.colors[field.key]);
      }
    }
  }

  return {
    presetId: preset.id,
    fontId: font.id,
    fontSizeId: fontSize.id,
    radiusId: radius.id,
    borderWidthId: borderWidth.id,
    overrides,
  };
}

export function resolveThemeTokens(rawPrefs) {
  const prefs = normalizeThemePrefs(rawPrefs);
  const preset = getPresetById(THEME_PRESETS, prefs.presetId);
  const font = getPresetById(FONT_PRESETS, prefs.fontId);
  const fontSize = getPresetById(FONT_SIZE_PRESETS, prefs.fontSizeId, FONT_SIZE_PRESETS[1]);
  const radius = getPresetById(RADIUS_PRESETS, prefs.radiusId, RADIUS_PRESETS[2]);
  const borderWidth = getPresetById(
    BORDER_WIDTH_PRESETS,
    prefs.borderWidthId,
    BORDER_WIDTH_PRESETS[1]
  );

  const colors = {
    bg: sanitizeHex(prefs.overrides.bg, preset.colors.bg),
    surface: sanitizeHex(prefs.overrides.surface, preset.colors.surface),
    text: sanitizeHex(prefs.overrides.text, preset.colors.text),
    accent: sanitizeHex(prefs.overrides.accent, preset.colors.accent),
    green: sanitizeHex(prefs.overrides.green, preset.colors.green),
    danger: sanitizeHex(prefs.overrides.danger, preset.colors.danger),
    gold: sanitizeHex(prefs.overrides.gold, preset.colors.gold),
  };

  const light = isLightHex(colors.bg);
  const shiftTarget = light ? '#000000' : '#ffffff';
  const elevated = mixHex(colors.surface, colors.text, light ? 0.05 : 0.07);
  const hover = mixHex(elevated, colors.text, light ? 0.06 : 0.09);
  const border = mixHex(colors.surface, colors.text, light ? 0.2 : 0.21);
  const borderStrong = mixHex(colors.surface, colors.text, light ? 0.34 : 0.32);
  const text2 = mixHex(colors.text, colors.bg, light ? 0.28 : 0.16);
  const placeholder = mixHex(colors.text, colors.bg, light ? 0.48 : 0.38);

  const accentHover = mixHex(colors.accent, shiftTarget, 0.12);
  const greenHover = mixHex(colors.green, shiftTarget, 0.12);
  const dangerHover = mixHex(colors.danger, shiftTarget, 0.12);

  const dangerBg = mixHex(colors.surface, colors.danger, light ? 0.14 : 0.24);
  const warnBg = mixHex(colors.surface, colors.gold, light ? 0.2 : 0.26);
  const verifyText = mixHex(colors.green, colors.text, light ? 0.25 : 0.52);

  const backdrop = light ? 'rgba(30, 26, 22, 0.55)' : 'rgba(12, 11, 10, 0.8)';

  const cssVars = {
    '--bg': colors.bg,
    '--surface': colors.surface,
    '--elevated': elevated,
    '--hover': hover,
    '--border': border,
    '--border-strong': borderStrong,
    '--text': colors.text,
    '--text-2': text2,
    '--placeholder': placeholder,
    '--accent': colors.accent,
    '--accent-hover': accentHover,
    '--accent-text': getContrastText(colors.accent),
    '--green': colors.green,
    '--green-hover': greenHover,
    '--green-text': getContrastText(colors.green),
    '--danger': colors.danger,
    '--danger-hover': dangerHover,
    '--danger-text': getContrastText(colors.danger),
    '--gold': colors.gold,
    '--gold-text': getContrastText(colors.gold),
    '--danger-bg': dangerBg,
    '--warn-bg': warnBg,
    '--verify-text': verifyText,
    '--backdrop': backdrop,
    '--radius': `${radius.radius}px`,
    '--radius-sm': `${radius.radiusSm}px`,
    '--border-w': `${borderWidth.px}px`,
    '--font': font.stack,
    '--font-size': `${fontSize.px}px`,
    '--font-size-sm': `${Math.max(11, fontSize.px - 1)}px`,
    '--font-size-xs': `${Math.max(11, fontSize.px - 2)}px`,
    '--font-size-lg': `${fontSize.px + 1}px`,
  };

  return {
    prefs,
    preset,
    mode: light ? 'light' : 'dark',
    colors,
    cssVars,
    wheel: {
      ringColor: colors.text,
      emptyBg: elevated,
      emptyText: colors.text,
      borderColor: colors.bg,
      fontFamily: font.stack,
    },
  };
}

export function applyThemeToDocument(prefs, doc = globalThis.document) {
  const resolved = resolveThemeTokens(prefs);
  if (doc && doc.documentElement) {
    const root = doc.documentElement;
    for (const [key, value] of Object.entries(resolved.cssVars)) {
      root.style.setProperty(key, value);
    }
    root.dataset.themeMode = resolved.mode;
    root.dataset.themeId = resolved.preset.id;
  }
  return resolved;
}

export function loadThemePrefs(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(THEME_STORAGE_KEY);
    if (!raw) return getDefaultThemePrefs();
    return normalizeThemePrefs(JSON.parse(raw));
  } catch {
    return getDefaultThemePrefs();
  }
}

export function saveThemePrefs(prefs, storage = globalThis.localStorage) {
  const normalized = normalizeThemePrefs(prefs);
  try {
    storage?.setItem(THEME_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

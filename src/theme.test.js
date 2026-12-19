import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  getContrastText,
  getDefaultThemePrefs,
  loadThemePrefs,
  mixHex,
  normalizeThemePrefs,
  resolveThemeTokens,
  sanitizeHex,
  saveThemePrefs,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
} from './theme.js';

const HEX_RE = /^#[0-9a-f]{6}$/;

test('sanitizeHex normalizes short/long hex and falls back safely', () => {
  assert.equal(sanitizeHex('#ABC'), '#aabbcc');
  assert.equal(sanitizeHex(' #123456 '), '#123456');
  assert.equal(sanitizeHex('not-a-color', '#181614'), '#181614');
  assert.equal(sanitizeHex(null, '#ffffff'), '#ffffff');
});

test('mixHex interpolates cleanly between flat hex colors', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
});

test('getContrastText returns high-contrast foreground for light and dark colors', () => {
  assert.equal(getContrastText('#181614'), '#fffdf9');
  assert.equal(getContrastText('#f4efe6'), '#181614');
  assert.equal(getContrastText('#d6d0c4'), '#181614');
  assert.equal(getContrastText('#30302e'), '#fffdf9');
});

test('all preset themes use valid flat solid hex colors without gradients or glow', () => {
  assert.ok(THEME_PRESETS.length >= 5);
  const ids = new Set();
  for (const preset of THEME_PRESETS) {
    assert.ok(!ids.has(preset.id), `Duplicate preset id: ${preset.id}`);
    ids.add(preset.id);
    for (const [key, value] of Object.entries(preset.colors)) {
      assert.match(value, HEX_RE, `${preset.id}.${key} must be #rrggbb`);
    }
    const resolved = resolveThemeTokens({ presetId: preset.id });
    for (const [varName, cssValue] of Object.entries(resolved.cssVars)) {
      assert.ok(!/gradient|shadow|neon/i.test(String(cssValue)), `${varName} has forbidden effect`);
    }
  }
});

test('normalizeThemePrefs handles invalid and missing values gracefully', () => {
  assert.deepEqual(normalizeThemePrefs(null), getDefaultThemePrefs());
  assert.deepEqual(normalizeThemePrefs('broken'), getDefaultThemePrefs());

  const normalized = normalizeThemePrefs({
    presetId: 'unknown-theme',
    fontId: 'mono',
    fontSizeId: 'large',
    radiusId: 'sharp',
    borderWidthId: 'bold',
    overrides: {
      accent: '#445566',
      bg: 'invalid',
      extra: '#ffffff',
    },
  });

  assert.equal(normalized.presetId, DEFAULT_THEME_ID);
  assert.equal(normalized.fontId, 'mono');
  assert.equal(normalized.fontSizeId, 'large');
  assert.equal(normalized.radiusId, 'sharp');
  assert.equal(normalized.borderWidthId, 'bold');
  assert.deepEqual(normalized.overrides, { accent: '#445566' });
});

test('resolveThemeTokens applies font, size, radius, border width, and color overrides', () => {
  const resolved = resolveThemeTokens({
    presetId: 'paper-light',
    fontId: 'serif',
    fontSizeId: 'xlarge',
    radiusId: 'round',
    borderWidthId: 'thin',
    overrides: {
      accent: '#2f5d50',
    },
  });

  assert.equal(resolved.mode, 'light');
  assert.equal(resolved.colors.accent, '#2f5d50');
  assert.equal(resolved.cssVars['--accent'], '#2f5d50');
  assert.equal(resolved.cssVars['--accent-text'], '#fffdf9');
  assert.equal(resolved.cssVars['--font-size'], '18px');
  assert.equal(resolved.cssVars['--radius'], '16px');
  assert.equal(resolved.cssVars['--radius-sm'], '11px');
  assert.equal(resolved.cssVars['--border-w'], '1px');
  assert.ok(resolved.cssVars['--font'].includes('Georgia'));
  assert.equal(resolved.wheel.ringColor, resolved.colors.text);
  assert.equal(resolved.wheel.borderColor, resolved.colors.bg);
  assert.equal(resolved.wheel.fontFamily, resolved.cssVars['--font']);
});

test('applyThemeToDocument sets CSS custom properties and data attributes', () => {
  const props = new Map();
  const fakeDoc = {
    documentElement: {
      dataset: {},
      style: {
        setProperty(key, value) {
          props.set(key, value);
        },
      },
    },
  };

  applyThemeToDocument({ presetId: 'forest', fontSizeId: 'compact' }, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.themeId, 'forest');
  assert.equal(fakeDoc.documentElement.dataset.themeMode, 'dark');
  assert.equal(props.get('--font-size'), '12px');
  assert.equal(props.get('--bg'), '#141c17');
});

test('loadThemePrefs and saveThemePrefs round-trip with storage', () => {
  const data = new Map();
  const storage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, v),
  };

  const saved = saveThemePrefs(
    { presetId: 'slate', fontId: 'clean', overrides: { gold: '#b88a2e' } },
    storage
  );
  assert.ok(data.has(THEME_STORAGE_KEY));

  const loaded = loadThemePrefs(storage);
  assert.deepEqual(loaded, saved);

  storage.setItem(THEME_STORAGE_KEY, '{not-json');
  assert.deepEqual(loadThemePrefs(storage), getDefaultThemePrefs());
});

test('Theme CSS contains no gradients, glow, or box-shadow/text-shadow effects', () => {
  const css = ['styles.css', 'controls.css']
    .map(file => fs.readFileSync(path.resolve(process.cwd(), 'src', file), 'utf8')).join('\n');
  assert.ok(!/linear-gradient|radial-gradient|conic-gradient/i.test(css), 'No CSS gradients allowed');
  assert.ok(!/\bbox-shadow\s*:/i.test(css), 'No box-shadow allowed');
  assert.ok(!/\btext-shadow\s*:/i.test(css), 'No text-shadow allowed');
  assert.ok(!/\bfilter\s*:\s*drop-shadow/i.test(css), 'No drop-shadow allowed');
});

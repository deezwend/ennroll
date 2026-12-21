import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCropDrawRect,
  getInitialLetter,
  loadProfile,
  normalizeProfile,
  PROFILE_LIMITS,
  PROFILE_STORAGE_KEYS,
  sanitizeImageDataUrl,
  saveProfile,
} from './profile.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  };
}

test('normalizeProfile trims and enforces length limits', () => {
  const p = normalizeProfile(
    {
      name: '  ' + 'A'.repeat(40) + '  ',
      color: '#123456',
      bio: '  Merhaba\r\ndünya ' + 'x'.repeat(200),
      avatar: 'data:image/webp;base64,AAAA',
      banner: 'javascript:alert(1)',
    },
    '#abcdef'
  );

  assert.equal(p.name.length, PROFILE_LIMITS.nameMax);
  assert.equal(p.color, '#123456');
  assert.equal(p.bio.length, PROFILE_LIMITS.bioMax);
  assert.equal(p.bio.startsWith('Merhaba\ndünya'), true);
  assert.equal(p.avatar, 'data:image/webp;base64,AAAA');
  assert.equal(p.banner, '');
});

test('sanitizeImageDataUrl rejects invalid schemes and oversized strings', () => {
  assert.equal(sanitizeImageDataUrl('https://example.com/a.png'), '');
  assert.equal(sanitizeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(
    sanitizeImageDataUrl('data:image/png;base64,' + 'A'.repeat(50), 30),
    ''
  );
  assert.equal(
    sanitizeImageDataUrl('data:image/jpeg;base64,abcd1234', 100),
    'data:image/jpeg;base64,abcd1234'
  );
});

test('saveProfile and loadProfile round-trip and remove empty image keys', () => {
  const storage = createMemoryStorage();
  saveProfile(
    {
      name: 'Deniz',
      color: '#3f7d58',
      bio: 'Çark ustası',
      avatar: 'data:image/png;base64,iVBORw0KGgo=',
      banner: 'data:image/jpeg;base64,/9j/4AAQ',
    },
    storage
  );

  const loaded = loadProfile(storage);
  assert.deepEqual(loaded, {
    name: 'Deniz',
    color: '#3f7d58',
    bio: 'Çark ustası',
    avatar: 'data:image/png;base64,iVBORw0KGgo=',
    banner: 'data:image/jpeg;base64,/9j/4AAQ',
  });

  saveProfile(
    {
      name: 'Deniz',
      color: '#3f7d58',
      bio: '',
      avatar: '',
      banner: '',
    },
    storage
  );
  const dump = storage.dump();
  assert.equal(PROFILE_STORAGE_KEYS.avatar in dump, false);
  assert.equal(PROFILE_STORAGE_KEYS.banner in dump, false);
});

test('getInitialLetter uses Turkish uppercase', () => {
  assert.equal(getInitialLetter('irem'), 'İ');
  assert.equal(getInitialLetter('  ali'), 'A');
  assert.equal(getInitialLetter(''), '?');
});

test('computeCropDrawRect covers frame and clamps pan offsets', () => {
  const tall = computeCropDrawRect({
    naturalWidth: 1000,
    naturalHeight: 1000,
    frameWidth: 640,
    frameHeight: 220,
    zoom: 1,
    offsetX: 999,
    offsetY: -999,
  });
  assert.equal(tall.width, 640);
  assert.equal(tall.height, 640);
  assert.equal(tall.offsetX, 0);
  assert.equal(tall.offsetY, -210);
  assert.equal(tall.y, -420);

  const zoomed = computeCropDrawRect({
    naturalWidth: 640,
    naturalHeight: 220,
    frameWidth: 640,
    frameHeight: 220,
    zoom: 2,
    offsetX: 100,
    offsetY: -50,
  });
  assert.equal(zoomed.width, 1280);
  assert.equal(zoomed.height, 440);
  assert.equal(zoomed.offsetX, 100);
  assert.equal(zoomed.offsetY, -50);
  assert.equal(zoomed.maxOffsetX, 320);
  assert.equal(zoomed.maxOffsetY, 110);
});

test('saveProfile ignores storage quota errors cleanly', () => {
  const brokenStorage = {
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const saved = saveProfile({ name: 'Ada', color: '#111111', bio: 'Merhaba' }, brokenStorage);
  assert.equal(saved.name, 'Ada');
  assert.equal(saved.color, '#111111');
});

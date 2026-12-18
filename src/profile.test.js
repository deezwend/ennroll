import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

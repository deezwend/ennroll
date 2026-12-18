import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_CHECK_INTERVAL_MS,
  clampProgressPercent,
  formatBytes,
  formatProgressLabel,
  formatUpdateSummary,
  shouldAutoCheck,
} from './updater.js';

test('formatBytes formats sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(15 * 1024 * 1024), '15.0 MB');
  assert.equal(formatBytes(-5), '-');
  assert.equal(formatBytes(null), '-');
});

test('shouldAutoCheck respects interval and handles missing/invalid timestamps', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoCheck(null, now), true);
  assert.equal(shouldAutoCheck('invalid', now), true);
  assert.equal(shouldAutoCheck(0, now), true);
  assert.equal(shouldAutoCheck(now - AUTO_CHECK_INTERVAL_MS + 1000, now), false);
  assert.equal(shouldAutoCheck(now - AUTO_CHECK_INTERVAL_MS, now), true);
  assert.equal(shouldAutoCheck(now + 5000, now), true);
});

test('clampProgressPercent clamps out-of-range values', () => {
  assert.equal(clampProgressPercent({ percent: -10 }), 0);
  assert.equal(clampProgressPercent({ percent: 42.5 }), 42.5);
  assert.equal(clampProgressPercent({ percent: 150 }), 100);
  assert.equal(clampProgressPercent(null), 0);
});

test('formatUpdateSummary returns readable Turkish status', () => {
  assert.equal(
    formatUpdateSummary({ current_version: '1.0.0', latest_version: '1.0.0', has_update: false }),
    'Güncel sürümü kullanıyorsun (v1.0.0)'
  );
  assert.equal(
    formatUpdateSummary({ current_version: '1.0.0', latest_version: '1.3.0', has_update: true }),
    'Yeni sürüm hazır: v1.0.0 → v1.3.0'
  );
});

test('formatProgressLabel formats progress with and without total size', () => {
  assert.equal(
    formatProgressLabel({ downloaded: 5 * 1024 * 1024, total: 10 * 1024 * 1024, percent: 50 }),
    'İndiriliyor... %50 (5.00 MB / 10.0 MB)'
  );
  assert.equal(
    formatProgressLabel({ downloaded: 2048, total: null, percent: 0 }),
    'İndiriliyor... 2.00 KB'
  );
});

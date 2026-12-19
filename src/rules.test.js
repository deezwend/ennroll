import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptNeed,
  canTouch,
  roomControls,
  sliceAngles,
  undoLabel,
  waitingFor,
  wheelOptions,
} from './rules.js';

const room = {
  host_id: 'h',
  permissions: { add: true, manage: false, spin: false, settings: false },
  options: [{ id: '1', author_id: 'a' }, { id: '2', author_id: 'h', disabled: true }],
  users: [{ id: 'h', name: 'Host' }, { id: 'a', name: 'Ada' }],
  offline_users: [{ id: 'b', name: 'Bora' }],
};

test('host keeps every permission and guests keep their own options', () => {
  const host = roomControls(room, 'h');
  assert.ok(host.manage && host.spin && host.settings);
  const guest = roomControls(room, 'a');
  assert.ok(!guest.manage && !guest.spin && !guest.settings);
  assert.equal(guest.enabled, 1);
  assert.ok(canTouch(guest, room.options[0], 'a'));
  assert.ok(!canTouch(guest, room.options[1], 'a'));
});

test('a running joint decision locks the classic options', () => {
  assert.ok(!roomControls(room, 'h').locked);
  assert.ok(roomControls({ ...room, decision: { phase: 'suggest' } }, 'h').locked);
});

test('wheel follows the host slices and their weights', () => {
  const shown = wheelOptions(room.options, [{ id: '2', weight: 0.5 }, { id: 'gone', weight: 1 }]);
  assert.deepEqual(shown.map((o) => [o.id, o.weight]), [['2', 0.5]]);
  assert.equal(wheelOptions(room.options, undefined), room.options);
  const [small, big] = sliceAngles([1, 3]);
  assert.equal(small.size, Math.PI / 2);
  assert.equal(big.start, Math.PI / 2);
});

test('only connected members are awaited', () => {
  const waiting = (phase) =>
    waitingFor({ ...room, decision: { phase, ready: ['h'], voted: ['a'] } });
  assert.deepEqual(waiting('suggest'), ['Ada']);
  assert.deepEqual(waiting('vote'), ['Host']);
  assert.deepEqual(waiting('done'), []);
});

test('vote thresholds and undo labels', () => {
  assert.equal(acceptNeed('majority', 4), 3);
  assert.equal(acceptNeed('two_thirds', 4), 3);
  assert.equal(acceptNeed('unanimous', 4), 4);
  assert.equal(undoLabel({ kind: 'clear', count: 3 }), '3 seçenek temizlendi');
  assert.equal(undoLabel(null), '');
});

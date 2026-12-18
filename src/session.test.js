import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createReconnectController,
  formatRoomAddress,
  getMigrationCandidates,
  getMigrationRole,
  getNextMigrationTarget,
  getReconnectDelayMs,
  isValidPersistedSession,
  MIGRATION_RECONNECT_DELAYS_MS,
  RECONNECT_DELAYS_MS,
} from './session.js';

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map();
  return {
    scheduled,
    setTimer(fn, ms) {
      const id = nextId++;
      scheduled.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      scheduled.delete(id);
    },
    async runNext() {
      const first = scheduled.entries().next();
      if (first.done) return null;
      const [id, entry] = first.value;
      scheduled.delete(id);
      await entry.fn();
      return entry.ms;
    },
  };
}

test('getReconnectDelayMs returns progressive capped backoff delays', () => {
  assert.equal(getReconnectDelayMs(-1), RECONNECT_DELAYS_MS[0]);
  assert.equal(getReconnectDelayMs(0), RECONNECT_DELAYS_MS[0]);
  assert.equal(getReconnectDelayMs(1), RECONNECT_DELAYS_MS[1]);
  assert.equal(getReconnectDelayMs(99), RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1]);
  assert.equal(getReconnectDelayMs(0, [250, 500]), 250);
  assert.equal(getReconnectDelayMs(5, [250, 500]), 500);
});

test('isValidPersistedSession validates host and client payloads strictly', () => {
  assert.equal(isValidPersistedSession(null), false);
  assert.equal(isValidPersistedSession({ role: 'unknown' }), false);

  assert.equal(
    isValidPersistedSession({
      role: 'host',
      room_id: 'room-1',
      host_user_id: 'host-1',
      port: 45454,
    }),
    true
  );
  assert.equal(
    isValidPersistedSession({
      role: 'host',
      room_id: '',
      host_user_id: 'host-1',
      port: 45454,
    }),
    false
  );
  assert.equal(
    isValidPersistedSession({
      role: 'host',
      room_id: 'room-1',
      host_user_id: 'host-1',
      port: 0,
    }),
    false
  );

  assert.equal(
    isValidPersistedSession({
      role: 'client',
      host_ip: '26.10.20.30',
      port: 45454,
      user_id: 'u-1',
    }),
    true
  );
  assert.equal(
    isValidPersistedSession({
      role: 'client',
      host_ip: '   ',
      port: 45454,
    }),
    false
  );
  assert.equal(
    isValidPersistedSession({
      role: 'client',
      host_ip: '26.10.20.30',
      port: 70000,
    }),
    false
  );
});

test('formatRoomAddress falls back cleanly for missing ip or invalid port', () => {
  assert.equal(formatRoomAddress('26.1.2.3', 45454), '26.1.2.3:45454');
  assert.equal(formatRoomAddress(' 26.1.2.3 ', '50000'), '26.1.2.3:50000');
  assert.equal(formatRoomAddress('', 0), '127.0.0.1:45454');
});

test('createReconnectController retries with backoff until onReconnect succeeds', async () => {
  const timers = createFakeTimers();
  const attempts = [];
  const controller = createReconnectController({
    delaysMs: [100, 200, 400],
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onReconnect: async (attempt) => {
      attempts.push(attempt);
      if (attempt === 1) throw new Error('offline');
      return attempt === 2;
    },
  });

  controller.start();
  assert.equal(controller.isActive(), true);
  assert.equal(timers.scheduled.size, 1);

  // Calling start again while active must not duplicate timers.
  controller.start();
  assert.equal(timers.scheduled.size, 1);

  assert.equal(await timers.runNext(), 100);
  assert.equal(controller.isActive(), true);

  assert.equal(await timers.runNext(), 200);
  assert.equal(controller.isActive(), true);

  assert.equal(await timers.runNext(), 400);
  assert.equal(controller.isActive(), false);
  assert.equal(timers.scheduled.size, 0);
  assert.deepEqual(attempts, [0, 1, 2]);
});

test('createReconnectController stop cancels pending retry timer cleanly', () => {
  const timers = createFakeTimers();
  let called = false;
  const controller = createReconnectController({
    delaysMs: [100],
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onReconnect: async () => {
      called = true;
      return true;
    },
  });

  controller.start();
  assert.equal(timers.scheduled.size, 1);
  controller.stop();
  assert.equal(controller.isActive(), false);
  assert.equal(controller.getAttempt(), 0);
  assert.equal(timers.scheduled.size, 0);
  assert.equal(called, false);
});

test('getMigrationCandidates excludes host and keeps join order with peer_ip', () => {
  const roomState = {
    host_id: 'host-a',
    users: [
      { id: 'host-a', name: 'Host', is_host: true, peer_ip: '26.0.0.1' },
      { id: 'guest-b', name: 'Burak', is_host: false, peer_ip: '26.0.0.2' },
      { id: 'guest-c', name: 'Cem', is_host: false, peer_ip: ' 26.0.0.3 ' },
    ],
  };

  assert.deepEqual(getMigrationCandidates(roomState), [
    { id: 'guest-b', name: 'Burak', ip: '26.0.0.2' },
    { id: 'guest-c', name: 'Cem', ip: '26.0.0.3' },
  ]);
  assert.deepEqual(getMigrationCandidates(null), []);
});

test('getMigrationRole promotes first guest and directs remaining guests to follow', () => {
  const roomState = {
    host_id: 'host-a',
    users: [
      { id: 'host-a', name: 'Host', is_host: true, peer_ip: '' },
      { id: 'guest-b', name: 'Burak', is_host: false, peer_ip: '26.0.0.2' },
      { id: 'guest-c', name: 'Cem', is_host: false, peer_ip: '26.0.0.3' },
    ],
  };

  const bRole = getMigrationRole(roomState, 'guest-b');
  assert.equal(bRole.action, 'promote');
  assert.equal(bRole.index, 0);

  const cRole = getMigrationRole(roomState, 'guest-c');
  assert.equal(cRole.action, 'follow');
  assert.equal(cRole.index, 1);
  assert.equal(cRole.targetIndex, 0);
  assert.deepEqual(cRole.target, { id: 'guest-b', name: 'Burak', ip: '26.0.0.2' });

  const unknownRole = getMigrationRole(roomState, 'nobody');
  assert.equal(unknownRole.action, 'none');
});

test('getMigrationRole promotes sole remaining guest', () => {
  const roomState = {
    host_id: 'host-a',
    users: [
      { id: 'host-a', name: 'Host', is_host: true, peer_ip: '' },
      { id: 'guest-b', name: 'Burak', is_host: false, peer_ip: '26.0.0.2' },
    ],
  };

  const role = getMigrationRole(roomState, 'guest-b');
  assert.equal(role.action, 'promote');
  assert.equal(role.candidates.length, 1);
});

test('getNextMigrationTarget skips unreachable candidates and promotes self as fallback', () => {
  const candidates = [
    { id: 'guest-b', name: 'Burak', ip: '26.0.0.2' },
    { id: 'guest-c', name: 'Cem', ip: '' },
    { id: 'guest-d', name: 'Deniz', ip: '26.0.0.4' },
    { id: 'guest-e', name: 'Ege', ip: '26.0.0.5' },
  ];

  // From guest-b (index 0), guest-c has no IP so skip to guest-d.
  assert.deepEqual(getNextMigrationTarget(candidates, 'guest-e', 0), {
    action: 'follow',
    target: { id: 'guest-d', name: 'Deniz', ip: '26.0.0.4' },
    targetIndex: 2,
  });

  // From guest-d (index 2), next is guest-e (self) -> promote.
  assert.deepEqual(getNextMigrationTarget(candidates, 'guest-e', 2), {
    action: 'promote',
    target: null,
    targetIndex: 3,
  });

  // Fast migration retry schedule stays responsive.
  assert.ok(MIGRATION_RECONNECT_DELAYS_MS[0] <= 500);
});

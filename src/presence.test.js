import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresenceTracker, formatPresenceNotification, effectiveStatus, loadStatus, roomMembers, statusOf, statusLabel } from './presence.js';

test('sidebar retains disconnected members and recognizes them on return', () => {
  const me = { id: 'me' };
  const guest = { id: 'guest', name: 'Ali' };
  const active = roomMembers({ users: [me, guest] });
  const room = { users: [me], offline_users: [{ ...guest, status: 'offline' }] };
  const members = roomMembers(room);
  assert.deepEqual(members.map(u => u.id), ['me', 'guest']);
  assert.equal(statusLabel(statusOf(members[1])), 'Çevrimdışı');
  assert.deepEqual(room.users, [me]);
  const tracker = createPresenceTracker();
  tracker.update(active, 'me');
  assert.deepEqual(tracker.update(members, 'me').map(e => e.type), ['offline']);
  assert.deepEqual(tracker.update(members, 'me'), []);
  assert.deepEqual(tracker.update(active, 'me').map(e => e.type), ['online']);
  assert.deepEqual(roomMembers(null), []);
});

test('roomMembers deduplicates users by id keeping online entries first', () => {
  const room = {
    users: [
      { id: 'me', name: 'Ben', status: 'online' },
      { id: 'u1', name: 'Ali', status: 'idle' },
    ],
    offline_users: [
      { id: 'u1', name: 'Ali', status: 'offline' },
      { id: 'u2', name: 'Veli', status: 'offline' },
      { id: 'u2', name: 'Veli', status: 'offline' },
    ],
  };
  const members = roomMembers(room);
  assert.deepEqual(members.map(u => u.id), ['me', 'u1', 'u2']);
  assert.equal(members[1].status, 'idle');
});

test('formatPresenceNotification formats joined, online, and offline messages in Turkish', () => {
  assert.deepEqual(formatPresenceNotification({ type: 'joined', name: 'Ali' }), {
    title: 'Yeni Katılımcı',
    body: 'Ali odaya katıldı.',
  });
  assert.deepEqual(formatPresenceNotification({ type: 'online', name: 'Ayşe' }), {
    title: 'Çevrimiçi',
    body: 'Ayşe çevrimiçi oldu.',
  });
  assert.deepEqual(formatPresenceNotification({ type: 'offline', name: 'Mehmet' }), {
    title: 'Çevrimdışı',
    body: 'Mehmet çevrimdışı oldu.',
  });
  assert.deepEqual(formatPresenceNotification({ type: 'joined', name: '   ' }), {
    title: 'Yeni Katılımcı',
    body: 'Bir katılımcı odaya katıldı.',
  });
  assert.equal(formatPresenceNotification({ type: 'unknown', name: 'Ali' }), null);
});

test('createPresenceTracker suppresses notifications on initial snapshot', () => {
  const tracker = createPresenceTracker();
  const events = tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u1', name: 'Ali' },
    ],
    'me'
  );
  assert.deepEqual(events, []);
  assert.equal(tracker.isInitialized(), true);
});

test('createPresenceTracker detects new join, offline, and reconnect online events', () => {
  const tracker = createPresenceTracker();
  tracker.update([{ id: 'me', name: 'Ben' }], 'me');

  // New user joins
  const joined = tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u1', name: 'Ali' },
    ],
    'me'
  );
  assert.equal(joined.length, 1);
  assert.equal(joined[0].type, 'joined');
  assert.equal(joined[0].body, 'Ali odaya katıldı.');

  // User goes offline (removed from active users list)
  const offline = tracker.update([{ id: 'me', name: 'Ben' }], 'me');
  assert.equal(offline.length, 1);
  assert.equal(offline[0].type, 'offline');
  assert.equal(offline[0].body, 'Ali çevrimdışı oldu.');

  // Same user reconnects with same id -> online, not joined
  const online = tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u1', name: 'Ali' },
    ],
    'me'
  );
  assert.equal(online.length, 1);
  assert.equal(online[0].type, 'online');
  assert.equal(online[0].body, 'Ali çevrimiçi oldu.');
});

test('createPresenceTracker handles explicit online boolean flags', () => {
  const tracker = createPresenceTracker();
  tracker.update(
    [
      { id: 'me', name: 'Ben', online: true },
      { id: 'u2', name: 'Zeynep', online: true },
    ],
    'me'
  );

  const offline = tracker.update(
    [
      { id: 'me', name: 'Ben', online: true },
      { id: 'u2', name: 'Zeynep', online: false },
    ],
    'me'
  );
  assert.equal(offline.length, 1);
  assert.equal(offline[0].type, 'offline');
  assert.equal(offline[0].body, 'Zeynep çevrimdışı oldu.');

  const online = tracker.update(
    [
      { id: 'me', name: 'Ben', online: true },
      { id: 'u2', name: 'Zeynep', online: true },
    ],
    'me'
  );
  assert.equal(online.length, 1);
  assert.equal(online[0].type, 'online');
  assert.equal(online[0].body, 'Zeynep çevrimiçi oldu.');
});

test('createPresenceTracker ignores self and name updates', () => {
  const tracker = createPresenceTracker();
  tracker.update([{ id: 'u1', name: 'Ali' }], 'me');

  const selfAndRename = tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u1', name: 'Ali Yeni' },
    ],
    'me'
  );
  assert.deepEqual(selfAndRename, []);
});

test('createPresenceTracker reset clears history for next room session', () => {
  const tracker = createPresenceTracker();
  tracker.update([{ id: 'me', name: 'Ben' }], 'me');
  tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u1', name: 'Ali' },
    ],
    'me'
  );

  tracker.reset();
  assert.equal(tracker.isInitialized(), false);
  const afterReset = tracker.update(
    [
      { id: 'me', name: 'Ben' },
      { id: 'u2', name: 'Can' },
    ],
    'me'
  );
  assert.deepEqual(afterReset, []);
});

test('invisible users appear offline and do not announce joining or leaving', () => {
  const tracker = createPresenceTracker();
  tracker.update([]);
  const user = { id: 'a', status: 'offline' };
  assert.equal(statusLabel(statusOf(user)), 'Çevrimdışı');
  assert.equal(statusLabel(statusOf(user), true), 'Görünmez');
  assert.deepEqual(tracker.update([user]), []);
  assert.deepEqual(tracker.update([]), []);
  user.status = 'idle';
  assert.equal(tracker.update([user])[0].type, 'online');
  user.status = 'dnd';
  assert.deepEqual(tracker.update([user]), []);
  user.status = 'offline';
  assert.equal(tracker.update([user])[0].type, 'offline');
});

test('temporary status expires even while closed, unknown values use online', () => {
  const storage = { getItem: key => key.endsWith('_until') ? '5000' : 'idle' };
  assert.equal(loadStatus(storage, 4999).status, 'idle');
  assert.equal(loadStatus(storage, 5000).status, 'online');
  assert.equal(statusOf({ status: 'unknown' }), 'online');
});

test('only online follows system inactivity and resumes on input', () => {
  assert.equal(effectiveStatus('online', true), 'idle');
  assert.equal(effectiveStatus('online', false), 'online');
  for (const choice of ['idle', 'dnd', 'offline']) {
    assert.equal(effectiveStatus(choice, true), choice);
    assert.equal(effectiveStatus(choice, false), choice);
  }
});

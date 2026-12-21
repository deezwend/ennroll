export function roomMembers(room) {
  const result = [];
  const seenIds = new Set();
  for (const user of [...(room?.users ?? []), ...(room?.offline_users ?? [])]) {
    if (!user) continue;
    if (user.id) {
      const id = String(user.id);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    result.push(user);
  }
  return result;
}

export const statuses = {
  online: ['Çevrim içi'],
  idle: ['Boşta'],
  dnd: ['Rahatsız Etmeyin', 'Masaüstü bildirimleri almayacaksın'],
  offline: ['Görünmez', 'Çevrimdışı görüneceksin'],
};

export function statusOf(user) {
  if (user?.online === false) return 'offline';
  return Object.hasOwn(statuses, user?.status) ? user.status : 'online';
}

export function statusLabel(status, self = false) {
  return status === 'offline' && !self ? 'Çevrimdışı' : statuses[status][0];
}

export function loadStatus(storage, now = Date.now()) {
  const until = Number(storage.getItem('ennroll_status_until')) || 0;
  const status = statusOf({ status: storage.getItem('ennroll_status') });
  if (until && until <= now) return { status: 'online', until: 0 };
  return { status, until };
}

// Only the explicit choice is persisted. Automatic idle is temporary.
export function effectiveStatus(choice, idle) {
  return choice === 'online' && idle ? 'idle' : choice;
}

const DEFAULT_USER_NAME = 'Bir katılımcı';

function normalizeName(name) {
  const clean = String(name || '').trim();
  return clean || DEFAULT_USER_NAME;
}

function isUserOnline(user) {
  return statusOf(user) !== 'offline';
}

export function formatPresenceNotification(event) {
  const name = normalizeName(event?.name);
  switch (event?.type) {
    case 'joined':
      return {
        title: 'Yeni Katılımcı',
        body: `${name} odaya katıldı.`,
      };
    case 'online':
      return {
        title: 'Çevrimiçi',
        body: `${name} çevrimiçi oldu.`,
      };
    case 'offline':
      return {
        title: 'Çevrimdışı',
        body: `${name} çevrimdışı oldu.`,
      };
    default:
      return null;
  }
}

export function createPresenceTracker() {
  let initialized = false;
  const knownUsers = new Map();

  function reset() {
    initialized = false;
    knownUsers.clear();
  }

  function update(users, myUserId = null) {
    const list = Array.isArray(users) ? users : [];
    const selfId = myUserId ? String(myUserId) : null;
    const seenIds = new Set();
    const events = [];

    if (!initialized) {
      for (const user of list) {
        if (!user || !user.id) continue;
        const id = String(user.id);
        knownUsers.set(id, {
          name: normalizeName(user.name),
          online: isUserOnline(user),
        });
      }
      initialized = true;
      return events;
    }

    for (const user of list) {
      if (!user || !user.id) continue;
      const id = String(user.id);
      seenIds.add(id);
      const name = normalizeName(user.name);
      const online = isUserOnline(user);
      const prev = knownUsers.get(id);

      if (!prev) {
        knownUsers.set(id, { name, online });
        if (online && id !== selfId) {
          events.push({
            type: 'joined',
            userId: id,
            name,
            ...formatPresenceNotification({ type: 'joined', name }),
          });
        }
        continue;
      }

      if (prev.online !== online && id !== selfId) {
        const type = online ? 'online' : 'offline';
        events.push({
          type,
          userId: id,
          name: online ? name : prev.name,
          ...formatPresenceNotification({ type, name: online ? name : prev.name }),
        });
      }

      knownUsers.set(id, { name, online });
    }

    for (const [id, prev] of knownUsers.entries()) {
      if (!seenIds.has(id) && prev.online) {
        knownUsers.set(id, { name: prev.name, online: false });
        if (id !== selfId) {
          events.push({
            type: 'offline',
            userId: id,
            name: prev.name,
            ...formatPresenceNotification({ type: 'offline', name: prev.name }),
          });
        }
      }
    }

    return events;
  }

  return {
    reset,
    update,
    isInitialized: () => initialized,
  };
}

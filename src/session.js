export const RECONNECT_DELAYS_MS = [1500, 3000, 5000, 8000, 10000];
export const MIGRATION_RECONNECT_DELAYS_MS = [450, 900, 1500, 2500];

export function getMigrationCandidates(roomState) {
  if (!roomState || !Array.isArray(roomState.users)) {
    return [];
  }
  return roomState.users
    .filter((u) => u && !u.is_host && u.id && u.id !== roomState.host_id)
    .map((u) => ({
      id: String(u.id),
      name: String(u.name || 'Oyuncu'),
      ip: String(u.peer_ip || '').trim(),
    }));
}

export function getMigrationRole(roomState, myUserId) {
  const candidates = getMigrationCandidates(roomState);
  if (!myUserId || candidates.length === 0) {
    return { action: 'none', candidates, index: -1, target: null };
  }
  const index = candidates.findIndex((c) => c.id === myUserId);
  if (index === 0) {
    return { action: 'promote', candidates, index: 0, target: null };
  }
  if (index > 0) {
    return {
      action: 'follow',
      candidates,
      index,
      target: candidates[0],
      targetIndex: 0,
    };
  }
  return { action: 'none', candidates, index: -1, target: null };
}

export function getNextMigrationTarget(candidates, myUserId, currentTargetIndex = 0) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { action: 'none', target: null, targetIndex: -1 };
  }
  for (let i = currentTargetIndex + 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (candidate.id === myUserId) {
      return { action: 'promote', target: null, targetIndex: i };
    }
    if (candidate.ip) {
      return { action: 'follow', target: candidate, targetIndex: i };
    }
  }
  return { action: 'none', target: null, targetIndex: -1 };
}

export function getReconnectDelayMs(attempt, delaysMs = RECONNECT_DELAYS_MS) {
  if (!Array.isArray(delaysMs) || delaysMs.length === 0) {
    return 3000;
  }
  const idx = Math.max(0, Math.min(Math.floor(Number(attempt) || 0), delaysMs.length - 1));
  return delaysMs[idx];
}

export function isValidPersistedSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.role === 'host') {
    return Boolean(
      typeof session.room_id === 'string' &&
        session.room_id.trim() &&
        typeof session.host_user_id === 'string' &&
        session.host_user_id.trim() &&
        Number.isInteger(session.port) &&
        session.port > 0 &&
        session.port <= 65535
    );
  }
  if (session.role === 'client') {
    return Boolean(
      typeof session.host_ip === 'string' &&
        session.host_ip.trim() &&
        Number.isInteger(session.port) &&
        session.port > 0 &&
        session.port <= 65535
    );
  }
  return false;
}

export function formatRoomAddress(ip, port = 45454) {
  const cleanIp = String(ip || '').trim() || '127.0.0.1';
  const cleanPort = Number.isInteger(Number(port)) && Number(port) > 0 ? Number(port) : 45454;
  return `${cleanIp}:${cleanPort}`;
}

export function createReconnectController({
  onReconnect,
  delaysMs = RECONNECT_DELAYS_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let timerId = null;
  let active = false;
  let inFlight = false;
  let attempt = 0;

  function clearPending() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    if (!active) return;
    clearPending();
    const delay = getReconnectDelayMs(attempt, delaysMs);
    timerId = setTimer(async () => {
      timerId = null;
      if (!active || inFlight) return;
      inFlight = true;
      const currentAttempt = attempt;
      attempt += 1;
      let ok = false;
      try {
        ok = Boolean(await onReconnect(currentAttempt));
      } catch {
        ok = false;
      } finally {
        inFlight = false;
      }
      if (!active) return;
      if (ok) {
        stop();
      } else {
        scheduleNext();
      }
    }, delay);
  }

  function start(initialAttempt = 0) {
    if (active) return;
    active = true;
    attempt = Math.max(0, Math.floor(Number(initialAttempt) || 0));
    scheduleNext();
  }

  function stop() {
    active = false;
    inFlight = false;
    attempt = 0;
    clearPending();
  }

  return {
    start,
    stop,
    isActive: () => active,
    getAttempt: () => attempt,
  };
}

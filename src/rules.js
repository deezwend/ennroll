// Pure view rules. The host enforces all of them again.

export function roomControls(room, me) {
  const host = Boolean(room && me && room.host_id === me);
  const permissions = room?.permissions || {};
  const may = (key) => host || permissions[key] !== false;
  const deciding = Boolean(room?.decision);
  return {
    host,
    add: may('add'),
    manage: may('manage'),
    spin: may('spin'),
    settings: may('settings'),
    deciding,
    locked: deciding || Boolean(room?.is_spinning || room?.ready_mode),
    enabled: (room?.options || []).filter((o) => !o.disabled).length,
  };
}

export function canTouch(controls, option, me) {
  return controls.manage || (controls.add && option.author_id === me);
}

export function historyLabel(entry) {
  if (entry.outcome?.kind === 'winner') return `Kazanan · ${entry.text}`;
  if (entry.outcome?.kind === 'eliminated') return `Elenen · ${entry.text}`;
  return entry.text;
}

/** Options in wheel order, each with its slice weight. */
export function wheelOptions(options, slices) {
  if (!slices) return options || [];
  const byId = new Map((options || []).map((o) => [o.id, o]));
  return slices.flatMap(({ id, weight }) => (byId.has(id) ? [{ ...byId.get(id), weight }] : []));
}

export function sliceAngles(weights) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let at = 0;
  return weights.map((w) => {
    const size = (w / total) * Math.PI * 2;
    const slice = { start: at, size };
    at += size;
    return slice;
  });
}

export function acceptNeed(rule, members) {
  if (rule === 'unanimous') return members;
  if (rule === 'two_thirds') return Math.ceil((members * 2) / 3);
  return Math.floor(members / 2) + 1;
}

/** Connected members the current step is still waiting for. */
export function waitingFor(room) {
  const decision = room?.decision;
  if (!decision) return [];
  const done = decision.phase === 'vote' ? decision.voted : decision.ready;
  if (!['suggest', 'veto', 'vote'].includes(decision.phase)) return [];
  return room.users.filter((u) => !done.includes(u.id)).map((u) => u.name);
}

export function undoLabel(undo) {
  if (!undo) return '';
  return {
    delete: 'Seçenek silindi',
    clear: `${undo.count} seçenek temizlendi`,
    replace: 'Seçenekler değiştirildi',
    clear_history: `${undo.count} sonuç temizlendi`,
  }[undo.kind];
}

export const REPEAT_MODES = [
  { id: 'off', name: 'Kapalı', values: [] },
  { id: 'last_n', name: 'Son N sonuç', values: [1, 2, 3, 5, 10], unit: 'sonuç' },
  { id: 'days', name: 'Gün', values: [1, 2, 3, 7, 14, 30], unit: 'gün' },
  { id: 'cycle', name: 'Tam döngü', values: [] },
  { id: 'hours', name: 'Süre', values: [1, 3, 6, 12, 24, 48], unit: 'saat' },
];

export const DEFAULT_DECISION = {
  suggestion_limit: 3,
  anonymous: true,
  veto_limit: 1,
  veto_secret: true,
  countdown_secs: 5,
  vote: true,
  accept: 'majority',
  max_respins: 1,
};

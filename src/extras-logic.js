import { historyLabel } from './rules.js';

export const MAX_OPTION_CHARS = 48;
export const MAX_SHARE_CHARS = 1000;
export const DEFAULT_CHAIN_STEP_DELAY_MS = 1400;
export const STORAGE_KEYS = {
  teamHistory: 'ennroll_team_history_v1',
  chains: 'ennroll_chains_v1',
  teamPrefs: 'ennroll_team_prefs_v1',
};

export const TEAM_NAMES_TR = [
  'A Takımı',
  'B Takımı',
  'C Takımı',
  'D Takımı',
  'E Takımı',
  'F Takımı',
  'G Takımı',
  'H Takımı',
];

export function normalizeText(value) {
  return String(value ?? '').trim().toLocaleLowerCase('tr-TR');
}

export function truncateChars(value, max = MAX_SHARE_CHARS) {
  const str = String(value ?? '');
  if (str.length <= max) return str;
  const chars = [...str];
  if (chars.length <= max) return str;
  return chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…';
}

export function makeId(prefix = 'x') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function onlinePlayersFromState(state, { includeSelf = true, selfId = null } = {}) {
  const users = Array.isArray(state?.users) ? state.users : [];
  const self = selfId ? String(selfId) : null;
  const seen = new Set();
  const result = [];
  for (const user of users) {
    if (!user || !user.id) continue;
    const id = String(user.id);
    if (seen.has(id)) continue;
    if (user.online === false || user.status === 'offline') continue;
    if (!includeSelf && self && id === self) continue;
    seen.add(id);
    result.push({
      id,
      name: String(user.name || 'Oyuncu').trim() || 'Oyuncu',
      color: user.color || '#d96b27',
      is_host: Boolean(user.is_host),
      status: user.status || 'online',
      avatar: user.avatar || '',
    });
  }
  return result;
}

export function pairKey(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  return x < y ? `${x}\0${y}` : `${y}\0${x}`;
}

export function countPreviousPairings(teamHistory = []) {
  const counts = new Map();
  const list = Array.isArray(teamHistory) ? teamHistory : [];
  // Recent rounds weigh more heavily so consecutive repeats are minimized first.
  list.forEach((round, roundIndex) => {
    const weight = Math.max(1, roundIndex + 1);
    const teams = Array.isArray(round?.teams) ? round.teams : [];
    for (const team of teams) {
      const ids = (Array.isArray(team?.memberIds) ? team.memberIds : []).filter(Boolean).map(String);
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const key = pairKey(ids[i], ids[j]);
          counts.set(key, (counts.get(key) || 0) + weight);
        }
      }
    }
  });
  return counts;
}

function buildConnectedGroups(ids, togetherRules = []) {
  const parent = new Map();
  for (const id of ids) parent.set(id, id);
  const find = (x) => {
    let cur = x;
    while (parent.get(cur) !== cur) cur = parent.get(cur);
    let node = x;
    while (parent.get(node) !== node) {
      const next = parent.get(node);
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  const union = (a, b) => {
    if (!parent.has(a) || !parent.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const rule of togetherRules) {
    if (!rule) continue;
    const a = String(rule.a ?? '');
    const b = String(rule.b ?? '');
    if (a && b && a !== b) union(a, b);
  }
  const map = new Map();
  for (const id of ids) {
    const root = find(id);
    if (!map.has(root)) map.set(root, []);
    map.get(root).push(id);
  }
  return [...map.values()];
}

function shuffleWithRng(list, rng = Math.random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function buildTeams({
  players = [],
  teamCount = 2,
  captains = [],
  together = [],
  apart = [],
  avoidRepeats = true,
  previousRounds = [],
  rng = Math.random,
} = {}) {
  const validPlayers = [];
  const seen = new Set();
  for (const p of players) {
    if (!p || !p.id) continue;
    const id = String(p.id);
    if (seen.has(id)) continue;
    seen.add(id);
    validPlayers.push({
      id,
      name: String(p.name || 'Oyuncu').trim() || 'Oyuncu',
      color: p.color || '#d96b27',
      avatar: p.avatar || '',
    });
  }

  const maxTeams = Math.max(2, Math.min(8, Math.floor(Number(teamCount) || 2)));
  const actualTeamCount = validPlayers.length === 0 ? maxTeams : Math.min(maxTeams, Math.max(2, validPlayers.length));
  if (validPlayers.length < 2) {
    return {
      ok: false,
      error: 'Takım kurmak için en az 2 oyuncu seçmelisin.',
      teams: [],
      warnings: [],
      repeatScore: 0,
      conflicts: 0,
    };
  }

  const byId = new Map(validPlayers.map((p) => [p.id, p]));
  const ids = validPlayers.map((p) => p.id);

  // Deduplicate and filter valid captains
  const captainIds = [];
  for (const rawId of Array.isArray(captains) ? captains : []) {
    const id = String(rawId);
    if (byId.has(id) && !captainIds.includes(id) && captainIds.length < actualTeamCount) {
      captainIds.push(id);
    }
  }

  const cleanApart = (Array.isArray(apart) ? apart : [])
    .filter((r) => r && byId.has(String(r.a)) && byId.has(String(r.b)) && String(r.a) !== String(r.b))
    .map((r) => ({ a: String(r.a), b: String(r.b) }));

  const cleanTogether = (Array.isArray(together) ? together : [])
    .filter((r) => r && byId.has(String(r.a)) && byId.has(String(r.b)) && String(r.a) !== String(r.b))
    .map((r) => ({ a: String(r.a), b: String(r.b) }));

  const groups = buildConnectedGroups(ids, cleanTogether);
  const warnings = [];

  // Detect direct contradictions where two captains or an apart pair share a together-group.
  const groupOf = new Map();
  groups.forEach((group, gi) => {
    for (const id of group) groupOf.set(id, gi);
  });

  const captainSet = new Set(captainIds);
  for (const group of groups) {
    const groupCaps = group.filter((id) => captainSet.has(id));
    if (groupCaps.length > 1) {
      warnings.push('Aynı "Birlikte" grubunda birden fazla kaptan var; kısıtlardan biri esnetildi.');
      break;
    }
  }
  for (const rule of cleanApart) {
    if (groupOf.get(rule.a) === groupOf.get(rule.b)) {
      warnings.push(`"${byId.get(rule.a).name}" ve "${byId.get(rule.b).name}" hem birlikte hem ayrı seçilmiş.`);
    }
  }

  const repeatWeights = avoidRepeats ? countPreviousPairings(previousRounds) : new Map();

  function evaluate(assignment) {
    let repeatScore = 0;
    let conflicts = 0;
    const teamOf = new Map();
    let minSize = Infinity;
    let maxSize = 0;

    assignment.forEach((team, ti) => {
      minSize = Math.min(minSize, team.length);
      maxSize = Math.max(maxSize, team.length);
      for (let i = 0; i < team.length; i += 1) {
        teamOf.set(team[i], ti);
        for (let j = i + 1; j < team.length; j += 1) {
          repeatScore += repeatWeights.get(pairKey(team[i], team[j])) || 0;
        }
      }
    });

    for (const rule of cleanApart) {
      if (teamOf.get(rule.a) === teamOf.get(rule.b)) conflicts += 1;
    }
    for (const rule of cleanTogether) {
      if (teamOf.get(rule.a) !== teamOf.get(rule.b)) conflicts += 1;
    }
    // Separate captains across teams
    for (let i = 0; i < captainIds.length; i += 1) {
      for (let j = i + 1; j < captainIds.length; j += 1) {
        if (teamOf.get(captainIds[i]) === teamOf.get(captainIds[j])) conflicts += 1;
      }
    }

    const sizeSpread = Math.max(0, maxSize - minSize);
    const totalCost = conflicts * 10000 + sizeSpread * 150 + repeatScore;
    return { totalCost, repeatScore, conflicts, sizeSpread };
  }

  const trials = validPlayers.length <= 2 ? 1 : avoidRepeats || cleanApart.length || cleanTogether.length ? 48 : 8;
  let bestAssignment = null;
  let bestEval = null;

  for (let t = 0; t < trials; t += 1) {
    const teams = Array.from({ length: actualTeamCount }, () => []);
    const assignedGroups = new Set();

    // Place captain groups first so captains land on separate teams.
    const capOrder = shuffleWithRng(captainIds, rng);
    capOrder.forEach((capId, idx) => {
      const gi = groupOf.get(capId);
      if (assignedGroups.has(gi)) return;
      assignedGroups.add(gi);
      const targetTeam = idx % actualTeamCount;
      teams[targetTeam].push(...groups[gi]);
    });

    // Place remaining groups, largest first with random tie-break.
    const remainingGroups = groups
      .map((members, gi) => ({ members, gi, sortKey: rng() }))
      .filter((g) => !assignedGroups.has(g.gi))
      .sort((a, b) => b.members.length - a.members.length || a.sortKey - b.sortKey);

    for (const group of remainingGroups) {
      const members = shuffleWithRng(group.members, rng);
      let bestTeamIdx = 0;
      let bestScore = Infinity;

      for (let ti = 0; ti < actualTeamCount; ti += 1) {
        const candidate = teams[ti];
        let score = candidate.length * 120;
        for (const mId of members) {
          for (const existing of candidate) {
            score += repeatWeights.get(pairKey(mId, existing)) || 0;
            for (const rule of cleanApart) {
              if ((rule.a === mId && rule.b === existing) || (rule.b === mId && rule.a === existing)) {
                score += 10000;
              }
            }
          }
        }
        // Slight jitter to explore alternate balanced layouts across trials.
        score += rng() * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestTeamIdx = ti;
        }
      }
      teams[bestTeamIdx].push(...members);
    }

    const score = evaluate(teams);
    if (!bestEval || score.totalCost < bestEval.totalCost) {
      bestEval = score;
      bestAssignment = teams;
      if (score.totalCost === 0) break;
    }
  }

  const finalTeams = bestAssignment.map((memberIds, idx) => {
    const captainId = memberIds.find((id) => captainSet.has(id)) || null;
    // Put captain first so step-by-step and summary views feel natural.
    const orderedIds = captainId
      ? [captainId, ...memberIds.filter((id) => id !== captainId)]
      : memberIds;
    return {
      index: idx,
      name: TEAM_NAMES_TR[idx] || `${idx + 1}. Takım`,
      captainId,
      memberIds: orderedIds,
      members: orderedIds.map((id) => byId.get(id)),
    };
  });

  if (bestEval.conflicts > 0 && warnings.length === 0) {
    warnings.push('Tüm kısıtlar aynı anda sağlanamadı; en uygun dağılım oluşturuldu.');
  }

  return {
    ok: true,
    error: null,
    teams: finalTeams,
    warnings,
    repeatScore: bestEval.repeatScore,
    conflicts: bestEval.conflicts,
  };
}

export function createDraftSequence(teams = []) {
  const sequence = [];
  const maxLen = Math.max(0, ...teams.map((t) => t.members.length));
  for (let round = 0; round < maxLen; round += 1) {
    for (const team of teams) {
      const member = team.members[round];
      if (!member) continue;
      sequence.push({
        teamIndex: team.index,
        teamName: team.name,
        member,
        isCaptain: team.captainId === member.id,
      });
    }
  }
  return sequence;
}

export function formatTeamsShareText(teams = [], { roomName = '', repeatScore = 0, revealedCount = null } = {}) {
  const header = roomName ? `Takımlar (${roomName})` : 'Takımlar';
  const lines = [header];
  const limit = Number.isInteger(revealedCount) ? revealedCount : Infinity;
  let seen = 0;

  if (limit === Infinity) {
    for (const team of teams) {
      const members = (team.members || []).map((m) => (team.captainId === m.id ? `${m.name} (K)` : m.name));
      lines.push(`${team.name}: ${members.length ? members.join(', ') : '-'}`);
    }
  } else {
    const partial = teams.map((t) => ({ name: t.name, captainId: t.captainId, members: [] }));
    const seq = createDraftSequence(teams);
    for (const step of seq) {
      if (seen >= limit) break;
      partial[step.teamIndex].members.push(step.member);
      seen += 1;
    }
    for (const team of partial) {
      const members = team.members.map((m) => (team.captainId === m.id ? `${m.name} (K)` : m.name));
      lines.push(`${team.name}: ${members.length ? members.join(', ') : '-'}`);
    }
  }

  if (repeatScore > 0 && limit === Infinity) {
    lines.push(`Önceki eşleşme puanı: ${repeatScore}`);
  }
  return truncateChars(lines.join('\n'), MAX_SHARE_CHARS);
}

// =========================================================================
// BULK ADD, DUPLICATES & PLAYER OPTIONS
// =========================================================================

export function parseBulkInput(rawText = '', { existingOptions = [], splitByComma = false, maxChars = MAX_OPTION_CHARS } = {}) {
  const source = String(rawText ?? '').replace(/\r\n/g, '\n');
  const rawParts = splitByComma
    ? source.split(/[\n,;]+/)
    : source.split('\n');

  const existingSet = new Set(
    (Array.isArray(existingOptions) ? existingOptions : [])
      .map((opt) => normalizeText(typeof opt === 'string' ? opt : opt?.text))
      .filter(Boolean)
  );

  const seenInBatch = new Set();
  const items = [];
  const uniqueItems = [];
  const duplicateBatch = [];
  const duplicateExisting = [];
  const truncated = [];

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    let clean = trimmed;
    if ([...trimmed].length > maxChars) {
      clean = [...trimmed].slice(0, maxChars).join('').trim();
      if (!clean) continue;
      truncated.push({ original: trimmed, clean });
    }
    const norm = normalizeText(clean);
    const inExisting = existingSet.has(norm);
    const inBatch = seenInBatch.has(norm);
    const entry = {
      text: clean,
      normalized: norm,
      inExisting,
      inBatch,
      isDuplicate: inExisting || inBatch,
    };
    items.push(entry);
    if (inExisting) duplicateExisting.push(clean);
    if (inBatch) duplicateBatch.push(clean);
    if (!inExisting && !inBatch) uniqueItems.push(clean);
    seenInBatch.add(norm);
  }

  return {
    items,
    uniqueItems,
    allTexts: items.map((i) => i.text),
    duplicateBatch,
    duplicateExisting,
    duplicateCount: items.filter((i) => i.isDuplicate).length,
    truncated,
  };
}

export function findDuplicateOption(text, existingOptions = []) {
  const norm = normalizeText(text);
  if (!norm) return null;
  for (const opt of Array.isArray(existingOptions) ? existingOptions : []) {
    const candidate = typeof opt === 'string' ? opt : opt?.text;
    if (normalizeText(candidate) === norm) return candidate;
  }
  return null;
}

// =========================================================================
// BRANCHING CHAINED WHEELS
// =========================================================================

export function createEmptyChain(name = 'Yeni Zincir') {
  const firstId = makeId('step');
  return {
    id: makeId('chain'),
    name: String(name || 'Yeni Zincir').trim() || 'Yeni Zincir',
    updatedAt: new Date().toISOString(),
    steps: [
      {
        id: firstId,
        label: '1. Adım',
        sourceType: 'players', // 'players' | 'list' | 'custom'
        listId: '',
        customItems: [],
        autoContinue: true,
        nextStepId: 'stop',
        branches: [],
      },
    ],
  };
}

export function normalizeChain(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const steps = Array.isArray(raw.steps) ? raw.steps : [];
  const normalizedSteps = steps
    .filter((s) => s && s.id)
    .map((s, idx) => ({
      id: String(s.id),
      label: String(s.label || `${idx + 1}. Adım`).trim() || `${idx + 1}. Adım`,
      sourceType: ['players', 'list', 'custom'].includes(s.sourceType) ? s.sourceType : 'custom',
      listId: String(s.listId || ''),
      customItems: Array.isArray(s.customItems)
        ? s.customItems.map((x) => String(x || '').trim()).filter(Boolean)
        : [],
      autoContinue: Boolean(s.autoContinue),
      nextStepId: String(s.nextStepId || 'stop'),
      branches: Array.isArray(s.branches)
        ? s.branches
            .filter((b) => b && String(b.match || '').trim())
            .map((b) => ({
              id: String(b.id || makeId('br')),
              match: String(b.match || '').trim(),
              mode: b.mode === 'includes' ? 'includes' : 'exact',
              nextStepId: String(b.nextStepId || 'stop'),
            }))
        : [],
    }));
  if (normalizedSteps.length === 0) return null;
  return {
    id: String(raw.id || makeId('chain')),
    name: String(raw.name || 'Adsız Zincir').trim() || 'Adsız Zincir',
    updatedAt: raw.updatedAt || new Date().toISOString(),
    steps: normalizedSteps,
  };
}

export function resolveStepItems(step, { state = null, savedLists = [], selfId = null } = {}) {
  if (!step) return [];
  if (step.sourceType === 'players') {
    return onlinePlayersFromState(state, { includeSelf: true, selfId }).map((p) => p.name);
  }
  if (step.sourceType === 'list') {
    const lists = Array.isArray(savedLists) ? savedLists : [];
    const found = lists.find((l) => String(l.id) === String(step.listId));
    return Array.isArray(found?.items) ? found.items.map((x) => String(x || '').trim()).filter(Boolean) : [];
  }
  return Array.isArray(step.customItems)
    ? step.customItems.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
}

export function resolveNextChainStep(step, winnerText, allSteps = []) {
  if (!step) return { nextStepId: 'stop', matchedBranch: null };
  const target = normalizeText(winnerText);
  const validIds = new Set(allSteps.map((s) => s.id));
  const branches = Array.isArray(step.branches) ? step.branches : [];

  // Prefer exact matches before partial matches.
  for (const branch of branches) {
    if (branch.mode === 'exact' && normalizeText(branch.match) === target) {
      const next = branch.nextStepId === 'stop' || validIds.has(branch.nextStepId) ? branch.nextStepId : 'stop';
      return { nextStepId: next, matchedBranch: branch };
    }
  }
  for (const branch of branches) {
    if (branch.mode === 'includes' && target.includes(normalizeText(branch.match))) {
      const next = branch.nextStepId === 'stop' || validIds.has(branch.nextStepId) ? branch.nextStepId : 'stop';
      return { nextStepId: next, matchedBranch: branch };
    }
  }

  const fallback = step.nextStepId && (step.nextStepId === 'stop' || validIds.has(step.nextStepId))
    ? step.nextStepId
    : 'stop';
  return { nextStepId: fallback, matchedBranch: null };
}

export function formatChainSummaryText(chainName, results = []) {
  const lines = [`Zincir Özeti: ${chainName || 'Zincir'}`];
  results.forEach((r, idx) => {
    const branchNote = r.branchLabel ? ` → ${r.branchLabel}` : '';
    lines.push(`${idx + 1}. ${r.stepLabel}: ${r.resultText}${branchNote}`);
  });
  return truncateChars(lines.join('\n'), MAX_SHARE_CHARS);
}

// =========================================================================
// ROUND SUMMARY
// =========================================================================

export function buildRoundSummary(history = []) {
  const entries = Array.isArray(history) ? history : [];
  const totalSpins = entries.length;
  const winnerCounts = new Map();
  const spinnerCounts = new Map();
  const authorCounts = new Map();

  for (const entry of entries) {
    const spinner = String(entry?.spinner_name || '').trim();
    if (spinner) spinnerCounts.set(spinner, (spinnerCounts.get(spinner) || 0) + 1);
    if (entry?.outcome?.kind === 'eliminated') continue;
    const text = String(entry?.text || '').trim();
    const author = String(entry?.author_name || '').trim();
    if (text) winnerCounts.set(text, (winnerCounts.get(text) || 0) + 1);
    if (author) authorCounts.set(author, (authorCounts.get(author) || 0) + 1);
  }

  const sortMap = (map) =>
    [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr-TR'));

  const topWinners = sortMap(winnerCounts);
  const topSpinners = sortMap(spinnerCounts);
  const topAuthors = sortMap(authorCounts);

  return {
    totalSpins,
    uniqueWinners: winnerCounts.size,
    topWinners,
    topSpinners,
    topAuthors,
    recent: entries.slice(0, 8),
    latest: entries[0] || null,
  };
}

export function formatRoundSummaryShareText(summary, { roomName = '', limitRecent = 5 } = {}) {
  const title = roomName ? `Tur Özeti (${roomName})` : 'Tur Özeti';
  if (!summary || summary.totalSpins === 0) {
    return `${title}\nHenüz tamamlanmış bir çevirme yok.`;
  }
  const lines = [
    title,
    `Toplam çevirme: ${summary.totalSpins} · Farklı sonuç: ${summary.uniqueWinners}`,
  ];
  if (summary.topWinners.length > 0) {
    const top = summary.topWinners.slice(0, 3).map((w) => `${w.name} (${w.count}x)`).join(', ');
    lines.push(`En çok çıkanlar: ${top}`);
  }
  if (summary.topSpinners.length > 0) {
    const top = summary.topSpinners.slice(0, 3).map((s) => `${s.name} (${s.count})`).join(', ');
    lines.push(`En çok çevirenler: ${top}`);
  }
  if (summary.recent.length > 0) {
    lines.push('Son sonuçlar:');
    summary.recent.slice(0, limitRecent).forEach((entry, idx) => {
      const who = entry.spinner_name ? ` (${entry.spinner_name})` : '';
      lines.push(`${idx + 1}. ${historyLabel(entry)}${who}`);
    });
  }
  return truncateChars(lines.join('\n'), MAX_SHARE_CHARS);
}

// =========================================================================
// SAFE STORAGE HELPERS
// =========================================================================

export function readStorageJson(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStorageJson(storage, key, value) {
  try {
    storage?.setItem?.(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedChains(storage) {
  const raw = readStorageJson(storage, STORAGE_KEYS.chains, []);
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeChain).filter(Boolean);
}

export function saveChains(storage, chains) {
  const normalized = (Array.isArray(chains) ? chains : []).map(normalizeChain).filter(Boolean);
  writeStorageJson(storage, STORAGE_KEYS.chains, normalized);
  return normalized;
}

export function loadTeamHistory(storage) {
  const raw = readStorageJson(storage, STORAGE_KEYS.teamHistory, []);
  return Array.isArray(raw) ? raw.slice(-30) : [];
}

export function pushTeamHistory(storage, teams) {
  const history = loadTeamHistory(storage);
  history.push({
    at: new Date().toISOString(),
    teams: (Array.isArray(teams) ? teams : []).map((t) => ({
      name: t.name,
      memberIds: (t.memberIds || []).map(String),
    })),
  });
  const trimmed = history.slice(-30);
  writeStorageJson(storage, STORAGE_KEYS.teamHistory, trimmed);
  return trimmed;
}

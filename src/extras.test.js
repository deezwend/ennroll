import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { violation } from '../scripts/ui-guard.mjs';
import {
  buildRoundSummary,
  buildTeams,
  createDraftSequence,
  createEmptyChain,
  findDuplicateOption,
  formatChainSummaryText,
  formatRoundSummaryShareText,
  formatTeamsShareText,
  loadSavedChains,
  loadTeamHistory,
  MAX_SHARE_CHARS,
  onlinePlayersFromState,
  pairKey,
  parseBulkInput,
  pushTeamHistory,
  resolveNextChainStep,
  resolveStepItems,
  saveChains,
} from './extras-logic.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('onlinePlayersFromState filters offline and duplicate users', () => {
  const state = {
    users: [
      { id: '1', name: 'Ali', status: 'online' },
      { id: '2', name: 'Veli', status: 'offline' },
      { id: '3', name: 'Ayşe', online: false },
      { id: '4', name: 'Zeynep', status: 'idle' },
      { id: '1', name: 'Ali Tekrar', status: 'online' },
    ],
  };
  const players = onlinePlayersFromState(state);
  assert.deepEqual(players.map((p) => p.id), ['1', '4']);
  const withoutSelf = onlinePlayersFromState(state, { includeSelf: false, selfId: '1' });
  assert.deepEqual(withoutSelf.map((p) => p.id), ['4']);
});

test('buildTeams rejects fewer than 2 players', () => {
  const res = buildTeams({ players: [{ id: '1', name: 'Ali' }], teamCount: 2 });
  assert.equal(res.ok, false);
  assert.match(res.error, /en az 2/);
});

test('buildTeams keeps captains separated and respects together/apart constraints', () => {
  const players = [
    { id: 'a', name: 'Ali' },
    { id: 'b', name: 'Berk' },
    { id: 'c', name: 'Can' },
    { id: 'd', name: 'Deniz' },
    { id: 'e', name: 'Ece' },
    { id: 'f', name: 'Fırat' },
  ];
  const res = buildTeams({
    players,
    teamCount: 2,
    captains: ['a', 'b'],
    together: [{ a: 'c', b: 'd' }],
    apart: [{ a: 'e', b: 'f' }],
    rng: makeRng(7),
  });
  assert.equal(res.ok, true);
  assert.equal(res.conflicts, 0);
  const teamOf = new Map();
  res.teams.forEach((t, idx) => t.memberIds.forEach((id) => teamOf.set(id, idx)));
  assert.notEqual(teamOf.get('a'), teamOf.get('b'));
  assert.equal(teamOf.get('c'), teamOf.get('d'));
  assert.notEqual(teamOf.get('e'), teamOf.get('f'));
  assert.equal(res.teams[0].members[0].id, res.teams[0].captainId);
  assert.equal(res.teams[1].members[0].id, res.teams[1].captainId);
});

test('buildTeams warns on contradictory rules', () => {
  const players = [
    { id: 'a', name: 'Ali' },
    { id: 'b', name: 'Berk' },
    { id: 'c', name: 'Can' },
    { id: 'd', name: 'Deniz' },
  ];
  const res = buildTeams({
    players,
    teamCount: 2,
    together: [{ a: 'a', b: 'b' }],
    apart: [{ a: 'a', b: 'b' }],
    rng: makeRng(3),
  });
  assert.equal(res.ok, true);
  assert.ok(res.warnings.length > 0);
  assert.ok(res.conflicts > 0);
});

test('buildTeams avoids repeating previous pairings when possible', () => {
  const players = [
    { id: '1', name: 'A' },
    { id: '2', name: 'B' },
    { id: '3', name: 'C' },
    { id: '4', name: 'D' },
  ];
  const previousRounds = [
    { teams: [{ memberIds: ['1', '2'] }, { memberIds: ['3', '4'] }] },
  ];
  const res = buildTeams({
    players,
    teamCount: 2,
    avoidRepeats: true,
    previousRounds,
    rng: makeRng(11),
  });
  assert.equal(res.ok, true);
  assert.equal(res.repeatScore, 0);
  const teamPairs = new Set();
  for (const t of res.teams) {
    teamPairs.add(pairKey(t.memberIds[0], t.memberIds[1]));
  }
  assert.equal(teamPairs.has(pairKey('1', '2')), false);
  assert.equal(teamPairs.has(pairKey('3', '4')), false);
});

test('createDraftSequence and formatTeamsShareText support step-by-step and 1000-char cap', () => {
  const built = buildTeams({
    players: [
      { id: '1', name: 'Ali' },
      { id: '2', name: 'Berk' },
      { id: '3', name: 'Can' },
      { id: '4', name: 'Deniz' },
    ],
    teamCount: 2,
    captains: ['1', '2'],
    rng: makeRng(9),
  });
  const seq = createDraftSequence(built.teams);
  assert.equal(seq.length, 4);
  assert.equal(seq[0].teamIndex, 0);
  assert.equal(seq[1].teamIndex, 1);

  const partial = formatTeamsShareText(built.teams, { roomName: 'Akşam Ekibi', revealedCount: 2 });
  assert.match(partial, /Akşam Ekibi/);
  assert.match(partial, /\(K\)/);
  assert.ok(partial.length <= MAX_SHARE_CHARS);

  const huge = Array.from({ length: 120 }, (_, i) => ({ id: String(i), name: `UzunOyuncuAdı_${i}` }));
  const hugeTeams = buildTeams({ players: huge, teamCount: 4, rng: makeRng(5) });
  const shared = formatTeamsShareText(hugeTeams.teams, { roomName: 'Büyük Oda' });
  assert.ok(shared.length <= MAX_SHARE_CHARS);
});

test('team history persists and stays bounded', () => {
  const storage = createMemoryStorage();
  for (let i = 0; i < 35; i += 1) {
    pushTeamHistory(storage, [{ name: 'A Takımı', memberIds: ['1', '2'] }]);
  }
  const loaded = loadTeamHistory(storage);
  assert.equal(loaded.length, 30);
});

test('parseBulkInput detects Turkish case-insensitive duplicates and truncates long lines', () => {
  const longLine = 'A'.repeat(60);
  const res = parseBulkInput(`İstanbul\nistanbul\n  Ankara \n${longLine}\n\nİzmir`, {
    existingOptions: [{ text: 'ANKARA' }],
    maxChars: 48,
  });
  assert.equal(res.duplicateBatch.length, 1);
  assert.equal(res.duplicateExisting.length, 1);
  assert.equal(res.truncated.length, 1);
  assert.equal(res.truncated[0].clean.length, 48);
  assert.deepEqual(res.uniqueItems, ['İstanbul', 'A'.repeat(48), 'İzmir']);
});

test('parseBulkInput supports comma and semicolon separators', () => {
  const res = parseBulkInput('Elma, Armut; Muz\nÇilek', { splitByComma: true });
  assert.deepEqual(res.uniqueItems, ['Elma', 'Armut', 'Muz', 'Çilek']);
});

test('findDuplicateOption matches Turkish characters case-insensitively', () => {
  assert.equal(findDuplicateOption('istanbul', [{ text: 'İstanbul' }]), 'İstanbul');
  assert.equal(findDuplicateOption('Bursa', [{ text: 'İstanbul' }]), null);
});

test('chain persistence, step resolution, and branching work end-to-end', () => {
  const storage = createMemoryStorage();
  const chain = createEmptyChain('Maç Zinciri');
  const mapStep = {
    id: 'step_map',
    label: 'Harita',
    sourceType: 'list',
    listId: 'l1',
    customItems: [],
    autoContinue: true,
    nextStepId: 'step_default',
    branches: [
      { id: 'b1', match: 'Dust2', mode: 'exact', nextStepId: 'step_dust' },
      { id: 'b2', match: 'mirage', mode: 'includes', nextStepId: 'step_mirage' },
    ],
  };
  const dustStep = { id: 'step_dust', label: 'Dust2 Kaptan', sourceType: 'players', listId: '', customItems: [], autoContinue: false, nextStepId: 'stop', branches: [] };
  const mirageStep = { id: 'step_mirage', label: 'Mirage Taraf', sourceType: 'custom', listId: '', customItems: ['T', 'CT'], autoContinue: false, nextStepId: 'stop', branches: [] };
  const defaultStep = { id: 'step_default', label: 'Genel', sourceType: 'custom', listId: '', customItems: ['X', 'Y'], autoContinue: false, nextStepId: 'stop', branches: [] };

  chain.steps = [mapStep, dustStep, mirageStep, defaultStep];
  saveChains(storage, [chain]);
  const loaded = loadSavedChains(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].steps.length, 4);

  assert.deepEqual(
    resolveStepItems(mapStep, { savedLists: [{ id: 'l1', name: 'Haritalar', items: ['Dust2', 'Mirage'] }] }),
    ['Dust2', 'Mirage']
  );
  assert.deepEqual(
    resolveStepItems(dustStep, { state: { users: [{ id: '1', name: 'Ege', status: 'online' }] } }),
    ['Ege']
  );
  assert.deepEqual(resolveStepItems(mirageStep, {}), ['T', 'CT']);

  assert.equal(resolveNextChainStep(mapStep, 'dust2', chain.steps).nextStepId, 'step_dust');
  assert.equal(resolveNextChainStep(mapStep, 'Yeni Mirage Gece', chain.steps).nextStepId, 'step_mirage');
  assert.equal(resolveNextChainStep(mapStep, 'Inferno', chain.steps).nextStepId, 'step_default');

  const summary = formatChainSummaryText('Maç Zinciri', [
    { stepLabel: 'Harita', resultText: 'Dust2', branchLabel: 'Dust2 Kaptan' },
    { stepLabel: 'Dust2 Kaptan', resultText: 'Ege', branchLabel: '' },
  ]);
  assert.match(summary, /Maç Zinciri/);
  assert.ok(summary.length <= MAX_SHARE_CHARS);
});

test('buildRoundSummary and share formatting aggregate correctly', () => {
  const empty = buildRoundSummary([]);
  assert.equal(empty.totalSpins, 0);
  assert.match(formatRoundSummaryShareText(empty), /Henüz tamamlanmış/);

  const history = [
    { text: 'Mirage', spinner_name: 'Ali', author_name: 'Berk' },
    { text: 'Dust2', spinner_name: 'Ali', author_name: 'Ali' },
    { text: 'Mirage', spinner_name: 'Berk', author_name: 'Berk' },
  ];
  const summary = buildRoundSummary(history);
  assert.equal(summary.totalSpins, 3);
  assert.equal(summary.uniqueWinners, 2);
  assert.deepEqual(summary.topWinners[0], { name: 'Mirage', count: 2 });
  assert.deepEqual(summary.topSpinners[0], { name: 'Ali', count: 2 });

  const shareText = formatRoundSummaryShareText(summary, { roomName: 'Turnuva' });
  assert.match(shareText, /Turnuva/);
  assert.match(shareText, /Mirage \(2x\)/);
  assert.ok(shareText.length <= MAX_SHARE_CHARS);
});

test('eliminations count as spins but only the survivor wins', () => {
  const summary = buildRoundSummary([
    { text: 'B', spinner_name: 'Ali', author_name: 'Ada', outcome: { kind: 'winner', option_id: 'b', eliminated_text: 'C' } },
    { text: 'A', spinner_name: 'Ali', author_name: 'Berk', outcome: { kind: 'eliminated' } },
  ]);
  assert.equal(summary.totalSpins, 2);
  assert.deepEqual(summary.topSpinners, [{ name: 'Ali', count: 2 }]);
  assert.deepEqual(summary.topWinners, [{ name: 'B', count: 1 }]);
  assert.deepEqual(summary.topAuthors, [{ name: 'Ada', count: 1 }]);
  const shared = formatRoundSummaryShareText(summary);
  assert.match(shared, /Kazanan · B/);
  assert.match(shared, /Elenen · A/);
});

test('extras files pass ui-guard and flat theme rules', () => {
  for (const file of ['src/extras.js', 'src/extras-logic.js', 'src/extras.css']) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(violation(content, file), undefined, `${file} failed ui-guard`);
  }
  const css = fs.readFileSync('src/extras.css', 'utf8');
  assert.doesNotMatch(css, /(?:linear|radial|conic)-gradient\s*\(/i);
  assert.doesNotMatch(css, /\bbox-shadow\s*:/i);
  assert.doesNotMatch(css, /\btext-shadow\s*:/i);
});

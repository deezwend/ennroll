import './extras.css';
import { historyLabel, roomControls } from './rules.js';
import { textField, setChoices } from './controls.js';
import {
  DEFAULT_CHAIN_STEP_DELAY_MS,
  MAX_OPTION_CHARS,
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
  makeId,
  onlinePlayersFromState,
  parseBulkInput,
  pushTeamHistory,
  resolveNextChainStep,
  resolveStepItems,
  saveChains,
  STORAGE_KEYS,
  writeStorageJson,
} from './extras-logic.js';

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

function createSwitch(label, checked, onChange) {
  const btn = el('button', 'extras-switch');
  btn.setAttribute('role', 'switch');
  btn.setAttribute('aria-checked', String(Boolean(checked)));
  const dot = el('span', 'extras-switch-dot');
  dot.setAttribute('aria-hidden', 'true');
  const txt = el('span', '', label);
  btn.append(dot, txt);
  btn.onclick = () => {
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', String(next));
    onChange(next);
  };
  return btn;
}

function createStepper(value, min, max, onChange, ariaLabel = 'Sayı') {
  const wrap = el('div', 'extras-stepper');
  const minus = el('button', '', '−');
  minus.setAttribute('aria-label', `${ariaLabel} azalt`);
  const valNode = el('span', 'extras-stepper-val', String(value));
  const plus = el('button', '', '+');
  plus.setAttribute('aria-label', `${ariaLabel} artır`);
  let current = value;

  function sync() {
    valNode.textContent = String(current);
    minus.disabled = current <= min;
    plus.disabled = current >= max;
  }
  minus.onclick = () => {
    if (current <= min) return;
    current -= 1;
    sync();
    onChange(current);
  };
  plus.onclick = () => {
    if (current >= max) return;
    current += 1;
    sync();
    onChange(current);
  };
  sync();
  wrap.append(minus, valNode, plus);
  return wrap;
}

function createTextarea(placeholder = '', rows = 6) {
  const host = el('div');
  host.innerHTML = '<textarea autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off" class="extras-textarea"></textarea>';
  const node = host.firstElementChild;
  node.placeholder = placeholder;
  node.rows = rows;
  return node;
}

function createModalShell(id, title, sizeClass = '') {
  const backdrop = el('div', 'modal-backdrop hidden');
  backdrop.id = id;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', `${id}-title`);

  const card = el('div', `modal-card extras-modal-card ${sizeClass}`.trim());
  const header = el('div', 'theme-modal-header');
  const h2 = el('h2', '', title);
  h2.id = `${id}-title`;
  const closeBtn = el('button', 'btn btn-outline btn-sm', 'Kapat');
  header.append(h2, closeBtn);

  const body = el('div', 'extras-modal-body');
  const footer = el('div', 'theme-modal-footer');

  card.append(header, body, footer);
  backdrop.append(card);
  document.body.append(backdrop);

  function close() {
    backdrop.classList.add('hidden');
  }
  function open() {
    backdrop.classList.remove('hidden');
  }
  closeBtn.onclick = close;
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  return { backdrop, body, footer, open, close, isOpen: () => !backdrop.classList.contains('hidden') };
}

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function initExtras({
  sendAction = async () => {},
  getState = () => null,
  getUserId = () => '',
  getLists = () => [],
  toast = () => {},
  closeWinner = () => {},
  share = async () => {},
} = {}) {
  const storage = getStorage();
  let lastState = getState();

  const notify = (msg, isError = false) => {
    try {
      toast(msg, isError);
    } catch {
      // Ignore notification errors in headless environments
    }
  };

  async function safeSend(action) {
    try {
      await sendAction(action);
      return true;
    } catch (err) {
      notify(err?.message || 'İşlem gönderilemedi.', true);
      return false;
    }
  }

  async function safeShare(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    try {
      await share(clean);
    } catch (err) {
      notify(err?.message || 'Paylaşım gönderilemedi.', true);
    }
  }

  function isOptionsLocked(state = lastState) {
    return !state || roomControls(state, getUserId()).locked;
  }

  // =========================================================================
  // DOM ANCHORS & BUTTONS
  // =========================================================================

  const wheelStage = document.querySelector('.wheel-stage');
  const wheelControls = wheelStage?.querySelector('.wheel-controls');
  const spinStatusBar = document.querySelector('#spin-status-bar');

  const extrasBar = el('div', 'extras-bar');
  const teamsBtn = el('button', 'btn btn-outline btn-sm', 'Takımlar');
  teamsBtn.dataset.tip = 'Takım oluşturucu ve dağıtım';
  const chainsBtn = el('button', 'btn btn-outline btn-sm', 'Zincir');
  chainsBtn.dataset.tip = 'Kaydedilebilir dallanan zincirleme çarklar';
  const summaryBtn = el('button', 'btn btn-outline btn-sm', 'Özet');
  summaryBtn.dataset.tip = 'Tur özeti ve istatistikler';
  extrasBar.append(teamsBtn, chainsBtn, summaryBtn);

  const chainBanner = el('div', 'extras-chain-banner hidden');

  if (wheelStage) {
    const wheel = wheelStage.querySelector('.wheel-wrap');
    if (wheel) {
      const slot = el('div', 'extras-wheel-slot');
      wheel.before(slot);
      slot.append(wheel);
    }
    if (spinStatusBar && spinStatusBar.parentElement === wheelStage) {
      wheelStage.insertBefore(extrasBar, spinStatusBar);
      wheelStage.insertBefore(chainBanner, spinStatusBar);
    } else if (wheelControls && wheelControls.parentElement === wheelStage) {
      wheelControls.insertAdjacentElement('afterend', extrasBar);
      extrasBar.insertAdjacentElement('afterend', chainBanner);
    } else {
      wheelStage.append(extrasBar, chainBanner);
    }
  }

  // Options tab buttons & live duplicate warning
  const tabOptions = document.querySelector('#tab-options');
  const addOptionForm = document.querySelector('#add-option-form');
  const optionInput = document.querySelector('#option-input');

  const optionsExtrasRow = el('div', 'extras-options-row');
  const bulkBtn = el('button', 'btn btn-outline btn-xs', 'Toplu Ekle');
  bulkBtn.dataset.tip = 'Alt alta veya virgülle toplu seçenek ekle';
  const addPlayersBtn = el('button', 'btn btn-outline btn-xs', 'Oyuncuları Ekle');
  addPlayersBtn.dataset.tip = 'Çevrimiçi oyuncuları çarka ekle';
  optionsExtrasRow.append(bulkBtn, addPlayersBtn);

  const dupHint = el('div', 'extras-dup-hint hidden');
  if (tabOptions) {
    if (addOptionForm && addOptionForm.parentElement === tabOptions) {
      addOptionForm.insertAdjacentElement('afterend', dupHint);
      dupHint.insertAdjacentElement('afterend', optionsExtrasRow);
    } else {
      tabOptions.prepend(optionsExtrasRow, dupHint);
    }
  }

  function refreshLiveDuplicateHint() {
    if (!optionInput) return;
    const state = getState() || lastState;
    const match = findDuplicateOption(optionInput.value, state?.options || []);
    if (match) {
      dupHint.textContent = `"${match}" zaten çarkta var.`;
      dupHint.classList.remove('hidden');
    } else {
      dupHint.classList.add('hidden');
    }
  }

  optionInput?.addEventListener('input', refreshLiveDuplicateHint);
  addOptionForm?.addEventListener('submit', () => {
    setTimeout(refreshLiveDuplicateHint, 0);
  });

  // =========================================================================
  // 1. TEAM BUILDER MODAL
  // =========================================================================

  const teamModal = createModalShell('extras-teams-modal', 'Takım Oluşturucu', 'extras-modal-wide');
  const teamState = {
    selectedIds: new Set(),
    seenPlayerIds: new Set(),
    captainIds: new Set(),
    teamCount: 2,
    distributionMode: 'random', // 'random' | 'step'
    avoidRepeats: true,
    together: [], // { a, b }
    apart: [], // { a, b }
    lastResult: null,
    draftSequence: [],
    revealedCount: 0,
    rulePlayerA: '',
    rulePlayerB: '',
  };

  function syncTeamPlayers(state) {
    const players = onlinePlayersFromState(state, { includeSelf: true, selfId: getUserId() });
    const presentIds = new Set(players.map((p) => p.id));

    for (const p of players) {
      if (!teamState.seenPlayerIds.has(p.id)) {
        teamState.seenPlayerIds.add(p.id);
        teamState.selectedIds.add(p.id);
      }
    }
    for (const id of [...teamState.captainIds]) {
      if (!presentIds.has(id) || !teamState.selectedIds.has(id)) {
        teamState.captainIds.delete(id);
      }
    }
    return players;
  }

  function renderTeamModal() {
    const state = getState() || lastState;
    const players = syncTeamPlayers(state);
    const activePlayers = players.filter((p) => teamState.selectedIds.has(p.id));
    const history = loadTeamHistory(storage);
    const byId = new Map(players.map((p) => [p.id, p]));

    teamModal.body.replaceChildren();

    // Players section
    const playersSec = el('div', 'extras-section');
    const playersHead = el('div', 'extras-section-head');
    playersHead.append(el('span', 'extras-section-title', `Çevrimiçi Oyuncular (${activePlayers.length}/${players.length})`));
    const playerActions = el('div', 'extras-row');
    const selAllBtn = el('button', 'btn btn-outline btn-xs', 'Tümünü Seç');
    selAllBtn.onclick = () => {
      players.forEach((p) => teamState.selectedIds.add(p.id));
      renderTeamModal();
    };
    const clearCapBtn = el('button', 'btn btn-outline btn-xs', 'Kaptanları Temizle');
    clearCapBtn.disabled = teamState.captainIds.size === 0;
    clearCapBtn.onclick = () => {
      teamState.captainIds.clear();
      renderTeamModal();
    };
    playerActions.append(selAllBtn, clearCapBtn);
    playersHead.append(playerActions);
    playersSec.append(playersHead);

    if (players.length === 0) {
      playersSec.append(el('p', 'extras-muted', 'Odada çevrimiçi oyuncu bulunamadı.'));
    } else {
      const grid = el('div', 'extras-player-grid');
      for (const p of players) {
        const selected = teamState.selectedIds.has(p.id);
        const isCap = teamState.captainIds.has(p.id);
        const chip = el('div', `extras-player-chip${selected ? ' is-selected' : ''}`);
        const selBtn = el('button', 'extras-player-select-btn');
        const dot = el('span', 'extras-color-dot');
        dot.style.background = p.color;
        selBtn.append(dot, el('span', '', p.name));
        selBtn.dataset.tip = selected ? 'Oyuncuyu çıkar' : 'Oyuncuyu dahil et';
        selBtn.onclick = () => {
          if (teamState.selectedIds.has(p.id)) {
            teamState.selectedIds.delete(p.id);
            teamState.captainIds.delete(p.id);
          } else {
            teamState.selectedIds.add(p.id);
          }
          renderTeamModal();
        };

        const capBtn = el('button', `extras-captain-btn${isCap ? ' active' : ''}`, 'K');
        capBtn.dataset.tip = isCap ? 'Kaptanlığı kaldır' : 'Kaptan yap';
        capBtn.disabled = !selected;
        capBtn.onclick = () => {
          if (teamState.captainIds.has(p.id)) {
            teamState.captainIds.delete(p.id);
          } else if (teamState.captainIds.size >= teamState.teamCount) {
            notify(`En fazla ${teamState.teamCount} kaptan seçebilirsin.`, true);
            return;
          } else {
            teamState.captainIds.add(p.id);
          }
          renderTeamModal();
        };

        chip.append(selBtn, capBtn);
        grid.append(chip);
      }
      playersSec.append(grid);
      playersSec.append(el('p', 'extras-muted', 'İpucu: Oyuncuyu çıkarmak için adına, kaptan atamak için "K" düğmesine tıkla.'));
    }
    teamModal.body.append(playersSec);

    // Settings section
    const settingsSec = el('div', 'extras-section');
    settingsSec.append(el('span', 'extras-section-title', 'Dağıtım Ayarları'));
    const controlsRow = el('div', 'extras-row');

    const countWrap = el('div', 'extras-row');
    countWrap.append(el('span', '', 'Takım sayısı:'));
    countWrap.append(createStepper(teamState.teamCount, 2, 8, (next) => {
      teamState.teamCount = next;
      while (teamState.captainIds.size > next) {
        const last = [...teamState.captainIds].pop();
        teamState.captainIds.delete(last);
      }
      renderTeamModal();
    }, 'Takım sayısı'));
    controlsRow.append(countWrap);

    const seg = el('div', 'extras-segmented');
    const randBtn = el('button', teamState.distributionMode === 'random' ? 'active' : '', 'Rastgele');
    const stepBtn = el('button', teamState.distributionMode === 'step' ? 'active' : '', 'Tek Tek');
    randBtn.onclick = () => {
      teamState.distributionMode = 'random';
      if (teamState.lastResult) {
        teamState.revealedCount = teamState.draftSequence.length;
      }
      renderTeamModal();
    };
    stepBtn.onclick = () => {
      teamState.distributionMode = 'step';
      renderTeamModal();
    };
    seg.append(randBtn, stepBtn);
    controlsRow.append(seg);

    const avoidSwitch = createSwitch(
      `Önceki takımları azalt (${history.length})`,
      teamState.avoidRepeats,
      (val) => {
        teamState.avoidRepeats = val;
      }
    );
    controlsRow.append(avoidSwitch);

    if (history.length > 0) {
      const clearHistBtn = el('button', 'btn btn-outline btn-xs', 'Geçmişi Sıfırla');
      clearHistBtn.onclick = () => {
        writeStorageJson(storage, STORAGE_KEYS.teamHistory, []);
        notify('Önceki takım geçmişi temizlendi.');
        renderTeamModal();
      };
      controlsRow.append(clearHistBtn);
    }

    settingsSec.append(controlsRow);
    teamModal.body.append(settingsSec);

    // Constraints section (Together / Apart)
    const rulesSec = el('div', 'extras-section');
    rulesSec.append(el('span', 'extras-section-title', 'Birlikte / Ayrı Kuralları'));
    if (activePlayers.length >= 2) {
      const choiceItems = activePlayers.map((p) => ({ id: p.id, name: p.name }));
      if (!activePlayers.some((p) => p.id === teamState.rulePlayerA)) {
        teamState.rulePlayerA = activePlayers[0].id;
      }
      if (!activePlayers.some((p) => p.id === teamState.rulePlayerB) || teamState.rulePlayerB === teamState.rulePlayerA) {
        teamState.rulePlayerB = activePlayers.find((p) => p.id !== teamState.rulePlayerA)?.id || activePlayers[0].id;
      }

      const ruleAddRow = el('div', 'extras-row');
      const btnA = el('button', 'choice');
      btnA.setAttribute('aria-label', 'Birinci oyuncu');
      setChoices(btnA, choiceItems, teamState.rulePlayerA);
      btnA.onchange = () => {
        teamState.rulePlayerA = btnA.value;
      };

      const btnB = el('button', 'choice');
      btnB.setAttribute('aria-label', 'İkinci oyuncu');
      setChoices(btnB, choiceItems, teamState.rulePlayerB);
      btnB.onchange = () => {
        teamState.rulePlayerB = btnB.value;
      };

      const addPair = (kind) => {
        const a = teamState.rulePlayerA;
        const b = teamState.rulePlayerB;
        if (!a || !b || a === b) {
          notify('Farklı iki oyuncu seçmelisin.', true);
          return;
        }
        const same = (r) => (r.a === a && r.b === b) || (r.a === b && r.b === a);
        teamState.together = teamState.together.filter((r) => !same(r));
        teamState.apart = teamState.apart.filter((r) => !same(r));
        teamState[kind].push({ a, b });
        renderTeamModal();
      };

      const togetherBtn = el('button', 'btn btn-green btn-xs', 'Birlikte');
      togetherBtn.onclick = () => addPair('together');
      const apartBtn = el('button', 'btn btn-danger btn-xs', 'Ayrı');
      apartBtn.onclick = () => addPair('apart');

      ruleAddRow.append(btnA, btnB, togetherBtn, apartBtn);
      rulesSec.append(ruleAddRow);
    } else {
      rulesSec.append(el('p', 'extras-muted', 'Kural eklemek için en az 2 oyuncu seç.'));
    }

    if (teamState.together.length > 0 || teamState.apart.length > 0) {
      const ruleList = el('div', 'extras-rule-list');
      const renderRuleChip = (rule, kind, idx) => {
        const nameA = byId.get(rule.a)?.name || '?';
        const nameB = byId.get(rule.b)?.name || '?';
        const label = kind === 'together' ? 'Birlikte' : 'Ayrı';
        const chip = el('span', `extras-rule-chip ${kind === 'together' ? 'is-together' : 'is-apart'}`);
        chip.append(el('span', '', `${nameA} & ${nameB} · ${label}`));
        const rm = el('button', 'extras-rule-remove', '×');
        rm.setAttribute('aria-label', 'Kuralı kaldır');
        rm.onclick = () => {
          teamState[kind].splice(idx, 1);
          renderTeamModal();
        };
        chip.append(rm);
        ruleList.append(chip);
      };
      teamState.together.forEach((r, i) => renderRuleChip(r, 'together', i));
      teamState.apart.forEach((r, i) => renderRuleChip(r, 'apart', i));
      rulesSec.append(ruleList);
    }
    teamModal.body.append(rulesSec);

    // Generated teams preview
    const result = teamState.lastResult;
    if (result && result.ok) {
      const resSec = el('div', 'extras-section');
      const resHead = el('div', 'extras-section-head');
      resHead.append(el('span', 'extras-section-title', 'Oluşturulan Takımlar'));
      if (teamState.avoidRepeats) {
        const badgeText = result.repeatScore === 0
          ? 'Yeni eşleşmeler'
          : `Önceki eşleşme puanı: ${result.repeatScore}`;
        resHead.append(el('span', `badge ${result.repeatScore === 0 ? 'badge-ok' : 'badge-warn'}`, badgeText));
      }
      resSec.append(resHead);

      for (const warn of result.warnings || []) {
        resSec.append(el('div', 'extras-note', warn));
      }

      const isStepMode = teamState.distributionMode === 'step';
      const totalDraft = teamState.draftSequence.length;
      const revealed = isStepMode ? Math.min(teamState.revealedCount, totalDraft) : totalDraft;

      if (isStepMode && totalDraft > 0) {
        const latestPick = revealed > 0 ? teamState.draftSequence[revealed - 1] : null;
        const highlightText = latestPick
          ? `Son dağıtım (${revealed}/${totalDraft}): ${latestPick.member.name} → ${latestPick.teamName}${latestPick.isCaptain ? ' (Kaptan)' : ''}`
          : `Tek tek dağıtım hazır (0/${totalDraft}). Sıradakini dağıtmak için aşağıdaki düğmeye tıkla.`;
        resSec.append(el('div', 'extras-draft-highlight', highlightText));
      }

      const visibleMembersByTeam = result.teams.map(() => []);
      if (isStepMode) {
        for (let i = 0; i < revealed; i += 1) {
          const item = teamState.draftSequence[i];
          visibleMembersByTeam[item.teamIndex].push(item.member);
        }
      } else {
        result.teams.forEach((t, idx) => {
          visibleMembersByTeam[idx] = t.members;
        });
      }

      const grid = el('div', 'extras-teams-grid');
      result.teams.forEach((team, idx) => {
        const card = el('div', 'extras-team-card');
        const head = el('div', 'extras-team-head');
        head.append(
          el('span', 'extras-team-name', team.name),
          el('span', 'tab-count', String(visibleMembersByTeam[idx].length))
        );
        const list = el('ul', 'extras-team-members');
        const members = visibleMembersByTeam[idx];
        if (members.length === 0) {
          list.append(el('li', 'extras-muted', 'Bekleniyor…'));
        } else {
          for (const m of members) {
            const isCap = team.captainId === m.id;
            const li = el('li', `extras-team-member${isCap ? ' is-captain' : ''}`);
            const dot = el('span', 'extras-color-dot');
            dot.style.background = m.color;
            li.append(dot, el('span', '', isCap ? `${m.name} (K)` : m.name));
            list.append(li);
          }
        }
        card.append(head, list);
        grid.append(card);
      });
      resSec.append(grid);
      teamModal.body.append(resSec);
    }

    // Footer actions
    teamModal.footer.replaceChildren();
    const leftGroup = el('div', 'extras-footer-group');
    const rightGroup = el('div', 'extras-footer-group');

    const generateBtn = el('button', 'btn btn-primary', result?.ok ? 'Tekrar Karıştır' : 'Takımları Oluştur');
    generateBtn.disabled = activePlayers.length < 2;
    generateBtn.onclick = () => {
      const built = buildTeams({
        players: activePlayers,
        teamCount: teamState.teamCount,
        captains: [...teamState.captainIds],
        together: teamState.together,
        apart: teamState.apart,
        avoidRepeats: teamState.avoidRepeats,
        previousRounds: loadTeamHistory(storage),
      });
      if (!built.ok) {
        notify(built.error, true);
        return;
      }
      teamState.lastResult = built;
      teamState.draftSequence = createDraftSequence(built.teams);
      teamState.revealedCount = teamState.distributionMode === 'step' ? 0 : teamState.draftSequence.length;
      pushTeamHistory(storage, built.teams);
      if (teamState.distributionMode === 'step') {
        notify('Takımlar hazırlandı. Tek tek dağıtabilirsin.');
      } else {
        notify('Takımlar oluşturuldu.');
      }
      renderTeamModal();
    };
    leftGroup.append(generateBtn);

    if (result?.ok && teamState.distributionMode === 'step' && teamState.revealedCount < teamState.draftSequence.length) {
      const nextPickBtn = el('button', 'btn btn-green', 'Sıradakini Dağıt');
      nextPickBtn.onclick = () => {
        teamState.revealedCount = Math.min(teamState.draftSequence.length, teamState.revealedCount + 1);
        renderTeamModal();
      };
      const revealAllBtn = el('button', 'btn btn-outline', 'Tümünü Göster');
      revealAllBtn.onclick = () => {
        teamState.revealedCount = teamState.draftSequence.length;
        renderTeamModal();
      };
      leftGroup.append(nextPickBtn, revealAllBtn);
    }

    const shareTeamsBtn = el('button', 'btn btn-outline', 'Odaya Paylaş');
    shareTeamsBtn.disabled = !result?.ok;
    shareTeamsBtn.onclick = async () => {
      if (!result?.ok) return;
      const revealedCount = teamState.distributionMode === 'step' ? teamState.revealedCount : null;
      const text = formatTeamsShareText(result.teams, {
        roomName: (getState() || lastState)?.room_name || '',
        repeatScore: result.repeatScore,
        revealedCount,
      });
      await safeShare(text);
    };

    const toWheelBtn = el('button', 'btn btn-outline', 'Takımları Çarka At');
    toWheelBtn.disabled = !result?.ok || isOptionsLocked() || !roomControls(state, getUserId()).manage;
    toWheelBtn.dataset.tip = isOptionsLocked() ? 'Hazır mod veya çevirme sırasında değiştirilemez' : 'Takım adlarını çarka yükle';
    toWheelBtn.onclick = async () => {
      if (!result?.ok) return;
      const items = result.teams.map((t) => t.name);
      const ok = await safeSend({ type: 'load_options', items, replace: true });
      if (ok) {
        notify('Takım adları çarka yüklendi.');
        teamModal.close();
      }
    };

    rightGroup.append(toWheelBtn, shareTeamsBtn);
    teamModal.footer.append(leftGroup, rightGroup);
  }

  teamsBtn.onclick = () => {
    renderTeamModal();
    teamModal.open();
  };

  // =========================================================================
  // 2. SAVEABLE BRANCHING CHAINED WHEELS
  // =========================================================================

  const chainModal = createModalShell('extras-chains-modal', 'Zincirleme Çarklar', 'extras-modal-wide');
  let savedChains = loadSavedChains(storage);
  let editingChain = savedChains[0]
    ? JSON.parse(JSON.stringify(savedChains[0]))
    : createEmptyChain('Harita + Kaptan Zinciri');

  const chainRun = {
    active: false,
    finished: false,
    chain: null,
    currentStepId: null,
    awaitingSpin: false,
    awaitingContinue: false,
    timerId: null,
    results: [],
    lastBranchLabel: '',
  };

  function clearChainTimer() {
    if (chainRun.timerId) {
      clearTimeout(chainRun.timerId);
      chainRun.timerId = null;
    }
  }

  function stopChain() {
    clearChainTimer();
    chainRun.active = false;
    chainRun.finished = false;
    chainRun.chain = null;
    chainRun.currentStepId = null;
    chainRun.awaitingSpin = false;
    chainRun.awaitingContinue = false;
    chainRun.results = [];
    chainRun.lastBranchLabel = '';
    renderChainBanner();
  }

  function getActiveStep() {
    if (!chainRun.chain || !chainRun.currentStepId) return null;
    return chainRun.chain.steps.find((s) => s.id === chainRun.currentStepId) || null;
  }

  async function loadChainStep(step, { autoSpin = false } = {}) {
    const state = getState() || lastState;
    const run = chainRun.chain;
    if (!state || !run || state.is_spinning) return false;
    chainRun.currentStepId = step.id;
    const items = resolveStepItems(step, {
      state,
      savedLists: getLists(),
      selfId: getUserId(),
    });
    if (items.length < 2) {
      notify(`"${step.label}" adımı için en az 2 seçenek gerekiyor (şu an ${items.length}).`, true);
      chainRun.awaitingSpin = false;
      chainRun.awaitingContinue = true;
      renderChainBanner();
      return false;
    }

    if (state?.ready_mode) {
      if (!await safeSend({ type: 'set_ready_mode', enabled: false })) return false;
    }
    if (chainRun.chain !== run) return false;
    const loaded = await safeSend({ type: 'load_options', items, replace: true });
    if (!loaded || chainRun.chain !== run) return false;

    chainRun.items = items;
    chainRun.awaitingSpin = true;
    chainRun.awaitingContinue = false;
    renderChainBanner();

    if (autoSpin) scheduleChainSpin(step);
    return true;
  }

  function scheduleChainSpin(step) {
    const run = chainRun.chain;
    clearChainTimer();
    chainRun.timerId = setTimeout(async () => {
      if (!chainRun.active || chainRun.currentStepId !== step.id) return;
      const latest = getState() || lastState;
      if (latest?.is_spinning || !chainRun.awaitingSpin) return;
      if (!matchesStep(latest)) return stopChain();
      if (!latest?.ready_mode) {
        const readyOk = await safeSend({ type: 'set_ready_mode', enabled: true });
        if (!readyOk) return;
      }
      if (chainRun.chain === run && chainRun.awaitingSpin) await safeSend({ type: 'spin' });
    }, DEFAULT_CHAIN_STEP_DELAY_MS);
  }

  async function startChain(chain) {
    if (chainsBtn.disabled) {
      notify('Zincir başlatmak için önce Ortak Karar turunu bitirin.', true);
      return;
    }
    const first = chain?.steps?.[0];
    if (!first) {
      notify('Zincirde en az 1 adım olmalı.', true);
      return;
    }
    const state = getState() || lastState;
    if (state?.is_spinning) {
      notify('Çark dönüyorken zincir başlatılamaz.', true);
      return;
    }
    stopChain();
    chainRun.active = true;
    chainRun.finished = false;
    chainRun.chain = JSON.parse(JSON.stringify(chain));
    chainRun.results = [];
    chainModal.close();
    const ok = await loadChainStep(first, { autoSpin: first.autoContinue });
    if (ok) {
      notify(`"${chain.name}" zinciri başlatıldı.`);
    }
  }

  function renderChainBanner() {
    if (!chainRun.active || !chainRun.chain) {
      chainBanner.classList.add('hidden');
      chainBanner.replaceChildren();
      return;
    }
    chainBanner.classList.remove('hidden');
    chainBanner.replaceChildren();

    const info = el('div', 'extras-chain-banner-info');
    const step = getActiveStep();
    const titleText = chainRun.finished
      ? `Zincir tamamlandı: ${chainRun.chain.name}`
      : `Zincir: ${chainRun.chain.name} · ${step?.label || ''}`;
    info.append(el('div', 'extras-chain-banner-title', titleText));

    const lastRes = chainRun.results[chainRun.results.length - 1];
    let metaText = `${chainRun.results.length} sonuç kaydedildi.`;
    if (lastRes) {
      metaText = `Son sonuç: ${lastRes.stepLabel} → ${lastRes.resultText}`;
      if (lastRes.branchLabel) metaText += ` (${lastRes.branchLabel})`;
    } else if (step) {
      metaText = step.autoContinue ? 'Otomatik devam açık — çevirme bekleniyor…' : 'Hazır olduğunda çarkı çevir.';
    }
    info.append(el('div', 'extras-chain-banner-meta', metaText));

    const actions = el('div', 'extras-chain-banner-actions');
    if (chainRun.finished) {
      const shareBtn = el('button', 'btn btn-green btn-xs', 'Özeti Paylaş');
      shareBtn.onclick = () => safeShare(formatChainSummaryText(chainRun.chain.name, chainRun.results));
      const closeBtn = el('button', 'btn btn-outline btn-xs', 'Kapat');
      closeBtn.onclick = stopChain;
      actions.append(shareBtn, closeBtn);
    } else {
      if (chainRun.awaitingContinue && step) {
        const nextBtn = el('button', 'btn btn-green btn-xs', 'Sonraki Adım');
        nextBtn.onclick = () => loadChainStep(step, { autoSpin: step.autoContinue });
        actions.append(nextBtn);
      } else if (step && chainRun.awaitingSpin) {
        const spinNowBtn = el('button', 'btn btn-primary btn-xs', 'Çevir');
        spinNowBtn.onclick = async () => {
          const latest = getState() || lastState;
          if (latest?.is_spinning) return;
          if (!matchesStep(latest)) return stopChain();
          clearChainTimer();
          if (!latest?.ready_mode) {
            const readyOk = await safeSend({ type: 'set_ready_mode', enabled: true });
            if (!readyOk) return;
          }
          await safeSend({ type: 'spin' });
        };
        actions.append(spinNowBtn);
      }
      if (chainRun.results.length > 0) {
        const shareBtn = el('button', 'btn btn-outline btn-xs', 'Paylaş');
        shareBtn.onclick = () => safeShare(formatChainSummaryText(chainRun.chain.name, chainRun.results));
        actions.append(shareBtn);
      }
      const stopBtn = el('button', 'btn btn-danger btn-xs', 'Durdur');
      stopBtn.onclick = stopChain;
      actions.append(stopBtn);
    }

    chainBanner.append(info, actions);
  }

  function persistEditingChain() {
    editingChain.name = String(editingChain.name || '').trim() || 'Adsız Zincir';
    editingChain.updatedAt = new Date().toISOString();
    const idx = savedChains.findIndex((c) => c.id === editingChain.id);
    const snapshot = JSON.parse(JSON.stringify(editingChain));
    if (idx >= 0) savedChains[idx] = snapshot;
    else savedChains.unshift(snapshot);
    savedChains = saveChains(storage, savedChains);
  }

  function renderChainModal() {
    const lists = Array.isArray(getLists()) ? getLists() : [];
    const listChoices = lists.length
      ? lists.map((l) => ({ id: String(l.id), name: `${l.name} (${l.items?.length || 0})` }))
      : [{ id: '', name: 'Kayıtlı liste yok' }];

    chainModal.body.replaceChildren();

    // Saved chains section
    const savedSec = el('div', 'extras-section');
    const savedHead = el('div', 'extras-section-head');
    savedHead.append(el('span', 'extras-section-title', `Kayıtlı Zincirler (${savedChains.length})`));
    const newChainBtn = el('button', 'btn btn-green btn-xs', '+ Yeni Zincir');
    newChainBtn.onclick = () => {
      editingChain = createEmptyChain(`Zincir ${savedChains.length + 1}`);
      renderChainModal();
    };
    savedHead.append(newChainBtn);
    savedSec.append(savedHead);

    if (savedChains.length === 0) {
      savedSec.append(el('p', 'extras-muted', 'Henüz kaydedilmiş zincir yok. Aşağıdan oluşturup kaydedebilirsin.'));
    } else {
      const listWrap = el('div', 'extras-chain-list');
      for (const chain of savedChains) {
        const item = el('div', `extras-chain-saved-item${chain.id === editingChain.id ? ' active' : ''}`);
        const left = el('div', 'extras-grow');
        left.append(
          el('strong', '', chain.name),
          el('div', 'extras-muted', `${chain.steps.length} adım`)
        );
        const btns = el('div', 'extras-row');
        const editBtn = el('button', 'btn btn-outline btn-xs', 'Düzenle');
        editBtn.onclick = () => {
          editingChain = JSON.parse(JSON.stringify(chain));
          renderChainModal();
        };
        const runBtn = el('button', 'btn btn-primary btn-xs', 'Başlat');
        runBtn.onclick = () => startChain(chain);
        const delBtn = el('button', 'btn btn-danger btn-xs', 'Sil');
        delBtn.onclick = () => {
          savedChains = saveChains(storage, savedChains.filter((c) => c.id !== chain.id));
          if (editingChain.id === chain.id) {
            editingChain = savedChains[0] ? JSON.parse(JSON.stringify(savedChains[0])) : createEmptyChain();
          }
          notify('Zincir silindi.');
          renderChainModal();
        };
        btns.append(editBtn, runBtn, delBtn);
        item.append(left, btns);
        listWrap.append(item);
      }
      savedSec.append(listWrap);
    }
    chainModal.body.append(savedSec);

    // Editor section
    const editSec = el('div', 'extras-section');
    const editHead = el('div', 'extras-section-head');
    editHead.append(el('span', 'extras-section-title', 'Zincir Düzenleyici'));
    const addStepBtn = el('button', 'btn btn-outline btn-xs', '+ Adım Ekle');
    addStepBtn.onclick = () => {
      editingChain.steps.push({
        id: makeId('step'),
        label: `${editingChain.steps.length + 1}. Adım`,
        sourceType: 'custom',
        listId: listChoices[0]?.id || '',
        customItems: [],
        autoContinue: true,
        nextStepId: 'stop',
        branches: [],
      });
      renderChainModal();
    };
    editHead.append(addStepBtn);
    editSec.append(editHead);

    const nameInput = textField();
    nameInput.maxLength = 40;
    nameInput.placeholder = 'Zincir adı…';
    nameInput.value = editingChain.name;
    nameInput.oninput = () => {
      editingChain.name = nameInput.value;
    };
    editSec.append(nameInput);

    const stepTargetChoices = [
      { id: 'stop', name: 'Zinciri Durdur' },
      ...editingChain.steps.map((s, idx) => ({ id: s.id, name: `${idx + 1}. ${s.label || 'Adım'}` })),
    ];

    editingChain.steps.forEach((step, sIdx) => {
      const card = el('div', 'extras-step-card');
      const head = el('div', 'extras-step-head');
      head.append(el('span', 'extras-step-index', String(sIdx + 1)));

      const labelInput = textField();
      labelInput.className = 'extras-grow';
      labelInput.maxLength = 36;
      labelInput.placeholder = 'Adım adı (ör: Harita)';
      labelInput.value = step.label;
      labelInput.oninput = () => {
        step.label = labelInput.value;
      };
      head.append(labelInput);

      const moveUp = el('button', 'btn btn-outline btn-xs', '↑');
      moveUp.disabled = sIdx === 0;
      moveUp.onclick = () => {
        [editingChain.steps[sIdx - 1], editingChain.steps[sIdx]] = [editingChain.steps[sIdx], editingChain.steps[sIdx - 1]];
        renderChainModal();
      };
      const moveDown = el('button', 'btn btn-outline btn-xs', '↓');
      moveDown.disabled = sIdx === editingChain.steps.length - 1;
      moveDown.onclick = () => {
        [editingChain.steps[sIdx + 1], editingChain.steps[sIdx]] = [editingChain.steps[sIdx], editingChain.steps[sIdx + 1]];
        renderChainModal();
      };
      const delStep = el('button', 'btn btn-danger btn-xs', 'Sil');
      delStep.disabled = editingChain.steps.length <= 1;
      delStep.onclick = () => {
        editingChain.steps.splice(sIdx, 1);
        renderChainModal();
      };
      head.append(moveUp, moveDown, delStep);
      card.append(head);

      // Source row
      const sourceRow = el('div', 'extras-row');
      const sourceBtn = el('button', 'choice');
      sourceBtn.setAttribute('aria-label', 'Kaynak türü');
      setChoices(
        sourceBtn,
        [
          { id: 'players', name: 'Çevrimiçi Oyuncular' },
          { id: 'list', name: 'Kayıtlı Liste' },
          { id: 'custom', name: 'Özel Seçenekler' },
        ],
        step.sourceType
      );
      sourceBtn.onchange = () => {
        step.sourceType = sourceBtn.value;
        if (step.sourceType === 'list' && !step.listId && lists[0]) {
          step.listId = String(lists[0].id);
        }
        renderChainModal();
      };
      sourceRow.append(el('span', 'extras-muted', 'Kaynak:'), sourceBtn);

      if (step.sourceType === 'list') {
        const listBtn = el('button', 'choice');
        listBtn.setAttribute('aria-label', 'Kayıtlı liste seç');
        setChoices(listBtn, listChoices, step.listId || listChoices[0].id);
        listBtn.onchange = () => {
          step.listId = listBtn.value;
        };
        sourceRow.append(listBtn);
      }

      const autoSwitch = createSwitch('Otomatik Devam', step.autoContinue, (val) => {
        step.autoContinue = val;
      });
      sourceRow.append(autoSwitch);
      card.append(sourceRow);

      if (step.sourceType === 'custom') {
        const area = createTextarea('Her satıra bir seçenek yaz…', 3);
        area.style.minHeight = '76px';
        area.value = (step.customItems || []).join('\n');
        area.oninput = () => {
          step.customItems = area.value
            .split('\n')
            .map((x) => x.trim().slice(0, MAX_OPTION_CHARS))
            .filter(Boolean);
        };
        card.append(area);
      }

      // Default next step row
      const nextRow = el('div', 'extras-row');
      nextRow.append(el('span', 'extras-muted', 'Varsayılan sonraki adım:'));
      const nextBtn = el('button', 'choice');
      nextBtn.setAttribute('aria-label', 'Varsayılan sonraki adım');
      const allowedTargets = stepTargetChoices.filter((c) => c.id !== step.id);
      setChoices(nextBtn, allowedTargets, step.nextStepId || 'stop');
      nextBtn.onchange = () => {
        step.nextStepId = nextBtn.value;
      };
      nextRow.append(nextBtn);

      const addBranchBtn = el('button', 'btn btn-outline btn-xs', '+ Dallanma Kuralı');
      addBranchBtn.onclick = () => {
        step.branches = step.branches || [];
        step.branches.push({
          id: makeId('br'),
          match: '',
          mode: 'exact',
          nextStepId: allowedTargets[1]?.id || 'stop',
        });
        renderChainModal();
      };
      nextRow.append(addBranchBtn);
      card.append(nextRow);

      // Branch rules
      for (let bIdx = 0; bIdx < (step.branches || []).length; bIdx += 1) {
        const branch = step.branches[bIdx];
        const bRow = el('div', 'extras-branch-row');
        bRow.append(el('span', 'extras-muted', 'Sonuç'));

        const modeBtn = el('button', 'choice');
        modeBtn.setAttribute('aria-label', 'Eşleşme türü');
        setChoices(
          modeBtn,
          [
            { id: 'exact', name: 'eşitse' },
            { id: 'includes', name: 'içeriyorsa' },
          ],
          branch.mode
        );
        modeBtn.onchange = () => {
          branch.mode = modeBtn.value;
        };

        const matchInput = textField();
        matchInput.className = 'extras-grow';
        matchInput.maxLength = 48;
        matchInput.placeholder = 'ör: Dust2';
        matchInput.value = branch.match;
        matchInput.oninput = () => {
          branch.match = matchInput.value;
        };

        const targetBtn = el('button', 'choice');
        targetBtn.setAttribute('aria-label', 'Hedef adım');
        setChoices(targetBtn, allowedTargets, branch.nextStepId || 'stop');
        targetBtn.onchange = () => {
          branch.nextStepId = targetBtn.value;
        };

        const rmBranch = el('button', 'btn btn-danger btn-xs', '×');
        rmBranch.setAttribute('aria-label', 'Kuralı sil');
        rmBranch.onclick = () => {
          step.branches.splice(bIdx, 1);
          renderChainModal();
        };

        bRow.append(modeBtn, matchInput, el('span', 'extras-muted', '→'), targetBtn, rmBranch);
        card.append(bRow);
      }

      editSec.append(card);
    });

    chainModal.body.append(editSec);

    // Footer
    chainModal.footer.replaceChildren();
    const saveBtn = el('button', 'btn btn-green', 'Zinciri Kaydet');
    saveBtn.onclick = () => {
      persistEditingChain();
      notify(`"${editingChain.name}" kaydedildi.`);
      renderChainModal();
    };
    const startBtn = el('button', 'btn btn-primary', 'Kaydet ve Başlat');
    startBtn.onclick = () => {
      persistEditingChain();
      startChain(editingChain);
    };
    chainModal.footer.append(saveBtn, startBtn);
  }

  chainsBtn.onclick = () => {
    savedChains = loadSavedChains(storage);
    renderChainModal();
    chainModal.open();
  };

  // =========================================================================
  // 3. BULK ADD, DUPLICATE WARNING & ADD PLAYERS
  // =========================================================================

  const bulkModal = createModalShell('extras-bulk-modal', 'Toplu Seçenek Ekle', 'extras-modal-narrow');
  const bulkState = {
    text: '',
    splitByComma: false,
    skipDuplicates: true,
    replace: false,
  };

  function renderBulkModal() {
    const state = getState() || lastState;
    const access = roomControls(state, getUserId());
    const locked = isOptionsLocked(state) || !access.add;
    if (!access.manage) bulkState.replace = false;

    bulkModal.body.replaceChildren();
    if (locked) {
      bulkModal.body.append(el('div', 'extras-note is-danger', 'Bu aşamada toplu seçenek eklenemiyor.'));
    }

    const headRow = el('div', 'extras-section-head');
    headRow.append(el('span', 'extras-section-title', 'Satırları Yapıştır veya Yaz'));
    const insertPlayersBtn = el('button', 'btn btn-outline btn-xs', 'Çevrimiçi Oyuncuları Ekle');
    headRow.append(insertPlayersBtn);
    bulkModal.body.append(headRow);

    const textarea = createTextarea('Her satıra bir seçenek yaz…', 6);
    textarea.value = bulkState.text;
    bulkModal.body.append(textarea);

    const previewWrap = el('div', 'extras-section');
    const optsRow = el('div', 'extras-row');
    optsRow.append(
      createSwitch('Virgülle de ayır', bulkState.splitByComma, (val) => {
        bulkState.splitByComma = val;
        updateBulkPreview();
      }),
      createSwitch('Yinelenenleri atla', bulkState.skipDuplicates, (val) => {
        bulkState.skipDuplicates = val;
        updateBulkPreview();
      }),
      createSwitch('Mevcutları değiştir', bulkState.replace, (val) => {
        bulkState.replace = val;
        updateBulkPreview();
      })
    );
    if (!access.manage) optsRow.lastElementChild.remove();
    bulkModal.body.append(optsRow, previewWrap);

    const submitBtn = el('button', 'btn btn-primary', 'Ekle');
    const cancelBtn = el('button', 'btn btn-outline', 'İptal');
    cancelBtn.onclick = bulkModal.close;

    function computeParsed() {
      const latestState = getState() || lastState;
      return parseBulkInput(bulkState.text, {
        existingOptions: bulkState.replace ? [] : (latestState?.options || []),
        splitByComma: bulkState.splitByComma,
        maxChars: MAX_OPTION_CHARS,
      });
    }

    function updateBulkPreview() {
      const parsed = computeParsed();
      const targetItems = bulkState.skipDuplicates ? parsed.uniqueItems : parsed.allTexts;
      previewWrap.replaceChildren();

      const summary = el('div', 'extras-section-head');
      summary.append(
        el('span', 'extras-section-title', `Önizleme (${targetItems.length} eklenecek)`),
        parsed.duplicateCount > 0
          ? el('span', 'badge badge-warn', `${parsed.duplicateCount} yinelenen`)
          : el('span', 'badge badge-ok', 'Yinelenen yok')
      );
      previewWrap.append(summary);

      if (parsed.truncated.length > 0) {
        previewWrap.append(
          el('div', 'extras-note', `${parsed.truncated.length} satır ${MAX_OPTION_CHARS} karakter sınırına kısaltıldı.`)
        );
      }

      if (parsed.items.length === 0) {
        previewWrap.append(el('p', 'extras-muted', 'Eklenecek satır yazıldığında burada önizleme görünür.'));
      } else {
        const list = el('div', 'extras-preview-list');
        for (const item of parsed.items.slice(0, 60)) {
          const chip = el('span', `extras-preview-chip${item.isDuplicate ? ' is-dup' : ''}`);
          let label = item.text;
          if (item.inExisting) label += ' (çarkta var)';
          else if (item.inBatch) label += ' (tekrar)';
          chip.textContent = label;
          list.append(chip);
        }
        if (parsed.items.length > 60) {
          list.append(el('span', 'extras-muted', `+${parsed.items.length - 60} satır daha`));
        }
        previewWrap.append(list);
      }

      submitBtn.textContent = targetItems.length > 0
        ? (bulkState.replace ? `Değiştir (${targetItems.length})` : `Ekle (${targetItems.length})`)
        : 'Ekle';
      submitBtn.disabled = locked || targetItems.length === 0;
    }

    textarea.oninput = () => {
      bulkState.text = textarea.value;
      updateBulkPreview();
    };

    insertPlayersBtn.onclick = () => {
      const names = onlinePlayersFromState(getState() || lastState, { includeSelf: true, selfId: getUserId() }).map((p) => p.name);
      if (names.length === 0) {
        notify('Odada çevrimiçi oyuncu yok.', true);
        return;
      }
      const existingText = bulkState.text.trim();
      bulkState.text = existingText ? `${existingText}\n${names.join('\n')}` : names.join('\n');
      textarea.value = bulkState.text;
      updateBulkPreview();
    };

    submitBtn.onclick = async () => {
      const parsed = computeParsed();
      const items = bulkState.skipDuplicates ? parsed.uniqueItems : parsed.allTexts;
      if (items.length === 0) return;
      const ok = await safeSend({ type: 'load_options', items, replace: bulkState.replace });
      if (ok) {
        const skipped = parsed.items.length - items.length;
        const msg = skipped > 0
          ? `${items.length} seçenek eklendi (${skipped} yinelenen atlandı).`
          : `${items.length} seçenek eklendi.`;
        notify(msg);
        bulkState.text = '';
        bulkModal.close();
      }
    };

    bulkModal.footer.replaceChildren(cancelBtn, submitBtn);
    updateBulkPreview();
    setTimeout(() => textarea.focus(), 0);
  }

  bulkBtn.onclick = () => {
    renderBulkModal();
    bulkModal.open();
  };

  addPlayersBtn.onclick = async () => {
    const state = getState() || lastState;
    if (isOptionsLocked(state)) {
      notify('Hazır mod aktifken oyuncu eklenemez.', true);
      return;
    }
    const players = onlinePlayersFromState(state, { includeSelf: true, selfId: getUserId() });
    if (players.length === 0) {
      notify('Odada çevrimiçi oyuncu bulunamadı.', true);
      return;
    }
    const parsed = parseBulkInput(players.map((p) => p.name).join('\n'), {
      existingOptions: state?.options || [],
      maxChars: MAX_OPTION_CHARS,
    });
    if (parsed.uniqueItems.length === 0) {
      notify('Tüm çevrimiçi oyuncular zaten çarkta var.');
      return;
    }
    const ok = await safeSend({ type: 'load_options', items: parsed.uniqueItems, replace: false });
    if (ok) {
      const skipped = parsed.duplicateCount;
      notify(
        skipped > 0
          ? `${parsed.uniqueItems.length} oyuncu eklendi (${skipped} zaten vardı).`
          : `${parsed.uniqueItems.length} oyuncu çarka eklendi.`
      );
    }
  };

  // =========================================================================
  // 4. ROUND SUMMARY MODAL
  // =========================================================================

  const summaryModal = createModalShell('extras-summary-modal', 'Tur Özeti', 'extras-modal-narrow');

  function renderSummaryModal() {
    const state = getState() || lastState;
    const summary = buildRoundSummary(state?.history || []);
    summaryModal.body.replaceChildren();

    const statGrid = el('div', 'extras-stat-grid');
    const addStat = (label, value) => {
      const card = el('div', 'extras-stat-card');
      card.append(el('span', 'extras-stat-label', label), el('span', 'extras-stat-value', String(value)));
      statGrid.append(card);
    };
    addStat('Toplam Çevirme', summary.totalSpins);
    addStat('Farklı Sonuç', summary.uniqueWinners);
    addStat('En Çok Çıkan', summary.topWinners[0] ? `${summary.topWinners[0].name} (${summary.topWinners[0].count}x)` : '-');
    addStat('En Aktif Çeviren', summary.topSpinners[0] ? `${summary.topSpinners[0].name} (${summary.topSpinners[0].count})` : '-');
    summaryModal.body.append(statGrid);

    if (summary.totalSpins === 0) {
      summaryModal.body.append(el('div', 'extras-note', 'Bu turda henüz tamamlanmış çevirme yok.'));
    } else {
      const addRankSection = (title, items, suffix = '') => {
        const sec = el('div', 'extras-section');
        sec.append(el('span', 'extras-section-title', title));
        const list = el('ul', 'extras-rank-list');
        items.slice(0, 6).forEach((item) => {
          const row = el('li', 'extras-rank-row');
          row.append(
            el('span', 'extras-rank-name', item.name),
            el('span', 'extras-rank-count', `${item.count}${suffix}`)
          );
          list.append(row);
        });
        sec.append(list);
        summaryModal.body.append(sec);
      };

      if (summary.topWinners.length > 0) {
        addRankSection('En Çok Çıkan Sonuçlar', summary.topWinners, 'x');
      }
      if (summary.topSpinners.length > 0) {
        addRankSection('En Çok Çevirenler', summary.topSpinners, ' çevirme');
      }

      const recentSec = el('div', 'extras-section');
      recentSec.append(el('span', 'extras-section-title', 'Son Sonuçlar'));
      const recentList = el('ul', 'extras-rank-list');
      summary.recent.forEach((entry) => {
        const row = el('li', 'extras-rank-row');
        row.append(
          el('span', 'extras-rank-name', historyLabel(entry)),
          el('span', 'extras-rank-count', entry.spinner_name || '-')
        );
        recentList.append(row);
      });
      recentSec.append(recentList);
      summaryModal.body.append(recentSec);
    }

    summaryModal.footer.replaceChildren();
    const copyBtn = el('button', 'btn btn-outline', 'Metni Kopyala');
    copyBtn.disabled = summary.totalSpins === 0;
    copyBtn.onclick = async () => {
      const text = formatRoundSummaryShareText(summary, { roomName: state?.room_name || '' });
      try {
        await navigator.clipboard.writeText(text);
        notify('Tur özeti panoya kopyalandı.');
      } catch {
        notify('Panoya erişilemedi.', true);
      }
    };
    const shareBtn = el('button', 'btn btn-primary', 'Odaya Paylaş');
    shareBtn.disabled = summary.totalSpins === 0;
    shareBtn.onclick = () => {
      const text = formatRoundSummaryShareText(summary, { roomName: state?.room_name || '' });
      safeShare(text);
    };
    summaryModal.footer.append(copyBtn, shareBtn);
  }

  summaryBtn.onclick = () => {
    renderSummaryModal();
    summaryModal.open();
  };

  // Close open extras modals on Escape
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const modal of [teamModal, chainModal, bulkModal, summaryModal]) {
      if (modal.isOpen()) {
        event.stopImmediatePropagation();
        modal.close();
        break;
      }
    }
  });

  // =========================================================================
  // PUBLIC API
  // =========================================================================

  function matchesStep(state) {
    return state?.options?.length === chainRun.items?.length &&
      state.options.every((item, index) => item.text === chainRun.items[index]);
  }

  function update(state) {
    if (lastState && lastState.room_id !== state?.room_id) {
      stopChain();
      for (const modal of [teamModal, chainModal, summaryModal, bulkModal]) modal.close();
      teamState.selectedIds.clear();
      teamState.seenPlayerIds.clear();
      teamState.captainIds.clear();
      Object.assign(teamState, { together: [], apart: [], lastResult: null, draftSequence: [],
        revealedCount: 0, rulePlayerA: '', rulePlayerB: '' });
    }
    lastState = state || getState();
    const access = roomControls(lastState, getUserId());
    chainsBtn.disabled = access.deciding || !access.manage || !access.spin;
    if (chainsBtn.disabled && chainRun.active) stopChain();
    if (chainsBtn.disabled && chainModal.isOpen()) chainModal.close();
    if (state?.is_spinning && chainRun.awaitingSpin && !matchesStep(state)) stopChain();
    const locked = isOptionsLocked(lastState) || !access.add;
    bulkBtn.disabled = locked;
    addPlayersBtn.disabled = locked;
    refreshLiveDuplicateHint();

    if (teamModal.isOpen() && !teamModal.body.contains(document.activeElement) && !document.querySelector(':popover-open')) renderTeamModal();
    if (summaryModal.isOpen()) renderSummaryModal();
    if (bulkModal.isOpen() && !bulkModal.body.contains(document.activeElement)) renderBulkModal();
    if (chainRun.active) renderChainBanner();
  }

  function onSpinFinished({ entry, eliminated_id }) {
    if (!entry || !chainRun.active || !chainRun.chain || chainRun.finished || !chainRun.awaitingSpin) return;
    clearChainTimer();
    const step = getActiveStep();
    if (!step) return;
    if (entry.outcome?.kind === 'eliminated') {
      // The host sends the updated room after this event. Keep the same step until the final.
      chainRun.items = getState().options.filter((o) => o.id !== eliminated_id).map((o) => o.text);
      if (step.autoContinue) scheduleChainSpin(step);
      return;
    }
    chainRun.awaitingSpin = false;

    const { nextStepId, matchedBranch } = resolveNextChainStep(step, entry.text, chainRun.chain.steps);
    const nextStep = nextStepId !== 'stop'
      ? chainRun.chain.steps.find((s) => s.id === nextStepId) || null
      : null;

    const branchLabel = matchedBranch
      ? `Kural "${matchedBranch.match}" → ${nextStep ? nextStep.label : 'Dur'}`
      : nextStep ? nextStep.label : 'Tamamlandı';

    chainRun.results.push({
      stepId: step.id,
      stepLabel: step.label,
      resultText: entry.text,
      branchLabel,
    });

    if (!nextStep) {
      chainRun.finished = true;
      chainRun.awaitingSpin = false;
      chainRun.awaitingContinue = false;
      clearChainTimer();
      renderChainBanner();
      notify(`"${chainRun.chain.name}" zinciri tamamlandı!`);
      return;
    }

    if (step.autoContinue) {
      chainRun.currentStepId = nextStep.id;
      chainRun.awaitingContinue = false;
      renderChainBanner();
      clearChainTimer();
      chainRun.timerId = setTimeout(async () => {
        if (!chainRun.active || chainRun.finished) return;
        try {
          closeWinner();
        } catch {
          // ignore
        }
        await loadChainStep(nextStep, { autoSpin: Boolean(nextStep.autoContinue) });
      }, DEFAULT_CHAIN_STEP_DELAY_MS);
    } else {
      chainRun.currentStepId = nextStep.id;
      chainRun.awaitingSpin = false;
      chainRun.awaitingContinue = true;
      renderChainBanner();
      notify(`Sıradaki adım hazır: ${nextStep.label}`);
    }
  }

  update(lastState);
  return { update, onSpinFinished };
}

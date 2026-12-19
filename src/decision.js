// Joint decision panel, room rules window and undo bars.
import './decision.css';
import { setChoices } from './controls.js';
import {
  acceptNeed,
  DEFAULT_DECISION,
  REPEAT_MODES,
  roomControls,
  undoLabel,
  waitingFor,
} from './rules.js';

const SETTINGS_KEY = 'ennroll_decision_settings';
const PHASES = {
  suggest: ['Gizli öneriler', 'Önerilerini yaz; herkes hazır olunca açılır. Kimse başkasınınkini göremez.'],
  veto: ['Açılış ve veto', 'Seçenekleri incele, istemediğini veto et, sonra hazır ol.'],
  countdown: ['Geri sayım', 'Çark otomatik çevrilecek.'],
  spinning: ['Çark dönüyor', 'Sonuç bekleniyor.'],
  vote: ['Sonuç oylaması', 'Kabul et veya tekrar çevrilmesini iste.'],
  done: ['Karar verildi', 'Yeni bir tur başlatabilir veya klasik çarka dönebilirsin.'],
};

const onOff = [{ id: true, name: 'Açık' }, { id: false, name: 'Kapalı' }];
const numbers = (...values) => values.map((id) => ({ id, name: String(id) }));

function loadSettings() {
  try {
    return { ...DEFAULT_DECISION, ...JSON.parse(localStorage.getItem(SETTINGS_KEY)) };
  } catch {
    return { ...DEFAULT_DECISION };
  }
}

function make(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(label, className, onClick, disabled = false) {
  const node = make('button', className, label);
  node.type = 'button';
  node.disabled = disabled;
  node.addEventListener('click', onClick);
  return node;
}

export function createDecision({ state, send, openPane }) {
  const $ = (id) => document.getElementById(id);
  const input = $('decision-input');
  const modal = $('rules-modal');
  let hidden = null;
  let active = false;
  let ticker = null;
  let endsAt = 0;
  let rulesDrawn = '';
  let settings = loadSettings();

  const room = () => state.roomState;
  const controls = () => roomControls(room(), state.myUserId);

  function own() {
    return hidden && hidden.room_id === room()?.room_id
      ? hidden
      : { suggestions: [], vetoes: [], vote: null };
  }

  function stopCountdown() {
    if (!ticker) return;
    clearInterval(ticker);
    ticker = null;
    if (!state.localSpinAnimating) $('spin-status-bar').classList.add('hidden');
  }

  function showCountdown() {
    // Stop on time even if no new state arrives (lost connection).
    if (Date.now() > endsAt) {
      clearInterval(ticker);
      ticker = null;
      return;
    }
    const seconds = Math.max(1, Math.ceil((endsAt - Date.now()) / 1000));
    $('wheel-center-btn').textContent = String(seconds);
    const bar = $('spin-status-bar');
    bar.textContent = `Çark ${seconds} saniye içinde dönecek`;
    bar.classList.remove('hidden');
  }

  function row(title, detail, action) {
    const item = make('li', 'option-item');
    const body = make('div', 'option-body');
    body.append(make('div', 'option-text', title));
    if (detail) body.append(make('div', 'option-state', detail));
    item.append(body);
    if (action) item.append(action);
    return item;
  }

  function renderList(decision) {
    const list = $('decision-list');
    list.replaceChildren();
    const { phase } = decision;
    const mine = own();
    if (phase === 'suggest') {
      for (const s of mine.suggestions) {
        list.append(row(s.text, 'Yalnızca sen görüyorsun',
          button('Sil', 'icon-btn del', () => send({ type: 'decision_remove', id: s.id }))));
      }
      return;
    }
    const left = decision.settings.veto_limit - mine.vetoes.length;
    for (const option of room().options) {
      const picked = mine.vetoes.includes(option.id);
      const details = [decision.settings.anonymous ? '' : option.author_name];
      if (option.vetoed) {
        details.push(option.vetoed_by?.length ? `Veto: ${option.vetoed_by.join(', ')}` : 'Elendi');
      } else if (picked) {
        details.push('Gizli veton');
      }
      const action = phase === 'veto' && decision.settings.veto_limit > 0
        ? button(picked ? 'Geri al' : 'Veto', 'icon-btn del',
          () => send({ type: 'decision_veto', option_id: option.id, veto: !picked }),
          !picked && left <= 0)
        : null;
      const item = row(option.text, details.filter(Boolean).join(' · '), action);
      item.classList.toggle('is-off', option.vetoed);
      list.append(item);
    }
  }

  function renderActions(decision) {
    const access = controls();
    const actions = $('decision-actions');
    const manage = $('decision-host-actions');
    actions.replaceChildren();
    manage.replaceChildren();
    const { phase } = decision;
    if (phase === 'suggest' || phase === 'veto') {
      const ready = decision.ready.includes(state.myUserId);
      actions.append(button(ready ? 'Hazır değilim' : 'Hazırım',
        ready ? 'btn btn-outline' : 'btn btn-green',
        () => send({ type: 'decision_ready', ready: !ready })));
    }
    if (phase === 'vote') {
      const { vote } = own();
      for (const [accept, label, tone] of [[true, 'Kabul', 'btn-green'], [false, 'Tekrar çevir', 'btn-danger']]) {
        const chosen = vote === accept;
        actions.append(button(chosen ? `✓ ${label}` : label, `btn ${tone}`,
          () => send({ type: 'decision_vote', accept })));
      }
    }
    if (!access.spin) return;
    const force = { suggest: 'Beklemeden aç', veto: 'Beklemeden çevir', vote: 'Oylamayı bitir' }[phase];
    if (force) {
      manage.append(button(force, 'btn btn-outline btn-xs', () => send({ type: 'decision_advance' }),
        phase === 'suggest' && decision.suggestion_count < 2));
    }
    if (phase === 'done') {
      manage.append(button('Yeni tur', 'btn btn-primary', () => send({ type: 'decision_new_round' })));
    }
    if (phase !== 'spinning') {
      manage.append(button('Ortak Karar\'ı bitir', 'btn btn-outline btn-xs',
        () => send({ type: 'decision_stop' })));
    }
  }

  function renderPanel(decision) {
    const { phase } = decision;
    const [title, hint] = PHASES[phase];
    $('decision-title').textContent = title;
    $('decision-round').textContent = `Tur ${decision.round}`;
    const limit = decision.settings.suggestion_limit;
    const mine = own();
    let detail = hint;
    if (phase === 'suggest') {
      detail += ` Sen ${mine.suggestions.length}/${limit}, toplam ${decision.suggestion_count} öneri.`;
    } else if (phase === 'veto') {
      const { veto_limit: vetoes, veto_secret: secret } = decision.settings;
      detail += vetoes
        ? ` Kalan veto: ${Math.max(0, vetoes - mine.vetoes.length)} (${secret ? 'gizli' : 'açık'}).`
        : ' Veto kapalı.';
    } else if (phase === 'vote') {
      const members = room().users.length;
      detail += ` Kabul için ${acceptNeed(decision.settings.accept, members)}/${members} oy gerekli; ${decision.voted.length} kişi oy verdi.`;
    }
    $('decision-hint').textContent = detail;
    $('decision-notice').textContent = decision.notice;
    $('decision-notice').classList.toggle('hidden', !decision.notice);
    $('decision-form').classList.toggle('hidden', phase !== 'suggest');
    input.disabled = mine.suggestions.length >= limit;
    const result = ['vote', 'done'].includes(phase) ? decision.result : null;
    $('decision-result').classList.toggle('hidden', !result);
    $('decision-result-text').textContent = result?.text || '';
    $('decision-result-author').textContent = result ? `Ekleyen: ${result.author_name}` : '';
    const waiting = waitingFor(room());
    $('decision-waiting').textContent = waiting.length ? `Bekleniyor: ${waiting.join(', ')}` : '';
    renderList(decision);
    renderActions(decision);
  }

  function renderUndo(access) {
    const undo = room()?.undo;
    const history = undo?.kind === 'clear_history';
    const allowed = undo && (undo.actor_id === state.myUserId || (history ? access.settings : access.manage));
    for (const [id, show] of [['options-undo', !history && !access.locked], ['history-undo', history]]) {
      $(id).classList.toggle('hidden', !(allowed && show));
      $(id).querySelector('span').textContent = undoLabel(undo);
    }
  }

  function ruleRow(label, items, selected, onPick, disabled) {
    const line = make('div', 'rule-row');
    const group = make('div', 'theme-segmented');
    for (const item of items) {
      const choice = button(item.name, 'theme-seg-btn', () => onPick(item.id), disabled);
      choice.classList.toggle('selected', item.id === selected);
      choice.setAttribute('aria-pressed', String(item.id === selected));
      group.append(choice);
    }
    line.append(make('span', 'label-text', label), group);
    return line;
  }

  function section(title, ...rows) {
    const node = make('section', 'theme-section');
    node.append(make('h3', 'theme-section-title', title), ...rows);
    return node;
  }

  function renderRules() {
    if (!room() || modal.classList.contains('hidden')) return;
    const access = controls();
    const { rules = {}, permissions = {}, decision } = room();
    const drawn = JSON.stringify([rules, permissions, Boolean(decision), access, room().is_spinning, settings]);
    if (drawn === rulesDrawn) return;
    rulesDrawn = drawn;

    const sendRules = (change) => send({
      type: 'set_draw_rules',
      rules: { equal_chance: false, repeat: 'off', repeat_value: 1, ...rules, ...change },
    });
    const rulesLocked = !access.settings || room().is_spinning;
    const mode = REPEAT_MODES.find((m) => m.id === rules.repeat) || REPEAT_MODES[0];
    const modeLine = make('div', 'rule-row');
    const modeChoice = button('', 'choice', () => {}, rulesLocked);
    modeChoice.setAttribute('aria-label', 'Tekrar engelleme');
    setChoices(modeChoice, REPEAT_MODES, mode.id);
    if (rulesLocked) modeChoice.onclick = null;
    modeChoice.addEventListener('change', () => {
      const next = REPEAT_MODES.find((m) => m.id === modeChoice.value);
      sendRules({ repeat: next.id, repeat_value: next.values[0] || 1 });
    });
    modeLine.append(make('span', 'label-text', 'Tekrar engelleme'), modeChoice);
    const draw = section('Çekiliş',
      ruleRow('Kişi başı eşit şans', onOff, Boolean(rules.equal_chance),
        (equal_chance) => sendRules({ equal_chance }), rulesLocked),
      modeLine);
    if (mode.values.length) {
      draw.append(ruleRow(`Kapsam (${mode.unit})`, numbers(...mode.values), rules.repeat_value,
        (repeat_value) => sendRules({ repeat_value }), rulesLocked));
    }

    const full = { add: true, manage: true, spin: true, settings: true, ...permissions };
    const rights = section('Üyeler neler yapabilir?', ...[
      ['add', 'Seçenek eklemek'],
      ['manage', 'Başkalarınınkini düzenlemek ve temizlemek'],
      ['spin', 'Hazır mod, çevirme ve Ortak Karar yönetimi'],
      ['settings', 'Kuralları ve geçmişi değiştirmek'],
    ].map(([key, label]) => ruleRow(label, onOff, full[key],
      (value) => send({ type: 'set_permissions', permissions: { ...full, [key]: value } }),
      !access.host)));

    const shown = decision ? decision.settings : settings;
    const locked = Boolean(decision) || !access.spin;
    const field = (label, key, items) => ruleRow(label, items, shown[key], (value) => {
      settings = { ...settings, [key]: value };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      renderRules();
    }, locked);
    const joint = section('Ortak Karar',
      field('Kişi başı öneri', 'suggestion_limit', numbers(1, 2, 3, 5, 10)),
      field('Yazarlar gizli', 'anonymous', onOff),
      field('Veto hakkı', 'veto_limit', numbers(0, 1, 2, 3)),
      field('Veto türü', 'veto_secret', [{ id: true, name: 'Gizli' }, { id: false, name: 'Açık' }]),
      field('Geri sayım (sn)', 'countdown_secs', numbers(3, 5, 10)),
      field('Sonuç oylaması', 'vote', onOff),
      field('Kabul için', 'accept', [
        { id: 'majority', name: 'Çoğunluk' },
        { id: 'two_thirds', name: 'Üçte iki' },
        { id: 'unanimous', name: 'Oybirliği' },
      ]),
      field('Tekrar çevirme hakkı', 'max_respins', numbers(0, 1, 2, 3)));
    if (!decision) {
      joint.append(button('Ortak Karar\'ı başlat', 'btn btn-primary', () => {
        closeRules();
        send({ type: 'decision_start', settings });
      }, !access.spin || room().is_spinning));
    }

    const body = $('rules-body');
    const scroll = body.scrollTop;
    body.replaceChildren(draw, rights, joint);
    body.scrollTop = scroll;
  }

  function openRules() {
    rulesDrawn = '';
    modal.classList.remove('hidden');
    renderRules();
  }

  function closeRules() {
    modal.classList.add('hidden');
  }

  function render() {
    const current = room();
    if (!current) return;
    const access = controls();
    const { decision } = current;
    // Hides the classic controls, including any that other modules add to the tab.
    $('tab-options').classList.toggle('is-deciding', Boolean(decision));
    $('decision-pane').classList.toggle('hidden', !decision);
    $('decision-open-btn').disabled = !access.spin;
    if (decision) {
      if (!active) openPane();
      renderPanel(decision);
    } else {
      hidden = null;
      input.value = '';
    }
    active = Boolean(decision);
    if (decision?.phase === 'countdown') {
      endsAt = Date.now() + decision.countdown_ms;
      ticker ||= setInterval(showCountdown, 200);
      showCountdown();
    } else {
      stopCountdown();
    }
    if (decision) {
      $('spin-btn').dataset.tip = $('wheel-center-btn').dataset.tip = 'Ortak Karar çarkı kendisi çevirir';
      $('ready-mode-btn').dataset.tip = 'Önce Ortak Karar\'ı bitirin';
      if (decision.phase !== 'countdown') $('wheel-center-btn').textContent = 'ORTAK';
    }
    renderUndo(access);
    renderRules();
  }

  $('decision-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || input.disabled) return;
    send({ type: 'decision_suggest', text });
    input.value = '';
    input.focus();
  });
  for (const id of ['options-undo', 'history-undo']) {
    $(id).querySelector('button').addEventListener('click', () => send({ type: 'undo' }));
  }
  $('room-rules-btn').addEventListener('click', openRules);
  $('decision-open-btn').addEventListener('click', openRules);
  $('rules-close-btn').addEventListener('click', closeRules);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeRules();
  });
  document.addEventListener('keydown', (event) => {
    // An open choice list closes first.
    if (event.key !== 'Escape' || modal.classList.contains('hidden')
      || document.querySelector('.ui-panel:popover-open')) return;
    event.stopImmediatePropagation();
    closeRules();
  }, true);

  return {
    render,
    receive(message) {
      hidden = message;
      if (room()?.decision) renderPanel(room().decision);
    },
    reset() {
      hidden = null;
      active = false;
      input.value = '';
      stopCountdown();
      closeRules();
    },
  };
}

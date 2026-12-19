import { effectiveStatus, statuses } from './presence.js';

export function initStatusMenu(presence, onChange) {
  const menu = document.getElementById('status-menu');
  const triggers = document.querySelectorAll('.status-trigger');
  let choice = presence.status;
  let idle = false;
  let anchor;
  let timer;

  function refresh() {
    clearTimeout(timer);
    const previous = presence.status;
    presence.status = effectiveStatus(choice, idle);
    const { status, until } = presence;
    for (const item of menu.querySelectorAll('[data-status]')) {
      item.setAttribute('aria-pressed', String(item.dataset.status === status));
    }
    for (const trigger of triggers) {
      trigger.dataset.status = status;
      trigger.textContent = statuses[status][0];
      trigger.dataset.tip = until ? 'Bitiş zamanı ' + new Date(until).toLocaleString('tr-TR') : 'Durumu değiştir';
      trigger.setAttribute('aria-label', 'Durumu değiştir, ' + trigger.textContent);
    }
    if (previous !== status) onChange(status);
    if (until) timer = setTimeout(expire, Math.min(86400000, Math.max(0, until - Date.now())));
  }

  function expire() {
    if (presence.until && presence.until <= Date.now()) select('online');
    else refresh();
  }

  function select(status, minutes = 0) {
    choice = status;
    presence.until = minutes ? Date.now() + minutes * 60000 : 0;
    menu.hidePopover();
    refresh();
    localStorage.setItem('ennroll_status', status);
    localStorage.setItem('ennroll_status_until', String(presence.until));
  }

  function position() {
    const rect = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = (rect.bottom + menu.offsetHeight + 16 <= innerHeight
      ? rect.bottom + 6 : Math.max(8, rect.top - menu.offsetHeight - 6)) + 'px';
  }

  function button(label, action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.onclick = action;
    return btn;
  }

  function durations(status) {
    const back = button('‹  ' + statuses[status][0], () => {
      options();
      menu.querySelector('[data-status="' + status + '"] + button').focus();
    });
    menu.replaceChildren(back);
    for (const [label, minutes] of [['15 dakika', 15], ['1 saat', 60], ['4 saat', 240], ['24 saat', 1440], ['Ben değiştirene kadar', 0]]) {
      menu.append(button(label, () => select(status, minutes)));
    }
    position();
    back.focus();
  }

  function options() {
    menu.replaceChildren();
    for (const [status, [label, hint]] of Object.entries(statuses)) {
      const row = document.createElement('div');
      const btn = button('', () => select(status));
      btn.dataset.status = status;
      btn.setAttribute('aria-pressed', String(status === presence.status));
      const copy = document.createElement('span');
      copy.textContent = label;
      if (hint) {
        const note = document.createElement('small');
        note.textContent = hint;
        copy.append(note);
      }
      btn.append(copy);
      row.append(btn);
      if (status !== 'online') {
        const arrow = button('›', () => durations(status));
        arrow.dataset.tip = label + ' için süre seç';
        arrow.setAttribute('aria-label', arrow.dataset.tip);
        row.append(arrow);
      }
      menu.append(row);
    }
    if (menu.matches(':popover-open')) position();
  }

  for (const trigger of triggers) {
    trigger.addEventListener('keydown', e => e.stopPropagation());
    trigger.addEventListener('click', e => {
      e.stopPropagation();
      anchor = trigger;
      options();
    });
  }
  menu.addEventListener('toggle', () => {
    if (menu.matches(':popover-open')) {
      position();
      menu.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    }
  });
  function setIdle(next) {
    if (idle === next) return;
    idle = next;
    expire();
  }

  // Resume immediately inside the app, without waiting for the system poll.
  for (const event of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(event, () => setIdle(false), { capture: true, passive: true });
  }
  window.addEventListener('resize', () => menu.hidePopover());
  window.addEventListener('focus', expire);
  refresh();
  return setIdle;
}

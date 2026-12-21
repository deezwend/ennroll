import './controls.css';

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

export function textField() {
  const input = element('input', '');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.autocapitalize = 'off';
  input.setAttribute('autocorrect', 'off');
  return input;
}

function position(panel, rect) {
  const left = Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8));
  const below = rect.bottom + 6;
  const top = below + panel.offsetHeight <= innerHeight - 8 ? below : rect.top - panel.offsetHeight - 6;
  Object.assign(panel.style, { left: left + 'px', top: Math.max(8, top) + 'px' });
}

let current;
function popup(anchor, role, rect = anchor.getBoundingClientRect()) {
  current?.hidePopover();
  const panel = element('div', 'ui-panel');
  panel.popover = 'auto';
  panel.setAttribute('role', role);
  panel.setAttribute('aria-label', anchor.getAttribute('aria-label') || anchor.textContent || 'Düzenle');
  document.body.append(panel);
  current = panel;
  anchor.setAttribute('aria-expanded', 'true');
  panel.ontoggle = () => {
    if (!panel.matches(':popover-open')) {
      if (panel === current) current = null;
      if (current?.ownerButton !== anchor) anchor.setAttribute('aria-expanded', 'false');
      panel.remove();
    }
  };
  panel.ownerButton = anchor;
  panel.open = () => {
    panel.showPopover();
    position(panel, rect);
  };
  panel.close = () => {
    panel.hidePopover();
    anchor.focus({ preventScroll: true });
  };
  return panel;
}

export function setChoices(button, items, selected) {
  if (!Array.isArray(items) || items.length === 0) {
    button.value = '';
    button.textContent = '';
    button.onclick = null;
    button.onkeydown = null;
    return;
  }
  function choose(item) {
    button.value = String(item.id);
    button.textContent = item.name;
  }
  choose(items.find(item => String(item.id) === String(selected)) || items[0]);
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.onkeydown = event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      button.click();
    }
  };
  button.onclick = () => {
    const panel = popup(button, 'listbox');
    panel.style.minWidth = button.offsetWidth + 'px';
    for (const item of items) {
      const option = element('button', 'ui-row', item.name);
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(String(item.id) === String(button.value)));
      option.onclick = () => {
        choose(item);
        panel.close();
        button.dispatchEvent(new Event('change'));
      };
      panel.append(option);
    }
    panel.onkeydown = event => {
      const index = [...panel.children].indexOf(event.target);
      const count = items.length;
      const next = { ArrowDown: (index+1)%count, ArrowUp: (index+count-1)%count, Home: 0, End: count-1 }[event.key];
      if (next !== undefined) {
        event.preventDefault();
        panel.children[next].focus();
      }
    };
    panel.open();
    (panel.querySelector('[aria-selected=true]') || panel.firstElementChild)?.focus();
  };
}

export function colorButton(initial) {
  const button = element('button', 'theme-color-input');
  button.value = button.style.backgroundColor = initial;
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = () => {
    const panel = popup(button, 'dialog');
    const hex = textField();
    hex.maxLength = 7;
    hex.setAttribute('aria-label', 'HEX renk kodu');
    const sample = element('span', 'ui-sample');
    const head = element('div', 'ui-rgb');
    head.append(sample, hex);
    panel.append(element('strong', 'ui-caption', button.getAttribute('aria-label')), head);
    const sliders = ['Kırmızı', 'Yeşil', 'Mavi'].map(name => {
      const row = element('label', 'ui-rgb', name);
      const slider = element('input', 'ui-channel');
      slider.type = 'range';
      slider.max = '255';
      slider.oninput = () => update('#' + sliders.map(s => Number(s.value).toString(16).padStart(2,'0')).join(''));
      row.append(slider);
      panel.append(row);
      return slider;
    });
    function update(value, emit = true) {
      sliders.forEach((s,i) => s.value = parseInt(value.slice(1+i*2, 3+i*2), 16));
      hex.value = sample.style.backgroundColor = value;
      hex.removeAttribute('aria-invalid');
      if (emit) {
        button.value = button.style.backgroundColor = value;
        button.dispatchEvent(new Event('input'));
      }
    }
    update(button.value, false);
    hex.oninput = () => {
      if (/^#?[a-f0-9]{6}$/i.test(hex.value)) update('#' + hex.value.replace('#',''));
      else hex.setAttribute('aria-invalid', 'true');
    };
    const done = element('button', 'btn btn-primary', 'Tamam');
    done.onclick = panel.close;
    hex.onkeydown = e => { if (e.key === 'Enter') panel.close(); };
    panel.append(done);
    panel.open();
    hex.select();
  };
  return button;
}

function editMenu(event, notify) {
  event.preventDefault();
  const rawField = event.target.closest('textarea, input[type=text], input:not([type])');
  const field = rawField && !rawField.disabled ? rawField : null;
  const selected = rawField ? rawField.value.slice(rawField.selectionStart, rawField.selectionEnd) : String(getSelection());
  if (!field && !selected) return;
  const panel = popup(field || event.target, 'menu', {
    left: event.clientX, top: event.clientY, bottom: event.clientY,
  });
  // Preserve the selection and avoid committing inline edits on blur.
  panel.onmousedown = e => e.preventDefault();
  function action(label, run) {
    const item = element('button', 'ui-row', label);
    item.setAttribute('role', 'menuitem');
    item.onclick = async () => {
      panel.hidePopover();
      try { await run(); } catch { notify('Panoya erişilemedi. Klavye kısayolunu deneyin.', true); }
    };
    panel.append(item);
  }
  if (selected) action('Kopyala', () => navigator.clipboard.writeText(selected));
  if (field) {
    if (selected) action('Kes', () => document.execCommand('cut'));
    action('Yapıştır', async () => {
      const text = await navigator.clipboard.readText();
      if (!field.isConnected || field.disabled) return;
      if (document.activeElement !== field) field.focus({ preventScroll: true });
      if (document.activeElement === field) document.execCommand('insertText', false, text);
    });
    action('Tümünü seç', () => field.select());
  }
  panel.open();
}

export function initControls(notify) {
  document.querySelectorAll('[inputmode=numeric]').forEach(field => {
    field.oninput = () => { field.value = field.value.replace(/\D/g, '').slice(0, 5); };
  });
  const tip = element('div', 'ui-tip');
  tip.popover = 'manual';
  tip.setAttribute('role', 'tooltip');
  document.body.append(tip);
  let timer;
  function hide() {
    clearTimeout(timer);
    tip.hidePopover();
  }
  function show(event) {
    hide();
    const anchor = event.target.closest('[data-tip]');
    if (!anchor || (event.target.closest('button') && !anchor.matches('button'))) return;
    timer = setTimeout(() => {
      if (!anchor.dataset.tip || !anchor.getClientRects().length || !anchor.matches(':hover,:focus-visible')) return;
      tip.textContent = anchor.dataset.tip;
      tip.showPopover();
      position(tip, anchor.getBoundingClientRect());
    }, 430);
  }
  document.addEventListener('pointerover', show);
  document.addEventListener('focusin', show);
  for (const name of ['pointerout','pointerdown','focusout','keydown','scroll','click']) {
    document.addEventListener(name, hide, true);
  }
  window.addEventListener('resize', () => { hide(); current?.hidePopover(); });
  window.addEventListener('blur', hide);
  document.addEventListener('wheel', event => {
    if (current && !current.contains(event.target)) current.hidePopover();
  }, true);
  document.addEventListener('contextmenu', event => editMenu(event, notify));
  document.addEventListener('keydown', event => {
    if (!current?.matches(':popover-open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      current.close();
    } else if (event.key === 'Tab' && current.role !== 'dialog') current.hidePopover();
  }, true);
}

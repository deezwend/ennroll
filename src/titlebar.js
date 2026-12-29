import { getCurrentWindow } from '@tauri-apps/api/window';
import './titlebar.css';

const LOBBY_CONTEXT = 'Lobi';

/** Native pencere başlığı (görev çubuğu / Alt+Tab'da görünür). */
export function windowTitleForContext(context) {
  const clean = typeof context === 'string' ? context.trim() : '';
  if (!clean || clean === LOBBY_CONTEXT) return 'Ennroll';
  return `Ennroll — ${clean}`;
}

function isTauriRuntime() {
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}

let currentWindow = null;
let contextEl = null;

export function setTitlebarContext(context) {
  const text = typeof context === 'string' && context.trim() ? context.trim() : LOBBY_CONTEXT;
  if (contextEl) contextEl.textContent = text;
  if (currentWindow) {
    currentWindow.setTitle(windowTitleForContext(text)).catch(() => {});
  }
}

export function initTitlebar() {
  const bar = document.getElementById('titlebar');
  const minimizeBtn = document.getElementById('tb-minimize');
  const maximizeBtn = document.getElementById('tb-maximize');
  const closeBtn = document.getElementById('tb-close');
  contextEl = document.getElementById('titlebar-context');
  if (!bar || !minimizeBtn || !maximizeBtn || !closeBtn) return;

  // Tarayıcıda (vite dev önizlemesi) pencere denetimleri çalışmaz; gösterme.
  if (!isTauriRuntime()) {
    bar.classList.add('titlebar--browser');
    return;
  }

  currentWindow = getCurrentWindow();

  const syncMaximized = async () => {
    try {
      const maximized = await currentWindow.isMaximized();
      bar.classList.toggle('is-maximized', maximized);
      maximizeBtn.dataset.tip = maximized ? 'Geri Yükle' : 'Büyüt';
      maximizeBtn.setAttribute('aria-label', maximized ? 'Pencereyi geri yükle' : 'Pencereyi büyüt');
    } catch {
      // Pencere durumu okunamazsa varsayılan (büyütülmemiş) görünüm kalsın.
    }
  };

  minimizeBtn.addEventListener('click', () => {
    currentWindow.minimize().catch(() => {});
  });
  maximizeBtn.addEventListener('click', async () => {
    try {
      await currentWindow.toggleMaximize();
    } catch {
      return;
    }
    syncMaximized();
  });
  closeBtn.addEventListener('click', () => {
    currentWindow.close().catch(() => {});
  });

  syncMaximized();
  currentWindow.onResized(() => syncMaximized()).catch(() => {});
  if (contextEl?.textContent) {
    currentWindow.setTitle(windowTitleForContext(contextEl.textContent)).catch(() => {});
  }
}

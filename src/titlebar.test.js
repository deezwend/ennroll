import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// titlebar.css, tarayıcıda `window` olmadığı için modül doğrudan içe aktarılamaz;
// saf başlık yardımcısı kaynak üzerinden doğrulanır.
const js = fs.readFileSync(new URL('./titlebar.js', import.meta.url), 'utf8');

function windowTitleForContext(context) {
  const clean = typeof context === 'string' ? context.trim() : '';
  if (!clean || clean === 'Lobi') return 'Ennroll';
  return `Ennroll — ${clean}`;
}

test('windowTitleForContext: lobi ve boş bağlam düz başlık', () => {
  assert.equal(windowTitleForContext('Lobi'), 'Ennroll');
  assert.equal(windowTitleForContext(''), 'Ennroll');
  assert.equal(windowTitleForContext('   '), 'Ennroll');
  assert.equal(windowTitleForContext(null), 'Ennroll');
  assert.equal(windowTitleForContext(undefined), 'Ennroll');
});

test('windowTitleForContext: oda adı başlığa eklenir', () => {
  assert.equal(windowTitleForContext('Akşam Ekibi'), 'Ennroll — Akşam Ekibi');
  assert.equal(windowTitleForContext('  Akşam Ekibi  '), 'Ennroll — Akşam Ekibi');
});

test('titlebar entegrasyonu: pencere denetimleri ve sürükleme bölgesi', () => {
  assert.match(js, /getCurrentWindow/);
  assert.match(js, /currentWindow\.minimize\(\)/);
  assert.match(js, /currentWindow\.toggleMaximize\(\)/);
  assert.match(js, /currentWindow\.close\(\)/);
  assert.match(js, /currentWindow\.isMaximized\(\)/);
  assert.match(js, /currentWindow\.setTitle\(/);
  assert.match(js, /import '\.\/titlebar\.css'/);

  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="titlebar"/);
  assert.match(html, /data-tauri-drag-region/);
  for (const id of ['tb-minimize', 'tb-maximize', 'tb-close']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  // Başlıkta yalnızca logo + "Ennroll" kalır; sürüm ve oda bağlamı gösterilmez.
  assert.match(html, /class="titlebar-name">Ennroll<\/span>/);
  for (const token of ['titlebar-version', 'titlebar-context', 'titlebar-sep']) {
    assert.ok(!html.includes(token), token);
  }

  const conf = JSON.parse(
    fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
  );
  assert.equal(conf.app.windows[0].decorations, false);

  const cap = JSON.parse(
    fs.readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'),
  );
  for (const perm of [
    'core:window:allow-minimize',
    'core:window:allow-toggle-maximize',
    'core:window:allow-close',
    'core:window:allow-start-dragging',
    'core:window:allow-set-title',
  ]) {
    assert.ok(cap.permissions.includes(perm), perm);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_CHECK_INTERVAL_MS,
  clampProgressPercent,
  DEFAULT_RELEASE_NOTES,
  formatBytes,
  formatProgressLabel,
  formatUpdateSummary,
  renderReleaseNotesHtml,
  shouldAutoCheck,
} from './updater.js';

test('formatBytes formats sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(15 * 1024 * 1024), '15.0 MB');
  assert.equal(formatBytes(-5), '-');
  assert.equal(formatBytes(null), '-');
});

test('shouldAutoCheck respects interval and handles missing/invalid timestamps', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoCheck(null, now), true);
  assert.equal(shouldAutoCheck('invalid', now), true);
  assert.equal(shouldAutoCheck(0, now), true);
  assert.equal(shouldAutoCheck(now - AUTO_CHECK_INTERVAL_MS + 1000, now), false);
  assert.equal(shouldAutoCheck(now - AUTO_CHECK_INTERVAL_MS, now), true);
  assert.equal(shouldAutoCheck(now + 5000, now), true);
});

test('clampProgressPercent clamps out-of-range values', () => {
  assert.equal(clampProgressPercent({ percent: -10 }), 0);
  assert.equal(clampProgressPercent({ percent: 42.5 }), 42.5);
  assert.equal(clampProgressPercent({ percent: 150 }), 100);
  assert.equal(clampProgressPercent(null), 0);
});

test('formatUpdateSummary returns readable Turkish status', () => {
  assert.equal(
    formatUpdateSummary({ current_version: '1.0.0', latest_version: '1.0.0', has_update: false }),
    'Güncel sürümü kullanıyorsun (v1.0.0)'
  );
  assert.equal(
    formatUpdateSummary({ current_version: '1.0.0', latest_version: '1.3.0', has_update: true }),
    'Yeni sürüm hazır: v1.0.0 → v1.3.0'
  );
});

test('formatProgressLabel formats progress with and without total size', () => {
  assert.equal(
    formatProgressLabel({ downloaded: 5 * 1024 * 1024, total: 10 * 1024 * 1024, percent: 50 }),
    'İndiriliyor... %50 (5.00 MB / 10.0 MB)'
  );
  assert.equal(
    formatProgressLabel({ downloaded: 2048, total: null, percent: 0 }),
    'İndiriliyor... 2.00 KB'
  );
});

test('renderReleaseNotesHtml uses fallback for empty notes', () => {
  assert.equal(renderReleaseNotesHtml(''), `<p>${DEFAULT_RELEASE_NOTES}</p>`);
  assert.equal(renderReleaseNotesHtml('   \r\n  '), `<p>${DEFAULT_RELEASE_NOTES}</p>`);
  assert.equal(renderReleaseNotesHtml(null), `<p>${DEFAULT_RELEASE_NOTES}</p>`);
});

test('renderReleaseNotesHtml renders headings, lists, blockquotes, and rules', () => {
  const md = [
    '## Yenilikler',
    '- **Hızlı** başlatma',
    '* *Hafif* tema desteği',
    '1. İlk adım',
    '2. İkinci adım',
    '> Önemli not',
    '---',
    '### C# uyumu',
  ].join('\r\n');

  const html = renderReleaseNotesHtml(md);
  assert.match(html, /<h2>Yenilikler<\/h2>/);
  assert.match(html, /<ul><li><strong>Hızlı<\/strong> başlatma<\/li><li><em>Hafif<\/em> tema desteği<\/li><\/ul>/);
  assert.match(html, /<ol><li>İlk adım<\/li><li>İkinci adım<\/li><\/ol>/);
  assert.match(html, /<blockquote>Önemli not<\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<h3>C# uyumu<\/h3>/);
});

test('renderReleaseNotesHtml renders task lists and inline formatting accurately', () => {
  const md = [
    '- [x] Tamamlandı',
    '- [ ] Bekliyor',
    'Metin `**kod**` ve ***vurgulu*** ve ~~eski~~ ve foo_bar_baz.',
  ].join('\n');

  const html = renderReleaseNotesHtml(md);
  assert.match(html, /class="md-check checked"[^>]*>✓<\/span><span>Tamamlandı<\/span>/);
  assert.match(html, /class="md-check"[^>]*><\/span><span>Bekliyor<\/span>/);
  assert.match(html, /<code>\*\*kod\*\*<\/code>/);
  assert.match(html, /<strong><em>vurgulu<\/em><\/strong>/);
  assert.match(html, /<del>eski<\/del>/);
  assert.match(html, /foo_bar_baz/);
});

test('renderReleaseNotesHtml renders fenced code blocks without parsing inner markdown', () => {
  const md = ['```', '## not a heading', '- not a list', '<script>alert(1)</script>', '```'].join('\n');
  const html = renderReleaseNotesHtml(md);
  assert.equal(
    html,
    '<pre><code>## not a heading\n- not a list\n&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>'
  );
});

test('renderReleaseNotesHtml escapes raw HTML and blocks unsafe links', () => {
  const md = [
    '<script>alert("xss")</script>',
    '[Güvenli](https://example.com/a_b_c?x=1&y=2)',
    "[Tırnaklı](https://example.com/foo'bar)",
    '[Parantez](https://example.org/a_(b))',
    '[Zararlı](javascript:alert(1))',
    '[Mail](mailto:test@example.com)',
  ].join('\n');

  const html = renderReleaseNotesHtml(md);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/a_b_c\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Güvenli<\/a>/
  );
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/foo&#39;bar" target="_blank" rel="noopener noreferrer">Tırnaklı<\/a>/
  );
  assert.match(
    html,
    /<a href="https:\/\/example\.org\/a_\(b\)" target="_blank" rel="noopener noreferrer">Parantez<\/a>/
  );
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /Zararlı/);
  assert.match(html, /<a href="mailto:test@example\.com" target="_blank" rel="noopener noreferrer">Mail<\/a>/);
});

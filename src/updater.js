export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '-';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function shouldAutoCheck(lastCheckedMs, nowMs = Date.now(), intervalMs = AUTO_CHECK_INTERVAL_MS) {
  const last = Number(lastCheckedMs);
  if (!Number.isFinite(last) || last <= 0) return true;
  if (nowMs < last) return true;
  return nowMs - last >= intervalMs;
}

export function clampProgressPercent(progress) {
  if (!progress || typeof progress.percent !== 'number' || !Number.isFinite(progress.percent)) {
    return 0;
  }
  return Math.max(0, Math.min(100, progress.percent));
}

export function formatUpdateSummary(info) {
  if (!info || !info.has_update) {
    return `Güncel sürümü kullanıyorsun (v${info?.current_version || '1.0.0'})`;
  }
  return `Yeni sürüm hazır: v${info.current_version} → v${info.latest_version}`;
}

export function formatProgressLabel(progress) {
  const pct = clampProgressPercent(progress).toFixed(0);
  const done = formatBytes(progress?.downloaded);
  if (progress?.total && progress.total > 0) {
    return `İndiriliyor... %${pct} (${done} / ${formatBytes(progress.total)})`;
  }
  return `İndiriliyor... ${done}`;
}

export const DEFAULT_RELEASE_NOTES = 'Bu sürüm için sürüm notu eklenmemiş.';

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function formatInlineMarkdown(rawText) {
  const codeTokens = [];
  const linkTokens = [];
  let text = escapeHtml(rawText);

  // Protect inline code spans before applying emphasis/link rules.
  text = text.replace(/`([^`\n]+)`/g, (_match, code) => {
    const token = `\u0000CODE${codeTokens.length}\u0000`;
    codeTokens.push(`<code>${code}</code>`);
    return token;
  });

  // Links: [label](url) — allow one level of balanced parentheses in URLs and protect anchors from emphasis regexes.
  text = text.replace(/\[([^\]]+)\]\(((?:[^()\s]+|\([^()\s]*\))+)\)/g, (_match, label, url) => {
    const entityMap = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
    const unescapedUrl = url.replace(/&(amp|lt|gt|quot|#39);/g, (_m, name) => entityMap[name] ?? _m);
    const safeUrl = sanitizeUrl(unescapedUrl);
    if (!safeUrl) return label;
    const token = `\u0000LINK${linkTokens.length}\u0000`;
    linkTokens.push({ label, href: escapeHtml(safeUrl) });
    return token;
  });

  // Bold + italic, bold, italic, strikethrough.
  const applyEmphasis = (str) =>
    str
      .replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__([^_\n]+)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')
      .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1<em>$2</em>');

  text = applyEmphasis(text);

  // Restore link tokens with emphasis applied only to label text.
  text = text.replace(/\u0000LINK(\d+)\u0000/g, (_match, idx) => {
    const entry = linkTokens[Number(idx)];
    if (!entry) return '';
    return `<a href="${entry.href}" target="_blank" rel="noopener noreferrer">${applyEmphasis(entry.label)}</a>`;
  });

  // Restore inline code tokens.
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_match, idx) => codeTokens[Number(idx)] ?? '');

  return text;
}

export function renderReleaseNotesHtml(markdown, fallback = DEFAULT_RELEASE_NOTES) {
  const normalized = String(markdown ?? '').replace(/\r\n?/g, '\n').trim();
  const source = normalized || fallback;
  if (!source) return '';

  const lines = source.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines between blocks.
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block.
    if (/^```/.test(line.trim())) {
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }

    // Heading (# .. ######).
    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule.
    if (/^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$|^\s{0,3}(?:_\s*){3,}$/.test(line)) {
      blocks.push('<hr>');
      i++;
      continue;
    }

    // Blockquote.
    if (/^\s{0,3}>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quoteLines.push(formatInlineMarkdown(lines[i].replace(/^\s{0,3}>\s?/, '')));
        i++;
      }
      blocks.push(`<blockquote>${quoteLines.join('<br>')}</blockquote>`);
      continue;
    }

    // Unordered list (-, *, +).
    if (/^\s{0,3}[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s{0,3}[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s{0,3}[-*+]\s+/, '');
        const taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          items.push(
            `<li class="md-task"><span class="md-check${checked ? ' checked' : ''}" aria-hidden="true">${checked ? '✓' : ''}</span><span>${formatInlineMarkdown(taskMatch[2])}</span></li>`
          );
        } else {
          items.push(`<li>${formatInlineMarkdown(content)}</li>`);
        }
        i++;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list (1. ...).
    if (/^\s{0,3}\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s{0,3}\d+[.)]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s{0,3}\d+[.)]\s+/, '');
        items.push(`<li>${formatInlineMarkdown(content)}</li>`);
        i++;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (stop when the next line starts another block element).
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^\s{0,3}#{1,6}\s+/.test(lines[i]) &&
      !/^\s{0,3}>\s?/.test(lines[i]) &&
      !/^\s{0,3}[-*+]\s+/.test(lines[i]) &&
      !/^\s{0,3}\d+[.)]\s+/.test(lines[i]) &&
      !/^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$|^\s{0,3}(?:_\s*){3,}$/.test(lines[i])
    ) {
      paraLines.push(formatInlineMarkdown(lines[i].trim()));
      i++;
    }
    blocks.push(`<p>${paraLines.join('<br>')}</p>`);
  }

  return blocks.join('\n');
}

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const rules = [
  [/<(?:select|option|datalist|dialog|progress|meter|details)\b/i, 'setChoices veya temalı panel kullan'],
  [/(?:<[^>]*\s|^\s*)title\s*=(?!=)|\.title\s*\+?=(?!=)|\[['"]title['"]\]\s*=|setAttribute\(\s*['"]title['"]/i, 'data-tip kullan'],
  [/\b(?:alert|prompt|confirm|reportValidity|showPicker)\s*\(/, 'temalı bildirim veya pencere kullan'],
  [/createElement\s*\(\s*['"\x60](?:select|option|input|textarea|dialog|datalist|progress|meter|details)['"\x60]/i, 'src/controls.js bileşenlerini kullan'],
  [/(?:\btype\s*=|setAttribute\(\s*['"]type['"]\s*,)\s*['"\x60]?(?:color|number|date|time|datetime-local|month|week|search|radio|password)\b/i, 'temalı kontrol kullan'],
  [/\bappearance\s*:\s*(?:auto|revert|initial|menulist|textfield|button)|\bgeneralAutofillEnabled["']?\s*:\s*true/i, 'tarayıcı görünümünü etkinleştirme'],
  [/(?:\bautocomplete\s*=\s*['"]?on\b|\bspellcheck\s*=\s*['"]?true\b)/i, 'otomatik önerileri kapalı tut'],
];

export function violation(source, file = '') {
  const code = source.replace(/\\(["'])/g,'$1');
  for (const [pattern, message] of rules) {
    if (pattern.test(code)) return message;
  }
  for (const [tag] of code.matchAll(/<(?:input|textarea|form)\b[^>]*>/gi)) {
    if (/\btype=["']file["']/i.test(tag) && /\bclass=["'][^"']*\bhidden\b/.test(tag)) continue;
    if (/\btype=["']checkbox["']/.test(tag) && tag.includes('id="elimination-toggle"')) continue;
    if (/\btype=["']range["']/.test(tag) && tag.includes('id="crop-zoom-slider"')) continue;
    if (/\btype=["'](?:range|checkbox|file)["']/.test(tag)) return 'temalı kontrol tanımla';
    if (!/\bautocomplete=["']off["']/i.test(tag) ||
        (!/^<form/i.test(tag) && !/\bspellcheck=["']false["']/i.test(tag))) return 'autocomplete="off" ve spellcheck="false" kullan';
  }
  if (/\.type\s*=\s*['"](?:range|checkbox|file)['"]/.test(code) && !file.endsWith('controls.js')) return 'özel denetimi controls.js içinde tanımla';
}

function isUI(file) {
  return !/\.(test|spec)\./i.test(file) && /\.(?:html?|[mc]?[jt]sx?|css|vue|svelte|astro|scss)$/i.test(file)
    || /tauri\.conf\.json$/i.test(file);
}

export function checkProject(staged = false) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const files = staged
    ? git('ls-files', '-z', '--', 'src', 'index.html', 'src-tauri/tauri.conf.json').split('\0')
    : ['index.html', 'src-tauri/tauri.conf.json',
       ...fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(f => 'src/' + f.replaceAll('\\', '/'))];
  const required = {
    'src/controls.js': ["'contextmenu'", "input.autocomplete = 'off'", 'input.spellcheck = false'],
    'src/controls.css': ['::selection', ':focus-visible', 'appearance: none', '::-webkit-slider-thumb', 'input:checked', '.ui-tip', '.ui-panel'],
    'src/main.js': ['initControls(showToast)'],
    'src-tauri/tauri.conf.json': ['generalAutofillEnabled'],
  };
  for (const file of Object.keys(required)) {
    if (!files.includes(file)) throw Error('Eksik UI dosyas� ' + file);
  }
  for (const file of files.filter(isUI)) {
    const code = staged ? git('show', ':' + file) :
      fs.readFileSync(path.join(root,file),'utf8');
    const issue = violation(code,file);
    if (issue) throw Error(file + ' — ' + issue);
    if (file.endsWith('tauri.conf.json') && JSON.parse(code).app.windows.some(w=>w.generalAutofillEnabled !== false))
      throw Error('generalAutofillEnabled false olmalı');
    for (const token of required[file] || []) {
      if (!code.includes(token)) throw Error(file + ' � Eksik tema kural� ' + token);
    }
  }
}

function patchIssue(patch) {
  let file = '', lines = [], before = [];
  function changedFragment() {
    const issue = violation(lines.join('\n'), file);
    if (issue) return issue;
    const prior = before.join('\n');
    if (prior && !violation(prior, file)) {
      const absolute = path.resolve(root, file);
      if (absolute.startsWith(root) && fs.existsSync(absolute)) {
        const original = fs.readFileSync(absolute, 'utf8').replaceAll('\r\n','\n');
        if (original.includes(prior) && !violation(original, file)) {
          return violation(original.replace(prior, () => lines.join('\n')), file);
        }
      }
    }
  }
  for (const line of patch.split(/\r?\n/).concat('*** End Patch')) {
    if (/^(\*\*\* |@@|\+\+\+ )/.test(line)) {
      if (isUI(file)) {
        const issue = changedFragment();
        if (issue) return issue;
      }
      lines = [];
      before = [];
      if (!line.startsWith('@@')) file = line.replace(/^(?:\*\*\* \w+ File: |\+\+\+ )/,'').trim();
    } else {
      if (/^[+ ]/.test(line)) lines.push(line.slice(1));
      if (/^[- ]/.test(line)) before.push(line.slice(1));
    }
  }
}

// CLI versions differ in casing and separators, e.g. Path, file_path and TargetFile.
function fields(obj) {
  return Object.fromEntries(Object.entries(obj).map(([key, value]) =>
    [key.replaceAll('_', '').toLowerCase(), value]));
}

export function inspect(event) {
  const raw = event.toolCall?.args ?? event.tool_input ?? {};
  const args = typeof raw === 'string' ? {command: raw} : fields(raw);
  const name = event.toolCall?.name ?? event.tool_name ?? '';
  const file = args.path || args.filepath || args.targetfile || args.absolutepath || '';
  if (file && !isUI(file)) return;
  const cmd = args.command ?? args.cmd ?? args.commandline ?? args.patch ?? '';
  if (typeof cmd === "string" && (cmd.includes("*** Begin Patch") || /apply_patch/i.test(name))) return patchIssue(cmd);
  if (typeof cmd === 'string' && /(?:set-content|add-content|out-file|writefile|write_text|write_bytes|writealltext|appendfile|sed\s+-i|tee\s|>>?\s*[\w.'"/\\-]+\.(?:html|js|css|ts)|open\(.+['"](?:w|a)['"])/i.test(cmd)) {
    return violation(cmd,file);
  }
  const edits = args.edits ?? args.replacements ?? args.replacementchunks ?? [args];
  const writing = /^(?:write|edit|multiedit|write_file|edit_file|write_to_file|(?:multi_)?replace_file_content)$/i.test(name);
  const unknown = 'D�zenleme bi�imi tan�nmad�. De�i�ikli�i denetlenebilir metin olarak g�nder.';
  if (!Array.isArray(edits)) return writing ? unknown : undefined;
  for (const entry of edits) {
    const edit = fields(entry);
    const added = edit.replacement ?? edit.replacementcontent ?? edit.newstring ??
      edit.newtext ?? edit.codecontent ?? edit.content ?? edit.text;
    if (typeof added !== 'string') {
      if (writing) return unknown;
      continue;
    }
    if (added.includes('*** Begin Patch')) return patchIssue(added);
    const issue = violation(added,file);
    if (issue) return issue;
    const old = edit.target ?? edit.oldstring ?? edit.oldtext ?? edit.targetcontent;
    if (old && file && typeof old === 'string') {
      const absolute = path.resolve(event.cwd || root,file);
      if (absolute.startsWith(root) && fs.existsSync(absolute)) {
        const before = fs.readFileSync(absolute,'utf8');
        const after = before.replaceAll(old, () => added);
        if (!violation(before,file)) {
          const issue = violation(after,file);
          if (issue) return issue;
        }
      }
    }
  }
}

export function respond(input, agy) {
  let problem;
  try { problem = inspect(JSON.parse(input)); }
  catch { problem = 'Araç girdisi denetlenemedi'; }
  if (!problem) return;
  const reason = 'Ennroll UI — ' + problem + '. Bkz. src/controls.js ve src/controls.css';
  console.log(JSON.stringify(agy ? {decision:'deny', reason} : {
    hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) checkProject(process.argv.includes('--staged'));
  else respond(fs.readFileSync(0,'utf8'),process.argv.includes('--agy'));
}

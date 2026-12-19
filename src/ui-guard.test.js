import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inspect, violation, checkProject } from '../scripts/ui-guard.mjs';

test('Ennroll UI renders only themed controls', () => checkProject());
test('built-in surfaces and unsafe fields are rejected', () => {
  for (const sample of [
    '<select>', '<input>', '<textarea>', '<input type="color">', '<input type="number">',
    '<input type="range">', '<input type="checkbox">', '<input type="file">',
    '<div title="x">', 'btn.title = text', "el.setAttribute('title', message)",
    "document.createElement('select')", 'alert("x")', 'window.prompt("x")', 'confirm(message)',
    'appearance: auto;', 'input.spellcheck = true', '"generalAutofillEnabled": true',
  ]) assert.ok(violation(sample), sample);
});
test('Antigravity CLI edits inspect the replacement, not the removed text', () => {
  const edit = (Target, Replacement) => inspect({toolCall:{name:'edit_file',args:{Path:'index.html',Target,Replacement}}});
  assert.ok(edit('<button>', '<select>'));
  assert.ok(!edit('<select>', '<button>'));
  assert.ok(inspect({toolCall:{name:'edit_file',args:{Path:'index.html',unknown:'<select>'}}}));
});

test('allowed code, tests, reads and removals pass', () => {
  for (const sample of ['<button data-tip="Ses">', 'btn.dataset.tip = message', 'event.title',
    '<input autocomplete="off" spellcheck="false">', 'const title = item.name;']) assert.equal(violation(sample), undefined);
  assert.ok(inspect({toolCall:{name:'write_file',args:{Path:'index.html',Content:'<select></select>'}}}));
  assert.ok(!inspect({toolCall:{name:'write_file',args:{Path:'index.html',Content:'<button data-tip="x">A</button>'}}}));
  assert.ok(inspect({toolCall:{name:'run_command',args:{Command:"Set-Content index.html '<select>'"}}}));
  assert.ok(!inspect({tool_input:{file_path:'src/a.test.js',content:'<select>'}}));
  assert.ok(!inspect({tool_input:{command:'rg "<select>" src'}}));
  assert.ok(!inspect({tool_name:'apply_patch',tool_input:{command:'*** Update File: index.html\n-<select>\n+<button data-tip="x">'}}));
  assert.ok(inspect({tool_input:{command:"Set-Content index.html '<select>'"}}));
  assert.ok(inspect({tool_input:{file_path:'index.html',old_string:'autocomplete="off"',new_string:''}}));
});

const cases = [
  ['.codex/hooks.json', {tool_name:'apply_patch',tool_input:{command:'*** Begin Patch\n*** Update File: index.html\n+<select>\n*** End Patch'}}],
  ['.claude/settings.json', {tool_name:'Edit',tool_input:{file_path:'src/main.js',new_string:'btn.title = text'}}],
  ['.agents/hooks.json', {toolCall:{name:'multi_replace_file_content',args:{TargetFile:'index.html',ReplacementChunks:[{ReplacementContent:'<input type="color">'}]}}}],
];
for (const [file, payload] of cases) test(file + ' executable hook denies writes and allows reads', () => {
  const [group] = Object.values(JSON.parse(readFileSync(file,'utf8')));
  const command = group.PreToolUse[0].hooks[0].command;
  const run = data => execSync(command,{input:JSON.stringify({cwd:process.cwd(),...data}),encoding:'utf8'}).trim();
  const output = JSON.parse(run(payload));
  assert.equal(payload.toolCall ? output.decision : output.hookSpecificOutput.permissionDecision,'deny');
  assert.equal(run({tool_name:'Read',tool_input:{file_path:'index.html'}}),'');
});
